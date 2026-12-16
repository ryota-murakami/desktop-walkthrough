/**
 * The Markdown of one Pause: the Explainer page (what the line means, the code around it with its
 * run-time values, a picture of the browser) and the Note (the meaning and the values).
 *
 * `dw debug show` builds both from one {@link PauseSnapshot}; `scripts/dw` then shows them with
 * `dw explain` and `dw note`. Nothing here talks to an IDE.
 */
import path from 'node:path'

import { maskSecrets } from '../../../hooks/secrets'
import { EXCERPT_CONTEXT_LINES, PICTURE_WIDTH_PX, SECRET_MASK } from './constants'
import { escapeHtml } from './utils/escapeHtml'
import { inlineCode } from './utils/inlineCode'

/** What `dw debug show` read at a Pause, with the values already chosen and cut. */
export type PauseSnapshot = {
  /** The Pause's number across all sessions, from 1. */
  n: number
  /** The session's name (`fe`, `be`). */
  session: string
  /** The paused file, absolute. */
  file: string
  /** The paused file as it is printed: relative to the session's project where it lies inside it. */
  shownFile: string
  /** The paused line, counted from 1. */
  line: number
  /** The label of frame 0. */
  label: string
  /** One `name = value` line per chosen value, as the HUD shows it: nothing replaced. */
  valueLines: string[]
  /** The same lines as a Handout shows them (secret-named and secret-shaped values as `•••`), in the same order. */
  handoutValueLines: string[]
}

/**
 * The run of steps a Pause is one step of, as `scripts/dw` keeps it (`explain/steps/run.json`): the steps
 * explained so far in running order, and the names of the steps the agent planned.
 */
export type PauseSteps = {
  /** The number of the step this Pause is. */
  current: number
  /** The steps explained so far, this Pause's among them. */
  steps: { n: number; name: string; place: string | null }[]
  /** Every step's name in order, when the agent named them up front (`dw note --planned`); else empty. */
  planned: string[]
}

/** The code fence language of each file extension the Explainer highlights. */
const LANGUAGES = new Set(['ts', 'tsx', 'js', 'jsx', 'mjs', 'php', 'vue', 'py', 'rb', 'go', 'java', 'kt'])

/** The first and the last line of a private key written in a source file. */
const PRIVATE_KEY_BEGIN = /-----BEGIN [A-Z ]*PRIVATE KEY-----/
const PRIVATE_KEY_END = /-----END [A-Z ]*PRIVATE KEY-----/

/**
 * Cuts the lines around a paused line out of its file; {@link pageMarkdown} shows them as the page's code.
 *
 * @param source - The whole file's text.
 * @param line - The paused line, counted from 1.
 * @returns
 * - `code`: the paused line with up to 6 lines before and 6 after
 * - `row`: where the paused line is in `code`, counted from 1 (the row a `values` fence names)
 * - `null` when the file has no such line
 * @example
 * excerpt('a\nb\nc\n', 2) // => { code: 'a\nb\nc', row: 2 }
 * excerpt('a\nb\nc\n', 9) // => null
 */
export function excerpt(source: string, line: number): { code: string; row: number } | null {
  return excerptOf(source, line, (lines) => lines)
}

/**
 * The lines around the paused line as a Handout shows them: {@link excerpt} with every credential
 * written in the source masked (issue 113: the one reader a mask is for).
 *
 * Why it is made at the Pause: a private key is masked line by line from where it begins in the file,
 * so one whose first line lies above the excerpt does not show its body. Only the whole file tells that.
 * Called by {@link pageMarkdown}.
 *
 * @param source - The whole file's text.
 * @param line - The paused line, counted from 1.
 * @returns As {@link excerpt}, the same rows, each line masked.
 * @example
 * handoutExcerpt('const key = "ghp_…"\nrun(key)\n', 2) // => { code: 'const key = "ghp_•••"\nrun(key)', row: 2 }
 */
export function handoutExcerpt(source: string, line: number): { code: string; row: number } | null {
  return excerptOf(source, line, maskedLines)
}

/** {@link excerpt} over the file's lines as `shownLines` gives them (as they are, or masked). */
function excerptOf(
  source: string,
  line: number,
  shownLines: (lines: string[]) => string[],
): { code: string; row: number } | null {
  const lines = source.split(/\r?\n/)
  // The text after a file's last line break is no line
  if (lines.at(-1) === '') lines.pop()
  if (!Number.isInteger(line) || line < 1 || line > lines.length) return null
  const firstLine = Math.max(1, line - EXCERPT_CONTEXT_LINES)
  const lastLine = Math.min(lines.length, line + EXCERPT_CONTEXT_LINES)
  return {
    code: shownLines(lines)
      .slice(firstLine - 1, lastLine)
      .join('\n'),
    row: line - firstLine + 1,
  }
}

/** A file's lines with every credential masked, read with the whole file in view. */
function maskedLines(lines: string[]): string[] {
  // A private key is masked line by line from where it begins in the file, so one whose first line lies
  // above an excerpt does not show its body
  let isInPrivateKey = false
  return lines.map((text, index) => {
    if (PRIVATE_KEY_BEGIN.test(text)) isInPrivateKey = true
    let masked = isInPrivateKey ? SECRET_MASK : maskSecrets(text)
    if (PRIVATE_KEY_END.test(text)) isInPrivateKey = false
    // A key on the line above and its value here (`"token":` then `"…"`): read together, as the
    // masker would see them on one line
    const above = lines[index - 1]
    // The line goes in as it is masked by now: what the masker hid in it alone stays hidden, and a
    // second credential on the line does not keep the one below its key from being found
    if (!isInPrivateKey && above !== undefined) {
      const together = maskSecrets(`${above}\n${masked}`).split('\n')
      if (together.length === 2 && together[1] !== undefined) masked = together[1]
    }
    return masked
  })
}

/**
 * Builds the Explainer page of a Pause.
 *
 * @param page.meaning - The content of the `--meaning` file.
 * @param page.title - The Pause's title, used in the picture's `alt`.
 * @param page.snapshot - What was read at the Pause.
 * @param page.source - The paused file's text, or `null` when the local file could not be read.
 * @param page.picture - The picture's file name under `images/`, or `null` when there is none.
 * @param page.steps - The run this Pause is a step of, or `null`/absent when it is none (`--no-step`).
 * @returns The page for its two readers ({@link forTwoReaders}): the user at the HUD gets every block as it is, a
 *   Handout gets it with the values, the code, the meaning and the step names masked. The blocks, in order:
 * - With steps: first the count and the list of steps ({@link stepsBlock})
 * - The meaning
 * - The paused position
 * - The code around the line with a `values` fence on the line's row (no fence without values); without
 *   the file, or with a line it does not have: the values as a list
 * - The picture (never masked)
 * @example
 * pageMarkdown({ meaning: 'カートを送る。', title: '1/3 送信', snapshot, source: fileText, picture: 'pause-20261209-231500-1.png' })
 */
export function pageMarkdown(page: {
  meaning: string
  title: string
  snapshot: PauseSnapshot
  source: string | null
  picture: string | null
  steps?: PauseSteps | null
}): string {
  const { snapshot } = page
  const steps = page.steps ?? null
  const picture =
    page.picture === null
      ? ''
      : `<img src="../images/${escapeHtml(page.picture)}" alt="${escapeHtml(page.title)} のときのブラウザ" width="${PICTURE_WIDTH_PX}">`
  const whole = (blocks: string[]) => blocks.filter((block) => block !== '').join('\n\n')
  const forHud = whole([
    steps === null ? '' : stepsBlock(steps),
    page.meaning.trim(),
    positionLine(snapshot, (text) => text),
    codeWithValues(
      snapshot,
      snapshot.valueLines,
      page.source === null ? null : excerpt(page.source, snapshot.line),
    ),
    picture,
  ])
  const forHandout = whole([
    steps === null ? '' : stepsBlock(steps, 'handout'),
    // The meaning is written at the Pause, with the run-time values in view: one quoted in it is masked
    // like the values themselves
    maskSecrets(page.meaning).trim(),
    positionLine(snapshot, maskSecrets),
    codeWithValues(
      snapshot,
      snapshot.handoutValueLines,
      page.source === null ? null : handoutExcerpt(page.source, snapshot.line),
    ),
    picture,
  ])
  return `${forTwoReaders([forHud, forHandout], AUDIENCE_MARKER_LINE.test(page.meaning))}\n`
}

/**
 * A page for its two readers: the user at the HUD, and whoever gets the Handout.
 *
 * Why it exists: the user sees everything as it is, and a value is masked only for a Handout (issue 113).
 * A page is one file for both, so a page that reads differently for the two is written twice, between
 * the audience markers `dw explain` and `dw handout` already read.
 *
 * Why the whole page and not the block that differs: the meaning is free Markdown. A code fence left open
 * in it would take every marker after it for code, and both forms would reach both readers. With the first
 * marker above all free text, such a fence swallows the closing marker instead, and `dw` refuses the page
 * (a block that is never closed). Called by {@link pageMarkdown}.
 *
 * @param forms - The page as the HUD shows it, and as a Handout shows it.
 * @param holdsMarkers - True when the page's own text holds an audience marker line: a block inside a block
 *   is one `dw` refuses to show.
 * @returns
 * - The page once when both forms are equal: a page with nothing to mask is what it was before
 * - Else the HUD's form in a `hud-only` block followed by the Handout's form in a `handout-only` block, each
 *   marker on a line of its own with an empty line before and after
 * - With `holdsMarkers` and forms that differ: the Handout's form once, the one both readers may see
 * @example
 * forTwoReaders(['count = 3', 'count = 3'], false) // => 'count = 3'
 * forTwoReaders(['key = abc', 'key = •••'], false)
 * // => '<!-- hud-only -->\n\nkey = abc\n\n<!-- /hud-only -->\n\n<!-- handout-only -->\n\nkey = •••\n\n<!-- /handout-only -->'
 */
export function forTwoReaders([hud, handout]: [hud: string, handout: string], holdsMarkers: boolean): string {
  if (hud === handout) return hud
  if (holdsMarkers) return handout
  return [
    '<!-- hud-only -->',
    hud,
    '<!-- /hud-only -->',
    '<!-- handout-only -->',
    handout,
    '<!-- /handout-only -->',
  ].join('\n\n')
}

/**
 * The line that opens a code fence the text never closes, or `null` when every fence is closed.
 *
 * Why it exists: a meaning that ends inside a fence takes the rest of its page for code. `dw debug show`
 * says so before it writes the page, where the agent can fix the file ({@link forTwoReaders} keeps such a
 * page from reaching a Handout in any case). It reads fences at the left edge only (up to 3 spaces): one
 * inside a list item or a quote is left to `dw`'s own filter.
 *
 * @param markdown - The meaning.
 * @returns The 1-based line of the opening fence, or `null`.
 * @example
 * openFenceLine('a\n```ts\nconst a = 1\n') // => 2
 * openFenceLine('a\n```ts\nconst a = 1\n```\n') // => null
 */
export function openFenceLine(markdown: string): number | null {
  let open: { character: string; length: number; line: number } | null = null
  markdown.split(/\r?\n/).forEach((text, index) => {
    const fence = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(text)
    if (fence === null) return
    const run = fence[1] ?? ''
    const rest = fence[2] ?? ''
    const character = run.charAt(0)
    if (open === null) {
      // A backtick fence has no backtick after it on its line (that is code inside the text)
      if (character === '`' && rest.includes('`')) return
      open = { character, length: run.length, line: index + 1 }
    } else if (character === open.character && run.length >= open.length && rest.trim() === '') {
      open = null
    }
  })
  return open === null ? null : (open as { line: number }).line
}

/** A line that `dw` reads as an audience marker (scripts/dw, `explain_filter`), opening or closing. */
const AUDIENCE_MARKER_LINE = /^ {0,3}<!-- \/?(?:hud|handout)-only -->[ \t]*$/m

/** The paused position as one line: the file and line, the frame's label, the session. */
function positionLine(snapshot: PauseSnapshot, shown: (text: string) => string): string {
  // The frame's label is code too: as plain text, PHP's `__invoke` or `{closure}` would be read as Markdown
  return `**止まった位置** ${inlineCode(shown(`${snapshot.shownFile}:${snapshot.line}`))}（${snapshot.label === '' ? '' : `${inlineCode(shown(snapshot.label))}・`}${escapeHtml(snapshot.session)}）`
}

/**
 * The code around the paused line with its values on the line's row, as one block (a `values` fence
 * belongs to the code right above it).
 *
 * @param snapshot - The Pause.
 * @param valueLines - One `name = value` line per value, in the form of the reader.
 * @param around - The lines around the paused line in the form of the reader, or `null` without the file.
 * @returns The code fence and the `values` fence; the code alone without values; the values as a list
 *   without the code; `''` with neither.
 */
function codeWithValues(
  snapshot: PauseSnapshot,
  valueLines: string[],
  around: { code: string; row: number } | null,
): string {
  // No code to hang the values on: they follow the position as a list
  if (around === null) return valueLines.length > 0 ? valueList(valueLines) : ''
  const fence = fenceFor(around.code)
  const blocks = [`${fence}${languageOf(snapshot.file)}\n${around.code}\n${fence}`]
  if (valueLines.length > 0) {
    blocks.push(
      [
        '```values',
        'source: run',
        ...valueLines.map((valueLine) => `${around.row}: ${valueLine}`),
        '```',
      ].join('\n'),
    )
  }
  return blocks.join('\n\n')
}

/**
 * Builds the Note of a Pause: the meaning, then the values.
 *
 * @param note.meaning - The content of the `--meaning` file.
 * @param note.valueLines - One `name = value` line per chosen value.
 * @returns The meaning as it is, then `**値**` and the values as a list of inline code; the meaning alone
 *   when there are none. A Note is never in a Handout, so nothing is masked.
 * @example
 * noteMarkdown({ meaning: 'カートを送る。', valueLines: ['count = 3'] })
 * // => 'カートを送る。\n\n**値**\n\n- `count = 3`\n'
 */
export function noteMarkdown(note: { meaning: string; valueLines: string[] }): string {
  const blocks = [note.meaning.trim()]
  if (note.valueLines.length > 0) blocks.push('**値**', valueList(note.valueLines))
  return `${blocks.filter((block) => block !== '').join('\n\n')}\n`
}

/**
 * The steps of a run as the first block of a Pause's page: where this Pause is among what was explained.
 *
 * Why it exists: at the fifth Pause of a chapter the reader could not tell where the explanation was
 * (issue 81). The Note draws the same run as its Stepper; `scripts/dw` hands both the same run.
 * Called by {@link pageMarkdown}.
 *
 * @param run - The run with this Pause's step in it.
 * @param reader - `hud` (the default): names and places as they are. `handout`: each masked, and the plan's
 *   names masked as one text, so a key on one line of the plan and its value on the next are read together.
 * @returns `**ステップ 2/5**` (the total only for a planned run that still fits its plan), then an HTML
 *   ordered list: each explained step's name and place, the current one bold with `（現在）`, each
 *   planned step that is to come with `（これから）`. Names and places are escaped.
 * @example
 * stepsBlock({ current: 2, steps: [{ n: 1, name: '送信', place: 'Cart.tsx:42' }, { n: 2, name: '検証', place: null }], planned: [] })
 * // => '**ステップ 2**\n\n<ol>\n<li>送信 <code>Cart.tsx:42</code></li>\n<li><strong>検証</strong>（現在）</li>\n</ol>'
 */
export function stepsBlock(run: PauseSteps, reader: 'hud' | 'handout' = 'hud'): string {
  const done = run.steps.length
  const fitsPlan = run.planned.length > 0 && run.planned.length >= done
  // One line each: a blank line inside the list would end its HTML block, and what follows it would be read
  // as Markdown (a name `alpha\n\n**beta**` showed a bold "beta")
  const oneLine = (text: string) => text.replace(/\s*[\r\n]+\s*/g, ' ')
  const shown = (text: string) => escapeHtml(oneLine(reader === 'handout' ? maskSecrets(text) : text))
  const planned = reader === 'handout' ? maskedTogether(run.planned.map(oneLine)) : run.planned
  const items = run.steps.map((step) => {
    const name = shown(step.name)
    const place = step.place === null ? '' : ` <code>${shown(step.place)}</code>`
    return step.n === run.current
      ? `<li><strong>${name}</strong>${place}（現在）</li>`
      : `<li>${name}${place}</li>`
  })
  // The steps the plan names beyond those explained: still to come
  for (const name of fitsPlan ? planned.slice(done) : []) {
    items.push(`<li>${escapeHtml(oneLine(name))}（これから）</li>`)
  }
  const count = `**ステップ ${run.current}${fitsPlan ? `/${run.planned.length}` : ''}**`
  return `${count}\n\n<ol>\n${items.join('\n')}\n</ol>`
}

/**
 * Texts of one line each, masked as one text of that many lines: what a masker finds only with the line
 * above in view (a key, then its value) is found. When the mask takes line ends with it (a private key over
 * several texts), no text can be told from another, and every one is masked whole.
 */
function maskedTogether(lines: string[]): string[] {
  const together = maskSecrets(lines.join('\n')).split('\n')
  return together.length === lines.length ? together : lines.map(() => SECRET_MASK)
}

function valueList(valueLines: string[]): string {
  return valueLines.map((valueLine) => `- ${inlineCode(valueLine)}`).join('\n')
}

/** The fence language of a file, by its extension; `''` for one the Explainer does not highlight. */
function languageOf(file: string): string {
  const extension = path.extname(file).slice(1).toLowerCase()
  return LANGUAGES.has(extension) ? extension : ''
}

/** A code fence longer than any run of backticks in the code, three at least. */
function fenceFor(code: string): string {
  let longestRun = 0
  // Counted one run at a time: a generated line can hold more runs than one call takes arguments
  for (const run of code.matchAll(/`+/g)) longestRun = Math.max(longestRun, run[0].length)
  return '`'.repeat(Math.max(3, longestRun + 1))
}
