// The Bridge owns these wire types. The live document writer checks them against the protocol.
type Prompt = {
  kind: 'prompt'
  id: number
  text: string
  deliveredAt: number
  sentAt?: number
  context?: string
  readAt?: number
}
type End = 'turn' | 'wait' | 'stop'
type Answer = {
  id: number
  items: (Prompt | { kind: 'reply'; text: string; at: number })[]
  readAt?: number
  isCut?: boolean
  end?: { at: number; reason: End }
}
type AnswerRequest = { answer: Answer; lastPromptId: number }

// Only the owning Session writes these. Offsets belong to one inbox generation.
const replyLimit = 12000
let generation: string | undefined
let answers: Answer[] = []
let restoredInboxOffset: number | undefined
let submitted: { answer: Answer; afterTurn?: string } | undefined
// The preceding turn can still be unwinding after the engine accepts a queued Prompt.
let queuedAfter: string | undefined

/** Clear the old generation on takeover or truncation. An unanchored writer must leave the live file alone. */
export function anchorAnswers(owner: string | undefined) {
  generation = owner
  answers = []
  restoredInboxOffset = undefined
  submitted = undefined
  queuedAfter = undefined
}

/**
 * Attach unfinished history to a request that began before reload or submission finished.
 * Keep the newer object because a running request can still be writing into it.
 */
function resumeAnswer(open: Answer, current: Answer) {
  // A request carrying a newer delivery also saw the earlier Prompts in this Session.
  let remaining = open.isCut ? 0 : replyLimit
  for (const item of open.items) {
    if (item.kind === 'prompt') item.readAt ??= current.readAt
    else remaining = Math.max(0, remaining - item.text.length)
  }
  current.id = open.id
  current.readAt = open.readAt ?? current.readAt
  // Enforce the same reply limit across both parts without losing subsequent Prompts.
  const later = current.items.filter((item) => {
    if (item.kind === 'prompt') return true
    if (item.text.length > remaining) {
      item.text = answerText(item.text, remaining)
      current.isCut = true
      remaining = 0
    } else {
      remaining -= item.text.length
    }
    return item.text.length > 0
  })
  current.items = [...open.items, ...later]
  if (open.isCut) current.isCut = true
}

/** Finish a reload without dropping Prompts or the request already answering them during a read failure. */
export function restoreAnswers(owner: string, offset: number, previous?: string) {
  // An inbox reset during the read already started a new list.
  if (generation !== undefined) return
  generation = owner
  // The HUD can distinguish a missing saved Answer from an ack ahead of the next live write.
  restoredInboxOffset = offset
  if (!previous) return
  try {
    const live = JSON.parse(previous) as { answerOwner?: string; answers?: Answer[] }
    if (live.answerOwner === owner && Array.isArray(live.answers)) {
      // A half-written document or a stale schema must never block delivery.
      const saved = live.answers.filter(
        (answer) => Array.isArray(answer?.items) && answer.items[0]?.kind === 'prompt',
      )
      // Older replies yielded already. Only an unfinished Answer continues into the new deliveries.
      const open = saved.at(-1)
      const first = answers[0]
      if (open && !open.end && first && answers.length < 5) {
        resumeAnswer(open, first)
        saved.pop()
      }
      answers = [...saved, ...answers].slice(-5)
    }
  } catch {
    // Keep any deliveries already made during the reload.
  }
}

/** Keep the live file intact until the ownership poll has read both the inbox cursor and any saved Answers. */
export function answerState() {
  if (generation === undefined) return
  return { answerOwner: generation, answers, restoredInboxOffset }
}

/** Build one context line from the HUD's snapshot. Neither a card press nor a plain legacy line needs one. */
export function screenContext(line: Record<string, unknown>) {
  const fields = [line.step, line.page, line.note].filter(
    (x): x is string => typeof x === 'string' && x.length > 0,
  )
  return line.card || !fields.length
    ? ''
    : '\n[HUD] On screen when this was written: ' + fields.join(', ').replace(/[\r\n]+/g, ' ')
}

/** Keep the HUD's live document readable when a Prompt or reply limit falls inside a surrogate pair. */
function answerText(text: string, limit: number): string {
  return text.slice(0, limit).replace(/[\uD800-\uDBFF]$/, '')
}

/**
 * Stage a delivery just before calling the engine. It may already start the
 * first request before it returns. The inbox poll clears a rejected attempt.
 * @param afterTurn - The stopped turn that must not read or finish this Prompt.
 */
export function stagePrompt(id: number, text: string, line: Record<string, unknown>, afterTurn?: string) {
  const page = typeof line.page === 'string' ? line.page.match(/^ページ [0-9]+/)?.[0] : undefined
  const context = line.note ? 'メモ' : page
  const prompt: Prompt = {
    kind: 'prompt',
    id,
    text: answerText(typeof line.typed === 'string' ? line.typed : text, 2000),
    deliveredAt: Date.now(),
    ...(context ? { context } : {}),
    ...(typeof line.at === 'number' ? { sentAt: line.at } : {}),
  }
  // Capture early requests here, outside the live document, until the engine accepts this line.
  submitted = { answer: { id, items: [prompt] }, afterTurn }
}

/** Publish a successful delivery together with any early reply. Discard the whole attempt on rejection. */
export function acceptPrompt(drop = false) {
  const staged = submitted
  submitted = undefined
  if (!staged || drop) return
  const { afterTurn, answer } = staged
  // The abort can still be in flight. Separate the two Answers only after acceptance.
  if (afterTurn !== undefined) endAnswer('stop', afterTurn)
  const last = answers.at(-1)
  if (last && !last.end) {
    // Preserve the object a running request still writes to.
    if (answer.readAt === undefined) last.items.push(...answer.items)
    else {
      resumeAnswer(last, answer)
      answers[answers.length - 1] = answer
    }
  } else {
    queuedAfter = afterTurn
    answers.push(answer)
    if (answers.length > 5) answers.shift()
  }
}

/**
 * Capture the last Prompt each watched main request saw. A second delivery in
 * the same millisecond cannot make a request that's already running its own.
 */
export function readPrompts(turnId: string): AnswerRequest | undefined {
  if ((submitted ? submitted.afterTurn : queuedAfter) === turnId) return
  const current = submitted?.answer ?? answers.at(-1)
  if (!current || current.end) return
  const now = Date.now()
  current.readAt ??= now
  let lastPromptId = current.id
  for (const item of current.items) {
    if (item.kind !== 'prompt') continue
    item.readAt ??= now
    lastPromptId = item.id
  }
  return { answer: current, lastPromptId }
}

/** Place each completed text block after the Prompts the watched request saw, before later deliveries. */
export function writeReply(request: AnswerRequest | undefined, text: string) {
  if (!request) return
  const { answer, lastPromptId } = request
  // A rejected attempt can finish streaming after a retry of the same byte id.
  if (answer !== submitted?.answer && answer !== answers.at(-1)) return
  if (answer.end || answer.isCut || !text.trim()) return
  const remaining =
    replyLimit - answer.items.reduce((sum, item) => sum + (item.kind === 'reply' ? item.text.length : 0), 0)
  const kept = answerText(text, remaining)
  if (kept.length < text.length) answer.isCut = true
  if (!kept) return
  // Prompt IDs are inbox byte offsets. Two deliveries can share a timestamp.
  const next = answer.items.findIndex((item) => item.kind === 'prompt' && item.id > lastPromptId)
  answer.items.splice(next < 0 ? answer.items.length : next, 0, { kind: 'reply', text: kept, at: Date.now() })
}

/** Select the Answer under way, including a delivery the engine read before accepting it. */
function currentAnswer(turnId?: string) {
  // A request can even reach its Yield before submit returns. The preceding Stop still
  // targets only the older Answer, whether its abort or turn.complete arrives first.
  const early =
    submitted?.answer.readAt !== undefined && (turnId === undefined || turnId !== submitted.afterTurn)
  if (!early && turnId !== undefined && turnId === queuedAfter) return
  return early ? submitted?.answer : answers.at(-1)
}

/** Bind a possible foreground wait to the Prompt the tool ran for, even across slow Bash startup. */
export function waitForAnswer() {
  const answer = currentAnswer()
  const last = answer?.items.findLast((item) => item.kind === 'prompt')
  if (!answer || answer.end || last?.readAt === undefined) return
  return () => {
    if (currentAnswer() === answer && answer.items.findLast((item) => item.kind === 'prompt') === last)
      endAnswer('wait')
  }
}

/** Signal a Yield only after the model saw every Prompt, unless Stop interrupted the turn. */
export function endAnswer(reason: End, turnId?: string) {
  const current = currentAnswer(turnId)
  if (!current || current.end) return
  if (reason !== 'stop' && current.items.some((item) => item.kind === 'prompt' && item.readAt === undefined))
    return
  current.end = { at: Date.now(), reason }
}
