import type { EngineInterface, ModelCompleteResult } from 'claude-code'

import type { QuickAnswer, Row } from '../packages/protocol/src/index'
import { QUICK_ANSWER_SYSTEM, buildQuickPrompt, isPass, type QuickMaterial } from './quickPrompt'
import { maskSecrets } from './secrets'

/**
 * Quick answers (`仮の答え`, issue 80): a Prompt from the Mirror about the page or the Note on screen gets an answer
 * from a small model within seconds, beside the Session's own answer, which takes a round trip over its whole context.
 *
 * The Prompt reaches the Session at once, as every Prompt does (register.ts): nothing here holds it. Beside it, once
 * per inbox line, one completion runs over what the user looked at as they sent it. Only a whole, successful reply is
 * shown: never a reply that is the one word PASS, a failure, a reply the output cap cut off, or a call that was cut
 * (after 8 s, by a Stop, at the walkthrough's end or a change of owner, or because the Session's own reply came
 * first). A shown answer goes into the Mirror's live document (mirror.ts writes it) and to the Session as the
 * plugin's own words, inside a tag for which the Mirror draws no Row.
 *
 * The functions here are called from the hooks of register.ts and mirror.ts: a plugin has one hook an event.
 */

/** The model that answers, and how hard it thinks: measured at 3.7 to 4.6 s for a whole answer on this Mac. */
const QUICK_MODEL = 'sonnet'
const QUICK_EFFORT = 'low'
/** The reply's token cap: five sentences fit with room; a reply that reaches it was cut off and is not shown. */
const QUICK_MAX_TOKENS = 600
/** A call still running after this long is cut: the Session's own answer is near by then. */
const QUICK_TIMEOUT_MS = 8000
/** Quick answers kept for the walkthrough, the newest. */
const QUICK_KEPT = 20
/** Prompt Rows remembered, the newest: a Quick answer finds the Row of its question among them. */
const ROWS_KEPT = 20
/** Lines of `narration.log` the prompt holds, the newest. */
const NARRATION_LINES = 10
/** How much of the end of `narration.log` is read for them, in bytes. */
const NARRATION_TAIL_BYTES = 8192
/** Exchanges of the Mirror the prompt holds, the newest. */
const EXCHANGES = 3
/** The tag around what the Session is told of a Quick answer: the Mirror draws no Row for a Prompt that holds it. */
const CONTEXT_TAG = 'hud-quick-answer'
/** A Note's id as `dw note` makes it (`<seconds>-<pid>-<random>`): it becomes part of a path, so nothing else is taken. */
const NOTE_ID = /^[A-Za-z0-9_-]{1,80}$/

/**
 * Where the Session's own reply to a Prompt stands, as timing.ts follows it for `dw timing`:
 * - `next-request`: the Prompt was handed over; the model has not been asked since, so text it still writes is no reply;
 * - `armed`: the model was asked again: its next text is the reply;
 * - `none`: the reply began, or the turn ended without one.
 */
type ReplyWait = 'next-request' | 'armed' | 'none'

/** A Prompt from the Mirror that may get a Quick answer: from the moment its delivery begins. */
export type QuickQuestion = {
  /** The inbox line's id: where it starts in `bridge/inbox.jsonl`, in bytes. */
  id: string
  /** The Prompt as sent. */
  question: string
  /** The Explainer's page the user looked at, as the HUD wrote it into the line. */
  page: number | undefined
  /** The open Note's id, as the HUD wrote it into the line. */
  note: string | undefined
  /** How many Prompt Rows had been drawn when its delivery began: its own Row is a later one. */
  rowsBefore: number
  /** How many cuts there had been when its delivery began: a Stop after that cuts it before it starts. */
  cutsBefore: number
  /** The Prompt Row of its question, once the terminal drew it. */
  promptRowId: string | undefined
  reply: ReplyWait
  /** True once the Session's own reply to it began. */
  hasReply: boolean
  /** The running completion, while it runs. */
  call: AbortController | undefined
  /** What the Mirror shows of it, once its answer came: secrets hidden. */
  shown: { question: string; answer: string; page: number | undefined; fromNote: boolean } | undefined
}

/** What the module holds; it starts over on every reload and at every walkthrough's end. */
const Q = {
  /** The Prompts followed, oldest first: those being delivered or answered, and those whose answer is shown. */
  asked: [] as QuickQuestion[],
  /** The newest Prompt Rows the terminal drew, with their number in drawing order. */
  rows: [] as { seq: number; id: string; text: string }[],
  /** Prompt Rows drawn so far. */
  rowCount: 0,
  /** Cuts so far (each Stop and each end). */
  cuts: 0,
}

/**
 * The Prompt of an inbox line, when it may get a Quick answer: a typed line that names the page or the Note the user
 * looked at as they sent it.
 *
 * Called by register.ts's `pollInbox` before the line's delivery begins (a card's line is never asked).
 *
 * @param line - The line as parsed: `page` and `note` are the HUD's (`submitPrompt` in hud/Mirror.swift).
 * @param startOffset - Where the line starts in `bridge/inbox.jsonl`: its id.
 * @param text - The Prompt, trimmed.
 * @returns The Prompt to follow, or undefined when the line names neither a page nor a Note (nothing to answer from).
 * @example
 * quickQuestion({ text: 'これは?', page: 3 }, 120, 'これは?')?.page // => 3
 * quickQuestion({ text: 'これは?' }, 120, 'これは?')            // => undefined
 */
export function quickQuestion(line: Record<string, unknown>, startOffset: number, text: string): QuickQuestion | undefined {
  // The HUD writes a page number and a Note id; anything else is not read (the id becomes part of a path)
  const page = typeof line.page === 'number' && Number.isInteger(line.page) && line.page > 0 && line.page < 100_000 ? line.page : undefined
  const note = typeof line.note === 'string' && NOTE_ID.test(line.note) ? line.note : undefined
  if (page === undefined && note === undefined) return undefined
  return {
    id: String(startOffset),
    question: text,
    page,
    note,
    rowsBefore: Q.rowCount,
    cutsBefore: Q.cuts,
    promptRowId: undefined,
    reply: 'next-request',
    hasReply: false,
    call: undefined,
    shown: undefined,
  }
}

/**
 * The Prompt is being handed to the Session: its reply is waited for from the model's next request on.
 *
 * Called by register.ts's `pollInbox` where it starts waiting for the timing log's reply: once `session.append` took a
 * Prompt into the running turn, and right before `prompt.submit` when no turn runs.
 *
 * @param asked - What {@link quickQuestion} returned for the line.
 */
export function awaitQuickReply(asked: QuickQuestion) {
  asked.reply = 'next-request'
  if (!Q.asked.includes(asked)) Q.asked.push(asked)
  // Its Row may have been drawn already, while the delivery ran
  claimRows()
}

/**
 * The Prompt did not reach the Session after all: it is no longer followed. A retry of its line follows it anew.
 *
 * Called by register.ts's `pollInbox` when the delivery failed.
 */
export function forgetQuickReply(asked: QuickQuestion) {
  Q.asked = Q.asked.filter((other) => other !== asked)
}

/** Stop following a Prompt whose answer is not shown. */
function drop(asked: QuickQuestion) {
  if (asked.shown === undefined) forgetQuickReply(asked)
}

/** True when the text of a Prompt Row is this question: as the user sent it, or under the Bridge's mid-turn line. */
function isRowOf(rowText: string, question: string): boolean {
  const shown = rowText.trim()
  return shown === question || shown.endsWith(`\n${question}`)
}

/** Give each followed Prompt without a Row the first Row drawn after its delivery began that holds its words. */
function claimRows() {
  const taken = new Set(Q.asked.map((asked) => asked.promptRowId))
  for (const asked of Q.asked) {
    if (asked.promptRowId !== undefined) continue
    const row = Q.rows.find((drawn) => drawn.seq > asked.rowsBefore && !taken.has(drawn.id) && isRowOf(drawn.text, asked.question))
    if (row === undefined) continue
    asked.promptRowId = row.id
    taken.add(row.id)
  }
}

/**
 * The terminal drew a new Prompt Row: a Quick answer of its question is drawn under it.
 *
 * Called by mirror.ts for every Prompt Row it keeps for the first time.
 *
 * @param id - The Row's id.
 * @param text - Its text, as the terminal handed it.
 * @param replaced - The Row of an earlier drawing of the same Prompt, which this one takes the place of (a Prompt typed
 *   while the agent works is drawn in the queue first).
 */
export function noteQuickPromptRow(id: string, text: string, replaced?: string) {
  if (replaced !== undefined) {
    for (const asked of Q.asked) if (asked.promptRowId === replaced) asked.promptRowId = id
  }
  Q.rowCount += 1
  Q.rows = [...Q.rows, { seq: Q.rowCount, id, text }].slice(-ROWS_KEPT)
  claimRows()
}

/**
 * The model of the main loop is asked again: what it writes from here answers the Prompts handed over before.
 *
 * Called by mirror.ts's `turn.step` hook, once a request, beside timing.ts's own.
 */
export function noteQuickRequest() {
  for (const asked of Q.asked) if (asked.reply === 'next-request') asked.reply = 'armed'
}

/**
 * The reply of the main loop showed text: the Session's own answer to each Prompt waiting for it has begun. A Quick
 * answer still being made for one of them is cut, and one already shown dims and points down to it.
 *
 * Called by mirror.ts's `turn.step` hook for each piece of text.
 *
 * @param text - The piece of text (only looked at for being more than white space).
 */
export function noteQuickReplyText(text: string) {
  if (text.trim() === '') return
  for (const asked of Q.asked) {
    if (asked.reply !== 'armed') continue
    asked.reply = 'none'
    asked.hasReply = true
    asked.call?.abort()
  }
}

/**
 * The turn of the main loop ended: a Prompt whose model was asked and gave no text has no reply to wait for.
 *
 * Called by register.ts's `turn.complete` hook for the main loop.
 */
export function noteQuickTurnEnd() {
  for (const asked of Q.asked) if (asked.reply === 'armed') asked.reply = 'none'
}

/**
 * The user pressed Stop: every Quick answer still being made is cut, also one whose delivery is still under way.
 * Those already shown stay.
 *
 * Called by register.ts's `pollControl` for a stop.
 */
export function cutQuickAnswers() {
  Q.cuts += 1
  for (const asked of Q.asked) asked.call?.abort()
}

/**
 * The walkthrough ended, or another one began: every call is cut and every Quick answer forgotten.
 *
 * Called by register.ts when this session no longer owns the walkthrough or owns another generation of it, and when
 * a session starts.
 */
export function endQuickAnswers() {
  cutQuickAnswers()
  Q.asked = []
  Q.rows = []
}

/**
 * The Quick answers for the Mirror's live document, oldest first.
 *
 * Called by mirror.ts's `flushMirror` every time it writes the live document.
 *
 * @returns One entry per shown answer (at most {@link QUICK_KEPT}), with its Prompt Row once known and whether the
 *   Session's own reply has begun; an empty list before the first.
 */
export function quickEntries(): QuickAnswer[] {
  return Q.asked.flatMap((asked) => {
    const { shown } = asked
    if (shown === undefined) return []
    return [
      {
        id: asked.id,
        question: shown.question,
        answer: shown.answer,
        ...(shown.page === undefined ? {} : { page: shown.page }),
        fromNote: shown.fromNote,
        ...(asked.promptRowId === undefined ? {} : { promptRowId: asked.promptRowId }),
        hasReply: asked.hasReply,
      },
    ]
  })
}

/**
 * Whether a Prompt's text is what the Bridge told the Session of a Quick answer.
 *
 * Called by mirror.ts for every Prompt Row the terminal draws: the Mirror draws none for it.
 *
 * @example
 * isQuickContext('<hud-quick-answer>\n[HUD] …\n</hud-quick-answer>') // => true
 */
export function isQuickContext(text: string): boolean {
  return text.includes(`<${CONTEXT_TAG}>`)
}

/**
 * What the Session is told of a shown Quick answer: the plugin's own words, inside the tag the Mirror draws no Row for.
 *
 * @param answer - The answer as the Mirror shows it.
 * @returns The text of the row appended to the Session.
 */
export function quickContext(answer: string): string {
  return [
    `<${CONTEXT_TAG}>`,
    '[HUD] ミラーに仮の答えを表示しました（小さいモデルが画面の資料だけから作ったものです）。まだ答えていなければ「仮の答えは合っています。」か「仮の答えを直します：」で始め、足りない点と誤りだけを書いてください。もう答えていれば、誤りがあるときだけ伝えてください: ' +
      answer,
    `</${CONTEXT_TAG}>`,
  ].join('\n')
}

/**
 * The text a reply shows, or nothing.
 *
 * @param result - What `$.model.complete` resolved.
 * @returns The trimmed text of a whole answer; undefined for a failure, a cut call, a reply with no text, a reply that
 *   reached the output cap (it was cut off: no stop reason is given, so the count of its tokens tells), or `PASS`.
 * @example
 * shownAnswer({ isAnswered: true, text: ' PASS ', usage }) // => undefined
 */
function shownAnswer(result: ModelCompleteResult): string | undefined {
  if (!result.isAnswered) return undefined
  if (result.usage.output_tokens >= QUICK_MAX_TOKENS) return undefined
  const text = result.text.trim()
  return text === '' || isPass(text) ? undefined : text
}

/**
 * The JSON data a page of `dw` carries in its `<script id="dw-data">` (explain_build and cmd_note in scripts/dw).
 *
 * @param html - The page.
 * @returns The data, or undefined when the page holds none that parses.
 */
function pageData(html: string): Record<string, unknown> | undefined {
  const open = '<script id="dw-data" type="application/json">'
  const start = html.indexOf(open)
  const end = start === -1 ? -1 : html.indexOf('</script>', start + open.length)
  if (end === -1) return undefined
  try {
    const data: unknown = JSON.parse(html.slice(start + open.length, end))
    return typeof data === 'object' && data !== null && !Array.isArray(data) ? (data as Record<string, unknown>) : undefined
  } catch {
    return undefined
  }
}

/** A file's text, or undefined when it cannot be read. */
async function readText($: EngineInterface, path: string): Promise<string | undefined> {
  try {
    return String(await $.fs.read(path))
  } catch {
    return undefined
  }
}

/** The Markdown of a page or Note file as the HUD shows it, when the file is there and carries it. */
async function markdownOf($: EngineInterface, path: string, id?: string): Promise<string | undefined> {
  const html = await readText($, path)
  const data = html === undefined ? undefined : pageData(html)
  if (data === undefined || typeof data.markdown !== 'string') return undefined
  // The Note without --keep has one file for whichever Note came last: only the one the user had open counts
  if (id !== undefined && data.id !== id) return undefined
  return data.markdown
}

/** The newest lines of `narration.log`, oldest first; none when it cannot be read. */
async function narrationLines($: EngineInterface, path: string): Promise<string[]> {
  try {
    const size = (await $.fs.stat(path)).size
    const from = Math.max(0, size - NARRATION_TAIL_BYTES)
    const tail = String(await $.fs.read(path, { offset: from, length: size - from }))
    const lines = tail.split('\n')
    // A read that starts inside the file starts inside a line (maybe inside a character): that line is left out
    if (from > 0) lines.shift()
    return lines.filter((line) => line.trim() !== '').slice(-NARRATION_LINES)
  } catch {
    return []
  }
}

/**
 * The last exchanges of the Mirror before a Prompt: each Prompt Row with the text of the replies under it.
 *
 * @param rows - The Mirror's Rows, oldest first.
 * @param ownRowId - The Prompt's own Row, when drawn already: it and what follows are left out.
 * @returns At most {@link EXCHANGES} exchanges, oldest first.
 */
function lastExchanges(rows: readonly Row[], ownRowId: string | undefined): { prompt: string; reply: string }[] {
  const own = ownRowId === undefined ? -1 : rows.findIndex((row) => row.id === ownRowId)
  const exchanges: { prompt: string; reply: string }[] = []
  for (const row of own === -1 ? rows : rows.slice(0, own)) {
    if (row.kind === 'prompt') exchanges.push({ prompt: row.text, reply: '' })
    // A reply's blocks join the Prompt above them; a reply before the first Prompt belongs to none
    const last = exchanges[exchanges.length - 1]
    if (row.kind === 'reply' && last !== undefined) last.reply = last.reply === '' ? row.text : `${last.reply}\n${row.text}`
  }
  return exchanges.slice(-EXCHANGES)
}

/**
 * What a Quick answer may be made from: the page and the Note the user looked at, the step, the narration, the
 * Mirror's last exchanges and the Prompt.
 *
 * @param home - The state folder.
 * @param asked - The Prompt.
 * @param rows - The Mirror's Rows, oldest first.
 */
async function readMaterial($: EngineInterface, home: string, asked: QuickQuestion, rows: readonly Row[]): Promise<QuickMaterial> {
  const explain = `${home}/explain`
  const pageMarkdown = asked.page === undefined ? undefined : await markdownOf($, `${explain}/pages/${String(asked.page).padStart(3, '0')}.html`)
  // A kept Note has a page of its own; the Note without --keep is the one page every such Note replaces
  const note =
    asked.note === undefined
      ? undefined
      : ((await markdownOf($, `${explain}/kept/${asked.note}.html`)) ?? (await markdownOf($, `${explain}/note.html`, asked.note)))
  return {
    ...(asked.page === undefined || pageMarkdown === undefined ? {} : { page: { number: asked.page, markdown: pageMarkdown } }),
    ...(note === undefined ? {} : { note }),
    step: (await readText($, `${home}/step`)) ?? '',
    narration: await narrationLines($, `${home}/narration.log`),
    exchanges: lastExchanges(rows, asked.promptRowId),
    message: asked.question,
  }
}

/** What {@link startQuickAnswer} needs of the Bridge. */
export type QuickAnswerContext = {
  /** The state folder. */
  home: string
  /** The Mirror's Rows, oldest first (mirror.ts). */
  rows: readonly Row[]
  /** True while this session still owns the walkthrough the Prompt was sent in. */
  isStillOwner: () => Promise<boolean>
  /** Write a line into `bridge/errors.txt`. */
  logError: (message: string) => Promise<void>
}

/**
 * Make the Quick answer of a Prompt that reached the Session: one completion over what the user looked at, cut after
 * {@link QUICK_TIMEOUT_MS}; show its answer, and tell the Session of it.
 *
 * Why it exists: the Session's own answer to a question takes a round trip over its whole context (74 s to its first
 * words in the owner's session); a small completion of the same kind answered in 3.7 to 4.6 s. Called by
 * register.ts's `pollInbox`, unawaited, once the Prompt was handed over and acknowledged: once per inbox line, never
 * once per delivery attempt, and never for a card's line.
 *
 * @param asked - What {@link quickQuestion} returned for the line.
 * @param context - The state folder, the Rows, and the Bridge's checks.
 */
export async function startQuickAnswer($: EngineInterface, asked: QuickQuestion, context: QuickAnswerContext): Promise<void> {
  // `dw quick-answer off`
  if ((await readText($, `${context.home}/quick-answer`))?.trim() === 'off') return drop(asked)
  const material = await readMaterial($, context.home, asked, context.rows)
  // Nothing on screen to answer from (the page or the Note is gone): the Session answers alone
  if (material.page === undefined && material.note === undefined) return drop(asked)
  const prompt = buildQuickPrompt(material)
  // Cut before it began: a Stop since its delivery began, the Session's reply already there, or the walkthrough's end
  if (Q.cuts !== asked.cutsBefore || asked.hasReply || !Q.asked.includes(asked)) return drop(asked)
  const call = new AbortController()
  asked.call = call
  // The engine of the tests does not end a call by its timeoutMs: the cut is an abort, driven by the clock
  const timer = $.clock.after(QUICK_TIMEOUT_MS, () => call.abort())
  let result: ModelCompleteResult | undefined
  try {
    result = await $.model.complete(
      { model: QUICK_MODEL, effort: QUICK_EFFORT, system: QUICK_ANSWER_SYSTEM, prompt: prompt.text, maxTokens: QUICK_MAX_TOKENS },
      { signal: call.signal },
    )
  } catch (err: unknown) {
    // A request the engine refused to send (a blocked model, a refused cap): no answer, and a line that says why
    await context.logError(`quick answer not asked: ${String(err)}`)
    result = undefined
  } finally {
    timer.cancel()
    asked.call = undefined
  }
  const answer = result === undefined || call.signal.aborted ? undefined : shownAnswer(result)
  // No answer to show, or cut meanwhile: the walkthrough ended, the Session's reply came first, or a Stop
  if (answer === undefined || !(await context.isStillOwner()) || asked.hasReply || !Q.asked.includes(asked)) return drop(asked)
  asked.shown = { question: maskSecrets(asked.question), answer: maskSecrets(answer), page: prompt.madeFrom.page, fromNote: prompt.madeFrom.fromNote }
  // The newest are kept; a Prompt still being answered keeps its place
  const shown = Q.asked.filter((other) => other.shown !== undefined)
  if (shown.length > QUICK_KEPT) {
    const gone = new Set(shown.slice(0, shown.length - QUICK_KEPT))
    Q.asked = Q.asked.filter((other) => !gone.has(other))
  }
  // The Session learns of it as the plugin's own words, never the user's, and corrects it in plain words
  try {
    const appended = (await $.session.append({
      message: { type: 'user', content: [{ type: 'text', text: quickContext(asked.shown.answer) }] },
    })) as { deny?: string } | undefined
    if (appended?.deny !== undefined) await context.logError(`quick answer not told to the session: ${appended.deny}`)
  } catch (err: unknown) {
    await context.logError(`quick answer not told to the session: ${String(err)}`)
  }
}
