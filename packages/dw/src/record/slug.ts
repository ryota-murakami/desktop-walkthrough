/** The bytes a title may take in a file name: macOS allows 255, and a number and `.md` stand around it. */
const LONGEST = 200

/**
 * A title as a part of a file name: no backtick, slash, colon or control character, one `-` for blanks in a row, 200
 * bytes at most, cut between two characters.
 *
 * Called where a page or a Note is kept in the Record.
 */
export function titleSlug(title: string): string {
  const slug = title
    .replaceAll('`', '')
    .replace(/[/:\t]/g, '-')
    .replace(/[\p{Cc}]/gu, '')
    .replace(/[ -]+/g, '-')
  let bytes = 0
  let cut = ''
  for (const one of slug) {
    bytes += Buffer.byteLength(one)
    if (bytes > LONGEST) break
    cut += one
  }
  return cut
}
