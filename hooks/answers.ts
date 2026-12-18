import type { Answer, LiveDocument } from '../packages/protocol/src/index'

type Prompt = Extract<Answer['items'][number], { kind: 'prompt' }>
type End = NonNullable<Answer['end']>['reason']

// Only the owning Session writes these. Offsets belong to one inbox generation.
let generation = ''
let answers: Answer[] = []
let submitted: Prompt | undefined

/** Anchor the answers beside the inbox cursor, including a plugin reload in the same walkthrough. */
export function anchorAnswers(owner: string, previous?: string) {
  generation = owner
  answers = []
  submitted = undefined
  if (!previous) return
  try {
    const live = JSON.parse(previous) as LiveDocument
    if (live.answerOwner === owner && Array.isArray(live.answers)) {
      // A half-written document or a stale schema must never block delivery.
      answers = live.answers
        .filter((answer) => Array.isArray(answer?.items) && answer.items[0]?.kind === 'prompt')
        .slice(-5)
    }
  } catch {
    // The next successful delivery starts the list.
  }
}

/** The live writer publishes accepted messages only. */
export function answerState() {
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
    text: (typeof line.typed === 'string' ? line.typed : text).slice(0, 2000),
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
export function readPrompts() {
  acceptPrompt()
  const current = answers.at(-1)
  if (!current || current.end) return
  const now = Date.now()
  current.readAt ??= now
  for (const item of current.items) {
    if (item.kind === 'prompt') item.readAt ??= now
  }
  return current
}

/** Add only a complete text block from the request that saw this Answer. */
export function writeReply(answer: Answer | undefined, text: string) {
  if (!answer || answer !== answers.at(-1) || answer.end || answer.isCut || !text.trim()) return
  const remaining =
    12000 - answer.items.reduce((sum, item) => sum + (item.kind === 'reply' ? item.text.length : 0), 0)
  const kept = text.slice(0, remaining).replace(/[\uD800-\uDBFF]$/, '')
  if (kept.length < text.length) answer.isCut = true
  if (kept) answer.items.push({ kind: 'reply', text: kept, at: Date.now() })
}

/** Signal a Yield only after the model saw every Prompt, unless Stop interrupted the turn. */
export function endAnswer(reason: End) {
  const current = answers.at(-1)
  if (!current || current.end) return
  if (reason !== 'stop' && current.items.some((item) => item.kind === 'prompt' && item.readAt === undefined))
    return
  current.end = { at: Date.now(), reason }
}
