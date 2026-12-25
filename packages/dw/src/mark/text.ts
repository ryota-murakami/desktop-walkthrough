/** The first and the last line of a range, from 1. */
export interface LineRange {
  from: number
  to: number
}

/** Fewer characters than this in one pasted line match too much. */
const SHORTEST = 8

/** The lines of a file as an editor holds them: line ends made the same, without a byte order mark. */
export function linesOf(text: string): string[] {
  const lines = text
    .replace(/^\uFEFF/, '')
    .replace(/\r\n?/g, '\n')
    .split('\n')
  if (lines.at(-1) === '') lines.pop()
  return lines
}

/** What a pasted text is in a file. */
export type Found = { kind: 'places'; places: LineRange[] } | { kind: 'empty' } | { kind: 'tooShort' }

/**
 * The lines of a file that a pasted text is, one range for each place it is found at (issue 76).
 *
 * Both ends of every line are trimmed, and blank lines at the ends of the paste are dropped. The first pasted line may be
 * the end of a line and the last one the start of one. One pasted line is found in any part of a line. Called by
 * dw code --match, as line numbers counted from a printed copy were off by one.
 */
export function findPasted(file: string, pasted: string): Found {
  const lines = linesOf(file).map((line) => line.trim())
  const paste = linesOf(pasted).map((line) => line.trim())
  while (paste[0] === '') paste.shift()
  while (paste.at(-1) === '') paste.pop()
  const [head] = paste
  const tail = paste.at(-1)
  if (head === undefined || tail === undefined) return { kind: 'empty' }
  const isAt = (at: number): boolean => {
    if (paste.length === 1) return lines[at]!.includes(head)
    return (
      lines[at]!.endsWith(head) &&
      lines[at + paste.length - 1]!.startsWith(tail) &&
      paste.slice(1, -1).every((line, index) => lines[at + 1 + index] === line)
    )
  }
  if (paste.length === 1 && [...head].length < SHORTEST) return { kind: 'tooShort' }
  const places: LineRange[] = []
  for (let at = 0; at + paste.length <= lines.length; at++) {
    if (isAt(at)) places.push({ from: at + 1, to: at + paste.length })
  }
  return { kind: 'places', places }
}

/** `3-5`, or `4` for one line. */
export function rangeText({ from, to }: LineRange): string {
  return from === to ? String(from) : `${from}-${to}`
}
