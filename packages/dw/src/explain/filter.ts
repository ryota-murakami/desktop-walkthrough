/** Who reads a page: the user in the HUD's Explainer, or whoever a Handout is given to. */
export type Audience = 'hud' | 'handout'

/** Something wrong with a page's audience markers, or, for a Handout, words that name the HUD. */
export interface PageProblem {
  /** An error stops the page. A warning never does. */
  kind: 'error' | 'warning'
  /** The line of the source, from 1 */
  line: number
  text: string
}

/** What one audience reads of a page. */
export interface FilteredPage {
  text: string
  problems: PageProblem[]
  /** A marker without its partner, or one written another way */
  failed: boolean
}

/**
 * Words a page uses for the HUD itself. They mean nothing to a reader of a Handout: outside a hud-only block they give a
 * warning. Kept by hand beside the labels in hud/*.swift, with the words that real pages used for the surfaces.
 */
export const HUD_WORDS = [
  'HUD',
  'Explainer',
  'Status bar',
  'Mirror',
  'Settings card',
  'Screen border',
  // Their names on the screen until issue 382: the pages of a Record from before still have them
  '解説パネル',
  'このパネル',
  '右のパネル',
  '左のパネル',
  'ステータスバー',
  'カードの',
  'ミラー',
  '緑の枠',
  '青い枠',
  'Claude using Mac',
  'Claude preparing',
  '読んだ ▼',
  '先へ ▼',
  '理解した',
  '完了しました',
  'できない・中断',
  '質問・中断',
  '本のボタン',
]

const OPENS = /^ {0,3}<!-- (hud|handout)-only -->[ \t]*$/
const CLOSES = /^ {0,3}<!-- \/(hud|handout)-only -->[ \t]*$/
/** A marker written another way: no spaces, capitals, "hud only", beside text */
const NEARLY = /<!--[ \t]*\/?[ \t]*(?:hud|handout)[-_ ]?only[ \t]*-->/i
const QUOTES = /^(?: {0,3}>[ ]?)+/
/** The markers of quotes and list items that a line begins with */
const CONTAINERS = /^(?:(?: {0,3}>[ ]?)|(?: {0,3}(?:[-*+]|[0-9][0-9]*[.)])[ \t]+))+/

/** A code block that is open. */
interface Fence {
  /** Its backticks or tildes */
  mark: string
  /** How many quotes it lies in */
  quotes: number
  /** The column of the list item's text it lies in */
  indent: number
}

/**
 * The text of a page that one audience reads: the other's blocks and all marker lines are left out.
 *
 * A block stands between two lines that hold a marker alone, indented less than 4 spaces, outside a code block:
 * `<!-- hud-only -->` … `<!-- /hud-only -->` (not in a Handout), `<!-- handout-only -->` … (only in a Handout).
 *
 * Code blocks are ``` or ~~~, at the left edge, on a list item's line or in a quote, as
 * packages/handout/src/utils/mermaidFenceLines.ts reads them. A code span over several lines is not followed: a marker in
 * one stops the page like a marker written another way. A code block that this misreads is caught when the Handout's page
 * meets a marker as HTML (HANDOUT_MARKER). Called wherever a page is built, checked or read for its links and names.
 *
 * @param options.keepLines - An empty line stands for every line that is left out: line numbers stay the source's, which
 *   the Handout's scan for secrets needs (issue 113).
 */
export function filterMarkdown(
  source: string,
  audience: Audience,
  options: { keepLines?: boolean } = {},
): FilteredPage {
  const lines = source.split('\n')
  const endsWithBreak = lines.at(-1) === ''
  if (endsWithBreak) lines.pop()
  const kept: string[] = []
  const problems: PageProblem[] = []
  let block: { audience: Audience; line: number } | undefined
  let fence: Fence | undefined

  const leaveOut = (): void => {
    if (options.keepLines) kept.push('')
  }
  const put = (line: string): void => {
    if (!block || block.audience === audience) kept.push(line)
    else leaveOut()
  }

  lines.forEach((raw, index) => {
    // A page saved with Windows line ends
    const line = raw.replace(/\r$/, '')
    const number = index + 1
    const error = (text: string): void => void problems.push({ kind: 'error', line: number, text })
    if (fence && hasLeft(fence, line)) fence = undefined
    // Inside a code block only its last line matters: a marker there is an example
    if (fence) {
      if (closes(fence, line)) fence = undefined
      put(line)
      return
    }
    fence = opened(line)
    if (fence) {
      put(line)
      return
    }
    const [, opens] = (OPENS.exec(line) ?? []) as [string?, Audience?]
    if (opens) {
      if (block)
        error(`<!-- ${opens}-only --> inside the <!-- ${block.audience}-only --> block of line ${block.line}`)
      else block = { audience: opens, line: number }
      leaveOut()
      return
    }
    const [, closed] = (CLOSES.exec(line) ?? []) as [string?, Audience?]
    if (closed) {
      if (block?.audience === closed) block = undefined
      else if (!block) error(`<!-- /${closed}-only --> closes no open block`)
      else
        error(
          `<!-- /${closed}-only --> closes the <!-- ${block.audience}-only --> block of line ${block.line}`,
        )
      leaveOut()
      return
    }
    // It would read as text and show its block to both. In a code span or an indented code block it is an example
    if (!/^(?: {4}|\t)/.test(line) && NEARLY.test(withoutCodeSpans(line))) {
      error(
        'an audience marker is written <!-- hud-only --> … <!-- /hud-only --> (or handout-only), each on a line of its own',
      )
      leaveOut()
      return
    }
    if (audience === 'handout' && block?.audience !== 'hud') {
      for (const word of HUD_WORDS) {
        if (line.includes(word)) problems.push({ kind: 'warning', line: number, text: word })
      }
    }
    put(line)
  })
  if (block) {
    problems.push({
      kind: 'error',
      line: block.line,
      text: `<!-- ${block.audience}-only --> is never closed`,
    })
  }
  const text = kept.map((line) => `${line}\n`).join('')
  return {
    // A source that ends without a line break keeps having none. The lines that stand for others stay
    text: endsWithBreak ? text : text.replace(options.keepLines ? /\n$/ : /\n+$/, ''),
    problems,
    failed: problems.some(({ kind }) => kind === 'error'),
  }
}

/** The first level-1 heading that an audience reads, '' when there is none or the markers do not pair. */
export function firstHeading(source: string, audience: Audience): string {
  const { text } = filterMarkdown(source, audience)
  // By its line breaks alone: a U+2028 or a lone carriage return stands inside a line
  const heading = text.split('\n').find((line) => /^# +/.test(line)) ?? ''
  return heading.replace(/^# +/, '').replace(/\r$/, '')
}

/**
 * One line for each marker error: `dw: <where>:<line>: …`. Warnings are not said here.
 *
 * @param where - The file or the page the agent has to correct.
 */
export function problemLines(where: string, problems: readonly PageProblem[]): string {
  return problems
    .filter(({ kind }) => kind === 'error')
    .map(({ line, text }) => `dw: ${where}:${line}: ${text}\n`)
    .join('')
}

/** A code block ends where its container does: at a line with fewer quote markers, or one left of the list item's text. */
function hasLeft(fence: Fence, line: string): boolean {
  if (fence.quotes > 0) return quoteDepth(line) < fence.quotes
  return fence.indent > 0 && !/^[ \t]*$/.test(line) && columns(/^[ \t]*/.exec(line)![0]) < fence.indent
}

function closes(fence: Fence, line: string): boolean {
  let inner = line
  for (let quote = 0; quote < fence.quotes; quote++) inner = inner.replace(/^ {0,3}>[ ]?/, '')
  const [, lead, mark] = /^([ \t]*)(`{3,}|~{3,})[ \t]*$/.exec(inner) ?? []
  if (lead === undefined || mark === undefined) return false
  return columns(lead) <= fence.indent + 3 && mark[0] === fence.mark[0] && mark.length >= fence.mark.length
}

/** The code block that a line opens. "```x```" is code inside a line of text: it would hide every marker after it. */
function opened(line: string): Fence | undefined {
  const prefix = CONTAINERS.exec(line)?.[0] ?? ''
  // [^]: a U+2028, a U+2029 or a lone carriage return stands inside a line, and `.` takes none of them
  const [, mark, info = ''] = /^ {0,3}(`{3,}|~{3,})([^]*)$/.exec(line.slice(prefix.length)) ?? []
  if (mark === undefined || (mark.startsWith('`') && info.includes('`'))) return undefined
  const quotes = [...prefix].filter((one) => one === '>').length
  return { mark, quotes, indent: columns(quotes > 0 ? prefix.replace(QUOTES, '') : prefix) }
}

function quoteDepth(line: string): number {
  return [...(QUOTES.exec(line)?.[0] ?? '')].filter((one) => one === '>').length
}

/** The columns a text takes: a tab reaches the next multiple of 4, anything else one (CommonMark). */
function columns(text: string): number {
  let width = 0
  for (const one of text) width += one === '\t' ? 4 - (width % 4) : 1
  return width
}

/**
 * A line without its code spans. A run of N backticks opens one, and the next run of exactly N closes it; a run without
 * such a partner is backticks shown as they are.
 */
export function withoutCodeSpans(line: string): string {
  let out = ''
  let rest = line
  while (true) {
    const run = /`+/.exec(rest)
    if (!run) return out + rest
    out += rest.slice(0, run.index)
    const after = rest.slice(run.index + run[0].length)
    const partner = [...after.matchAll(/`+/g)].find(([one]) => one.length === run[0].length)
    if (partner) rest = after.slice(partner.index + partner[0].length)
    else {
      out += run[0]
      rest = after
    }
  }
}
