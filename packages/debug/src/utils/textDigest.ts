import crypto from 'node:crypto'

/**
 * The SHA-256 of a text, as hex: `dw debug attach` keeps it of the run configuration file it had the
 * IDE write, and `dw debug end` deletes that file only while its text still has this digest.
 *
 * @param text - The file's text.
 * @returns 64 hex digits.
 * @example
 * textDigest('') // => 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'
 */
export function textDigest(text: string): string {
  return crypto.createHash('sha256').update(text, 'utf8').digest('hex')
}
