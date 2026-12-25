/** The values a page takes at most (VALUE_PAGE_LIMIT of explainer/page.html). */
const MOST_VALUES = 500

/** Bytes and line ends that the page's JavaScript reads in another way than this check does. */
const READ_ANOTHER_WAY = /[\0\r\u{85}\u{2028}\u{2029}\u{feff}\u{fffd}]/u

/** Languages whose block is drawn as something else than code. */
const DRAWN = /^(?:mermaid|record|diff-page)$/

const BLOB_URL = /^https:\/\/github\.com\/[^/\s#?]+\/[^/\s#?]+\/blob\/[^/\s#?]+\/[^\s#?]+$/i

/** What stands before a values block. */
type Before =
  /** A code block of so many rows */
  | { kind: 'code'; rows: number }
  /** No code block: a values block that names no link is wrong here */
  | { kind: 'none' }
  /** Something this check does not judge */
  | { kind: 'unknown' }

/** A fenced block with the last line before it. */
interface Block {
  /** Its backticks */
  mark: string
  language: string
  lines: string[]
}

/**
 * The faults of the ```values blocks of a page, in the words and the order in which explainer/page.html reports them.
 *
 * Why it exists: a page prepared for 次へ came up wrong in four of twelve cases, and the user waited half a minute more for
 * the right one (issue 80). Called before the reading card opens; not again at 次へ, where a page with a problem is better
 * than none.
 *
 * The rules are the page's own (parseValues and drawValues): fixtures/values-blocks/pages.json holds both to them. Only
 * fences of backticks at column 0 are read, each with the last line before it: such a fence ends every list, quote and
 * paragraph above it. The reading ends at the first line that could take such a fence in: any other fence, a tag, a link
 * definition. So a right page is never refused, and what is not read here the page still reports at 次へ.
 *
 * @param page - What the HUD reads of it (`filterMarkdown`).
 */
export function valuesProblems(page: string): string[] {
  // Most pages have none
  if (!page.includes('values') || READ_ANOTHER_WAY.test(page)) return []
  const problems: string[] = []
  const room = { left: MOST_VALUES, isSaid: false }
  let before: Before = { kind: 'none' }
  let block: Block | undefined
  for (const line of [...page.replace(/\n+$/, '').split('\n'), undefined]) {
    if (block) {
      if (line !== undefined && !closes(block, line)) {
        block.lines.push(line)
        continue
      }
      if (block.language === 'values') problems.push(...blockProblems(block.lines, before, room))
      else before = asBefore(block)
      block = undefined
      continue
    }
    if (line === undefined) break
    if (!/[^ \t]/.test(line)) continue
    const [, mark, info = ''] = /^(`{3,})([^`]*)$/.exec(line) ?? []
    if (mark !== undefined) {
      block = { mark, language: /^\s*(\S*)/.exec(info)?.[1] ?? '', lines: [] }
      continue
    }
    if (mayTakeFencesIn(line)) break
    // Words, a heading, or a line of a list, a quote or a table: an element of the page that is no code block
    before = /^\S/.test(line) ? { kind: 'none' } : { kind: 'unknown' }
  }
  return problems
}

/** Another fence, a tag outside of a code span or a link definition: what stands at column 0 below may be a part of it. */
function mayTakeFencesIn(line: string): boolean {
  if (/`{3}|~{3}|\\`|^\s*\[(?:[^\]]*$|.*\]:)/.test(line)) return true
  return /<[A-Za-z!?/]/.test(line.replace(/`[^`]*`/g, ''))
}

function closes(block: Block, line: string): boolean {
  const [, mark] = /^ {0,3}(`{3,}) *$/.exec(line) ?? []
  return mark !== undefined && mark.length >= block.mark.length
}

function asBefore({ language, lines }: Block): Before {
  if (DRAWN.test(language)) return { kind: 'unknown' }
  const code = lines.join('\n')
  // The page leaves one line end off at the end of a code block, so a blank last line is no row
  return { kind: 'code', rows: code === '' ? 0 : code.replace(/\n$/, '').split('\n').length }
}

/** The faults of one values block. ROOM: how many values the page still takes, and whether it said that there are more. */
function blockProblems(
  lines: readonly string[],
  before: Before,
  room: { left: number; isSaid: boolean },
): string[] {
  const problems: string[] = []
  const rows: number[] = []
  let target: string | undefined
  let hasSource = false
  let isWrong = false
  let isFirst = true
  for (const [at, raw] of lines.entries()) {
    const entry = raw.trim()
    if (entry === '') continue
    const [, link] = (isFirst && /^@\s+(.+)$/.exec(entry)) || []
    isFirst = false
    const [, row] = /^([0-9]+):[ \t]+./.exec(entry) ?? []
    if (link !== undefined) {
      target = link.replace(/[?#].*$/, '')
      isWrong = !BLOB_URL.test(target)
      if (isWrong) problems.push(`values: "@ ${target}" is not a GitHub blob URL`)
    } else if (/^source:\s*(?:run|test|example)$/.test(entry)) hasSource = true
    // The largest row number JavaScript counts exactly
    else if (row === undefined || Number(row) > Number.MAX_SAFE_INTEGER)
      problems.push(`values: line ${at + 1} is not "<row>: <text>"`)
    else if (Number(row) === 0) problems.push('values: row 0 is not a row (rows count from 1)')
    else rows.push(Number(row))
  }
  if (rows.length > 0 && !hasSource) problems.push('values: no source line (source: run | test | example)')
  if (target === undefined && before.kind === 'none') problems.push('values: no code block before it')
  // The page counts no values of a block it drops; whether it drops one that is not judged is not known here
  if (isWrong || (target === undefined && before.kind !== 'code')) return problems
  if (rows.length > room.left && !room.isSaid) {
    problems.push(`values: more than ${MOST_VALUES} entries`)
    room.isSaid = true
  }
  const taken = rows.slice(0, room.left)
  room.left -= taken.length
  if (target === undefined && before.kind === 'code') {
    for (const row of taken) {
      if (row > before.rows) problems.push(`values: row ${row} is past the block's ${before.rows} rows`)
    }
  }
  return problems
}
