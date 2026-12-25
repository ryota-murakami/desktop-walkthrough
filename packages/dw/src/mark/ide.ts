import path from 'node:path'

import type { Dw } from '../dw.ts'
import { isFolder, isProgram } from '../os/files.ts'
import { processField } from '../session/owner.ts'

/** A JetBrains IDE that runs. */
export interface Ide {
  /** Its own program: started again with a file and a line, it hands both to the IDE that runs */
  launcher: string
  /** `com.jetbrains.PhpStorm` */
  bundle: string
}

/** How long the launcher has to hand a file over. */
const LAUNCH_MS = 15_000

/** The JetBrains IDE whose process this is; undefined for another app. */
export async function ideOf(dw: Dw, pid: number): Promise<Ide | undefined> {
  const [, app] = /^(.*?\.app)\/Contents\/MacOS\//.exec(await processField(dw, 'comm', String(pid))) ?? []
  if (app === undefined) return undefined
  const info = async (key: string): Promise<string> => {
    const read = ['read', path.join(app, 'Contents/Info'), key]
    return (await dw.run('/usr/bin/defaults', read, { stderr: 'ignore' })).stdout.trim()
  }
  const bundle = await info('CFBundleIdentifier')
  if (!bundle.startsWith('com.jetbrains.')) return undefined
  const name = await info('CFBundleExecutable')
  const launcher = path.join(app, 'Contents/MacOS', name)
  return name !== '' && isProgram(launcher) ? { launcher, bundle } : undefined
}

/**
 * Opens a file at a line in the IDE that runs, and waits for the launcher to hand it over. False when it did not.
 *
 * The caret is at the start of that line once the window's title shows the file.
 */
export async function openInIde(dw: Dw, ide: Ide, file: string, line: number): Promise<boolean> {
  const { status } = await dw.run(
    'open',
    ['-W', '-g', '-n', '-a', ide.launcher, '--args', '--line', String(line), '--column', '0', file],
    { stdout: 'ignore', stderr: 'ignore', limitMs: LAUNCH_MS },
  )
  return status === 0
}

/**
 * Whether a window's title shows the file: its absolute path, its path from the home folder (~/…), or, in a title that
 * shows no path at all, its name.
 *
 * The path or the name has to begin and end there: Rule.php.bak and NotRule.php are other files. A name alone counts only
 * in a title without a path, as another folder may hold a file of that name. Called before any key is sent.
 */
export function titleShows(dw: Dw, title: string, file: string): boolean {
  const home = dw.env['HOME'] ?? ''
  const fromHome = home !== '' && file.startsWith(home) ? [`~${file.slice(home.length)}`] : []
  const names = [file, ...fromHome, ...(title.includes('/') ? [] : [path.basename(file)])]
  return names.some((name) => standsAlone(` ${title} `, name))
}

function standsAlone(title: string, name: string): boolean {
  for (let at = title.indexOf(name); at !== -1; at = title.indexOf(name, at + 1)) {
    if (/[\s[(]/.test(title[at - 1] ?? '') && /[\s\])]/.test(title[at + name.length] ?? '')) return true
  }
  return false
}

/** The folder of the file's project: the nearest one above it that holds .idea; undefined when there is none. */
export function projectOf(file: string): string | undefined {
  for (let folder = path.dirname(file); folder !== '/'; folder = path.dirname(folder)) {
    if (isFolder(path.join(folder, '.idea'))) return folder
  }
  return undefined
}
