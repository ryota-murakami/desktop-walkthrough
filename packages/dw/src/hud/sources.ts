import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'

import { works } from '../os/files.ts'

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

const md5 = (bytes: string | Uint8Array): string => createHash('md5').update(bytes).digest('hex')

/**
 * The digest of what a program is built from: the MD5 of its flags and of the names and contents of the folder's
 * *.swift. The folder's own path does not count. Undefined when a file cannot be read.
 *
 * The bash `dw` makes the same digest with `md5 -r`, so both find one program. Called for the HUD and for the Handout's
 * renderer (issues 178, 192).
 */
export function swiftSourcesDigest(folder: string, flags: readonly string[]): string | undefined {
  let sums = ''
  const read = works(() => {
    // In the order of their bytes, as LC_ALL=C sorts them
    const names = readdirSync(folder).filter((name) => name.endsWith('.swift') && !name.startsWith('.'))
    if (names.length === 0) throw new Error('no sources')
    names.sort((one, other) => Buffer.compare(Buffer.from(one), Buffer.from(other)))
    sums = names.map((name) => `${md5(readFileSync(path.join(folder, name)))} ${name}`).join('\n')
  })
  return read ? md5(`${flags.join(' ')}\n${sums}\n`) : undefined
}
