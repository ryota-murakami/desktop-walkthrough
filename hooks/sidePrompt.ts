// What a copy of the conversation is told when it answers a Side question (issue 320). Plain functions, no engine: the text
// was tried with 20 questions on real conversations, so a change of its words is a change to try again.

/** A Side question as the HUD wrote it (`bridge/side-questions.jsonl`). */
export type SideAsk = {
  at: number
  id: string
  question: string
  /** What the user sees: the HUD's own surfaces, the app in front, the blocks and elements that can be pointed at. */
  screen: string
  /** The user spoke it (issue 323): it may be meant for somebody else in the room. */
  isSpoken?: boolean
}

/** One question that was answered before, for the next one's copy: it starts from the main conversation, which has neither. */
export type SideEarlier = { question: string; answer: string }

/** How many earlier questions the next copy is told. */
export const EARLIER_LIMIT = 4

const OPENING =
  '[HUD] Side question. The user watches the screen while the main conversation goes on, and asks this beside it. You are a copy of that conversation: answer from what you know here and from the screen below. '
const NO_TOOLS = 'You have no tools, and nothing you write reaches the main conversation\'s work.'
const READS_ONLY =
  "You may use tools, but only to read: Read, Grep, Glob, WebFetch, WebSearch, and in Bash one plain git log, show, diff, status, blame or ls-files, or gh issue view or gh pr view. Change nothing, start nothing, show nothing. Look up what the answer needs with as few calls as you can, then answer. Nothing you write reaches the main conversation's work."

const HOW = `How to answer
- At once. The answer first, no greeting, no repeat of the question.
- In the user's language. One fact a line, 24 full-width characters a line at most, 3 lines at most. No Markdown.
- Names from the screen and the code stay as they are.
- What you have not checked, you say so on the last line (未確認).
- A question about a place on the screen is answered by pointing at it: a line with only the target's ref, then the words. The words do not describe where it is: the pointer shows that.
- Up to 3 places, in the order the user goes through them, each as its ref line and its words.`

const REF = '@<ref>   alone on a line, before the words about that place. Only a ref from the lists below.'
const LOOK =
  '>look <what you will look up, under 20 characters>   alone, last: the answer needs a file, a command or a page you do not have here. A copy with tools goes on.'
const MAIN =
  '>main   alone, first: this is no question but a wish that changes the work (do, change, skip, show). The main conversation gets it.'

/**
 * The words a copy without tools gets.
 *
 * @param work - What the main conversation does now ({@link mainWork}).
 */
export function sidePrompt(ask: SideAsk, earlier: readonly SideEarlier[], work: string): string {
  return prompt(`${OPENING}${NO_TOOLS}`, [REF, LOOK, MAIN], ask, earlier, work)
}

/** The words a copy with tools gets, once the first one asked for a lookup. */
export function lookupPrompt(ask: SideAsk, earlier: readonly SideEarlier[], work: string, looking: string): string {
  const opening = `${OPENING}${READS_ONLY}\nWhat to look up: ${oneLine(looking) || oneLine(ask.question)}`
  return prompt(opening, [REF], ask, earlier, work)
}

function prompt(opening: string, lines: string[], ask: SideAsk, earlier: readonly SideEarlier[], work: string): string {
  const before = earlier
    .slice(-EARLIER_LIMIT)
    .map(({ question, answer }) => `- 「${oneLine(question)}」 You answered: 「${oneLine(answer)}」`)
  return [
    opening,
    '',
    HOW,
    '',
    'Lines with a meaning of their own',
    ...lines,
    '',
    ask.screen.trim(),
    ...(before.length > 0 ? ['', 'Asked beside the work before', ...before] : []),
    '',
    work,
    `The question: ${ask.question.trim()}`,
  ].join('\n')
}

/** What the main conversation does while the question is asked. */
export function mainWork(tool: { name: string; startedAt: number } | undefined, isBusy: boolean, now: number): string {
  if (tool) {
    const seconds = Math.max(0, Math.round((now - tool.startedAt) / 1000))
    return `The main conversation: ${tool.name} has been running for ${seconds} s.`
  }
  return isBusy ? 'The main conversation: it is writing.' : 'The main conversation: it waits for the user.'
}

const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim()

/** What a copy's text says so far. */
export type SideReading = {
  /** The words to show, without the lines that begin with `>`. */
  text: string
  /** It asked for a lookup, and what it will look up. */
  look?: string
  /** It is a wish for the main conversation. */
  isMain: boolean
}

/**
 * Read a copy's text while it is written.
 *
 * A line that begins with `>` means something and is never shown. Until its line break it is not known what it says, so it
 * is held back: the user must not see half a `>look`.
 *
 * @param isWhole - Nothing more comes.
 *
 * @example
 * ```ts
 * readSide('>ma', false)              // { text: '', isMain: false }
 * readSide('>look retry.ts\n', false) // { text: '', look: 'retry.ts', isMain: false }
 * ```
 */
export function readSide(raw: string, isWhole: boolean): SideReading {
  const lines = raw.replaceAll('\r', '').split('\n')
  const reading: SideReading = { text: '', isMain: false }
  const shown: string[] = []
  let hasBegun = false
  for (const [index, line] of lines.entries()) {
    const isOpen = !isWhole && index === lines.length - 1
    const words = line.trimStart()
    if (words.startsWith('>')) {
      if (isOpen) break
      // First of all, or no wish at all: a quoted line further down is not one
      if (!hasBegun && words.trim() === '>main') return { text: '', isMain: true }
      const [, looked] = /^>look\b\s*(.*)$/.exec(words) ?? []
      if (looked !== undefined) reading.look ??= looked.trim()
      hasBegun = true
      continue
    }
    if (words !== '') hasBegun = true
    shown.push(line)
  }
  reading.text = shown.join('\n').replace(/^\n+/, '')
  return reading
}

/** Tools a copy may use without a look at their input. */
const READING_TOOLS: ReadonlySet<string> = new Set(['Read', 'Grep', 'Glob', 'WebFetch', 'WebSearch'])
/** One plain command of history or of GitHub: words of these characters alone, so no quote, pipe, redirection or second command. */
const READING_COMMAND = /^(?:git (?:log|show|diff|status|blame|ls-files)|gh (?:issue|pr) view)(?: [A-Za-z0-9_./:@,^~#%=+-]+)*$/
/** Options that write a file, open a browser or run a program of the repository's settings. */
const WRITING_OPTION = /^(?:--output|-o|--ext-diff|--textconv|--web|-w)/
/** `gh` takes its short options in one word: `-cw` opens the browser as `-w` does. */
const OPENS_BROWSER = /^-[A-Za-z]*w/

/**
 * Whether a copy may use a tool: only what reads, by a list of what is allowed.
 *
 * Why a list of the allowed and not of the forbidden: the copy runs beside the user's work with the session's own rights, and
 * nobody watches it. Asked in the `tool.call` hook of {@link registerSide} for each call of a copy.
 *
 * @example
 * ```ts
 * sideMayUse('Bash', { command: 'git log -5 --oneline' })    // true
 * sideMayUse('Bash', { command: 'git log; rm x' })           // false
 * sideMayUse('Bash', { command: 'git diff --output=x' })     // false
 * ```
 */
export function sideMayUse(tool: string, input: Record<string, unknown>): boolean {
  if (READING_TOOLS.has(tool)) return true
  if (tool !== 'Bash' || typeof input['command'] !== 'string' || input['run_in_background'] === true) return false
  const command = input['command'].trim()
  const words = command.split(' ')
  if (words[0] === 'gh' && words.some((word) => OPENS_BROWSER.test(word))) return false
  return READING_COMMAND.test(command) && !words.some((word) => WRITING_OPTION.test(word))
}
