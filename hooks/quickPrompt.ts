/**
 * The request of a Quick answer (`仮の答え`, issue 80): the small model's instructions and the prompt built from what
 * the user looks at.
 *
 * Why it is a file of its own: `scripts/quick-answer-eval.mjs` asks the real model the committed pairs of
 * `fixtures/quick-answer/pairs.json` with the same instructions and the same prompt as the Bridge, and imports this
 * file as it stands (Node strips its types). So it imports nothing, and holds no syntax Node cannot strip. The Bridge
 * reads the material and calls the model in `quick.ts`.
 */

/**
 * The small model's instructions, sent as the completion's system text.
 *
 * Read by `quick.ts` for every Quick answer and by `scripts/quick-answer-eval.mjs`, so the eval measures the text the
 * Bridge sends.
 */
export const QUICK_ANSWER_SYSTEM = [
  'You answer one message from a person who is watching an AI agent walk them through their own software. The agent',
  'is busy; your answer is shown to the person at once as a provisional answer, and the agent checks it later.',
  'The material between <material> and </material> is what the person looks at now: the page and the note on their',
  'screen, the name of the current step, the latest lines the agent narrated, and the last exchanges of the',
  'conversation. Answer from that material alone; never add what it does not say.',
  'Answer in Japanese, in at most five sentences, plainly. Inline Markdown such as `code` is fine; no heading, no',
  'list, no preamble.',
  'Reply with the one word PASS and nothing else when the message is an instruction or a request to the agent (to do,',
  'show, change, continue or stop something) rather than a question, or when the material does not answer it.',
].join(' ')

/** The whole prompt holds at most this many characters: the page is cut from its end first, then the Note. */
export const QUICK_PROMPT_CHARS = 12_000
/** A message longer than this is cut from its end: the rest of the material keeps its room. */
const MESSAGE_CHARS = 2_000
/** The step's name keeps this much. */
const STEP_CHARS = 200
/** Each line of the narration keeps this much. */
const NARRATION_LINE_CHARS = 200
/** Each earlier Prompt keeps this much. */
const EXCHANGE_PROMPT_CHARS = 300
/** Each earlier reply keeps this much, from its start. */
const EXCHANGE_REPLY_CHARS = 600

/** What a Quick answer may be made from, as `quick.ts` read it (or a pair of the eval gives it). */
export type QuickMaterial = {
  /** The Explainer's page the user looked at: its number and its Markdown as the HUD shows it. */
  page?: { number: number; markdown: string }
  /** The Markdown of the Note that was open. */
  note?: string
  /** The name of the current step (`dw step`). */
  step?: string
  /** The last lines of `narration.log`, oldest first. */
  narration: readonly string[]
  /** The last exchanges of the Mirror before the message, oldest first: a Prompt and the reply under it. */
  exchanges: readonly { prompt: string; reply: string }[]
  /** The user's message. */
  message: string
}

/** The prompt of a Quick answer, and what of the material it still holds once cut to size. */
export type QuickPrompt = {
  text: string
  madeFrom: { page: number | undefined; fromNote: boolean }
}

/**
 * Cut a text to its first characters.
 *
 * @param text - The text.
 * @param chars - How many characters it may keep.
 * @returns The text itself when short enough, else its head.
 * @example
 * head('abcdef', 4) // => 'abcd'
 */
function head(text: string, chars: number): string {
  return text.length <= chars ? text : text.slice(0, Math.max(0, chars))
}

/**
 * Build the prompt of a Quick answer from the material: the page, the Note, the step, the narration, the exchanges and
 * the message, each in a tag of its own, at most {@link QUICK_PROMPT_CHARS} characters.
 *
 * Why it exists: the small model answers within seconds only over a small prompt, and only from what the user looks
 * at. Called by `quick.ts` for every Quick answer and by `scripts/quick-answer-eval.mjs` for every pair.
 *
 * @param material - What the answer may be made from.
 * @returns The prompt, and the page and the Note it still holds: a page cut to nothing is no source of the answer.
 * @example
 * buildQuickPrompt({ page: { number: 3, markdown: '# Orders' }, narration: [], exchanges: [], message: 'これは何?' })
 * // => { text: '<material>\n<page number="3">\n# Orders\n</page>\n</material>\n<message>\nこれは何?\n</message>',
 * //      madeFrom: { page: 3, fromNote: false } }
 */
export function buildQuickPrompt(material: QuickMaterial): QuickPrompt {
  const step = head((material.step ?? '').trim(), STEP_CHARS)
  const narration = material.narration.map((line) => head(line, NARRATION_LINE_CHARS))
  const exchanges = material.exchanges.map(
    (exchange) =>
      `<user>\n${head(exchange.prompt, EXCHANGE_PROMPT_CHARS)}\n</user>\n<agent>\n${head(exchange.reply, EXCHANGE_REPLY_CHARS)}\n</agent>`,
  )
  const message = head(material.message, MESSAGE_CHARS)
  const pageNumber = material.page?.number
  // The prompt with this much of the page and of the Note: a part cut to nothing leaves its tag out too
  const compose = (page: string, note: string) =>
    [
      '<material>',
      page === '' ? undefined : `<page number="${pageNumber}">\n${page}\n</page>`,
      note === '' ? undefined : `<note>\n${note}\n</note>`,
      step === '' ? undefined : `<step>${step}</step>`,
      narration.length === 0 ? undefined : `<narration>\n${narration.join('\n')}\n</narration>`,
      exchanges.length === 0 ? undefined : `<conversation>\n${exchanges.join('\n')}\n</conversation>`,
      '</material>',
      `<message>\n${message}\n</message>`,
    ]
      .filter((part) => part !== undefined)
      .join('\n')
  let page = (material.page?.markdown ?? '').trim()
  let note = (material.note ?? '').trim()
  // Over the limit: the page goes from its end first, its opening being what the reader starts with
  const pageOver = compose(page, note).length - QUICK_PROMPT_CHARS
  if (pageOver > 0) page = head(page, page.length - pageOver)
  // Still over once the page is gone: the Note goes from its end
  const noteOver = compose(page, note).length - QUICK_PROMPT_CHARS
  if (noteOver > 0) note = head(note, note.length - noteOver)
  return { text: compose(page, note), madeFrom: { page: page === '' ? undefined : pageNumber, fromNote: note !== '' } }
}

/**
 * Whether a reply says that the model will not answer.
 *
 * Why it exists: an instruction to the agent, or a question the material does not answer, gets the one word PASS,
 * and nothing is shown for it. A real answer can begin with the word (「PASS と書いてある行は…」), so only the word
 * alone counts. Called by `quick.ts` for every reply and by `scripts/quick-answer-eval.mjs`.
 *
 * @param reply - The reply's text.
 * @returns True when the reply, white space around it aside, is exactly `PASS`.
 * @example
 * isPass(' PASS\n')                   // => true
 * isPass('PASS と書いてある行は 3 行目です') // => false
 */
export function isPass(reply: string): boolean {
  return reply.trim() === 'PASS'
}
