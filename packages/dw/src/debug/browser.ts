import path from 'node:path'

import type { Dw } from '../dw.ts'
import { fileSize } from '../os/files.ts'
import { objectOf, readObject } from '../os/json.ts'
import { isWindowId, listWindows } from '../windows/list.ts'
import { debugFile, type SessionRecord } from './state.ts'

/** A Chrome with a debugging port, as dw knew it at some moment. A pid is used again, and so is a port. */
export interface DebugBrowser {
  pid: string
  port: string
  /** Its profile folder */
  profile: string
}

/** The flag of a Chrome that names its profile folder. */
const PROFILE_FLAG = '--user-data-dir='
/** Where an IDE keeps the profiles of the Chromes it opens for its debugger, in its folder of caches. */
const IDE_PROFILES = '/JavaScriptDebugger/chrome-profiles/'

/** The browser that a JSON object names; undefined when a part of it is missing. */
export function browserIn(value: unknown): DebugBrowser | undefined {
  const { pid, port, profile } = objectOf(value) ?? {}
  if (typeof pid !== 'number' || typeof port !== 'number' || typeof profile !== 'string') return undefined
  return { pid: String(pid), port: String(port), profile }
}

/** The Debug browser that browser.json records. Whether it still runs is `browserRuns`'s to say. */
export function recordedBrowser(dw: Dw): DebugBrowser | undefined {
  return browserIn(readObject(debugFile(dw, 'browser.json')))
}

/**
 * Whether a browser still is what dw knew: that process listens on that debugging port, and is a Chrome on that profile.
 *
 * Another program can listen on the same port number of another address (a container that publishes it), and lsof lists it
 * too: it is never taken for the browser. Called before a cookie is sent, before a picture, and by dw debug status.
 */
export async function browserRuns(dw: Dw, { pid, port, profile }: DebugBrowser): Promise<boolean> {
  const args = ['-nP', `-iTCP:${port}`, '-sTCP:LISTEN', '-t']
  const { stdout } = await dw.run('lsof', args, { stderr: 'ignore' })
  for (const listener of stdout.split('\n').filter((line) => line !== '')) {
    if (await isOnProfile(dw, listener, profile)) return listener === pid
  }
  return false
}

/** Whether a process is a Chrome on the profile folder. Only that one flag of it is read, and nothing of it is printed. */
async function isOnProfile(dw: Dw, pid: string, profile: string): Promise<boolean> {
  if (profile === '') return false
  const flag = `${PROFILE_FLAG}${profile}`
  // -ww: the flag can stand behind the width of a terminal
  const { stdout } = await dw.run('ps', ['-ww', '-o', 'command=', '-p', pid], { stderr: 'ignore' })
  const command = stdout.replace(/\n+$/, '')
  const at = command.indexOf(flag)
  // The flag ends there: chrome-profile-backup is another folder than chrome-profile
  return at !== -1 && ['', ' '].includes(command.charAt(at + flag.length))
}

/**
 * The Chrome that an IDE opened for a page session: its process, not one of its helpers, on the session's profile, once it
 * has written its debugging port there. Undefined while there is none.
 *
 * The JetBrains products give one address the same folder name, and another product's Chrome may be one the user debugs in.
 * Taken for this session's, it would be sent the session's cookies and closed at its end. So a profile in the caches of
 * another product is passed over. Caches under a folder that is no product's (an IDE whose caches were moved) may be this
 * IDE's: they are taken. packages/debug has the same rule (profileDirs). Called by dw debug attach and for a picture.
 */
export async function chromeOfIde(
  dw: Dw,
  { browserProfile, ide }: SessionRecord,
): Promise<{ pid: string; profile: string } | undefined> {
  const { stdout } = await dw.run('ps', ['-axww', '-o', 'pid=,command='], { stderr: 'ignore' })
  for (const line of stdout.split('\n')) {
    const profile = line.includes(' --type=') ? undefined : profileOf(line, browserProfile)
    if (profile === undefined || !isOfIde(profile, ide)) continue
    if (fileSize(path.join(profile, 'DevToolsActivePort')) === 0) continue
    return { pid: line.trim().split(/\s+/, 1)[0]!, profile }
  }
  return undefined
}

/** The profile folder that a command line names, when its last part is NAME. */
function profileOf(line: string, name: string): string | undefined {
  const at = line.indexOf(PROFILE_FLAG)
  if (at === -1) return undefined
  const folder = line.slice(at + PROFILE_FLAG.length)
  const end = folder.indexOf(`/${name}`)
  if (end === -1) return undefined
  const length = end + 1 + name.length
  // The folder is the last one of the flag: the flag ends there, or another argument follows
  return ['', ' '].includes(folder.charAt(length)) ? folder.slice(0, length) : undefined
}

function isOfIde(profile: string, ide: string): boolean {
  if (ide === '') return true
  const caches = profile.indexOf(IDE_PROFILES)
  // Only an IDE keeps debug profiles in a folder of that name
  if (caches === -1) return false
  // A caches folder that JetBrains named after a product and its version: PhpStorm2026.3, IntelliJIdea2026.3
  const product = path.basename(profile.slice(0, caches)).toLowerCase()
  return !/^[a-z]+[0-9]{4}\.[0-9]+/.test(product) || product.startsWith(ide)
}

/**
 * The window of a process that is meant, undefined when it has none yet: the largest that is on screen.
 *
 * An app also lists windows that are not on screen (one of 500 x 500 points came first in the list, for Chrome and for
 * PhpStorm).
 *
 * @param which - `visible` passes over a hidden window, for one that is moved. For a look, the largest hidden one will do.
 */
export async function windowOfProcess(
  dw: Dw,
  pid: string,
  which: 'any' | 'visible' = 'any',
): Promise<string | undefined> {
  const area = (frame?: { width: number; height: number }): number => (frame ? frame.width * frame.height : 0)
  const windows = ((await listWindows(dw)) ?? [])
    .filter((one) => String(one.pid) === pid && isWindowId(one.id))
    .filter(({ frame }) => frame !== undefined && frame.width > 0 && frame.height > 0)
    .filter(({ visible }) => which === 'any' || visible === true)
    .toSorted((one, other) => area(other.frame) - area(one.frame))
  return (windows.find(({ visible }) => visible !== false) ?? windows[0])?.id
}
