import fs from 'node:fs'

/**
 * Reads a file's text for a caller that only describes the file: one that is gone or cannot be read
 * is `null`, not a failure. `startBrowserDebug` asks it of the run configuration file a failed start left.
 *
 * @param file - The file's path.
 * @returns The text, or `null` when the file is not there or cannot be read.
 * @example
 * readTextOrNull('/no/such/file') // => null
 */
export function readTextOrNull(file: string): string | null {
  try {
    return fs.readFileSync(file, 'utf8')
  } catch {
    return null
  }
}
