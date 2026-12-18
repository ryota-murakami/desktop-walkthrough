/**
 * Antigravity lifecycle hook handlers and locked `dw watch-inbox` claim handler.
 *
 * Every state-mutating lifecycle hook (`SessionStart`, `PreInvocation`, `PostToolUse`,
 * `PostInvocation`, `Stop`) and `watch-claim` executes while holding kernel `flock(2)` on
 * `bridge/bridge.lock`, serializing inbox/control cursor updates, stop transitions, and Mirror writes.
 */
import { randomUUID } from 'node:crypto'

import { actionRefusal, actsOnAnApp, startsAWalkthrough } from '../../../hooks/commands'
import { rulesOwnCallLine, rulesRetryLine } from '../../../hooks/rules'
import { classifyAntigravityTool, commandOfTool, holdsWhileTyping } from './classify'
import { commitOffset, peekUnreadJsonl } from './cursor'
import {
  activeStopAt,
  appendModLog,
  appendTiming,
  atomicWrite,
  clearToolRunning,
  commitPreToolHudState,
  finishRunningTool,
  isAntigravityOwner,
  isHudAlive,
  isSameOwnership,
  isStopOn,
  liftDeliveredPrompt,
  liftStop,
  logBridgeError,
  noteGivenUp,
  type PreToolCommitResult,
  type PreToolHudWrite,
  readBridgeState,
  readTrimmed,
  retryDeliveredPrompt,
  shouldWait,
  withPreToolRulesLock,
  writeAck,
  writeBridgeState,
} from './fs'
import {
  commitRulesHandOver,
  composeRules,
  confirmRulesTold,
  countRulesTry,
  defaultRulesRoots,
  holdForRules,
  noteRulesFailure,
  noteRulesReason,
  rulesCheckpoint,
  rulesDue,
  rulesNeed,
  subagentMayNotAct,
  type RulesRoots,
} from './rules'
import { INJECTED_PROMPT_PREFIX, lastChatPromptAt, syncTranscript } from './transcript'
import type { AntigravityHookPayload, BridgePaths, HookEventName, HookResponse, InjectedStep } from './types'

/** Maximum seconds `PreToolUse` waits while the user is typing in the HUD (leaves margin under 120 s hook timeout). */
const TYPING_WAIT_LIMIT_MS = 90_000
const TYPING_POLL_MS = 200

/** Optional dependencies injected by tests or CLI (clock, sleep, stdout flush, locked PreTool HUD commit). */
export interface HookRuntimeDeps {
  now?: () => number
  /** When PreInvocation reached the wrapper, before any wait for bridge.lock. */
  promptAt?: number
  sleepMs?: (ms: number) => void
  writeStdout?: (text: string) => void
  commitPreToolHudState?: (p: BridgePaths, write: PreToolHudWrite) => PreToolCommitResult
  /** Where the rule files are read from; the plugin's own folder and the home folder when left out. */
  rulesRoots?: RulesRoots
}

/** A hand-over of the rules that is due: the step to inject, and what settles it once the output is written or not. */
interface DueRules {
  step: InjectedStep
  /** Record the hand-over; called only after the hook's output was written. */
  commit: () => void
  /** Say why the hand-over did not reach Antigravity (its try is counted already). */
  failed: (error: unknown) => void
}

/**
 * Prepare the hand-over of the rules when it is due for this session (issue 101).
 *
 * Called at `PreInvocation` for the owner of a walkthrough, right before the hook answers with the message: the
 * injected message rides the model request that follows. The try is counted as failed before the message goes
 * out, and the count is taken away when the hand-over is recorded: a message that could be counted nowhere is not
 * injected, so it cannot go out at every request with no end. A list that cannot be read counts as a failed
 * hand-over, and the hook answers as it did before.
 *
 * @returns The step with its commit, or undefined when nothing is due, the rules could not be read, or the try
 *   could not be counted.
 */
function dueRules(
  p: BridgePaths,
  sid: string,
  nowMs: number,
  deps: HookRuntimeDeps,
  transcriptPath: string | undefined,
): DueRules | undefined {
  const checkpoint = rulesCheckpoint(p, sid, transcriptPath, 'save')
  const why = rulesDue(p, sid, checkpoint)
  if (why === undefined) return undefined
  let message: ReturnType<typeof composeRules>
  try {
    message = composeRules(deps.rulesRoots ?? defaultRulesRoots())
  } catch (err) {
    noteRulesFailure(p, sid, err, checkpoint)
    return undefined
  }
  if (!countRulesTry(p, sid, checkpoint)) return undefined
  return {
    step: { userMessage: message.text },
    commit: () => {
      try {
        commitRulesHandOver(p, sid, message, why, nowMs, checkpoint)
      } catch (err) {
        // Without its record the message is due again at the next request: its try stays counted, so that this
        // ends after the limit
        noteRulesReason(p, sid, err)
      }
    },
    failed: (error) => noteRulesReason(p, sid, error),
  }
}

/**
 * Check for a compaction before an action. If a hand-over is due, recheck under bridge.lock
 * so the next request can recover the checkpoint even when it omits transcriptPath.
 */
function checkPreToolRules(
  p: BridgePaths,
  sessionId: string,
  transcriptPath: string | undefined,
  timeoutSec: number,
): string | undefined {
  // A first hand-over with no checkpoint needs no cursor, even in a read-only state folder.
  const observed = rulesCheckpoint(p, sessionId, transcriptPath, 'peek')
  if (!observed) return holdForRules(p, sessionId, undefined)
  // An ordinary action already has the rules. Only a new checkpoint needs a locked write.
  if (rulesNeed(p, sessionId, observed) === undefined) return undefined
  try {
    return withPreToolRulesLock(p, timeoutSec, () => {
      // A takeover ends this check. The same conversation after a restart still needs its rules.
      if (!isAntigravityOwner(p, sessionId)) return undefined
      const checkpoint = rulesCheckpoint(p, sessionId, transcriptPath, 'save', observed)
      return holdForRules(p, sessionId, checkpoint)
    })
  } catch (err) {
    logBridgeError(p, 'PreToolUse rules', err)
    return rulesRetryLine('desktop-walkthrough', 'the bridge could not confirm the hand-over')
  }
}

/** Synchronous sleep using Atomics.wait (zero CPU spin, works cleanly in Node CLI). */
function defaultSleepMs(ms: number): void {
  const sab = new SharedArrayBuffer(4)
  Atomics.wait(new Int32Array(sab), 0, 0, Math.max(0, ms))
}

/** True when this hook invocation comes from a subagent rather than the root conversation. */
function isSubagent(payload: AntigravityHookPayload): boolean {
  return (
    typeof payload.rootConversationId === 'string' &&
    payload.rootConversationId !== '' &&
    typeof payload.conversationId === 'string' &&
    payload.conversationId !== '' &&
    payload.conversationId !== payload.rootConversationId
  )
}

/** Empty passthrough response per event contract: `PreToolUse`/`PostToolUse` MUST emit empty stdout. */
function passthrough(event: HookEventName): HookResponse {
  if (event === 'PreToolUse' || event === 'PostToolUse') {
    return { stdout: null, exitCode: 0 }
  }
  return { stdout: {}, exitCode: 0 }
}

/** Outcome of Step 1 (processing unread `control.jsonl` entries in file order). */
interface ControlBatchResult {
  /** The last Stop in this batch, unless followed by resume. Older HUDs sent no time. */
  freshStop: { at: number | undefined } | undefined
  /** True when at least one valid control command was processed. */
  hadControl: boolean
}

/**
 * True when a `control.jsonl` stop record belongs to an ended turn after `bridge/stop` is already off.
 *
 * Mirrors `isStaleStopCommand` in `hooks/register.ts`: records without `turnId` or arriving while
 * `bridge/stop` is still `"on"` are never dropped.
 */
export function isStaleStopCommand(
  cmdTurnId: unknown,
  runningTurn: string | undefined,
  stopOn: boolean,
): boolean {
  if (stopOn) return false
  if (typeof cmdTurnId !== 'string' || cmdTurnId.trim() === '') return false
  return cmdTurnId !== runningTurn
}

/** Read the currently running turn's `turnId` from `bridge/state.json` when this session is busy. */
function readRunningTurnId(p: BridgePaths, sid: string): string | undefined {
  const state = readBridgeState(p)
  if (!state || state.sessionId !== sid || !state.busy) return undefined
  return typeof state.turnId === 'string' && state.turnId.trim() !== '' ? state.turnId : undefined
}

/**
 * Step 1 of deterministic batch precedence: apply all unread `control.jsonl` entries in file order.
 * Last entry wins; drops stale `stop` entries whose `turnId` does not match `runningTurn` once
 * `bridge/stop` is off; commits offset and writes `bridge/ack` (`kind: "control"`) if any applied.
 */
function processControlBatch(
  p: BridgePaths,
  now: number,
  runningTurn: string | undefined,
): ControlBatchResult {
  const batch = peekUnreadJsonl(p.control, p.controlOffset)
  if (batch.initializedToEnd) {
    commitOffset(p.controlOffset, batch.nextOffset)
    return { freshStop: undefined, hadControl: false }
  }
  if (batch.records.length === 0) {
    // Advance past complete malformed/non-object lines without emitting an ack.
    if (batch.consumedCompleteBytes) {
      commitOffset(p.controlOffset, batch.nextOffset)
    }
    return { freshStop: undefined, hadControl: false }
  }
  let stopOn = isStopOn(p)
  let freshStop: ControlBatchResult['freshStop']
  let hadControl = false
  for (const record of batch.records) {
    if (record.cmd === 'stop') {
      if (isStaleStopCommand(record.turnId, runningTurn, stopOn)) {
        continue
      }
      atomicWrite(p.stop, 'on')
      stopOn = true
      freshStop = { at: typeof record.at === 'number' ? record.at : undefined }
      hadControl = true
    } else if (record.cmd === 'resume') {
      atomicWrite(p.stop, 'off')
      stopOn = false
      freshStop = undefined
      hadControl = true
    }
  }
  // Preserve applied Stop even if committing control.offset fails; leave record unread and skip ack.
  let offsetCommitted = false
  try {
    commitOffset(p.controlOffset, batch.nextOffset)
    offsetCommitted = true
  } catch (err) {
    logBridgeError(p, 'processControlBatch commitOffset', err)
  }
  if (hadControl && offsetCommitted) {
    // Best-effort ack: an ack write failure after committing stop must never cancel Stop termination.
    try {
      writeAck(p, 'control', batch.nextOffset, now)
    } catch (err) {
      logBridgeError(p, 'processControlBatch writeAck', err)
    }
  }
  return { freshStop, hadControl }
}

/**
 * Read-only stop check for `PreToolUse` (which runs outside `bridge.lock`).
 *
 * Inspects any unread complete `control.jsonl` commands first so a newly appended `stop` record
 * blocks tool calls immediately even before `bridge/stop` flips or a lifecycle hook drains controls,
 * while ignoring stale stops from ended turns once `bridge/stop` is off, without mutating `control.offset`.
 */
function isStopActiveForPreTool(p: BridgePaths, runningTurn: string | undefined): boolean {
  let stopOn = isStopOn(p)
  const batch = peekUnreadJsonl(p.control, p.controlOffset)
  if (!batch.initializedToEnd && batch.records.length > 0) {
    let lastCmd: 'stop' | 'resume' | undefined
    for (const record of batch.records) {
      if (record.cmd === 'stop') {
        if (isStaleStopCommand(record.turnId, runningTurn, stopOn)) continue
        stopOn = true
        lastCmd = 'stop'
      } else if (record.cmd === 'resume') {
        stopOn = false
        lastCmd = 'resume'
      }
    }
    if (lastCmd !== undefined) {
      return lastCmd === 'stop'
    }
  }
  return stopOn
}

/**
 * The texts of a batch of HUD inbox records that reach the session, and the card presses left out.
 *
 * Why it exists: a press on the Prompt card (a record marked `"card": true`) answers a question asked
 * before ⏹ Stop and may be a stray click; delivered, it would lift Stop, which only a typed Prompt
 * should (issue 71). While Stop is set such records are left out and the cursor moves past them, as
 * `hooks/register.ts` does. Each one with a non-empty text is returned in `dropped` with its span, so
 * the caller can list it in `bridge/inbox-failed.json` before that cursor move (issue 140). Called by
 * {@link peekInboxPrompts} and {@link handleWatchClaim}.
 *
 * @param records - The unread records of `inbox.jsonl`, in order.
 * @param spans - The byte span of each record's own line, in the same order as `records`.
 * @param stopOn - True while `bridge/stop` is `"on"`.
 * @returns The trimmed texts to deliver (empty texts are left out too), the last typed Prompt's time
 *   (only typing lifts Stop), and the card presses left out because Stop is on. A press on the card delivered
 *   while Stop was off leaves `bridge/stop` as it is, so a Stop the user presses while the delivery is on its
 *   way stays set.
 */
function deliverableTexts(
  records: readonly Record<string, unknown>[],
  spans: readonly { start: number; end: number }[],
  stopOn: boolean,
): Omit<PendingInboxBatch, 'nextOffset'> {
  const texts: string[] = []
  const dropped: { text: string; startOffset: number; offset: number }[] = []
  let typed: PendingInboxBatch['typed']
  for (let index = 0; index < records.length; index += 1) {
    const record = records[index]
    if (record === undefined) continue
    const text = typeof record.text === 'string' ? record.text.trim() : ''
    if (text === '') continue
    // A card press while Stop is on is not delivered. Its span names the line for the HUD.
    if (stopOn && record.card === true) {
      const span = spans[index]
      if (span !== undefined) {
        dropped.push({ text, startOffset: span.start, offset: span.end })
      }
      continue
    }
    texts.push(text)
    // An older HUD sent no time. Keep its typed Prompt distinct from a card press.
    if (record.card !== true) typed = { at: typeof record.at === 'number' ? record.at : undefined }
  }
  return { texts, typed, dropped }
}

/** Peeked unread inbox prompts ready to inject, pending stdout flush before committing cursor/ack. */
interface PendingInboxBatch {
  texts: string[]
  nextOffset: number
  /** The last typed Prompt in this batch, if any. A later card press cannot lift Stop. */
  typed: { at: number | undefined } | undefined
  /** Card presses left out because Stop is on, listed before the cursor moves past them. */
  dropped: { text: string; startOffset: number; offset: number }[]
}

/**
 * Step 3 of deterministic batch precedence: peek unread `inbox.jsonl` lines without committing
 * deliverable prompts yet.
 *
 * Initializes a missing offset and advances past complete rejected/blank lines (without ack), but
 * leaves `inbox.offset`, `stop`, and `bridge/ack` untouched until {@link publishInboxDelivery}
 * confirms the hook response was written completely. A card press dropped while Stop is on is
 * listed before the cursor moves past it, including when the batch has nothing left to deliver.
 *
 * @param now - The caller's clock. A dropped press is stamped with `now()`, not `Date.now()`.
 */
function peekInboxPrompts(p: BridgePaths, now: () => number): PendingInboxBatch | undefined {
  const batch = peekUnreadJsonl(p.inbox, p.inboxOffset)
  if (batch.initializedToEnd) {
    commitOffset(p.inboxOffset, batch.nextOffset)
    return undefined
  }
  if (batch.records.length === 0) {
    if (batch.consumedCompleteBytes) {
      commitOffset(p.inboxOffset, batch.nextOffset)
    }
    return undefined
  }
  const { texts, typed, dropped } = deliverableTexts(batch.records, batch.spans, isStopOn(p))
  if (texts.length === 0) {
    // List the presses before the cursor moves past them. A list that fails is logged; this branch
    // writes no ack, and the cursor still moves so the lines do not spin forever.
    try {
      noteGivenUp(p, dropped, now())
    } catch (err) {
      logBridgeError(p, 'peekInboxPrompts noteGivenUp', err)
    }
    commitOffset(p.inboxOffset, batch.nextOffset)
    return undefined
  }
  return { texts, nextOffset: batch.nextOffset, typed, dropped }
}

/** Best-effort Mirror transcript sync that logs errors without replacing a prepared hook response. */
function trySyncTranscript(
  p: BridgePaths,
  context: string,
  sessionId: string,
  transcriptPath: string | undefined,
  overrideBusy: boolean | undefined,
  nowMs: number,
): void {
  try {
    syncTranscript(p, sessionId, transcriptPath, overrideBusy, nowMs)
  } catch (err) {
    logBridgeError(p, `${context} syncTranscript`, err)
  }
}

/** Best-effort `bridge/state.json` write that logs errors without aborting a prepared termination response. */
function tryWriteBridgeState(
  p: BridgePaths,
  context: string,
  state: Parameters<typeof writeBridgeState>[1],
): void {
  try {
    writeBridgeState(p, state)
  } catch (err) {
    logBridgeError(p, `${context} writeBridgeState`, err)
  }
}

/**
 * Publish an inbox-delivery hook response completely before committing `inbox.offset`, clearing
 * `stop`, writing `bridge/ack`, and updating Mirror/state documents.
 *
 * Guarantees a broken stdout pipe never drops or acknowledges a prompt, an uncommitted cursor is
 * never acknowledged, and a Mirror error never replaces a prepared delivery response with `{}`.
 *
 * @param stopAt - Last active Stop from the control batch, even if the HUD could not write stop-at.
 */
function publishInboxDelivery(
  p: BridgePaths,
  event: HookEventName,
  stdoutObj: Record<string, unknown>,
  pending: PendingInboxBatch,
  stopAt: number | undefined,
  sid: string,
  turnId: string,
  prevSeq: number | undefined,
  transcriptPath: string | undefined,
  hudUp: boolean,
  markOtherClass: boolean,
  deps: HookRuntimeDeps,
  now: () => number,
): HookResponse {
  if (deps.writeStdout) {
    deps.writeStdout(`${JSON.stringify(stdoutObj)}\n`)
  }

  // Stdout succeeded (or the caller handles stdout in tests). List a dropped press before the cursor
  // moves past it. If the list cannot be written, the other lines are still delivered, and no ack is
  // written: an ack must not reach past a press that is not listed.
  let pressesListed = true
  try {
    noteGivenUp(p, pending.dropped, now())
  } catch (err) {
    pressesListed = false
    logBridgeError(p, `${event} noteGivenUp`, err)
  }

  let offsetCommitted = false
  try {
    commitOffset(p.inboxOffset, pending.nextOffset)
    offsetCommitted = true
  } catch (err) {
    logBridgeError(p, `${event} commitOffset`, err)
  }
  // A newer or simultaneous Stop wins. liftStop also checks the switch timestamp under its lock.
  if (pending.typed) {
    try {
      liftDeliveredPrompt(p, sid, pending.typed.at, stopAt)
    } catch (err) {
      logBridgeError(p, `${event} clearStop`, err)
    }
  }
  if (offsetCommitted && pressesListed) {
    try {
      writeAck(p, 'inbox', pending.nextOffset, now())
    } catch (err) {
      logBridgeError(p, `${event} writeAck`, err)
    }
  }
  if (markOtherClass && hudUp) {
    try {
      atomicWrite(p.toolClass, 'other')
    } catch (err) {
      logBridgeError(p, `${event} toolClass`, err)
    }
  }
  tryWriteBridgeState(p, event, {
    busy: true,
    turnId,
    stopped: isStopOn(p),
    sessionId: sid,
    at: now(),
    ...(prevSeq === undefined ? {} : { syncSeq: prevSeq }),
  })
  if (hudUp) {
    trySyncTranscript(p, event, sid, transcriptPath, true, now())
  }

  return {
    stdout: stdoutObj,
    exitCode: 0,
    ...(deps.writeStdout ? { stdoutWritten: true } : {}),
  }
}

/** Format one or more HUD inbox messages for injection into the Antigravity trajectory. */
function formatInjectedPrompts(texts: readonly string[]): string {
  return INJECTED_PROMPT_PREFIX + texts.join('\n\n')
}

/** Standard stop-termination message displayed in Antigravity when ⏹ Stop halts a loop. */
const STOP_TERMINATE_MESSAGE =
  '⏹ HUD の停止ボタンが押されたため中断しました。再開するにはチャットまたは HUD ミラーからメッセージを送ってください。'

/**
 * Fixed system-level reason returned by `Stop` when unread HUD prompts are queued.
 *
 * Antigravity injects a `Stop` hook's `reason` in the system role, so the actual user prompt text
 * stays unread in `inbox.jsonl` until the continuation's `PreInvocation` injects it as `userMessage`.
 */
const STOP_CONTINUE_REASON =
  'desktop-walkthrough: unread HUD prompt pending; continue so PreInvocation injects it as a user message.'

/**
 * Execute one Antigravity lifecycle hook event against the shared state directory `p`.
 *
 * @param event - Hook event name (`SessionStart`, `PreInvocation`, `PreToolUse`, `PostToolUse`, `PostInvocation`, `Stop`).
 * @param payload - Parsed camelCase JSON payload from stdin.
 * @param p - Resolved bridge paths.
 * @param deps - Optional clock/sleep/stdout overrides for CLI and deterministic tests.
 * @returns Structured stdout payload (`null` for empty stdout) and process exit code.
 */
export function handleHookEvent(
  event: HookEventName,
  payload: AntigravityHookPayload,
  p: BridgePaths,
  deps: HookRuntimeDeps = {},
): HookResponse {
  const now = deps.now ?? Date.now
  const promptAt =
    event === 'PreInvocation' && payload.invocationNum === 0 ? (deps.promptAt ?? now()) : undefined
  const sleepMs = deps.sleepMs ?? defaultSleepMs
  const commitHud = deps.commitPreToolHudState ?? commitPreToolHudState
  const conversationId = payload.conversationId

  // A walkthrough starts in a call of its own: the session owns it only once that call ran, so an action in the
  // same call would run before the rules can be handed over (issue 101). Asked of any conversation, a subagent's
  // too: its call would make its root conversation the owner and act in one go.
  if (event === 'PreToolUse') {
    const command = commandOfTool(payload.toolCall?.name ?? '', payload.toolCall?.args ?? {})
    if (command !== '' && startsAWalkthrough(command) && actsOnAnApp(command)) {
      return { stdout: { decision: 'deny', reason: rulesOwnCallLine('desktop-walkthrough') }, exitCode: 0 }
    }
  }

  // Never gate or overwrite bridge state from subagents. One thing is refused there: a subagent's conversation
  // never holds the rules of the walkthrough, so its command that acts on another app (issue 101).
  if (isSubagent(payload)) {
    if (event === 'PreToolUse') {
      const command = commandOfTool(payload.toolCall?.name ?? '', payload.toolCall?.args ?? {})
      if (command !== '' && actsOnAnApp(command) && isAntigravityOwner(p, payload.rootConversationId)) {
        return { stdout: { decision: 'deny', reason: subagentMayNotAct() }, exitCode: 0 }
      }
    }
    return passthrough(event)
  }

  if (event === 'SessionStart') {
    if (conversationId) {
      appendModLog(p, conversationId, new Date(now()))
    }
    if (isAntigravityOwner(p, conversationId)) {
      clearToolRunning(p)
      if (isHudAlive(p, now())) {
        const existing = readBridgeState(p)
        writeBridgeState(p, {
          busy: false,
          stopped: isStopOn(p),
          sessionId: conversationId!,
          at: now(),
          ...(existing !== undefined &&
          existing.sessionId === conversationId &&
          existing.syncSeq !== undefined
            ? { syncSeq: existing.syncSeq }
            : {}),
        })
        trySyncTranscript(p, event, conversationId!, payload.transcriptPath, false, now())
      }
    }
    return { stdout: {}, exitCode: 0 }
  }

  // Re-verify active ownership (protects against delayed hooks after `dw end` or harness switch).
  if (!isAntigravityOwner(p, conversationId)) {
    return passthrough(event)
  }
  const sid = conversationId!
  const hudUp = isHudAlive(p, now())

  if (event === 'PreToolUse') {
    const initialGen = readTrimmed(p.watchGen)
    const started = now()
    // Remaining lock wait budget keeps the total PreToolUse hook well under the 120 s hook timeout.
    const remainingLockTimeoutSec = (): number => {
      const remainingMs = TYPING_WAIT_LIMIT_MS + 15_000 - (now() - started)
      return Math.max(1, Math.min(15, Math.ceil(remainingMs / 1000)))
    }
    // True once the stop could not be confirmed: bridge.lock was not had in time, or the walkthrough began anew
    // meanwhile. Check the command and the rules before passing the call through.
    let stopUnconfirmed = false
    /** Confirm ownership, generation, and Stop atomically under bridge.lock before ever returning deny. */
    const checkStopUnderLock = (denyReason: string): HookResponse | undefined => {
      let stopCheck: PreToolCommitResult
      try {
        stopCheck = commitHud(p, {
          expectedOwner: sid,
          expectedGen: initialGen,
          nowMs: now(),
          useLiveClock: deps.now === undefined,
          checkTyping: false,
          writeHud: false,
          lockTimeoutSec: remainingLockTimeoutSec(),
        })
      } catch (err) {
        logBridgeError(p, 'PreToolUse confirmStop', err)
        return undefined
      }
      if (stopCheck === 'stale_owner') {
        stopUnconfirmed = true
        return { stdout: null, exitCode: 0 }
      }
      if (stopCheck === 'timeout') {
        logBridgeError(p, 'PreToolUse confirmStop', 'bridge.lock wait timed out')
        stopUnconfirmed = true
        return { stdout: null, exitCode: 0 }
      }
      if (stopCheck === 'stopped') {
        return {
          stdout: {
            decision: 'deny',
            reason: denyReason,
          },
          exitCode: 0,
        }
      }
      return undefined
    }

    let unconfirmedStop: HookResponse | undefined
    if (isStopActiveForPreTool(p, readRunningTurnId(p, sid))) {
      const result = checkStopUnderLock(
        'desktop-walkthrough: the user pressed ⏹ Stop on the HUD. Do not continue; wait for their message.',
      )
      // A stop that is confirmed, or a walkthrough another session took meanwhile: the answer stands
      if (result && (!stopUnconfirmed || !isAntigravityOwner(p, sid))) return result
      unconfirmedStop = result
    }
    const toolName = payload.toolCall?.name ?? ''
    const args = payload.toolCall?.args ?? {}
    // A confirmed Stop already won. A timeout does not waive the current walkthrough's command checks.
    const command = commandOfTool(toolName, args)
    const refusal = actionRefusal(command)
    if (refusal !== undefined && isSameOwnership(p, sid, initialGen)) {
      return { stdout: { decision: 'deny', reason: refusal }, exitCode: 0 }
    }
    // A command that acts on another app runs only once the rules of the walkthrough were handed over: the next
    // PreInvocation injects them, and the command runs when it is sent again. Whether a HUD runs or not: a
    // walkthrough whose HUD did not start needs its rules all the more
    if (actsOnAnApp(command)) {
      const held = checkPreToolRules(p, sid, payload.transcriptPath, remainingLockTimeoutSec())
      if (held !== undefined) return { stdout: { decision: 'deny', reason: held }, exitCode: 0 }
    }
    // The stop could not be confirmed: the call passes as it did, now that the rules were asked about
    if (unconfirmedStop) return unconfirmedStop
    // Only what acts on another app, or closes the HUD or starts it anew, waits for a user who types; what only
    // shows something on the HUD does not
    const holdsForTyping = holdsWhileTyping(toolName, args)
    const toolClass = classifyAntigravityTool(toolName, args)

    while (true) {
      if (holdsForTyping) {
        while (shouldWait(p, now())) {
          // Revalidate owner and generation after each wait so a takeover never applies another session's stop.
          if (!isSameOwnership(p, sid, initialGen)) {
            return { stdout: null, exitCode: 0 }
          }
          if (isStopActiveForPreTool(p, readRunningTurnId(p, sid))) {
            const result = checkStopUnderLock('desktop-walkthrough: stopped from the HUD while waiting.')
            if (result) return result
          }
          if (now() - started >= TYPING_WAIT_LIMIT_MS) break
          sleepMs(TYPING_POLL_MS)
        }
        if (!isSameOwnership(p, sid, initialGen)) {
          return { stdout: null, exitCode: 0 }
        }
        if (isStopActiveForPreTool(p, readRunningTurnId(p, sid))) {
          const result = checkStopUnderLock('desktop-walkthrough: stopped from the HUD while waiting.')
          if (result) return result
        }
      }
      if (!isSameOwnership(p, sid, initialGen)) {
        return { stdout: null, exitCode: 0 }
      }
      const checkTyping = holdsForTyping && now() - started < TYPING_WAIT_LIMIT_MS
      let commitOutcome: PreToolCommitResult = 'committed'
      try {
        // Revalidate owner, generation, Stop state, live heartbeat, and GUI typing flag under a
        // deadline-bounded bridge.lock.
        commitOutcome = commitHud(p, {
          expectedOwner: sid,
          expectedGen: initialGen,
          nowMs: now(),
          useLiveClock: deps.now === undefined,
          checkTyping,
          writeHud: true,
          lockTimeoutSec: remainingLockTimeoutSec(),
          ...(payload.toolCall?.id ? { toolCallId: payload.toolCall.id } : {}),
          ...(toolClass === undefined ? {} : { toolClass }),
        })
      } catch (err) {
        logBridgeError(p, 'PreToolUse commitHud', err)
      }
      if (commitOutcome === 'stale_owner') {
        return { stdout: null, exitCode: 0 }
      }
      if (commitOutcome === 'timeout') {
        logBridgeError(p, 'PreToolUse commitHud', 'bridge.lock wait timed out')
        return { stdout: null, exitCode: 0 }
      }
      if (commitOutcome === 'stopped') {
        return {
          stdout: {
            decision: 'deny',
            reason:
              'desktop-walkthrough: the user pressed ⏹ Stop on the HUD. Do not continue; wait for their message.',
          },
          exitCode: 0,
        }
      }
      if (commitOutcome === 'typing' && now() - started < TYPING_WAIT_LIMIT_MS) {
        // User started typing while this GUI tool waited for bridge.lock: return to bounded wait outside lock.
        sleepMs(TYPING_POLL_MS)
        continue
      }
      break
    }
    // CRITICAL: empty stdout passes through without overriding Antigravity permission prompts.
    return { stdout: null, exitCode: 0 }
  }

  if (event === 'PostToolUse') {
    try {
      const finished = finishRunningTool(p, payload.toolCall?.id)
      // For dw timing: a call counts from the commit that let it run (its entry in bridge/tool-running, written
      // under bridge.lock) to here, and both lines are written now, from the entry that ended. A call that waited
      // while the user typed, was denied or never began for the bridge has no entry and no line; an entry taken
      // only to keep the HUD's count right (not the call that ended for certain) has none either
      if (finished?.isSameCall && finished.startedAt > 0) {
        appendTiming(p, sid, readTrimmed(p.watchGen), [
          { event: 'tool.start', at: finished.startedAt },
          { event: 'tool.end', at: Math.max(finished.startedAt, now()) },
        ])
      }
    } catch (err) {
      logBridgeError(p, 'PostToolUse finishRunningTool', err)
    }
    if (hudUp) {
      trySyncTranscript(p, event, sid, payload.transcriptPath, undefined, now())
    }
    return { stdout: null, exitCode: 0 }
  }

  if (event === 'PreInvocation') {
    // For dw timing: a new invocation ends whatever tool call was still counted as running
    appendTiming(p, sid, readTrimmed(p.watchGen), [
      { event: 'turn.end', at: now() },
      { event: 'turn.start', at: now() },
    ])
    // No foreground tool from a prior step runs when a new LLM invocation starts: clear any
    // leftover tool-running marker (for example after a denied/aborted PreToolUse without PostToolUse).
    clearToolRunning(p)
    const existing = readBridgeState(p)
    const prevSeq = existing?.sessionId === sid ? existing.syncSeq : undefined
    const existingTurnId =
      existing?.sessionId === sid &&
      existing.busy &&
      typeof existing.turnId === 'string' &&
      existing.turnId.trim() !== ''
        ? existing.turnId
        : undefined
    const isNewTurn = payload.invocationNum === 0
    const activeTurnId = isNewTurn ? randomUUID() : (existingTurnId ?? randomUUID())
    // Capture prior stop state BEFORE draining controls so a stop pressed after processControlBatch
    // reads controls cannot be misclassified as a stale stop from an earlier turn.
    const stopBeforeControl = isStopOn(p)
    let control = processControlBatch(p, now(), activeTurnId)
    try {
      retryDeliveredPrompt(p, sid, control.freshStop)
    } catch (err) {
      logBridgeError(p, `${event} retry Stop lift`, err)
    }
    // A queued Mirror Prompt keeps its own send time, even on invocation zero. It can lift
    // Stop only once stdout succeeds.
    const pendingInbox = peekInboxPrompts(p, now)
    // An unread Stop from an older HUD still wins. Only a stamped earlier press can be lifted.
    const priorStop = control.freshStop
      ? promptAt !== undefined && control.freshStop.at !== undefined && control.freshStop.at < promptAt
      : stopBeforeControl
    let chatAt: number | undefined
    if (priorStop && promptAt !== undefined) {
      try {
        const stamp = activeStopAt(p)
        if (stamp === undefined && !control.freshStop && !pendingInbox?.typed) {
          // Preserve the older HUD's new-turn behavior for an unstamped, previously read Stop.
          chatAt = promptAt
        } else {
          // watch-claim may have drained the inbox. Invocation zero alone cannot prove a chat Prompt.
          const at = lastChatPromptAt(payload.transcriptPath)
          const pressed = Math.max(stamp ?? 0, control.freshStop?.at ?? 0)
          if (at !== undefined && pressed > 0 && at > pressed && at <= promptAt) chatAt = at
        }
      } catch (err) {
        // An unreadable timestamp cannot establish that the Prompt came later. Keep Stop on.
        logBridgeError(p, `${event} activeStopAt`, err)
      }
    }
    if (chatAt !== undefined) {
      try {
        liftStop(p, chatAt)
      } catch (err) {
        logBridgeError(p, `${event} clearStop`, err)
      }
      // Re-check control.jsonl immediately in case a new stop landed between the first read and clearing stop.
      const next = processControlBatch(p, now(), activeTurnId)
      if (next.hadControl) control = next
    }
    // A model request goes out: it carries the line that told the agent to read the rules itself, when a command
    // was answered with it (issue 101)
    confirmRulesTold(p, sid)

    // Step 4: decide inject vs terminate vs continue
    if (pendingInbox) {
      // The rules of the walkthrough, when this session was not handed them yet: they go first, so the model
      // reads them before the person's message (issue 101)
      const rules = dueRules(p, sid, now(), deps, payload.transcriptPath)
      let delivered: HookResponse
      try {
        delivered = publishInboxDelivery(
          p,
          event,
          {
            injectSteps: [
              ...(rules === undefined ? [] : [rules.step]),
              { userMessage: formatInjectedPrompts(pendingInbox.texts) },
            ],
          },
          pendingInbox,
          control.freshStop?.at,
          sid,
          activeTurnId,
          prevSeq,
          payload.transcriptPath,
          hudUp,
          isNewTurn,
          deps,
          now,
        )
      } catch (err) {
        // The output could not be written: the rules did not reach the conversation either
        rules?.failed(err)
        throw err
      }
      // The output is written: the rules reached the conversation with the person's message
      rules?.commit()
      return delivered
    }
    if (isStopOn(p)) {
      clearToolRunning(p)
      tryWriteBridgeState(p, event, {
        busy: false,
        stopped: true,
        sessionId: sid,
        at: now(),
        ...(prevSeq === undefined ? {} : { syncSeq: prevSeq }),
      })
      if (hudUp) trySyncTranscript(p, event, sid, payload.transcriptPath, false, now())
      return {
        stdout: {
          injectSteps: [{ errorMessage: { userMessage: STOP_TERMINATE_MESSAGE } }],
          terminationBehavior: 'terminate',
        },
        exitCode: 0,
      }
    }

    // The rules of the walkthrough, when this session was not handed them yet (issue 101). A walkthrough that is
    // stopped got its stop notice alone, above
    const rules = dueRules(p, sid, now(), deps, payload.transcriptPath)
    try {
      if (isNewTurn && hudUp) {
        atomicWrite(p.toolClass, 'other')
      }
      writeBridgeState(p, {
        busy: true,
        turnId: activeTurnId,
        stopped: false,
        sessionId: sid,
        at: now(),
        ...(prevSeq === undefined ? {} : { syncSeq: prevSeq }),
      })
    } catch (err) {
      // The hook fails before it answers: the rules do not go out with it
      rules?.failed(err)
      throw err
    }
    if (hudUp) trySyncTranscript(p, event, sid, payload.transcriptPath, true, now())
    if (rules !== undefined) {
      const stdoutObj = { injectSteps: [rules.step] }
      // The output goes out before the hand-over is recorded: a broken pipe is a failed hand-over, tried again
      // at the next PreInvocation
      if (deps.writeStdout) {
        try {
          deps.writeStdout(`${JSON.stringify(stdoutObj)}\n`)
        } catch (err) {
          rules.failed(err)
          throw err
        }
      }
      rules.commit()
      return { stdout: stdoutObj, exitCode: 0, ...(deps.writeStdout ? { stdoutWritten: true } : {}) }
    }
    return { stdout: {}, exitCode: 0 }
  }

  const existing = readBridgeState(p)
  const prevSeq = existing?.sessionId === sid ? existing.syncSeq : undefined
  const runningTurnId =
    existing?.sessionId === sid &&
    existing.busy &&
    typeof existing.turnId === 'string' &&
    existing.turnId.trim() !== ''
      ? existing.turnId
      : undefined
  // Deterministic 4-step precedence for PostInvocation / Stop
  const control = processControlBatch(p, now(), runningTurnId)
  try {
    retryDeliveredPrompt(p, sid, control.freshStop)
  } catch (err) {
    logBridgeError(p, `${event} retry Stop lift`, err)
  }

  if (event === 'PostInvocation') {
    const pendingInbox = peekInboxPrompts(p, now)

    if (pendingInbox) {
      return publishInboxDelivery(
        p,
        event,
        {
          injectSteps: [{ userMessage: formatInjectedPrompts(pendingInbox.texts) }],
          terminationBehavior: 'force_continue',
        },
        pendingInbox,
        control.freshStop?.at,
        sid,
        runningTurnId ?? randomUUID(),
        prevSeq,
        payload.transcriptPath,
        hudUp,
        false,
        deps,
        now,
      )
    }
    if (isStopOn(p)) {
      clearToolRunning(p)
      tryWriteBridgeState(p, event, {
        busy: false,
        stopped: true,
        sessionId: sid,
        at: now(),
        ...(prevSeq === undefined ? {} : { syncSeq: prevSeq }),
      })
      if (hudUp) trySyncTranscript(p, event, sid, payload.transcriptPath, false, now())
      return {
        stdout: {
          injectSteps: [{ errorMessage: { userMessage: STOP_TERMINATE_MESSAGE } }],
          terminationBehavior: 'terminate',
        },
        exitCode: 0,
      }
    }
    if (hudUp) trySyncTranscript(p, event, sid, payload.transcriptPath, undefined, now())
    return { stdout: {}, exitCode: 0 }
  }

  // Stop event
  const canContinue = payload.continuationActive !== true && !isStopOn(p)
  // Step 3: when Stop is allowed to continue and unread HUD prompts exist, keep the prompts unread
  // in inbox.jsonl and return a fixed continuation reason so the continuation PreInvocation injects
  // the user's text in the user role (Antigravity delivers Stop.reason as a system message).
  if (canContinue) {
    const pendingInbox = peekInboxPrompts(p, now)
    if (pendingInbox) {
      writeBridgeState(p, {
        busy: true,
        turnId: runningTurnId ?? randomUUID(),
        stopped: false,
        sessionId: sid,
        at: now(),
        ...(prevSeq === undefined ? {} : { syncSeq: prevSeq }),
      })
      if (hudUp) trySyncTranscript(p, event, sid, payload.transcriptPath, true, now())
      return {
        stdout: {
          decision: 'continue',
          reason: STOP_CONTINUE_REASON,
        },
        exitCode: 0,
      }
    }
  }

  clearToolRunning(p)
  writeBridgeState(p, {
    busy: false,
    stopped: isStopOn(p),
    sessionId: sid,
    at: now(),
    ...(prevSeq === undefined ? {} : { syncSeq: prevSeq }),
  })
  // A failed optional HUD hint must leave Stop's delivery and transcript alone.
  try {
    atomicWrite(p.bridge + '/idle-since', String(now()))
  } catch {
    logBridgeError(p, 'Stop', 'idle-since could not be written')
  }
  if (hudUp) trySyncTranscript(p, event, sid, payload.transcriptPath, false, now())
  return { stdout: {}, exitCode: 0 }
}

/** Result of one locked `watch-claim` probe invoked by `dw watch-inbox`. */
export interface WatchClaimResult {
  /**
   * - `0`: message delivered to stdout, offset advanced, earlier Stop cleared, ack written.
   * - `2`: walkthrough ended or ownership/generation/harness changed — watcher must exit.
   * - `11`: still idle with no unread prompt, or session is currently busy — watcher keeps polling.
   * - `1`: output write failed (e.g. broken pipe) — offset was NOT advanced.
   */
  exitCode: 0 | 1 | 2 | 11
  /** Optional status message (printed on stderr for `2`, `1`, or post-commit warnings). */
  stderr?: string
}

/**
 * Attempt one locked claim of unread HUD prompts while the owning Antigravity session is idle.
 *
 * Must run under `bridge/bridge.lock`. Validates `(harness == "antigravity", owner, watch.gen)`
 * and session-matched `state.json` (`busy === false`) before reading. Advances `inbox.offset` and
 * writes `bridge/ack` ONLY AFTER `writeStdout` succeeds so a broken pipe never drops a prompt.
 *
 * @param p - Resolved bridge paths.
 * @param expectedOwner - Conversation ID captured when `dw watch-inbox` started.
 * @param expectedGen - Generation token from `bridge/watch.gen` captured at watcher startup.
 * @param writeStdout - Synchronous output writer (e.g. `writeAllSync(1, text)`).
 * @param now - Clock function for tests.
 * @returns Exit code guiding `dw watch-inbox`.
 */
export function handleWatchClaim(
  p: BridgePaths,
  expectedOwner: string,
  expectedGen: string,
  writeStdout: (text: string) => void,
  now: () => number = Date.now,
): WatchClaimResult {
  const owner = readTrimmed(p.owner)
  const harness = readTrimmed(p.harness)
  const gen = readTrimmed(p.watchGen)

  if (
    harness !== 'antigravity' ||
    owner === '' ||
    owner !== expectedOwner ||
    gen === '' ||
    gen !== expectedGen
  ) {
    return { exitCode: 2, stderr: 'watch-inbox: ended (walkthrough closed or owner changed)\n' }
  }
  if (!isHudAlive(p, now())) {
    return { exitCode: 2, stderr: 'watch-inbox: ended (HUD is not running)\n' }
  }

  // Defer to hook injection while a turn is running (or before state.json matches this owner).
  const state = readBridgeState(p)
  if (!state || state.sessionId !== expectedOwner || state.busy) {
    return { exitCode: 11 }
  }

  const batch = peekUnreadJsonl(p.inbox, p.inboxOffset)
  if (batch.initializedToEnd) {
    commitOffset(p.inboxOffset, batch.nextOffset)
    return { exitCode: 11 }
  }
  if (batch.records.length === 0) {
    // Advance past complete malformed/non-object lines without acknowledging a delivery.
    if (batch.consumedCompleteBytes) {
      commitOffset(p.inboxOffset, batch.nextOffset)
    }
    return { exitCode: 11 }
  }

  const { texts, typed, dropped } = deliverableTexts(batch.records, batch.spans, isStopOn(p))
  if (texts.length === 0) {
    // List the presses before the cursor moves past them. This branch writes no ack. A list that
    // fails is a warning; the cursor still moves so the lines do not spin forever.
    const warnings: string[] = []
    try {
      noteGivenUp(p, dropped, now())
    } catch (err) {
      warnings.push(`watch-inbox: inbox-failed write failed: ${String(err)}`)
    }
    commitOffset(p.inboxOffset, batch.nextOffset)
    if (warnings.length > 0) {
      return { exitCode: 11, stderr: `${warnings.join('\n')}\n` }
    }
    return { exitCode: 11 }
  }

  const output = `${texts.join('\n\n')}\n`
  try {
    // Strict order: flush stdout first -> list dropped presses -> commit offset -> lift stop -> write ack.
    writeStdout(output)
  } catch (err) {
    return { exitCode: 1, stderr: `watch-inbox: stdout write failed: ${String(err)}\n` }
  }

  // A list that fails does not stop the delivery of the other lines. No ack is written past a press
  // that is not listed.
  const warnings: string[] = []
  let pressesListed = true
  try {
    noteGivenUp(p, dropped, now())
  } catch (err) {
    pressesListed = false
    warnings.push(`watch-inbox: inbox-failed write failed: ${String(err)}`)
  }

  commitOffset(p.inboxOffset, batch.nextOffset)
  // Once stdout succeeded and the offset is committed, post-commit stop/ack write failures
  // must not turn a delivered prompt into a failed-output status.
  if (typed) {
    try {
      // Consume an idle Stop only after stdout succeeds. Otherwise PreInvocation would replay
      // the untagged press during Reactive Wakeup, after the Prompt left the inbox.
      const control = processControlBatch(p, now(), undefined)
      liftDeliveredPrompt(p, owner, typed.at, control.freshStop?.at)
    } catch (err) {
      warnings.push(`watch-inbox: stop write failed: ${String(err)}`)
    }
  }
  if (pressesListed) {
    try {
      writeAck(p, 'inbox', batch.nextOffset, now())
    } catch (err) {
      warnings.push(`watch-inbox: ack write failed: ${String(err)}`)
    }
  }
  if (warnings.length > 0) {
    return { exitCode: 0, stderr: `${warnings.join('\n')}\n` }
  }
  return { exitCode: 0 }
}
