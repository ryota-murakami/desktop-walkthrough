import { createHash } from 'node:crypto'
import {
  copyFileSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import path from 'node:path'

import type { Dw } from '../dw.ts'
import { firstLine, isFile, isFolder, isProgram, reasonOf, remove, works } from '../os/files.ts'

/**
 * The program to start the HUD with: the one in StatusHUD.app beside the built program, made first when it is not there or
 * is of another program, Info.plist or icon.
 *
 * Why: macOS gives a notification with buttons, an icon and the details of the About window to an app alone. The app holds
 * a copy, so every caller of a windowless mode goes on with the built program. Called by a launch, under build.lock.
 *
 * @param program - The built program, `<state>/bin/<12 characters>/StatusHUD`.
 * @returns
 * - the program inside the app
 * - `program` itself for a folder of sources without an Info.plist, or when the app could not be made, which is said
 * @example
 * await hudAppProgram(dw, '/state/bin/0123456789ab/StatusHUD')
 * // => '/state/bin/0123456789ab/StatusHUD.app/Contents/MacOS/StatusHUD'
 */
export async function hudAppProgram(dw: Dw, program: string): Promise<string> {
  const sources = path.join(dw.paths.plugin, 'hud')
  const info = path.join(sources, 'Info.plist')
  if (!isFile(info)) return program
  const app = `${program}.app`
  const inApp = path.join(app, 'Contents/MacOS/StatusHUD')
  // Made under another name and renamed into place: an app that a cut-off build left would have no signature
  const part = `${program}.part.${process.pid}`
  // Also when the user ends the call while codesign runs
  const forget = dw.onExit(() => removeFolder(part))
  try {
    const contents: [from: string, to: string][] = [
      [program, 'MacOS/StatusHUD'],
      [info, 'Info.plist'],
      ...resources(path.join(sources, 'Resources')),
    ]
    const digest = contentsDigest(contents)
    if (isProgram(inApp) && firstLine(`${app}.sources`) === digest) return inApp
    removeFolder(part)
    for (const [from, to] of contents) {
      const file = path.join(part, 'StatusHUD.app/Contents', to)
      mkdirSync(path.dirname(file), { recursive: true })
      copyFileSync(from, file)
    }
    // Signed for this Mac alone: macOS starts no changed program on Apple silicon without a signature that fits
    const signed = await dw.run(
      dw.tools.CODESIGN_BIN,
      ['--force', '--sign', '-', path.join(part, 'StatusHUD.app')],
      { stderr: 'pipe', stdout: 'ignore' },
    )
    if (signed.status !== 0) throw new Error(signed.stderr.trim() || `codesign ended with ${signed.status}`)
    // Its digest goes first: no launch finds one beside an app it does not describe
    remove(`${app}.sources`)
    removeFolder(app)
    renameSync(path.join(part, 'StatusHUD.app'), app)
    writeFileSync(`${app}.sources`, `${digest}\n`)
    return inApp
  } catch (error) {
    dw.err(
      `dw: ${app} could not be made (${reasonOf(error)}): the HUD runs without its icon and buttons on notifications\n`,
    )
    return program
  } finally {
    works(() => removeFolder(part))
    forget()
  }
}

/** Lets the next launch make the app of a program anew. Called when a HUD did not start in it. */
export function forgetHudApp(program: string): void {
  works(() => remove(`${program}.app.sources`))
}

const removeFolder = (folder: string): void => rmSync(folder, { recursive: true, force: true })

/** The files of hud/Resources and their places in the app: the icon, as `actool` made it from hud/AppIcon.icon. */
function resources(folder: string): [from: string, to: string][] {
  if (!isFolder(folder)) return []
  const names = readdirSync(folder).filter((name) => !name.startsWith('.'))
  return names.toSorted().map((name) => [path.join(folder, name), `Resources/${name}`])
}

/** The digest of everything that goes into the app, by the bytes: two plugins with one HUD can have two icons. */
function contentsDigest(contents: readonly [from: string, to: string][]): string {
  const digest = createHash('md5')
  for (const [from, to] of contents) digest.update(`${to}\n`).update(readFileSync(from))
  return digest.digest('hex')
}
