/**
 * The title of a page that has no heading the HUD shows and got none with --title: its number.
 *
 * Called by dw explain, and by what gives the pages of a Record their titles back.
 */
export const numberedTitle = (number: number): string => `ページ ${number}`

/**
 * Whether a title is the one `dw` gave the page itself. Records from before issue 382 hold it as `解説 3`, and their files as
 * `03-解説-3.md`.
 *
 * @example
 * isNumberedTitle('ページ 3', 3) // => true
 * isNumberedTitle('解説 3', 3)   // => true
 * isNumberedTitle('合計', 3)     // => false
 */
export const isNumberedTitle = (title: string, number: number): boolean =>
  title === numberedTitle(number) || title === `解説 ${number}`
