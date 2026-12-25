/** The most bytes a title gives to a file name. APFS takes 255 characters, most other disks 255 bytes. */
const SLUG_BYTES = 200

/**
 * The part of a file name that comes from a title: no path separators, backticks or control characters, blanks as
 * hyphens, never two in a row, and 200 bytes at most, cut at a character's end.
 *
 * Why the cut: a page with a name past the disk's limit can never be written, so it would be missing from the Record and
 * from every Handout for good. The whole title stays in sections.tsv and in the page's heading. Called by the save of a
 * page and by dw note.
 */
export function titleSlug(title: string): string {
  const slug = title
    .replaceAll('`', '')
    .replace(/[/:\t]/g, '-')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001F\u007F]/g, '')
    .replace(/[ -]+/g, '-')
  let bytes = 0
  let cut = ''
  for (const character of slug) {
    bytes += Buffer.byteLength(character)
    if (bytes > SLUG_BYTES) break
    cut += character
  }
  return cut
}
