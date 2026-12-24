import type { EngineInterface, Register, RenderPropsOf, TurnStepChunk, TurnStepInput } from 'claude-code'

import type { LiveDocument, Row, Text, ToolCall, TranscriptDocument } from '../packages/protocol/src/index'
import { answerState, readPrompts, writeReply } from './answers'
import { noteMainLoopRequest } from './rulesRecord'
import { noteTimingReplyText, noteTimingRequest, stateHome } from './timing'

/**
 * What the Bridge writes for the Mirror: the Session's conversation as Rows, and the live state the
 * Spinner line and the footer are drawn from (the documents of `packages/protocol`).
 *
 * How it knows what to write: Claude Code raises a drawing event for every row of its terminal UI
 * and hands the row's own data with it (a prompt's text, a tool call's input and result, the
 * spinner's word and mode). The hooks here only watch those events (every drawing passes on
 * untouched), keep the newest data of each row in the order the terminal shows them, and write it
 * out a few times a second while a HUD of this Session is running.
 *
 * Files, in the state folder's `bridge/`:
 * - `mirror-transcript.json`  mod → HUD  the Transcript (TranscriptDocument)
 * - `mirror-live.json`        mod → HUD  what changes while a turn runs (LiveDocument)
 */

type On = Parameters<Register>[0]

/** Rows kept; older ones are dropped from the start and counted. */
export const ROW_LIMIT = 400
/** A long text inside a tool's input or result keeps this much: more than any Row shows. */
const HEAD_LINES = 40
const HEAD_CHARS = 6000
/** A prompt's or a reply's text keeps this much. */
const TEXT_CHARS = 60_000
/** A list inside a tool's input or result keeps this many items. */
const LIST_ITEMS = 200
/** Drawings closer together than this belong to one pass of the terminal over its rows. */
const PASS_GAP_MS = 80
/** A pass that drew at least this many rows is a redraw of rows in their order, not one row changing. */
const REDRAW_ROWS = 3
/** How far back a prompt looks for an earlier drawing of itself. */
const SAME_PROMPT_REACH = 60
/** The terminal draws this much of a line a plugin logged. */
const LOG_CHARS = 2000
/** A message's id without its last group: the ids of one message's drawings share it. */
const ID_STEM_CHARS = 24
/** Thinking that ended this long ago and that no run took belongs to no run that appears now. */
const THOUGHT_FRESH_MS = 5000
/** A run drawn this little before its thinking was known to have ended still takes that thinking. */
const THOUGHT_SLACK_MS = 300

/**
 * Cut a long text down to its head and say how long the whole was. The text is kept as it is: a value is
 * masked only when the Explainer is exported as a Handout (issue 113).
 *
 * Why it exists: a tool's result can be megabytes, and a Row shows its first lines and a count of
 * the rest. Called by {@link clipValue} for every text of a tool's input and result.
 *
 * @param text - The text as the tool has it.
 * @param maxLines - Lines to keep.
 * @param maxChars - Characters to keep.
 * @returns The text itself when it is short, else its head with the whole text's line and character counts.
 *
 * @example
 * clipText('a\nb\nc', 2, 100) // { head: 'a\nb', lines: 3, chars: 5 }
 */
export function clipText(text: string, maxLines = HEAD_LINES, maxChars = HEAD_CHARS): Text {
  let lines = 1
  let cut = -1
  // Count the lines without splitting the text: it may be megabytes
  for (let at = text.indexOf('\n'); at !== -1; at = text.indexOf('\n', at + 1)) {
    if (lines === maxLines && cut === -1) cut = at
    lines += 1
  }
  if (cut === -1 && text.length <= maxChars) return text
  const end = Math.min(cut === -1 ? text.length : cut, maxChars)
  return { head: text.slice(0, end), lines, chars: text.length }
}

/**
 * A tool's input or result as a Row carries it: every long text clipped, every long list cut, with
 * `{ __dwMore: n }` as the last item of a cut list (n items were left out).
 *
 * Called by {@link buildRow} for the `input` and `output` of tool calls.
 *
 * @param value - The value as Claude Code hands it to its own row.
 * @returns A copy that is safe and small enough for the HUD.
 */
export function clipValue(value: unknown, depth = 0): unknown {
  if (typeof value === 'string') return clipText(value)
  if (value === null || typeof value !== 'object') return value
  // Deeper than any tool's result goes: left out rather than walked forever
  if (depth >= 8) return undefined
  if (Array.isArray(value)) {
    const kept: unknown[] = value.slice(0, LIST_ITEMS).map((item) => clipValue(item, depth + 1))
    if (value.length > LIST_ITEMS) kept.push({ __dwMore: value.length - LIST_ITEMS })
    return kept
  }
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, clipValue(item, depth + 1)]))
}

/** Where the rows stand, and what the terminal's current pass over them has drawn so far. */
export type Placement = {
  /** Row ids, oldest row first. */
  order: string[]
  /** When the last row was drawn, and which. */
  lastAt: number
  lastId: string | undefined
  /** Rows the current pass has drawn. */
  passCount: number
  /** Rows new to us that the current pass drew before any row we already held. */
  leading: string[]
}

/** An empty {@link Placement}. */
export function newPlacement(): Placement {
  return { order: [], lastAt: 0, lastId: undefined, passCount: 0, leading: [] }
}

/**
 * Give a row that was just drawn its place among the rows.
 *
 * Why it exists: a drawing event says which row was drawn, not where it stands. Usually a new row
 * is the newest and goes last. But the terminal also redraws many rows at once, top to bottom
 * (after a resize, when the plugin loads), and such a pass can hold rows we have not seen that
 * stand between or before rows we have: those take the place the pass shows. Called by
 * {@link capture} for every row drawn.
 *
 * @param placement - Where the rows stand; changed in place.
 * @param id - The row that was drawn.
 * @param now - When, in milliseconds.
 */
export function place(placement: Placement, id: string, now: number) {
  const inPass = now - placement.lastAt <= PASS_GAP_MS
  if (!inPass) {
    placement.passCount = 0
    placement.leading = []
  }
  const at = placement.order.indexOf(id)
  if (at !== -1) {
    // A row we hold: new rows this pass drew before it stand before it, not at the end
    const first = placement.leading[0]
    if (first !== undefined && placement.order.indexOf(first) > at) {
      const moved = new Set(placement.leading)
      placement.order = placement.order.filter((row) => !moved.has(row))
      placement.order.splice(placement.order.indexOf(id), 0, ...placement.leading)
    }
    placement.leading = []
  } else {
    const anchor = inPass && placement.lastId !== undefined ? placement.order.indexOf(placement.lastId) : -1
    if (anchor !== -1 && placement.passCount >= REDRAW_ROWS - 1) {
      // In a redraw: right after the row the pass drew just before it
      placement.order.splice(anchor + 1, 0, id)
      if (placement.lastId !== undefined && placement.leading.includes(placement.lastId))
        placement.leading.push(id)
    } else {
      placement.order.push(id)
      // Still before any row we held: if such a row follows in this pass, these go before it
      if (placement.passCount === placement.leading.length) placement.leading.push(id)
    }
  }
  placement.passCount += 1
  placement.lastAt = now
  placement.lastId = id
}

/** A row as the terminal last drew it: which of its components, and the data it was handed. */
type Captured =
  | { component: 'UserMessage'; props: RenderPropsOf['UserMessage'] }
  | { component: 'AssistantMessage'; props: RenderPropsOf['AssistantMessage'] }
  | {
      component: 'ToolUse'
      props: RenderPropsOf['ToolUse']
      result?: RenderPropsOf['ToolResult']
      runningSince?: number
      ranMs?: number
    }
  | { component: 'ToolGroup'; props: RenderPropsOf['ToolGroup']; thoughtMs?: number }
  | { component: 'Log'; plugin: string; text: string }
  | { component: 'CommandOutput'; props: RenderPropsOf['CommandOutput'] }
  | {
      component: 'TurnDuration'
      props: RenderPropsOf['TurnDuration']
      finishedAt?: number
      stillRunning?: string
    }
  | { component: 'InfoNotice'; props: RenderPropsOf['InfoNotice'] }

/** The Bridge's memory of the Mirror; module variables start over on every reload. */
const M = {
  captured: new Map<string, Captured>(),
  firstSeen: new Map<string, number>(),
  // Only the call ids survive reload. An old fold must never hide a new drawing.
  foldedCalls: new Set<string>(),
  placement: newPlacement(),
  dropped: 0,
  /** Rows whose data changed since they were last built into a Row. */
  stale: new Set<string>(),
  built: new Map<string, Row>(),
  transcriptChanged: false,
  transcriptWritten: false,
  live: { v: 1, isBusy: false } as LiveDocument,
  liveWritten: '',
  /** The running turn of the main loop: its id, the length of its finished responses, and of the one arriving. */
  turn: undefined as string | undefined,
  /** The running turn's id when /desktop-walkthrough started it: its steps take the walkthrough's effort before dw go. */
  commandTurn: undefined as string | undefined,
  /** True once a step of {@link M.commandTurn} found this Session owning a live HUD (issue 181). */
  commandTurnOwned: false,
  finishedLength: 0,
  arrivingLength: 0,
  /** When the last turn ended: a turn-duration row drawn right after it ended then. */
  turnEndedAt: 0,
  flushing: false,
  /** Which folded run holds each tool call: the call's id, then the run's row id. */
  foldedInto: new Map<string, string>(),
  /** The run that is live now: the model's next thinking and calls join it. */
  liveGroup: undefined as string | undefined,
  /** The run that was drawn first most recently, and when. */
  newestGroup: undefined as { id: string; at: number } | undefined,
  /** Thinking of the main loop that ended and that no run has taken yet. */
  pendingThought: undefined as { ms: number; at: number } | undefined,
  /** Lines plugins logged so far: each gets a row id of its own. */
  logCount: 0,
  /** Messages the terminal drew again under a second id: that id, then the id their row is kept under. */
  aliases: new Map<string, string>(),
}

/** Text of a prompt or reply as a Row carries it: an extreme length cut. */
function rowText(text: string): string {
  return text.length > TEXT_CHARS ? `${text.slice(0, TEXT_CHARS)}…` : text
}

/** A tool call as a Row carries it. */
function toolCall(call: {
  tool: string
  input: unknown
  isRunning: boolean
  isErrored: boolean
  isInterrupted: boolean
  output?: unknown
  ranMs?: number | undefined
}): ToolCall {
  return {
    tool: call.tool,
    input: clipValue(call.input),
    isRunning: call.isRunning,
    isErrored: call.isErrored,
    isInterrupted: call.isInterrupted,
    ...(call.output === undefined ? {} : { output: clipValue(call.output) }),
    ...(call.ranMs === undefined ? {} : { ranMs: call.ranMs }),
  }
}

/** How a background task ended, in the words the protocol has for it. */
function taskStatus(status: string | undefined): 'completed' | 'failed' | 'killed' | undefined {
  return status === 'completed' || status === 'failed' || status === 'killed' ? status : undefined
}

/**
 * Build the Row the Mirror draws from what the terminal handed its own row.
 *
 * Called by {@link flushMirror} for every row whose data changed since the last write.
 *
 * @param id - The row's id.
 * @param captured - The component and its data.
 * @returns The Row, or undefined for a row that draws nothing (a folded run with no calls).
 */
export function buildRow(id: string, captured: Captured): Row | undefined {
  switch (captured.component) {
    case 'UserMessage': {
      const { text, origin, from, task } = captured.props
      const sender =
        from?.name ?? ('name' in origin && typeof origin.name === 'string' ? origin.name : undefined)
      const status = taskStatus(task?.status)
      return {
        kind: 'prompt',
        id,
        text: rowText(text),
        // Engine versions can keep the human origin on a task completion. Trust task metadata, never the words.
        origin: task ? 'task-notification' : origin.kind,
        ...(sender === undefined ? {} : { from: sender }),
        ...(status === undefined ? {} : { status }),
        ...(task?.durationMs === undefined ? {} : { durationMs: task.durationMs }),
      }
    }
    case 'AssistantMessage': {
      const { text, isFirstOfReply, isSummary } = captured.props
      return {
        kind: 'reply',
        id,
        text: rowText(text),
        isFirstOfReply,
        ...(isSummary ? { isSummary: true } : {}),
      }
    }
    case 'ToolUse': {
      const { props, result, ranMs } = captured
      return {
        kind: 'tool',
        id,
        ...toolCall({
          tool: props.tool,
          input: props.input,
          isRunning: props.isRunning,
          isInterrupted: props.isInterrupted,
          isErrored: props.isErrored || (result?.isErrored ?? false),
          output: props.output ?? result?.output,
          ranMs,
        }),
      }
    }
    case 'ToolGroup': {
      const { props, thoughtMs } = captured
      // A run that holds neither a call nor thinking the Bridge timed has nothing to show here
      if (props.calls.length === 0 && thoughtMs === undefined) return undefined
      return {
        kind: 'tool-group',
        id,
        calls: props.calls.map(toolCall),
        isActive: props.isActive,
        ...(thoughtMs === undefined ? {} : { thoughtMs }),
      }
    }
    case 'CommandOutput': {
      const { command, args, text, isErrored } = captured.props
      return { kind: 'command-output', id, command, args, text: rowText(text), isErrored }
    }
    case 'TurnDuration': {
      const { word, durationMs } = captured.props
      return {
        kind: 'turn-duration',
        id,
        word,
        durationMs,
        ...(captured.finishedAt === undefined ? {} : { finishedAt: captured.finishedAt }),
        ...(captured.stillRunning === undefined ? {} : { stillRunning: captured.stillRunning }),
      }
    }
    case 'InfoNotice':
      return { kind: 'notice', id, text: captured.props.text, command: captured.props.command }
    case 'Log':
      return { kind: 'log', id, plugin: captured.plugin, text: captured.text.slice(0, LOG_CHARS) }
  }
}

/**
 * Keep a Row's first drawing so a later redraw cannot move an inbox Prompt ahead of it.
 * Called on capture and when the Bridge restores a Transcript after reload.
 */
function rememberFirstSeen(id: string, at: number) {
  M.firstSeen.set(id, Math.min(M.firstSeen.get(id) ?? at, at))
  // Keep up to one extra Transcript of timestamps for Rows the terminal folded or dropped.
  if (M.firstSeen.size <= ROW_LIMIT * 2) return
  for (const oldest of M.firstSeen.keys()) {
    if (M.captured.has(oldest)) continue
    M.firstSeen.delete(oldest)
    M.foldedCalls.delete(oldest)
    break
  }
}

/** Forget a row's contents. A later drawing of its id keeps the original time. */
function drop(id: string) {
  // A run that goes takes its hold on its calls with it
  if (M.captured.get(id)?.component === 'ToolGroup') {
    for (const [callId, run] of M.foldedInto) if (run === id) M.foldedInto.delete(callId)
    if (M.liveGroup === id) M.liveGroup = undefined
    if (M.newestGroup?.id === id) M.newestGroup = undefined
  }
  M.captured.delete(id)
  M.built.delete(id)
  M.stale.delete(id)
  M.placement.order = M.placement.order.filter((row) => row !== id)
}

/**
 * A prompt that is drawn again under a new id takes the place of its earlier drawing.
 *
 * Why it exists: a prompt typed while the agent works is drawn where the queue shows it, and again,
 * under another id, once it is delivered; kept twice, the Mirror would show it twice. Called by
 * {@link capture} for a prompt it has not seen. It looks back only within the current turn.
 */
function dropEarlierDrawing(props: RenderPropsOf['UserMessage']) {
  const order = M.placement.order
  for (let at = order.length - 1; at >= 0 && at >= order.length - SAME_PROMPT_REACH; at--) {
    const id = order[at]
    const earlier = id === undefined ? undefined : M.captured.get(id)
    if (id === undefined || earlier === undefined) continue
    // The line that closed the turn before: the same words above it are another prompt
    if (earlier.component === 'TurnDuration') return
    if (
      earlier.component === 'UserMessage' &&
      earlier.props.text === props.text &&
      earlier.props.origin.kind === props.origin.kind
    ) {
      drop(id)
      return
    }
  }
}

/**
 * Keep what the terminal just drew for one row.
 *
 * Called by every drawing hook of {@link registerMirror}. It only stores references: cutting waits
 * for {@link flushMirror}, so a Session without a HUD pays next to nothing.
 */
function capture(id: string, captured: Captured, now = Date.now()) {
  const known = M.captured.get(id)
  if (known === undefined && captured.component === 'UserMessage') dropEarlierDrawing(captured.props)
  if (captured.component === 'TurnDuration') {
    // Drawn right after a turn ended: that is when it finished. On a later redraw the time stays
    const before = known?.component === 'TurnDuration' ? known : undefined
    const isFresh = before === undefined && now - M.turnEndedAt < 3000
    const finishedAt = before ? before.finishedAt : isFresh ? M.turnEndedAt : undefined
    if (finishedAt !== undefined) captured.finishedAt = finishedAt
    // What still runs in the background when the turn closes: the count that opens the hint line
    const stillRunning = before
      ? before.stillRunning
      : isFresh
        ? (M.live.hint ?? '').split(' · ').find((item) => /^\d+ /.test(item))
        : undefined
    if (stillRunning !== undefined) captured.stillRunning = stillRunning
  }
  if (captured.component === 'ToolUse') {
    const before = known?.component === 'ToolUse' ? known : undefined
    // A tool row's result block is drawn apart from the row: a redraw of the row keeps it
    if (before?.result && !captured.result) captured.result = before.result
    // How long the row was drawn running: from its first running drawing to the first one after
    if (before?.ranMs !== undefined) captured.ranMs = before.ranMs
    else if (captured.props.isRunning) captured.runningSince = before?.runningSince ?? now
    else if (before?.runningSince !== undefined) captured.ranMs = now - before.runningSince
  }
  if (!known) rememberFirstSeen(id, now)
  M.captured.set(id, captured)
  place(M.placement, id, now)
  M.stale.add(id)
  M.transcriptChanged = true
  // Past the limit the oldest rows go, and are counted
  while (M.placement.order.length > ROW_LIMIT) {
    const oldest = M.placement.order[0]
    if (oldest === undefined) break
    drop(oldest)
    M.dropped += 1
  }
}

/** Put a row where another stood: right before the row that followed that one, or last. */
function moveBefore(id: string, follower: string | undefined) {
  const order = M.placement.order.filter((row) => row !== id)
  const at = follower === undefined ? -1 : order.indexOf(follower)
  if (at === -1) order.push(id)
  else order.splice(at, 0, id)
  M.placement.order = order
}

/** The row that follows a row, to give its place to another with {@link moveBefore}. */
function followerOf(id: string): string | undefined {
  const at = M.placement.order.indexOf(id)
  return at === -1 ? undefined : M.placement.order[at + 1]
}

/** Add thinking to a run's total. */
function addThought(id: string, ms: number) {
  const run = M.captured.get(id)
  if (run?.component !== 'ToolGroup') return
  run.thoughtMs = (run.thoughtMs ?? 0) + ms
  M.stale.add(id)
  M.transcriptChanged = true
}

/**
 * A block of the main loop's thinking ended: give its length to the run that holds it.
 *
 * Why it exists: the terminal's line for a folded run says how long the model thought inside it
 * (`Thought for 8s, read 2 files`), but the run's drawing event carries only its calls. The terminal
 * adds a thinking block to the live run, or opens a run for it; the Bridge follows the same rule
 * with the length it timed. Called by the `turn.step` hook of {@link registerMirror}.
 *
 * @param ms - How long the block took.
 * @param endedAt - When it ended, in milliseconds since 1970.
 */
export function noteThought(ms: number, endedAt: number) {
  if (M.liveGroup !== undefined && M.captured.get(M.liveGroup)?.component === 'ToolGroup')
    return addThought(M.liveGroup, ms)
  // The run the terminal opened for this block may have been drawn already
  const newest = M.newestGroup
  if (
    newest !== undefined &&
    newest.at >= endedAt - THOUGHT_SLACK_MS &&
    M.captured.get(newest.id)?.component === 'ToolGroup'
  ) {
    return addThought(newest.id, ms)
  }
  const waiting = M.pendingThought
  const isFresh = waiting !== undefined && endedAt - waiting.at <= THOUGHT_FRESH_MS
  M.pendingThought = { ms: (isFresh ? waiting.ms : 0) + ms, at: endedAt }
}

/**
 * Keep a folded run the terminal just drew, in the place of what it folds.
 *
 * Why it exists: a run is not one row from start to end. A call is first drawn as a row of its own
 * while its input arrives and joins a run after; and a run is drawn under one id while the response
 * streams and under another once it is whole, the first never drawn again. Kept as they came, the
 * Mirror would show the call twice and the run twice. Called by the `ToolGroup` hook of
 * {@link registerMirror}.
 *
 * @param id - The run's row id.
 * @param props - What the terminal handed the run's line.
 */
export function captureGroup(id: string, props: RenderPropsOf['ToolGroup']) {
  // Unfolded (verbose, the ctrl+o view): each call is its own row there; the Mirror keeps the main view
  if (props.isExpanded) return
  const now = Date.now()
  const known = M.captured.get(id)
  const isNew = known === undefined
  let firstSeen = now
  let thoughtMs = known?.component === 'ToolGroup' ? known.thoughtMs : undefined
  // Where the run goes when it is new: the place of the first row it replaces
  let spot: { follower: string | undefined } | undefined
  for (const call of props.calls) {
    const callId = call.tool_use_id
    if (callId === undefined) continue
    // The same run under its earlier id: this drawing replaces it and keeps its thinking
    const earlier = M.foldedInto.get(callId)
    const twin = earlier === undefined || earlier === id ? undefined : M.captured.get(earlier)
    if (earlier !== undefined && twin?.component === 'ToolGroup') {
      firstSeen = Math.min(firstSeen, M.firstSeen.get(earlier) ?? now)
      if (twin.thoughtMs !== undefined) thoughtMs = (thoughtMs ?? 0) + twin.thoughtMs
      spot ??= { follower: followerOf(earlier) }
      drop(earlier)
    }
    // The call's own row, drawn while its input arrived: the run shows the call now
    firstSeen = Math.min(firstSeen, M.firstSeen.get(callId) ?? now)
    if (M.captured.get(callId)?.component === 'ToolUse') {
      spot ??= { follower: followerOf(callId) }
      drop(callId)
    }
    M.foldedInto.set(callId, id)
    rememberFirstSeen(callId, now)
    M.foldedCalls.add(callId)
  }
  capture(id, { component: 'ToolGroup', props, ...(thoughtMs === undefined ? {} : { thoughtMs }) })
  if (isNew) {
    if (spot !== undefined) moveBefore(id, spot.follower)
    // Two live runs never stand next to each other: a live run right above this one is this run's earlier id
    const at = M.placement.order.indexOf(id)
    const above = at > 0 ? M.placement.order[at - 1] : undefined
    const aboveRun = above === undefined ? undefined : M.captured.get(above)
    if (above !== undefined && aboveRun?.component === 'ToolGroup' && aboveRun.props.isActive) {
      firstSeen = Math.min(firstSeen, M.firstSeen.get(above) ?? now)
      if (aboveRun.thoughtMs !== undefined) addThought(id, aboveRun.thoughtMs)
      drop(above)
    }
    M.newestGroup = { id, at: now }
    // The group takes the place of the call it replaced, including its place among Prompts.
    rememberFirstSeen(id, firstSeen)
  }
  // Thinking that ended before the terminal drew the run it belongs to
  const waiting = M.pendingThought
  if (waiting !== undefined && (isNew ? now - waiting.at <= THOUGHT_FRESH_MS : M.liveGroup === id)) {
    addThought(id, waiting.ms)
    M.pendingThought = undefined
  }
  if (props.isActive) M.liveGroup = id
  else if (M.liveGroup === id) M.liveGroup = undefined
}

/**
 * The id a message's row is kept under: the id of its first drawing.
 *
 * Why it exists: after a compaction the terminal draws the messages it keeps again, under their own
 * ids instead of the ids it derived for their blocks before; kept as a new row each, the Mirror would
 * show the same words twice. The two ids of one message share everything but their last group.
 *
 * @param id - The id the terminal drew the message under.
 * @param component - Which kind of message.
 * @param text - Its words: only a drawing with the same words is the same message.
 * @returns The id of the row that already shows this message, else `id`.
 */
function messageRowId(id: string, component: 'UserMessage' | 'AssistantMessage', text: string): string {
  const alias = M.aliases.get(id)
  if (alias !== undefined && M.captured.has(alias)) return alias
  if (M.captured.has(id) || id.length <= ID_STEM_CHARS) return id
  const stem = id.slice(0, ID_STEM_CHARS)
  const order = M.placement.order
  for (let at = order.length - 1; at >= 0 && at >= order.length - SAME_PROMPT_REACH; at--) {
    const other = order[at]
    const row = other === undefined ? undefined : M.captured.get(other)
    if (other === undefined || row?.component !== component) continue
    if (other.startsWith(stem) && row.props.text === text) {
      M.aliases.set(id, other)
      return other
    }
  }
  return id
}

/**
 * Keep a prompt's row the terminal just drew. Called by the `UserMessage` hook of {@link registerMirror}.
 *
 * @param id - The id the terminal drew it under.
 * @param props - What the terminal handed the row.
 */
export function capturePrompt(id: string, props: RenderPropsOf['UserMessage']) {
  capture(messageRowId(id, 'UserMessage', props.text), { component: 'UserMessage', props })
}

/**
 * Keep a block of a reply the terminal just drew. Called by the `AssistantMessage` hook of {@link registerMirror}.
 *
 * @param id - The id the terminal drew it under.
 * @param props - What the terminal handed the row.
 */
export function captureReply(id: string, props: RenderPropsOf['AssistantMessage']) {
  capture(messageRowId(id, 'AssistantMessage', props.text), { component: 'AssistantMessage', props })
}

/**
 * Keep a tool call's own row the terminal just drew.
 *
 * Called by the `ToolUse` hook of {@link registerMirror}. A call that a folded run holds is drawn
 * as a row of its own in two cases only, told apart here: the ctrl+o view (or verbose) draws every
 * call in full, which the Mirror does not follow; the main view draws it when it left its run.
 *
 * @param id - The call's id, which is its row's id.
 * @param props - What the terminal handed the row.
 * @param now - When it was drawn, in milliseconds since 1970.
 */
export function captureTool(id: string, props: RenderPropsOf['ToolUse'], now = Date.now()) {
  if (M.foldedInto.has(id)) {
    // Drawn in full by the ctrl+o view: the Mirror keeps the main view's fold
    if (props.isExpanded) return
    // Drawn as a row of its own in the main view: it left its run
    M.foldedInto.delete(id)
  }
  M.foldedCalls.delete(id)
  capture(id, { component: 'ToolUse', props }, now)
}

/**
 * The Rows as they stand now, oldest first.
 *
 * Called by {@link flushMirror} when the Transcript changed. Cutting happens here, for the rows
 * whose data changed since the last call.
 */
export function currentRows(): Row[] {
  for (const id of M.stale) {
    const captured = M.captured.get(id)
    const row = captured === undefined ? undefined : buildRow(id, captured)
    if (row === undefined) M.built.delete(id)
    else M.built.set(id, row)
  }
  M.stale.clear()
  return M.placement.order.flatMap((id) => {
    const row = M.built.get(id)
    return row === undefined ? [] : [row]
  })
}

/** Forget every row and every run: a Session's Mirror starts empty. Called by the specs between cases. */
export function resetMirror() {
  M.captured.clear()
  M.firstSeen.clear()
  M.foldedCalls.clear()
  M.built.clear()
  M.stale.clear()
  M.placement = newPlacement()
  M.dropped = 0
  M.foldedInto.clear()
  M.liveGroup = undefined
  M.newestGroup = undefined
  M.pendingThought = undefined
  M.logCount = 0
  M.aliases.clear()
  M.transcriptChanged = true
  M.transcriptWritten = false
}

/** Change the live state and remember that it has to be written. */
function setLive(change: Partial<LiveDocument>) {
  M.live = { ...M.live, ...change }
}

/** Note the Session's permission mode from the input of a classic hook, which always carries it. */
function hearMode(e: { permission_mode?: string }) {
  if (typeof e.permission_mode === 'string' && e.permission_mode !== M.live.permissionMode)
    setLive({ permissionMode: e.permission_mode })
}

/**
 * Length of the text one piece of a streaming response adds: visible text, thinking, or a tool
 * call's arguments. The engine's own items (block starts and ends, the stop) add none.
 *
 * Why it exists: Claude Code's spinner shows "↓ N tokens" as a quarter of a length it keeps for the
 * turn: four per output token of each finished response, plus the characters of the response that is
 * arriving. The Mirror's line shows the same figure. Called by the `turn.step` hook for every chunk.
 *
 * @param chunk - One chunk of a `turn.step` stream.
 * @returns The number of characters it carries.
 *
 * @example
 * chunkChars({ kind: 'text', index: 0, text: 'done' }) // 4
 */
export function chunkChars(chunk: Pick<TurnStepChunk, 'kind'> & { text?: string; json?: string }): number {
  if (chunk.kind === 'text' || chunk.kind === 'thinking') return chunk.text?.length ?? 0
  if (chunk.kind === 'input') return chunk.json?.length ?? 0
  return 0
}

/** Claude Code's effort levels, from the lightest to the hardest. */
const EFFORT_LEVELS = ['low', 'medium', 'high', 'xhigh', 'max'] as const
/** The words `dw effort` writes into the state folder's `agent-effort`. */
const EFFORT_SETTINGS = ['low', 'medium', 'high', 'session'] as const
/** The setting when that file is missing, cannot be read or holds another word. */
const DEFAULT_EFFORT_SETTING = 'medium'
/** A heartbeat older than this means the HUD is gone (the HUD writes its heartbeat file every second). */
export const HUD_STALE_MS = 8000

/**
 * The effort a model step of the walkthrough's agent goes out with: the session's own level, lowered to the setting.
 *
 * Why it exists: the user waits on every model step of a walkthrough, and the owner's session asks for `xhigh`, where
 * a step took 25 to 30 s; one question took 38 to 40 s at `xhigh` and 12 to 21 s at `medium`, with the prompt cache
 * kept (issue 80). The setting only lowers: it never makes a step think harder than the session asked.
 * Called by the `turn.step` hook of {@link registerMirror} for each step of the main loop while this Session owns a
 * running HUD, and for the steps of the turn that /desktop-walkthrough started ({@link mainLoopEffort}).
 *
 * @param stepEffort - The step's effort as the engine set it: a level, a number, or absent.
 * @param setting - The text of the state folder's `agent-effort` (`dw effort` writes it); undefined when the file is
 *   missing or cannot be read.
 * @returns
 * - The setting's level, when the step's level is harder than it
 * - The step's own effort otherwise: the setting is `session`, the step has no level or a number, or its level is at
 *   or below the setting
 *
 * @example
 * walkthroughEffort('xhigh', undefined)   // 'medium'
 * walkthroughEffort('xhigh', 'session\n') // 'xhigh'
 * walkthroughEffort('low', 'high\n')      // 'low'
 */
export function walkthroughEffort(
  stepEffort: TurnStepInput['effort'],
  setting: string | undefined,
): TurnStepInput['effort'] {
  const word = setting?.trim()
  // A word dw effort does not write counts as no setting at all
  const chosen = EFFORT_SETTINGS.find((known) => known === word) ?? DEFAULT_EFFORT_SETTING
  // session: the step keeps the session's own effort; a step without a level has none to lower
  if (chosen === 'session' || typeof stepEffort !== 'string') return stepEffort
  return EFFORT_LEVELS.indexOf(stepEffort) > EFFORT_LEVELS.indexOf(chosen) ? chosen : stepEffort
}

/**
 * True when `bridge/owner` names this Session at this moment.
 *
 * Why it exists: `isWatched()` is what the Bridge's last poll saw, up to 600 ms ago. A Session that lost the
 * walkthrough since then (another Session ran `dw start`) sends its next step at its own effort: the lower effort
 * is for the walkthrough's owner alone, and a step that went out lowered cannot be taken back. The same reading
 * as register.ts's `isOwner`, which this file cannot import (register.ts imports this one).
 * Called by {@link isActiveNow}, which {@link mainLoopEffort} asks before it lowers a step's effort.
 *
 * @returns False when the owner file is absent, unreadable, empty, or names another Session.
 */
async function ownsWalkthroughNow($: EngineInterface): Promise<boolean> {
  try {
    const owner = String(await $.fs.read(`${await stateHome($)}/bridge/owner`)).trim()
    return owner !== '' && owner === (await $.session.id())
  } catch {
    return false
  }
}

/**
 * True when a HUD is alive and `bridge/owner` names this Session, both read at this moment.
 *
 * Why it exists: the owner file outlives its HUD. A quit from the HUD's settings leaves it, and so does a HUD that
 * ended with its owner process: the Session then works on at its own effort, and the owner file alone must lower
 * no step (issue 80). The same reading as register.ts's `isActive`, which this file cannot import, and which the
 * engine does not let a hook take as an argument.
 * Called by {@link mainLoopEffort} for each step of the main loop, whether the Bridge's last look counted it as watched
 * or not (issue 181).
 *
 * @returns False when the heartbeat file is missing or older than {@link HUD_STALE_MS}, or the owner is another.
 */
async function isActiveNow($: EngineInterface): Promise<boolean> {
  try {
    const { mtimeMs } = await $.fs.stat(`${await stateHome($)}/hud.alive`)
    if (Date.now() - mtimeMs >= HUD_STALE_MS) return false
  } catch {
    return false
  }
  return ownsWalkthroughNow($)
}

/**
 * The text of the effort setting `dw effort` writes, the state folder's `agent-effort`.
 *
 * Read anew at every step of the main loop, so a `dw effort` reaches the next step. Called by {@link mainLoopEffort},
 * which hands the text to {@link walkthroughEffort}.
 *
 * @returns The file's text, or undefined when it is missing or cannot be read: the default applies then.
 */
async function readEffortSetting($: EngineInterface): Promise<string | undefined> {
  try {
    return String(await $.fs.read(`${await stateHome($)}/agent-effort`))
  } catch {
    return undefined
  }
}

/**
 * The effort of a main-loop step, whether the Bridge's last look saw a HUD of this Session or not.
 *
 * Why it exists: the Bridge looks for a walkthrough every 600 ms and `dw go` returns sooner, so the step that writes
 * the first page went out at the Session's own effort: 98 s of thinking at max, and 5 to 7 s for the step before it
 * that decides to run `dw go` (issue 80, measured on this Mac on 2026-12-18).
 * Called by the `turn.step` hook of {@link registerMirror} for a step of the running turn of the main loop.
 *
 * @param step - The step as the engine set it.
 * @returns
 * - The walkthrough's effort ({@link walkthroughEffort}) for a step of a Session whose HUD is alive at this moment,
 *   and for a step of the turn /desktop-walkthrough started until a step of that turn found such a HUD
 * - The step's own effort otherwise: also for a Session that the owner file still names after its HUD is gone (the
 *   user quit it from its settings, or it ended with its owner), which works on at its own effort, and for the rest of
 *   the command's turn once the walkthrough it found changed hands or lost its HUD (issue 181)
 *
 * @example
 * // The turn of /desktop-walkthrough, before dw go: { effort: 'max' } goes out at 'medium'
 * // An ordinary turn of a Session that owns no walkthrough: { effort: 'max' } stays 'max'
 */
async function mainLoopEffort($: EngineInterface, step: TurnStepInput): Promise<TurnStepInput['effort']> {
  // The setting first, who owns the walkthrough last: another Session's dw go can land while the setting is read
  const setting = await readEffortSetting($)
  const active = await isActiveNow($)
  if (M.commandTurn === step.turnId) {
    // Before dw go the command's turn is lowered as it is; once a step found this Session owning a live HUD, only while
    // that still holds: another session's dw go, or the HUD quit from its settings, ends it for the rest of the turn
    if (active) M.commandTurnOwned = true
    else if (M.commandTurnOwned) return step.effort
  } else if (!active) {
    return step.effort
  }
  return walkthroughEffort(step.effort, setting)
}

/**
 * A turn of the main loop began. Called by the Bridge's `turn.start` hook.
 *
 * @param turnId - The engine's id of the turn.
 * @param isCommandTurn - True when the prompt that started the turn was /desktop-walkthrough.
 *
 * @example
 * noteTurnStart('turn-1', true) // the steps of turn-1 go out at the walkthrough's effort before dw go
 */
export function noteTurnStart(turnId: string, isCommandTurn = false) {
  M.turn = turnId
  M.commandTurn = isCommandTurn ? turnId : undefined
  M.commandTurnOwned = false
  M.finishedLength = 0
  M.arrivingLength = 0
  M.pendingThought = undefined
  // The spinner of the turn before is not this turn's
  const { spinner: _spinner, effort: _effort, ...rest } = M.live
  M.live = { ...rest, isBusy: true, startedAt: Date.now(), responseLength: 0 }
}

/** The turn of the main loop ended. Called by the Bridge's `turn.complete` hook. */
export function noteTurnComplete() {
  M.turn = undefined
  M.commandTurn = undefined
  M.commandTurnOwned = false
  M.turnEndedAt = Date.now()
  M.pendingThought = undefined
  const {
    spinner: _spinner,
    startedAt: _startedAt,
    responseLength: _length,
    effort: _effort,
    ...rest
  } = M.live
  M.live = { ...rest, isBusy: false }
}

/**
 * Read this Session's first drawing times before flushMirror replaces the saved Transcript.
 * A redraw can straddle the first write, so keep times for Rows still to come.
 *
 * @returns False on an I/O failure so the next flush retries without delaying live Answers.
 */
async function restoreFirstSeen($: EngineInterface, path: string, sessionId: string) {
  let text: string
  try {
    if (!(await $.fs.exists(path))) return true
    text = String(await $.fs.read(path))
  } catch {
    return false
  }
  try {
    const saved = JSON.parse(text) as TranscriptDocument
    if (saved?.v !== 1 || saved.sessionId !== sessionId || !Array.isArray(saved.rows)) return true
    // Keep a folded call through an empty initial redraw as well as a delayed unfold.
    if (Array.isArray(saved.foldedFirstSeen)) {
      for (const entry of saved.foldedFirstSeen.slice(-ROW_LIMIT)) {
        if (!Array.isArray(entry) || typeof entry[0] !== 'string' || !Number.isFinite(entry[1])) continue
        rememberFirstSeen(entry[0], entry[1])
        if (!M.captured.has(entry[0])) M.foldedCalls.add(entry[0])
      }
    }
    for (const row of saved.rows.slice(-ROW_LIMIT)) {
      // Plugin log ids start over on reload. Only the terminal's Row ids survive.
      if (row?.kind !== 'log' && typeof row?.id === 'string' && typeof row.firstSeen === 'number') {
        rememberFirstSeen(row.id, row.firstSeen)
      }
    }
  } catch {
    // A damaged Transcript has no usable times. Replace it with the terminal's new drawing.
  }
  return true
}

/**
 * Write the Transcript and the live state for the HUD, each only when it changed.
 *
 * Called by the Bridge a few times a second while a HUD of this Session runs, and once with
 * `force` when the Session takes a HUD over (the files may be another Session's).
 *
 * @param bridgeDir - The state folder's `bridge/`.
 * @param sessionId - This Session's id.
 * @param force - Write both documents even if nothing changed.
 */
export async function flushMirror($: EngineInterface, bridgeDir: string, sessionId: string, force = false) {
  // A slow write must not overlap the next one
  if (M.flushing) return
  M.flushing = true
  try {
    const path = `${bridgeDir}/mirror-transcript.json`
    const ready = M.transcriptWritten || (await restoreFirstSeen($, path, sessionId))
    if (ready && (M.transcriptChanged || force || !M.transcriptWritten)) {
      M.transcriptChanged = false
      const transcript: TranscriptDocument = {
        v: 1,
        sessionId,
        dropped: M.dropped,
        rows: currentRows().map((row) => ({ ...row, firstSeen: M.firstSeen.get(row.id) })),
        foldedFirstSeen: [...M.firstSeen].filter(([id]) => M.foldedCalls.has(id)).slice(-ROW_LIMIT),
      }
      await $.fs.write(path, JSON.stringify(transcript))
      M.transcriptWritten = true
    }
    // Transcript updates can continue while the inbox and saved Answers load.
    const state = answerState()
    if (!state) return
    const live = JSON.stringify({
      ...M.live,
      ...state,
      ...(M.turn === undefined ? {} : { responseLength: M.finishedLength + M.arrivingLength }),
    } satisfies LiveDocument)
    if (live !== M.liveWritten || force) {
      await $.fs.write(`${bridgeDir}/mirror-live.json`, live)
      M.liveWritten = live
    }
  } finally {
    M.flushing = false
  }
}

/**
 * Watch what the terminal draws.
 *
 * Called once by the Bridge's `register`. Every hook passes the drawing on untouched: the terminal
 * looks exactly as it would without the Bridge.
 *
 * @param on - The plugin's `on`.
 * @param isWatched - True while a HUD of this Session runs, as the Bridge's last look saw it: only then are the
 *   model's responses counted. Between `dw go` and that look, {@link isActiveNow} answers for a step's effort.
 */
export function registerMirror(on: On, isWatched: () => boolean) {
  on('ui.render', { component: 'UserMessage' }, ($, e, next) => {
    capturePrompt(e.requestId, e.props)
    return next(e)
  })
  on('ui.render', { component: 'AssistantMessage' }, ($, e, next) => {
    captureReply(e.requestId, e.props)
    return next(e)
  })
  on('ui.render', { component: 'ToolUse' }, ($, e, next) => {
    captureTool(e.requestId, e.props)
    return next(e)
  })
  on('ui.render', { component: 'ToolResult' }, ($, e, next) => {
    // The result block belongs to the tool row drawn just above it; a folded call has no row
    const row = M.foldedInto.has(e.requestId) ? undefined : M.captured.get(e.requestId)
    if (row?.component === 'ToolUse') {
      row.result = e.props
      M.stale.add(e.requestId)
      M.transcriptChanged = true
    }
    return next(e)
  })
  on('ui.render', { component: 'ToolGroup' }, ($, e, next) => {
    captureGroup(e.requestId, e.props)
    return next(e)
  })
  on('ui.render', { component: 'CommandOutput' }, ($, e, next) => {
    capture(e.requestId, { component: 'CommandOutput', props: e.props })
    return next(e)
  })
  on('ui.render', { component: 'TurnDuration' }, ($, e, next) => {
    capture(e.requestId, { component: 'TurnDuration', props: e.props })
    return next(e)
  })
  on('ui.render', { component: 'InfoNotice' }, ($, e, next) => {
    capture(e.requestId, { component: 'InfoNotice', props: e.props })
    return next(e)
  })
  on('ui.render', { component: 'Spinner' }, ($, e, next) => {
    setLive({
      spinner: { word: e.props.message ?? e.props.word, suffix: e.props.suffix, mode: e.props.mode },
    })
    return next(e)
  })
  on('ui.render', { component: 'PromptHint' }, ($, e, next) => {
    setLive({ hint: e.props.hint })
    return next(e)
  })
  on('ui.render', { component: 'SessionMode' }, ($, e, next) => {
    setLive({ modes: [...e.props.modes] })
    return next(e)
  })

  // A line a plugin writes into the transcript is a row of the terminal's, drawn with the plugin's name
  on('ui.log', ($, e, next) => {
    if (e.to === 'transcript') {
      M.logCount += 1
      capture(`log-${M.logCount}`, { component: 'Log', plugin: next.origin.plugin, text: e.text })
    }
    return next(e)
  })

  // The permission mode opens the hint line; Claude Code tells it with every classic hook's input
  on('classic.UserPromptSubmit', ($, e, next) => (hearMode(e), next(e)))
  on('classic.PostToolUse', ($, e, next) => (hearMode(e), next(e)))
  on('classic.Stop', ($, e, next) => (hearMode(e), next(e)))

  // How much the model has written in the running turn. Chunks and the response pass through as they are
  on('turn.step', async function* ($, e, next) {
    // For the rules of a walkthrough: the main loop sends a request (rulesRecord.ts counts them, for a
    // conversation that cannot be asked where the rules stand and for a line the model must have been sent)
    if (e.agentId === undefined) noteMainLoopRequest()
    // A subagent's responses pass untouched
    if (e.agentId !== undefined || e.turnId !== M.turn) return yield* next(e)
    if (!isWatched()) {
      // No HUD of this Session is seen: nothing is counted for the Mirror, and only the effort can change
      const effort = await mainLoopEffort($, e)
      return yield* next(effort === e.effort ? e : { ...e, effort })
    }
    // For dw timing: the model is asked again; what it writes from here can answer a message that waits
    noteTimingRequest()
    const request = readPrompts(e.turnId)
    let textIndex: number | undefined
    let text = ''
    // The walkthrough's effort, for this step alone (a rewrite lasts one step). Who owns the walkthrough, and whether
    // its HUD's heartbeat is fresh, is read now: a Session that lost it since the last poll (600 ms at most), or whose
    // HUD was quit since, sends this step at its own effort, unless /desktop-walkthrough has just started the turn
    // (issue 181)
    const effort = await mainLoopEffort($, e)
    // The Spinner line's "thinking with … effort" names the level the step went out with
    if (typeof effort === 'string') setLive({ effort })
    const stream = next(effort === e.effort ? e : { ...e, effort })
    let arrived = 0
    let counted = false
    // A thinking block runs from the engine's item that opens it to the one that closes it: the first
    // and the last engine items between two pieces of content
    let gapStart: number | undefined = Date.now()
    let gapEnd: number | undefined
    let thinking: { index: number; startedAt: number } | undefined
    const endThinking = (at: number) => {
      if (thinking === undefined) return
      noteThought(Math.max(1, Math.round(at - thinking.startedAt)), at)
      thinking = undefined
    }
    try {
      for await (const chunk of stream) {
        const now = Date.now()
        if (chunk.kind === 'engine') {
          gapStart ??= now
          gapEnd = now
        } else {
          if (chunk.kind === 'thinking') {
            // Another block of thinking: the one before ended at the items between them
            if (thinking !== undefined && thinking.index !== chunk.index) endThinking(gapEnd ?? now)
            thinking ??= { index: chunk.index, startedAt: gapStart ?? now }
          } else {
            endThinking(gapEnd ?? now)
          }
          gapStart = undefined
          gapEnd = undefined
        }
        // Save a complete block before a later tool, thought or reply can be interrupted.
        // Opaque engine items can arrive between pieces of the same text.
        if (text && chunk.kind !== 'engine' && (chunk.kind !== 'text' || chunk.index !== textIndex)) {
          writeReply(request, text)
          text = ''
        }
        // For dw timing: the reply's first text (timing.ts keeps the time, never the text)
        if (chunk.kind === 'text') {
          noteTimingReplyText($, chunk.text)
          if (request) {
            textIndex = chunk.index
            if (text.length <= 12000) text += chunk.text
          }
        }
        const chars = chunkChars(chunk)
        arrived += chars
        M.arrivingLength += chars
        yield chunk
      }
      endThinking(gapEnd ?? Date.now())
      // Normal stream completion closes the last block even if the result fails. Cancellation does not.
      writeReply(request, text)
      const response = await stream.result
      // The response is whole: its real token count takes the place of the estimate
      M.finishedLength += response.usage ? response.usage.output_tokens * 4 : arrived
      counted = true
      return response
    } finally {
      // Interrupted while thinking: the block ended there
      endThinking(Date.now())
      // Interrupted mid-response: what arrived still counts, as the estimate it was
      if (!counted) M.finishedLength += arrived
      M.arrivingLength = Math.max(0, M.arrivingLength - arrived)
    }
  })
}
