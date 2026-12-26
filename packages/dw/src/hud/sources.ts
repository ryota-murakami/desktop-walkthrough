import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'

import { isFile, works } from '../os/files.ts'

// No npm package here: scripts/hud-library reads this file as it is, on Macs without node_modules

/** swiftc's flags for the HUD. They count in its digest, so a `dw` with another target or flag builds it again. */
export const HUD_SWIFTC_FLAGS = [
  '-O',
  '-wmo',
  '-num-threads',
  '4',
  '-target',
  'arm64-apple-macos26.0',
  '-swift-version',
  '5',
] as const

/** The name of the file in hud/ that says why the HUD wants the microphone (issue 323). */
const INFO = 'Info.plist'

/**
 * swiftc's flags that put a folder's Info.plist into the program itself, as the HUD is no .app; none for a folder without one.
 *
 * macOS reads the text of its question about the microphone there. Called by dw's build and by that of the checks. The
 * path is no part of the digest: `swiftSourcesDigest` counts the file.
 */
export function infoFlags(folder: string): string[] {
  const info = path.join(folder, INFO)
  if (!isFile(info)) return []
  return ['-sectcreate', '__TEXT', '__info_plist', info].flatMap((word) => ['-Xlinker', word])
}

const md5 = (bytes: string | Uint8Array): string => createHash('md5').update(bytes).digest('hex')

/**
 * The digest of what a program is built from: the MD5 of its flags and of the names and contents of the folder's
 * *.swift and its Info.plist. The folder's own path does not count. Undefined when a file cannot be read.
 *
 * Called for the HUD and for the Handout's renderer (issues 178, 192).
 */
export function swiftSourcesDigest(folder: string, flags: readonly string[]): string | undefined {
  let sums = ''
  const read = works(() => {
    // In the order of their bytes, as LC_ALL=C sorts them
    const all = readdirSync(folder).filter((name) => !name.startsWith('.'))
    if (!all.some((name) => name.endsWith('.swift'))) throw new Error('no sources')
    const names = all.filter((name) => name.endsWith('.swift') || name === INFO)
    names.sort((one, other) => Buffer.compare(Buffer.from(one), Buffer.from(other)))
    sums = names.map((name) => `${md5(readFileSync(path.join(folder, name)))} ${name}`).join('\n')
  })
  return read ? md5(`${flags.join(' ')}\n${sums}\n`) : undefined
}
