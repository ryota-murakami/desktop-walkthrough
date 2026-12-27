// Side questions (issue 320): a copy of the conversation answers what the user asks beside the work, while the main
// conversation goes on. The HUD writes a question into bridge/side-questions.jsonl, register.ts reads it and calls askSide,
// and the answer goes piece by piece into bridge/side-answer.json, which the HUD draws as Annotations.
//
// No hook of this plugin may listen to model.complete, model.fork, model.* or *: with one, the answer comes in one piece at
// its end (`sideAnswerStreams` in packages/checks fails on it).
import type { EngineInterface, StreamHook, TurnStepInput } from 'claude-code'

import {
  EARLIER_LIMIT,
  lookupPrompt,
  readSide,
  sideMayUse,
  sidePrompt,
  type SideAsk,
  type SideEarlier,
} from './sidePrompt'
import { endPictures, keepPicture, keepPicturesWhile, lookAgain, nowFile, pictureNow, pictureOf, type SidePicture } from './sidePicture'

/** How far an answer is (`bridge/side-answer.json`, `SideAnswer` in hud/SideAnswer.swift). */
type SideState = 'received' | 'writing' | 'looking' | 'done' | 'handed' | 'failed' | SpokenState
/** What a spoken question can be instead (`side-spoken.json`): its words were for nobody here, or ask for 次へ. */
type SpokenState = 'none' | 'next'

/** Where the walkthrough's files are, and whether this session still owns it. */
export type SidePlace = {
  bridge: string
  /** The walkthrough's owner and generation when the question came. */
  ownerKey: string
  isStillOwner: () => Promise<boolean>
  /** What the main conversation does now ({@link mainWork}). */
  work: string
  /** Writes a line into the Bridge's error file: why a question got no answer. Never the question or an answer. */
  log: (message: string) => void
}

/** One question on its way. */
type SideRun = {
  ask: SideAsk
  place: SidePlace
  /** Its number among the copies that wrote for this question: a new one starts the text over. */
  attempt: number
  rev: number
  /** All that the copy of this attempt has written. */
  raw: string
  state: SideState
  looking?: string
  status?: number | null
  /** What the copy saw of the window, and whether it was taken once more ({@link lookAgain}). */
  picture?: SidePicture
  /** The window as a spoken question was asked. It stays on this Mac unless the copy asks for it ({@link seeWindow}). */
  seen?: Promise<SidePicture | undefined>
  isTakenAgain?: boolean
  /** The user has let the spoken question go, and its copy asked to see the window. */
  maySee?: boolean
  abort: AbortController
  /** Something came: what is late from here on is the model, not the start. */
  hasBegun: boolean
  /** Settles once the user has said no more, or a spoken question was taken back (issue 323). */
  spoken: Promise<void>
  endSpoken: () => void
}

/** An answer as the Mirror's Answers area lists it (`sideAnswers` of the live document). */
export type SideRow = { id: string; question: string; text: string; at: number; state: 'done' | 'failed' }

type StepHook = StreamHook<'turn.step'>
type NextStep = Parameters<StepHook>[2]
type StepStream = ReturnType<StepHook>

const ROWS_LIMIT = 5
/** A question may not take longer than this without a lookup, and with one. */
const ANSWER_LIMIT_MS = 20_000
const LOOKUP_LIMIT_MS = 45_000
const RETRY_AFTER_MS = 500
/** A copy from before a reload of the plugin ends within this time. */
const STRAY_MS = 60_000
const STARTING_LIMIT_MS = 2_000
/** Statuses of a request that a moment later may go through. */
const WORTH_ANOTHER_TRY: ReadonlySet<number> = new Set([429, 500, 502, 503, 529])
const ANSWER_TOKENS = 400

const Q = {
  current: undefined as SideRun | undefined,
  /**
   * A spoken question beside the current one, which may not be over. It may only ask and read what comes, until it is let go
   * and its first words say that it is a question ({@link judgeSpoken}).
   */
  spoken: undefined as SideRun | undefined,
  /** Those that were let go, oldest first, while nobody knows whether their words were for anybody here. */
  unjudged: [] as SideRun[],
  /** What became of the last spoken ones, as `side-spoken.json` tells it. */
  verdicts: [] as { id: string; state: SideState; card?: string }[],
  /** Questions heard, so that a line the HUD wrote twice is asked once. */
  heard: [] as string[],
  /** The question that a reload of the plugin cut off. */
  cutOff: undefined as { id: string; attempt: number } | undefined,
  earlier: [] as SideEarlier[],
  rows: [] as SideRow[],
  rowsOwner: undefined as string | undefined,
  /** Copies with tools, by the id their events carry. They stay known after the question: their late calls are refused. */
  copies: new Map<string, SideRun>(),
  /** Agents that somebody else started: looked up once. */
  others: new Set<string>(),
  /** An answer was under way as the plugin was reloaded: a copy with tools may still run until then. */
  strayUntil: 0,
  /** A copy is being started: its first call can come before its id is known. */
  starting: undefined as Promise<unknown> | undefined,
  writes: Promise.resolve(true),
}

/**
 * Begin with a walkthrough: another one's questions are no business of it.
 *
 * @param owner - Its owner and generation. Rows that {@link restoreSideRows} has just brought back for it stay.
 */
export function beginSide(owner: string): void {
  if (Q.rowsOwner === owner) return
  stopSide()
  Q.heard = []
  Q.rowsOwner = owner
  Q.earlier = []
  Q.rows = []
  Q.verdicts = []
}

/** End the questions under way: Stop, another owner, the end of the session. Nothing of them is written any more. */
export function stopSide(): void {
  endPictures()
  dropSpoken()
  Q.unjudged.splice(0).forEach(withdraw)
  stopCurrent()
}

function stopCurrent(): void {
  const run = Q.current
  Q.current = undefined
  if (!run) return
  run.abort.abort()
  letGoOfPicture(run)
}

/** A copy with tools keeps its question, so that its late calls are refused, but not a picture of the screen. */
function letGoOfPicture(run: SideRun): void {
  run.picture = undefined
  run.seen = undefined
}

function dropSpoken(): void {
  const run = Q.spoken
  Q.spoken = undefined
  if (run) withdraw(run)
}

function withdraw(run: SideRun): void {
  run.abort.abort()
  run.endSpoken()
}

// A question that is written or answered now may still need its pictures
keepPicturesWhile(() => [Q.current, Q.spoken, ...Q.unjudged].some((run) => run?.ask.window !== undefined))

/** Whether a run is a spoken question that has no place yet. */
const isBeside = (run: SideRun): boolean => Q.spoken === run || Q.unjudged.includes(run)

/** Whether a question is still wanted: the one that is answered, or a spoken one beside it. */
const isLive = (run: SideRun): boolean => Q.current === run || isBeside(run)

/**
 * Let a spoken question go: the user has said no more (issue 323). What has come of its answer by now is written at once.
 *
 * Called by `pollSideQuestions` of register.ts for a line of the kind `commit`.
 */
export function commitSide($: EngineInterface, id: string): void {
  // Told once more by a HUD that saw no receipt
  const told = Q.unjudged.find((run) => run.ask.id === id)
  if (told) return void writeVerdict($, told)
  const run = Q.spoken
  if (run?.ask.id !== id) return
  Q.spoken = undefined
  Q.unjudged.push(run)
  if (run.state === 'received') void writeVerdict($, run)
  else judgeSpoken($, run)
  run.endSpoken()
}

/**
 * Say what a spoken question that was let go turned out to be. Words that were for nobody here, and 次へ, end it and leave the
 * current question and its answer alone: the user may be talking while they read. Anything else takes the current one's place.
 */
function judgeSpoken($: EngineInterface, run: SideRun): void {
  if (!Q.unjudged.includes(run)) return
  if (run.state === 'none' || run.state === 'next') {
    Q.unjudged = Q.unjudged.filter((other) => other !== run)
    void writeVerdict($, run)
    return
  }
  promoteSpoken(run)
  void publish($, run)
}

/** It is a question: it takes the current one's place. Of two questions the later one counts, so those before it go too. */
function promoteSpoken(run: SideRun): void {
  Q.unjudged.splice(0, Q.unjudged.indexOf(run) + 1).filter((other) => other !== run).forEach(withdraw)
  stopCurrent()
  Q.current = run
}

/** The last answers, newest last, for the live document of the Mirror. */
export function sideRows(): SideRow[] {
  return Q.rows
}

/** Take the rows back after a reload of the plugin, from the live document it wrote before. */
export function restoreSideRows(owner: string, previous: string | undefined): void {
  beginSide(owner)
  try {
    const live = JSON.parse(previous ?? '{}') as { answerOwner?: string; sideAnswers?: SideRow[] }
    if (live.answerOwner !== owner || !Array.isArray(live.sideAnswers)) return
    const saved = live.sideAnswers.filter((row) => typeof row?.id === 'string' && !Q.rows.some(({ id }) => id === row.id))
    Q.rows = [...saved, ...Q.rows].slice(-ROWS_LIMIT)
    Q.earlier = Q.rows.filter((row) => row.state === 'done').map(({ question, text }) => ({ question, answer: text })).slice(-EARLIER_LIMIT)
  } catch {
    // A half-written document: the list starts empty
  }
}

/**
 * What the plugin did before a reload: a question that it answered is not asked again, whose line stands in the file still. One
 * that the reload cut off is, and its pieces go on counting from where the HUD is.
 */
export function heardBefore(answerFile: string | undefined): void {
  Q.cutOff = undefined
  try {
    const { id, attempt, state } = JSON.parse(answerFile ?? '{}') as { id?: unknown; attempt?: unknown; state?: SideState }
    if (typeof id !== 'string') return
    if (state === 'done' || state === 'handed' || state === 'failed') Q.heard = [...Q.heard, id]
    else if (typeof attempt === 'number') {
      Q.cutOff = { id, attempt }
      // Also while it writes: the words may be those of a copy with tools
      Q.strayUntil = Date.now() + STRAY_MS
    }
  } catch {
    // Half a file: its question is asked again
  }
}

/** Whether a reload of the plugin cut this question's answer off: its line is older than a new one's then. */
export function wasCutOff(id: string): boolean {
  return Q.cutOff?.id === id
}

/** Whether a question is being answered. */
export function isAnsweringSide(): boolean {
  return Q.current !== undefined || Q.spoken !== undefined || Q.unjudged.length > 0
}

/** The user took a question back: Esc on its answer, or a newer one. */
export function cancelSide(id: string): void {
  if (Q.spoken?.ask.id === id) dropSpoken()
  Q.unjudged.filter(({ ask }) => ask.id === id).forEach(withdraw)
  Q.unjudged = Q.unjudged.filter(({ ask }) => ask.id !== id)
  if (Q.current?.ask.id === id) stopCurrent()
}

/**
 * Answer a question: a copy of the conversation writes, and one with tools goes on when it asks for a lookup.
 *
 * Called by `pollSideQuestions` of register.ts for each new line. It returns when the answer is whole; the poll does not
 * wait for it.
 */
export async function askSide($: EngineInterface, ask: SideAsk, place: SidePlace): Promise<void> {
  if (Q.heard.includes(ask.id) || Q.rows.some(({ id }) => id === ask.id)) {
    // The HUD has not seen the receipt and wrote the line again: the same question, the same answer
    if (Q.current?.ask.id === ask.id) await publish($, Q.current)
    return
  }
  Q.heard = [...Q.heard.slice(-20), ask.id]
  const attempt = Q.cutOff?.id === ask.id ? Q.cutOff.attempt + 1 : 1
  let endSpoken = () => {}
  const spoken = new Promise<void>((resolve) => (endSpoken = resolve))
  const run: SideRun = {
    ask,
    place,
    attempt,
    rev: 0,
    raw: '',
    state: 'received',
    abort: new AbortController(),
    hasBegun: false,
    spoken,
    endSpoken,
  }
  if (ask.isSpoken) {
    dropSpoken()
    Q.spoken = run
    // Of now: until the copy asks for it the user may have gone to another tab of the same window
    if (ask.window) run.seen = pictureNow($, place.bridge, ask.window).catch(() => undefined)
  } else {
    stopSide()
    Q.current = run
    await publish($, run)
  }
  const limit = $.clock.after(ANSWER_LIMIT_MS, () => {
    // The HUD that would let it go has ended
    if (Q.spoken === run) dropSpoken()
    else if (isLive(run) && run.state !== 'looking') void fail($, run, null, `none after ${ANSWER_LIMIT_MS / 1000} s`)
  })
  try {
    await writeAnswer($, run)
  } finally {
    limit.cancel()
  }
}

/** Ask the copy without tools, once more after an error that may pass. */
async function writeAnswer($: EngineInterface, run: SideRun): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    const result = await askCopy($, run)
    if (!isLive(run)) return
    if (result.isAnswered) return finish($, run)
    const { status } = result
    const mayPass = result.isEmpty || (status !== null && WORTH_ANOTHER_TRY.has(status))
    if (attempt > 1 || !mayPass) return fail($, run, status, result.why)
    await $.clock.sleep(RETRY_AFTER_MS)
    if (!isLive(run)) return
    run.attempt += 1
    run.raw = ''
  }
}

type CopyResult = { isAnswered: true } | { isAnswered: false; isEmpty: boolean; status: number | null; why: string }

/** One request to a copy. Its text goes to the HUD as it comes. */
async function askCopy($: EngineInterface, run: SideRun): Promise<CopyResult> {
  // The microphone hears more than questions: a picture goes along only once the copy has asked for one ({@link seeWindow})
  if (run.ask.window && !run.picture && (!run.ask.isSpoken || run.maySee)) {
    const picture = await (run.seen ?? pictureOf($, run.place.bridge, run.ask.window))
    run.picture = picture && (await keepPicture($, run.place.bridge, run.ask.id, picture))
    if (!isLive(run)) return { isAnswered: false, isEmpty: false, status: null, why: 'withdrawn' }
  }
  const words = sidePrompt(run.ask, Q.earlier, run.place.work, run.maySee ? { ...run.picture, isAsked: true } : run.picture)
  const inConversation = await streamCopy($, run, { from: {} }, words)
  // A conversation without a request yet (right after /clear or a resume) has nothing to copy: the words of its messages do
  if (inConversation !== 'nothing to copy') return inConversation
  const model = await $.session.model()
  const plain = await streamCopy($, run, { model }, `${await recentWords($)}\n\n${words}`)
  return plain === 'nothing to copy' ? { isAnswered: false, isEmpty: false, status: null, why: plain } : plain
}

/** The last messages as text. */
async function recentWords($: EngineInterface): Promise<string> {
  const messages = await $.session.messages({ last: 20 }).catch(() => [])
  if (!Array.isArray(messages)) return ''
  const lines = messages.filter(({ text }) => text.trim() !== '').map(({ role, text }) => `${role}: ${text.trim().slice(0, 2000)}`)
  return lines.length === 0 ? '' : `The conversation so far\n${lines.join('\n')}`
}

async function streamCopy(
  $: EngineInterface,
  run: SideRun,
  request: { from: object } | { model: string },
  words: string,
): Promise<CopyResult | 'nothing to copy'> {
  try {
    const prompt = run.picture ? withPicture(words, run.picture) : words
    const stream = $.model.stream({ ...request, prompt, effort: 'low', maxTokens: ANSWER_TOKENS }, { signal: run.abort.signal })
    for await (const { text } of stream) {
      if (!isLive(run)) return { isAnswered: false, isEmpty: false, status: null, why: 'withdrawn' }
      hear(run, text)
      if (!isBeside(run)) void publish($, run)
      else if (run.state !== 'received') judgeSpoken($, run)
      checkPlace($, run)
      // The main conversation takes it from here, or nobody: nothing more of this copy is read
      if (WITHOUT_ANSWER.has(run.state) || readSide(run.raw, false).wantsPicture) return { isAnswered: true }
    }
    const result = await stream.result
    if (result.isAnswered) {
      if (run.raw.trim() !== '') return { isAnswered: true }
      return { isAnswered: false, isEmpty: true, status: null, why: 'empty' }
    }
    if (String(result.reason) === 'nothing-to-fork') return 'nothing to copy'
    const status = result.reason === 'api-error' && typeof result.status === 'number' ? result.status : null
    return { isAnswered: false, isEmpty: result.reason === 'empty-reply', status, why: result.reason }
  } catch (error: unknown) {
    // The engine refuses the call before a request goes out
    if ('from' in request && /nothing|fork|transcript|conversation/i.test(String(error))) return 'nothing to copy'
    return { isAnswered: false, isEmpty: false, status: null, why: String(error) }
  }
}

/** A message with the picture before the words about it. */
function withPicture(words: string, { data }: SidePicture) {
  const source = { type: 'base64' as const, media_type: 'image/jpeg' as const, data }
  return [{ role: 'user' as const, content: [{ type: 'image' as const, source }, { type: 'text' as const, text: words }] }]
}

/**
 * The copy points into its picture: take the window once more, so that the HUD can see whether the place still shows the same.
 * A terminal scrolls on while the copy writes.
 */
function checkPlace($: EngineInterface, run: SideRun): void {
  if (!run.picture || run.isTakenAgain || !/^@x\s*\d/m.test(run.raw)) return
  run.isTakenAgain = true
  void lookAgain($, run.place.bridge, run.ask.id)
}

/** Nothing more is read of a copy that wrote one of these: the main conversation has the question, or it was none. */
const WITHOUT_ANSWER: ReadonlySet<SideState> = new Set(['handed', 'none', 'next'])

/** Take a piece of text in, and say what it makes of the answer. */
function hear(run: SideRun, piece: string): void {
  run.raw += piece
  run.hasBegun = true
  const { alone, isMain, text } = readSide(run.raw, false)
  if (isMain) run.state = 'handed'
  // Of a spoken question alone, and as its first word
  else if (alone && isBeside(run)) run.state = alone
  else if (text.trim() !== '') run.state = 'writing'
}

/** The copy without tools has written all of its text. */
async function finish($: EngineInterface, run: SideRun): Promise<void> {
  // A spoken question goes no further until the user has said no more
  if (isBeside(run)) await run.spoken
  if (!isLive(run)) return
  const { alone, isMain, look, text, wantsPicture } = readSide(run.raw, true)
  // It stays beside: only with the picture does the copy know whether the words were a question
  if (wantsPicture && run.ask.isSpoken && run.ask.window && !run.maySee) return seeWindow($, run)
  if (isBeside(run)) {
    if (alone) {
      run.state = alone
      return judgeSpoken($, run)
    }
    promoteSpoken(run)
  }
  if (isMain) {
    run.state = 'handed'
    await publish($, run)
    if (Q.current === run) Q.current = undefined
    return
  }
  if (look !== undefined) return lookUp($, run, look)
  if (words(text) === '') return fail($, run, null, 'the copy wrote no answer')
  await settle($, run, text)
}

/** A spoken question whose answer is in the window in front, where its list says too little: ask once more, with a picture. */
async function seeWindow($: EngineInterface, run: SideRun): Promise<void> {
  run.maySee = true
  run.attempt += 1
  run.raw = ''
  run.state = 'received'
  await writeAnswer($, run)
}

/** The answer is whole: the HUD hears it, the Answers area keeps it, and the main conversation knows of it. */
async function settle($: EngineInterface, run: SideRun, text: string): Promise<void> {
  run.state = 'done'
  // The last piece is worth a second try: the HUD waits for it, and then says that no answer came
  const isPublished = (await publish($, run)) || (await publish($, run))
  // Taken back in the meantime: the user has not read it, so nobody is told of it
  if (Q.current !== run) return
  if (!isPublished) return fail($, run, null, 'its last piece could not be written')
  const answer = words(text)
  keepRow(run, answer, 'done')
  Q.earlier = [...Q.earlier, { question: run.ask.question, answer }].slice(-EARLIER_LIMIT)
  Q.current = undefined
  letGoOfPicture(run)
  if (!(await run.place.isStillOwner())) return
  // A row starts no turn. Without it the main conversation would answer from something else than the user was told
  const row = `[HUD] For your record. The user asked beside your work: 「${run.ask.question.trim()}」. A copy of you answered: 「${answer}」. Do not answer it again; keep to it, or correct it when it is wrong.`
  for (let attempt = 1; attempt <= 3; attempt++) {
    const why = await $.session
      .append({ message: { type: 'user', content: [{ type: 'text', text: row }] } })
      .then((result) => result?.deny, String)
    if (why === undefined) return
    if (attempt === 3) return run.place.log(`the main conversation was not told of a Side answer: ${why}`)
    await $.clock.sleep(RETRY_AFTER_MS)
    if (!(await run.place.isStillOwner())) return
  }
}

/** The words of an answer without its targets. */
function words(text: string): string {
  const lines = text.split('\n').map((line) => line.trim())
  return lines.filter((line) => line !== '' && !line.startsWith('@')).join('\n')
}

function keepRow(run: SideRun, text: string, state: SideRow['state']): void {
  const row = { id: run.ask.id, question: run.ask.question.trim().slice(0, 2000), text, at: Date.now(), state }
  Q.rows = [...Q.rows.filter(({ id }) => id !== row.id), row].slice(-ROWS_LIMIT)
}

async function fail($: EngineInterface, run: SideRun, status: number | null, why: string): Promise<void> {
  if (isBeside(run)) await run.spoken
  if (isBeside(run)) promoteSpoken(run)
  if (Q.current !== run) return
  run.place.log(`a Side question got no answer: ${why}${status === null ? '' : ` (${status})`}`)
  run.state = 'failed'
  run.status = status
  await publish($, run)
  if (Q.current !== run) return
  keepRow(run, '', 'failed')
  stopCurrent()
}

/**
 * Write how far an answer is. One write after the other, and the newest one alone: a write that waited behind a slow one is
 * passed over once another came. A question that is no longer the current one, or whose walkthrough another session took,
 * writes nothing.
 *
 * @returns False when the file could not be written.
 */
function publish($: EngineInterface, run: SideRun): Promise<boolean> {
  run.rev += 1
  const { rev, attempt, state, looking, status, picture } = run
  const answer = {
    v: 1,
    id: run.ask.id,
    attempt,
    rev,
    text: readSide(run.raw, state === 'done' || state === 'looking').text,
    state,
    ...(looking === undefined ? {} : { looking }),
    ...(status === undefined ? {} : { status }),
    ...(picture
      ? { picture: { width: picture.width, height: picture.height, frame: picture.window.frame, window: picture.window.number, file: picture.file, now: nowFile(picture) } }
      : {}),
  }
  Q.writes = Q.writes.then(async () => {
    if (rev < run.rev || Q.current !== run || !(await run.place.isStillOwner())) return true
    await writeWhole($, `${run.place.bridge}/side-answer.json`, answer)
    return true
  }).catch(() => false)
  return Q.writes
}

/**
 * Say in a file of its own that a spoken question arrived, or that it was none. The answer's file belongs to the question
 * that is answered: the HUD may still be drawing from it.
 */
async function writeVerdict($: EngineInterface, run: SideRun): Promise<void> {
  const { ask, place, state } = run
  const verdict = { id: ask.id, state, ...(state === 'next' ? { card: ask.card } : {}) }
  // The last five, so that one written right after another is seen too
  Q.verdicts = [...Q.verdicts.filter(({ id }) => id !== ask.id), verdict].slice(-5)
  const write = (): Promise<boolean> => {
    const { verdicts } = Q
    Q.writes = Q.writes.then(async () => {
      if (await place.isStillOwner()) await writeWhole($, `${place.bridge}/side-spoken.json`, { v: 1, verdicts })
      return true
    }).catch(() => false)
    return Q.writes
  }
  // Worth a second try, as an answer's last piece is: without it the HUD would say that nothing came
  if (!(await write())) await write()
}

/** By a rename, so that the HUD never reads half a file. */
async function writeWhole($: EngineInterface, file: string, value: object): Promise<void> {
  await $.fs.write(`${file}.part`, JSON.stringify(value))
  await $.fs.rename(`${file}.part`, file)
}

// A copy with tools

/** Let a copy with tools look something up and answer. */
async function lookUp($: EngineInterface, run: SideRun, looking: string): Promise<void> {
  const prompt = lookupPrompt(run.ask, Q.earlier, run.place.work, looking)
  run.state = 'looking'
  run.looking = looking
  run.attempt += 1
  run.raw = ''
  await publish($, run)
  if (Q.current !== run) return
  // Before the start, which may hang as well
  $.clock.after(LOOKUP_LIMIT_MS, () => void fail($, run, null, `no lookup is done after ${LOOKUP_LIMIT_MS / 1000} s`))
  const starting = $.agent.spawn({ subagentType: 'fork', description: 'side question', prompt })
  Q.starting = starting
  try {
    const spawned = await starting
    if (spawned.agentId === undefined) return fail($, run, null, `no copy with tools: ${spawned.deny ?? 'without an id'}`)
    Q.copies.set(spawned.agentId, run)
  } catch (error: unknown) {
    return fail($, run, null, `no copy with tools: ${String(error)}`)
  } finally {
    if (Q.starting === starting) Q.starting = undefined
  }
}

/**
 * Whether an agent is a copy that this plugin started, also one from before a reload, or one whose start has not said its id
 * yet. This plugin starts no other agents.
 */
async function isCopy($: EngineInterface, agentId: string): Promise<boolean | undefined> {
  if (Q.copies.has(agentId)) return true
  if (Q.others.has(agentId)) return false
  const agents = await $.agent.list().catch(() => undefined)
  if (!agents) return undefined
  const found = agents.find(({ id }) => id === agentId)
  // The engine's own agents and a workflow's stand in no list; one of ours is missing only while it is being started
  if (!found) return Q.starting ? undefined : false
  if (found.spawnedBy === $.plugin.name) return true
  Q.others.add(agentId)
  return false
}

/** The question a copy with tools answers; undefined for every other agent. */
async function runOfCopy($: EngineInterface, agentId: string): Promise<SideRun | undefined> {
  // It may have begun before the engine said its name. Never for long: the start itself may wait for this very call
  if (!Q.copies.has(agentId) && Q.starting) {
    await Promise.race([Q.starting.catch(() => undefined), $.clock.sleep(STARTING_LIMIT_MS)])
  }
  return Q.copies.get(agentId)
}

/**
 * What a copy with tools hears for a call of a tool: only what reads, and nothing once its question is over.
 *
 * Asked first in the `tool.call` hook of register.ts, as a plugin has one hook for an event.
 *
 * @returns The refusal; `may` for a call that goes on, whatever the rules of a walkthrough say; undefined for a call that no
 *   copy makes.
 */
export async function copyMayCall(
  $: EngineInterface,
  agentId: string | undefined,
  tool: string,
  input: Record<string, unknown>,
): Promise<{ deny: string } | 'may' | undefined> {
  if (agentId === undefined) return undefined
  const run = await runOfCopy($, agentId)
  const withdrawn = { deny: 'the question was withdrawn: end now' }
  if (!run) {
    const isOurs = await isCopy($, agentId)
    if (isOurs) return withdrawn
    // Nobody can say whose agent it is, and one of ours may be out, perhaps from before a reload: until that is known it only
    // reads, as ours do
    const mayBeOurs = isOurs === undefined && (Q.starting !== undefined || Q.copies.size > 0 || Date.now() < Q.strayUntil)
    return mayBeOurs && !sideMayUse(tool, input) ? { deny: 'it is not known yet who asks: try again in a moment' } : undefined
  }
  if (!(await run.place.isStillOwner()) || Q.current !== run) return withdrawn
  // What it said before this call is no answer: the screen says again that something is looked up
  if (run.raw !== '') {
    run.raw = ''
    run.attempt += 1
    run.state = 'looking'
    void publish($, run)
  }
  return sideMayUse(tool, input) ? 'may' : { deny: 'this copy only reads' }
}

/**
 * One request of a subagent: a copy's runs at low effort and its text goes to the HUD; every other one passes untouched.
 *
 * Called by the `turn.step` hook of mirror.ts for every subagent.
 */
export async function* stepOfAgent($: EngineInterface, e: TurnStepInput, next: NextStep): StepStream {
  const run = e.agentId === undefined ? undefined : await runOfCopy($, e.agentId)
  if (!run) return yield* next(e)
  // What it wrote before a call of a tool was no answer yet
  if (run.raw !== '') {
    run.raw = ''
    run.attempt += 1
    run.state = 'looking'
  }
  const stream = next({ ...e, effort: 'low' })
  for await (const chunk of stream) {
    if (chunk.kind === 'text' && Q.current === run) {
      hear(run, chunk.text)
      void publish($, run)
    }
    yield chunk
  }
  return await stream.result
}

/** A copy with tools has ended: its last words are the answer. Called by the `turn.complete` hook of register.ts. */
export async function endCopy($: EngineInterface, agentId: string): Promise<void> {
  const run = Q.copies.get(agentId)
  if (!run || Q.current !== run) return
  const { text } = readSide(run.raw, true)
  if (words(text) === '') await fail($, run, null, 'the copy with tools wrote nothing')
  else await settle($, run, text)
}

/**
 * Whether the report of an agent is a copy's. Its answer went to the HUD, and the main conversation got a row about it: a
 * report would start a turn there.
 *
 * Asked by the `agent.report` hook of register.ts.
 */
export async function isReportOfCopy($: EngineInterface, agentId: string): Promise<boolean> {
  return (await isCopy($, agentId)) === true
}
