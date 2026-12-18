import type { Answer, LiveDocument } from '../packages/protocol/src/index'

type Prompt = Extract<Answer['items'][number], { kind: 'prompt' }>
type End = NonNullable<Answer['end']>['reason']
type AnswerRequest = { answer: Answer; lastPromptId: number }

// Only the owning Session writes these. Offsets belong to one inbox generation.
let generation: string | undefined
let answers: Answer[] = []
let submitted: Prompt | undefined

/** Clear the old generation on takeover or truncation. An unanchored writer must leave the live file alone. */
export function anchorAnswers(owner: string | undefined) {
  generation = owner
  answers = []
  submitted = undefined
}

/** Finish a reload without dropping Prompts or the request already answering them during a read failure. */
export function restoreAnswers(owner: string, previous?: string) {
  // An inbox reset during the read already started a new list.
  if (generation !== undefined) return
  generation = owner
  if (!previous) return
  try {
    const live = JSON.parse(previous) as LiveDocument
    if (live.answerOwner === owner && Array.isArray(live.answers)) {
      // A half-written document or a stale schema must never block delivery.
      const saved = live.answers.filter((answer) => Array.isArray(answer?.items) && answer.items[0]?.kind === 'prompt')
      // Preserve the identity of a pending request's Answer so its later reply still attaches.
      answers = [...saved, ...answers].slice(-5)
    }
  } catch {
    // Keep any deliveries already made during the reload.
  }
}

/** Keep the live file intact until the ownership poll has read both the inbox cursor and any saved Answers. */
export function answerState() {
  if (generation === undefined) return
  return { answerOwner: generation, answers }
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
 * Stage an idle submission just before calling the engine. It may already start the
 * first request before it returns. The inbox poll clears a rejected attempt.
 */
export function stagePrompt(id: number, text: string, line: Record<string, unknown>) {
  const page = typeof line.page === 'string' ? line.page.match(/^ページ [0-9]+/)?.[0] : undefined
  const context = line.note ? 'メモ' : page
  submitted = {
    kind: 'prompt',
    id,
    text: answerText(typeof line.typed === 'string' ? line.typed : text, 2000),
    deliveredAt: Date.now(),
    ...(context ? { context } : {}),
    ...(typeof line.at === 'number' ? { sentAt: line.at } : {}),
  }
}

/** Commit a delivery on success or on the first request carrying it. */
export function acceptPrompt(drop = false) {
  const prompt = submitted
  submitted = undefined
  if (!prompt || drop) return
  const last = answers.at(-1)
  if (last && !last.end) last.items.push(prompt)
  else {
    answers.push({ id: prompt.id, items: [prompt] })
    if (answers.length > 5) answers.shift()
  }
}

/**
 * Capture the last Prompt each watched main request saw. A second delivery in
 * the same millisecond cannot make a request that's already running its own.
 */
export function readPrompts(): AnswerRequest | undefined {
  acceptPrompt()
  const current = answers.at(-1)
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
  if (answer !== answers.at(-1) || answer.end || answer.isCut || !text.trim()) return
  const remaining =
    12000 - answer.items.reduce((sum, item) => sum + (item.kind === 'reply' ? item.text.length : 0), 0)
  const kept = answerText(text, remaining)
  if (kept.length < text.length) answer.isCut = true
  if (!kept) return
  // Prompt IDs are inbox byte offsets. Two deliveries can share a timestamp.
  const next = answer.items.findIndex(item => item.kind === 'prompt' && item.id > lastPromptId)
  answer.items.splice(next < 0 ? answer.items.length : next, 0, { kind: 'reply', text: kept, at: Date.now() })
}

/** Signal a Yield only after the model saw every Prompt, unless Stop interrupted the turn. */
export function endAnswer(reason: End) {
  const current = answers.at(-1)
  if (!current || current.end) return
  if (reason !== 'stop' && current.items.some((item) => item.kind === 'prompt' && item.readAt === undefined))
    return
  current.end = { at: Date.now(), reason }
}
