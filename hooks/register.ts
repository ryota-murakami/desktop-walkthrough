import type { EngineInterface, Register } from 'claude-code'

import { acceptPrompt, anchorAnswers, answerState, endAnswer, restoreAnswers, screenContext, stagePrompt, waitForAnswer } from './answers'
import { HUD_STALE_MS, flushMirror, noteTurnComplete, noteTurnStart, registerMirror } from './mirror'
import { actionRefusal, actsOnAnApp, startsAWalkthrough, startStandsInAFile, waitsForUser, waitsWhileTyping } from './commands'
import {
  RULES_FAILURE_LIMIT,
  nameFolder,
  parseRulesList,
  rulePath,
  rulesFailedLine,
  rulesHandedLine,
  rulesMessage,
  rulesOwnCallLine,
  rulesRetryLine,
  rulesSubagentLine,
} from './rules'
import {
  askSide,
  beginSide,
  cancelSide,
  commitSide,
  copyMayCall,
  endCopy,
  heardBefore,
  isAnsweringSide,
  isReportOfCopy,
  restoreSideRows,
  stopSide,
  wasCutOff,
} from './side'
import { endPictures, lookAgain, preparePictures, windowOf } from './sidePicture'
import { mainWork } from './sidePrompt'
import type { RuleText, RulesMessage, RulesWhy } from './rules'
import { forgetRules, lookAgainAtRules, mainLoopRequests, readRulesState, resetRulesRecord, writeRulesHanded } from './rulesRecord'
import {
  awaitTimingReply,
  dropTimingPrompt,
  isSkillCommand,
  forgetTimingReply,
  noteTimingQuestion,
  noteTimingTool,
  noteTimingTurnEnd,
  noteTimingTurnStart,
  stageTimingPrompt,
} from './timing'


/**
 * hud-bridge: connects a Claude Code session to the desktop-walkthrough HUD through plain files,
 * so the person can read the conversation, talk to the agent and stop it from any desktop
 * without switching to the terminal that hosts the session.
 *
 * It exists because the first HUD mirrored the terminal as an image and typed messages into it,
 * which was unreadable and collided with focus. It ships as this plugin's hooks module, so it
 * loads in every Claude Code session; it stays dormant unless a HUD is running and `dw start`
 * named this session as the walkthrough's owner.
 *
 * Files under the state folder (`$DW_HOME`, default `~/.local/state/desktop-walkthrough`):
 * - `bridge/feed.jsonl`    mod → HUD  the conversation: prompts, the agent's text, one line per tool call
 * - `bridge/owner`         dw → mod   id of the session the walkthrough belongs to
 * - `bridge/mod.log`       mod → dw   one line per load: time and session id
 * - `bridge/state.json`    mod → HUD, dw  `{ busy, turnId, stopped, sessionId, at, tools, rules, root }`; `rules: true`
 *                                    tells `dw start` that this Bridge hands the rules of a walkthrough over (issue 101),
 *                                    `root` from which version's folder (issue 223)
 * - `bridge/rules.json`    mod → dw   the last hand-over of the rules: `{ session, state, at, why, files, missing, row, root }`
 *                                    (rulesRecord.ts keeps it for `dw rules` and `dw start`)
 * - `bridge/inbox.jsonl`   HUD → mod  `{"at": ms, "text": "..."}` lines typed in the HUD's message box, and `{"at": ms, "text": "...", "card": true}`
 *                                    for a press on the Dialog (dropped while `bridge/stop` is on: a press never lifts Stop)
 * - `bridge/control.jsonl` HUD → mod  `{"at": ms, "cmd": "stop", "turnId"?: "..."}` | `{"cmd": "resume"}` lines from the stop button or shortcut
 * - `bridge/stop`          both       "on" / "off": the one source of truth for stop
 * - `bridge/stop-at`       HUD → mod  ms since 1970 of the last Stop, including one whose control line failed
 * - `bridge/stop.lock`     both       flock while the HUD sets Stop or a Bridge decides to lift it
 * - `bridge/tool-class`    mod → HUD  what the newest tool call of the running turn is: "skill", "waiting" or "other"
 * - `bridge/tool-running`  mod → HUD  present while one or more tool calls run: `{ count, class, startedAt }`
 * - `bridge/tool-at`       mod → HUD  rewritten at every tool call: the agent reacted (ends the HUD's delivery progress)
 * - `bridge/ask-started`   dw → mod   session id, pid, Dialog id and --until-answered flag at wait entry
 * - `bridge/after-question` dw → mod  the bar's line for a question in the chat, and the one to put in its place after the
 *                                    answer (issue 261)
 * - `bridge/ack`           mod → HUD  `{ kind, at, offset }` after a HUD message or stop was handed to the session.
 *                                    Never written past a message whose failure is not yet in
 *                                    `bridge/inbox-failed.json`
 * - `bridge/inbox.offset`  dw → mod   where the inbox ended when `dw start` or `dw resume` began this walkthrough:
 *                                    the Bridge starts reading there, so a message sent before its first look
 *                                    arrives (issue 105)
 * - `bridge/inbox.cursor.<session id>.json`  mod → mod  `{ owner, offset }`: how far this session's Bridge has dealt
 *                                    with the inbox in the owner generation `owner`. A Bridge that is loaded again
 *                                    goes on from there. One file per session, so that a session that lost the
 *                                    walkthrough cannot write over the next owner's cursor; `dw start` removes them
 * - `bridge/inbox-failed.json`  mod → HUD  `{ failed: [{ at, text, Dialog, startOffset, offset }] }`: the HUD messages
 *                                    this Bridge did not hand over in the walkthrough it owns (given up after five
 *                                    tries, or a Dialog's press dropped while Stop was on), twenty at most, each with
 *                                    where its line stands in the inbox. A file of its own, and a list: neither the
 *                                    next message's ack nor the next failure writes over one the HUD has not read.
 *                                    Removed when the session takes a new walkthrough
 * - `bridge/mirror-transcript.json`, `bridge/mirror-live.json`  mod → HUD  the Mirror's documents (see mirror.ts)
 * - `bridge/side-questions.jsonl`  HUD → mod  Side questions (side.ts): `{ kind: 'ask', at, id, question, screen, isSpoken?, Dialog? }`, then
 *                                    `{ kind: 'cancel' | 'commit', at, id }`: taken back, or a spoken one is let go (issues 320, 323)
 * - `bridge/side-answer.json`  mod → HUD  how far the answer to the current one is: `{ v, id, attempt, rev, text, state, looking?, status? }`
 * - `bridge/side-spoken.json`  mod → HUD  `{ v, verdicts: [{ id, state, Dialog? }] }`, five at most: a spoken one was received, was for
 *                                    nobody here (`none`), or asks for 次へ (`next`)
 * - `bridge/held-for-question.*`  mod → dw  one for each command that waited for a Side question to be written, as long as it runs: the
 *                                    focus may be elsewhere
 * - `status.txt`           dw → HUD   the status line: what `dw say` or `dw step` said last. A tool call does not write it
 * - `typing`, `hud.alive`   HUD → mod  message being typed, heartbeat
 * - `agent-effort`         dw → mod   how hard the agent thinks during the walkthrough: low, medium, high or session (dw effort)
 */
const FEED_LIMIT = 300
/** Maximum consecutive delivery failures for one inbox line before skipping it. */
const MAX_INBOX_RETRIES = 5

type Paths = {
  feed: string
  state: string
  inbox: string
  sideQuestions: string
  sideAnswer: string
  heldForQuestion: string
  control: string
  stop: string
  stopAt: string
  stopLock: string
  owner: string
  log: string
  errors: string
  status: string
  ask: string
  typing: string
  sideTyping: string
  alive: string
  toolClass: string
  toolRunning: string
  toolAt: string
  ack: string
  inboxFailed: string
  bridge: string
}

type FeedEntry = { role: 'you' | 'agent' | 'tool' | 'hud'; text: string; ts: number }
/** The hand-overs of the rules that failed in a row, for one session. */
type RulesTries = {
  /** The session the count belongs to: `/clear` gives the session a new id without a new start. */
  session: string
  /** How many hand-overs failed in a row; at {@link RULES_FAILURE_LIMIT} no more are tried. */
  failures: number
  /** Why the last one failed, for the line the agent reads. */
  reason: string
  /**
   * The count of the main loop's requests ({@link mainLoopRequests}) when the agent was told to read the rules
   * itself; undefined until then. The commands that act run without the rules only once a later request went
   * out: that request carried the line, so a second command of the same response does not slip past it.
   */
  toldAtRequest: number | undefined
}
type RunningTool = { id: number; name: string; toolClass: ToolClass; startedAt: number; checkWait?: () => Promise<void> }
/** A HUD message the Bridge gave up, as `bridge/inbox-failed.json` names it: its text, and where its line stands in the inbox. */
type GivenUp = { at: number; startOffset: number; offset: number; text: string; card: boolean }
/** How many given-up messages `bridge/inbox-failed.json` names: the HUD remembers as many inputs. */
const GIVEN_UP_LIMIT = 20

/** Bridge state; module variables start over on every reload, the files carry what the HUD needs. */
const S = {
  paths: undefined as Paths | undefined,
  feed: [] as FeedEntry[],
  seenMessage: undefined as string | undefined,
  inboxOffset: -1,
  controlOffset: -1,
  // A new turn can start before its Prompt returns. Track each submission until its cursor is saved.
  pendingPrompts: new Map<StopBoundary, string>(),
  // A re-entrant prompt.submit for this plugin's own delivery already has its original Stop boundary.
  submitting: undefined as string | undefined,
  // A queued Prompt cannot retire its predecessor's Stop until that turn ends.
  queuedPrompt: undefined as { boundary: StopBoundary; ownerKey: string; through: number; lift: boolean } | undefined,
  // Completion can be the first and only writer. A failed lift still belongs to this Prompt.
  retryLift: undefined as { boundary: StopBoundary; ownerKey: string } | undefined,
  // The off write can succeed and then lose the race to a new Stop. Until repaired, keep tools stopped.
  retryCorrection: undefined as { boundary: StopBoundary; ownerKey: string; through: number } | undefined,
  // A tool and the control poll can both see the same Stop before the turn ends.
  abort: undefined as { turnId: string; done: Promise<boolean> } | undefined,
  anchoredOwnerKey: undefined as string | undefined,
  controlAnchoredKey: undefined as string | undefined,
  inboxAnchoredKey: undefined as string | undefined,
  inboxFailedOffset: -1,
  inboxFailures: 0,
  /** The HUD messages given up in the walkthrough this session owns, oldest first ({@link GIVEN_UP_LIMIT} at most). */
  inboxGivenUp: [] as GivenUp[],
  /** True while `bridge/inbox-failed.json` does not hold {@link S.inboxGivenUp}: its last write failed ({@link publishGivenUp}). */
  givenUpUnwritten: false,
  /**
   * The acks that could not be written into `bridge/ack`, one of each kind ({@link publishAck}): a Stop's ack that
   * is written does not take a message's waiting ack with it.
   */
  ackUnwritten: {} as { inbox?: string; control?: string },
  /** The text of this session's cursor file as it was written last ({@link commitInboxCursor}); undefined before. */
  inboxCursorOnFile: undefined as string | undefined,
  controlCursorOnFile: undefined as string | undefined,
  runningTurn: undefined as string | undefined,
  runningTools: [] as RunningTool[],
  nextToolSeq: 0,
  /** Commands so far that waited for a Side question: each has a mark of its own ({@link markHeld}). */
  heldCalls: 0,
  /** The marks of those that run now, each with the end of its last write ({@link renewHeld}). */
  heldMarks: new Map<string, Promise<unknown>>(),
  wasActive: false,
  /**
   * The tokens of the /desktop-walkthrough submissions whose turn has not begun, oldest first (issue 181). A drop or a
   * throw takes its own token alone; the next main-loop turn that starts with a prompt takes the oldest; a prompt that
   * starts its own turn from an idle session, another such command included, takes them all (those commands started no
   * turn of their own).
   */
  commandMarks: [] as number[],
  /** The last token {@link S.commandMarks} was given. */
  commandTokens: 0,
  polling: false,
  controlPolling: false,
  inboxPolling: false,
  /** How far bridge/side-questions.jsonl was read, for which walkthrough, and whether a look is under way. */
  sideOffset: 0,
  /** When this Bridge began: a question from before that was asked of the one it took over from. */
  startedAt: 0,
  sideAnchoredKey: undefined as string | undefined,
  sidePolling: false,
  /** The question under way came while Stop was on: that Stop does not end it. */
  sideAskedUnderStop: false,
  lastStop: undefined as PolledStop | undefined,
  // A failed cursor read must not lose 解除 before the first poll.
  pendingResume: undefined as { ownerKey: string; boundary: StopBoundary } | undefined,
  // Keep both writers ordered even when the session reloads during a write.
  stopWriteChain: Promise.resolve(),
  controlWriteChain: Promise.resolve(),
  toolSyncChain: Promise.resolve(),
  errorWriteChain: Promise.resolve(),
  /** The hand-over of the rules that is running: a second check waits for it and appends nothing again. */
  rulesHandOver: undefined as Promise<void> | undefined,
  /** The failed hand-overs of one session ({@link rulesTries}). */
  rulesTries: undefined as RulesTries | undefined,
}

/** Reset in-memory session state on session start or reload. */
function resetSessionState() {
  S.paths = undefined
  S.commandMarks = []
  S.feed = []
  S.seenMessage = undefined
  S.inboxOffset = -1
  S.controlOffset = -1
  S.pendingPrompts.clear()
  S.queuedPrompt = undefined
  S.retryLift = undefined
  S.submitting = undefined
  S.retryCorrection = undefined
  S.abort = undefined
  S.anchoredOwnerKey = undefined
  S.controlAnchoredKey = undefined
  S.inboxAnchoredKey = undefined
  S.inboxFailedOffset = -1
  S.inboxFailures = 0
  S.inboxGivenUp = []
  S.givenUpUnwritten = false
  S.ackUnwritten = {}
  S.inboxCursorOnFile = undefined
  S.controlCursorOnFile = undefined
  S.runningTurn = undefined
  S.runningTools = []
  S.nextToolSeq = 0
  S.wasActive = false
  S.polling = false
  S.controlPolling = false
  S.inboxPolling = false
  S.lastStop = undefined
  S.pendingResume = undefined
  S.toolSyncChain = Promise.resolve()
  S.errorWriteChain = Promise.resolve()
  S.rulesHandOver = undefined
  S.rulesTries = undefined
  resetRulesRecord()
}

/**
 * Resolve the state folder once per load, from the same variables the `dw` script uses.
 *
 * @returns Absolute paths of every file shared with the HUD.
 */
async function paths($: EngineInterface): Promise<Paths> {
  if (S.paths) return S.paths
  const custom = await $.env.get('DW_HOME')
  const home = custom ?? `${(await $.env.get('HOME')) ?? ''}/.local/state/desktop-walkthrough`
  const bridge = `${home}/bridge`
  S.paths = {
    feed: `${bridge}/feed.jsonl`,
    state: `${bridge}/state.json`,
    inbox: `${bridge}/inbox.jsonl`,
    sideQuestions: `${bridge}/side-questions.jsonl`,
    sideAnswer: `${bridge}/side-answer.json`,
    heldForQuestion: `${bridge}/held-for-question`,
    control: `${bridge}/control.jsonl`,
    stop: `${bridge}/stop`,
    stopAt: `${bridge}/stop-at`,
    stopLock: `${bridge}/stop.lock`,
    owner: `${bridge}/owner`,
    log: `${bridge}/mod.log`,
    errors: `${bridge}/errors.txt`,
    status: `${home}/status.txt`,
    ask: `${home}/ask.json`,
    typing: `${home}/typing`,
    sideTyping: `${home}/side-typing`,
    alive: `${home}/hud.alive`,
    toolClass: `${bridge}/tool-class`,
    toolRunning: `${bridge}/tool-running`,
    toolAt: `${bridge}/tool-at`,
    ack: `${bridge}/ack`,
    inboxFailed: `${bridge}/inbox-failed.json`,
    bridge,
  }
  return S.paths
}

/** True while a HUD is running: it rewrites its heartbeat file every second. */
async function isHudAlive($: EngineInterface): Promise<boolean> {
  try {
    const { mtimeMs } = await $.fs.stat((await paths($)).alive)
    return Date.now() - mtimeMs < HUD_STALE_MS
  } catch {
    return false
  }
}

/**
 * True when this session owns the running walkthrough.
 *
 * The plugin loads in every Claude Code session, so each session's copy of the mod must ignore
 * a HUD started from another session. `dw start` records `CLAUDE_CODE_SESSION_ID` in the owner
 * file; called before anything that reads or answers the HUD.
 */
async function isOwner($: EngineInterface): Promise<boolean> {
  try {
    const { owner } = await paths($)
    if (!(await $.fs.exists(owner))) return false
    const id = String(await $.fs.read(owner)).trim()
    return id !== '' && id === (await $.session.id())
  } catch {
    return false
  }
}

/** Active = a HUD is running and it belongs to this session. */
async function isActive($: EngineInterface): Promise<boolean> {
  return (await isHudAlive($)) && (await isOwner($))
}

/** Leave a trace that the mod loaded here: `dw start` reads it to tell "not loaded" from "not answering". */
async function logLoaded($: EngineInterface) {
  const { log } = await paths($)
  let lines: string[] = []
  try {
    if (await $.fs.exists(log)) lines = String(await $.fs.read(log)).split('\n').filter(l => l !== '')
  } catch {
    lines = []
  }
  lines.push(`${new Date().toISOString()} ${await $.session.id()}`)
  await $.fs.write(log, lines.slice(-50).join('\n') + '\n')
}

/** Honor a racing Stop until its switch write succeeds. Otherwise the shared file decides. */
async function isStopOn($: EngineInterface): Promise<boolean> {
  if (S.retryCorrection) return true
  try {
    const { stop } = await paths($)
    return (await $.fs.exists(stop)) && String(await $.fs.read(stop)).trim() === 'on'
  } catch {
    return false
  }
}

/** What a live HUD asks GUI automation to wait for: a message that the person types in it, or a Side question. */
async function whatIsTyped($: EngineInterface): Promise<'message' | 'question' | undefined> {
  const p = await paths($)
  // The Question field takes keys as the Input box does, though it ends no demonstration
  const typed = (await $.fs.exists(p.sideTyping)) ? 'question' : (await $.fs.exists(p.typing)) ? 'message' : undefined
  return typed !== undefined && (await isHudAlive($)) ? typed : undefined
}

/**
 * Leaves the mark by which `dw` knows that its command waited for a Side question. Each held command has a file of its own, so that
 * nothing which ends beside it, a restart of the session included, takes it away.
 *
 * @returns The file, for the caller to remove; undefined when it could not be written: the command must not run then.
 */
async function markHeld($: EngineInterface): Promise<string | undefined> {
  const mark = `${(await paths($)).heldForQuestion}.${Date.now()}-${(S.heldCalls += 1)}`
  const isWritten = await $.fs.write(mark, '').then(() => true, () => false)
  if (isWritten) S.heldMarks.set(mark, Promise.resolve())
  return isWritten ? mark : undefined
}

/** Takes the mark of a held command away, after the writes of it that are under way. */
async function unmarkHeld($: EngineInterface, mark: string) {
  const last = S.heldMarks.get(mark)
  S.heldMarks.delete(mark)
  await last
  await $.fs.remove(mark).catch(() => undefined)
}

/** `dw` passes over a mark older than 150 s (packages/dw/src/session/inputLock.ts). */
const HELD_MARK_RENEWAL_MS = 5_000

/** Writes the marks of the commands that still run anew: one may wait long for a permission. */
function renewHeld($: EngineInterface) {
  // One after the other: a late write must not bring back the mark of a command that has ended
  for (const [mark, last] of S.heldMarks) S.heldMarks.set(mark, last.then(() => $.fs.write(mark, '')).catch(() => undefined))
}

/**
 * How long the HUD's inbox is: a message the user sends makes it grow.
 *
 * Why it exists: the hold of a command ends at the moment the user sends what they typed, and only the inbox tells that from
 * a draft they cleared. The `tool.call` hook asks before and after the hold, as `dw`'s own `gate` does with its `inboxSize`.
 *
 * @returns The size in bytes; 0 for an inbox that is not there or cannot be looked at.
 */
async function inboxSize($: EngineInterface, p: Paths): Promise<number> {
  return $.fs.stat(p.inbox).then(({ size }) => size, () => 0)
}

/** Append one diagnostic line to `bridge/errors.txt` without discarding earlier lines. */
function appendError($: EngineInterface, errorPath: string, message: string): Promise<void> {
  const run = async () => {
    let existing = ''
    try {
      existing = String(await $.fs.read(errorPath))
    } catch (err: unknown) {
      // Do not overwrite existing diagnostics if reading failed for any reason other than missing file
      if (!(await isConfirmedMissing($, errorPath, err))) return
      existing = ''
    }
    const prefix = existing === '' || existing.endsWith('\n') ? existing : `${existing}\n`
    await $.fs.write(errorPath, `${prefix}${new Date().toISOString()} ${message}\n`).catch(() => undefined)
  }
  const next = S.errorWriteChain.then(run, run)
  S.errorWriteChain = next
  return next
}

/**
 * Read the rule files of `scripts/rules` and build the message that hands them over.
 *
 * Called by {@link handRulesOver}. A file that cannot be read is named in the message; a list that cannot be read
 * fails the hand-over.
 *
 * @returns The message for a Claude Code session.
 * @throws When `scripts/rules` cannot be read, or none of its files can.
 */
async function composeRules($: EngineInterface): Promise<RulesMessage> {
  const home = (await $.env.get('HOME')) ?? ''
  const root = $.plugin.root
  const files = parseRulesList(String(await $.fs.read(`${root}/scripts/rules`)))
  const texts: RuleText[] = []
  for (const file of files) {
    let text: string | undefined
    try {
      text = nameFolder(String(await $.fs.read(rulePath(file, root, home))), root)
    } catch {
      // Named in the message as missing; the others are still handed over
      text = undefined
    }
    texts.push({ file, text })
  }
  const message = rulesMessage(texts, root)
  // A list that names nothing, or of which no file can be read, hands nothing over: a failure, not rules in force
  if (message.files.length === 0) throw new Error('no rule file of scripts/rules could be read')
  return message
}

/**
 * The count of failed hand-overs for the session as it is now.
 *
 * A session's id changes at `/clear` with no new start, so the count is kept by id: a new conversation begins at
 * none. Called by {@link handRulesOver}, {@link handRulesOverIfDue} and {@link holdForRules}.
 */
async function rulesTries($: EngineInterface): Promise<RulesTries> {
  const session = await $.session.id()
  if (S.rulesTries?.session !== session) S.rulesTries = { session, failures: 0, reason: '', toldAtRequest: undefined }
  return S.rulesTries
}

/**
 * Hand the rules of the walkthrough to this session as one message (issue 101).
 *
 * Why it exists: a rule file the agent must choose to read is skipped. The message is appended to the running
 * session, so a request of the model soon holds every rule file whole and the agent does nothing for it.
 * Called after the tool call that made this session the owner, at a turn's start, before a command that acts and
 * after a compaction. One hand-over runs at a time: a second call while one runs returns that one.
 * A failure (the list cannot be read, the append is denied or throws) leaves the rules at `none`, is counted
 * ({@link rulesTries}) and written into `bridge/errors.txt`; the next call tries again.
 *
 * @param why - What made the hand-over due; kept in the record.
 * @returns Resolves once the message is appended and recorded, or the failure is noted.
 */
function handRulesOver($: EngineInterface, why: RulesWhy): Promise<void> {
  if (S.rulesHandOver !== undefined) return S.rulesHandOver
  const run = async () => {
    const p = await paths($)
    const tries = await rulesTries($)
    try {
      const message = await composeRules($)
      // The name is how the row is found again once the engine stored it under a new id (rulesRecord.ts); the
      // terminal draws the row's first line, dim
      const appended = await $.session.append({
        message: { type: 'user', name: 'desktop-walkthrough.rules', content: [{ type: 'text', text: message.text }] },
      })
      if (appended?.deny !== undefined) throw new Error(`session.append denied: ${appended.deny}`)
      tries.failures = 0
      // The rules are on their way: what was said about reading them by hand is over
      tries.toldAtRequest = undefined
      try {
        await writeRulesHanded(
          $,
          {
            session: tries.session,
            state: 'handed',
            at: Date.now(),
            why,
            files: message.files,
            missing: message.missing,
            ...(appended?.uuid === undefined ? {} : { row: appended.uuid }),
            root: $.plugin.root,
          },
          () => isOwner($),
        )
      } catch (err: unknown) {
        // The message is appended and remembered by this process: only the copy on file is missing
        await appendError($, p.errors, `rules: the record could not be written (${err instanceof Error ? err.message : String(err)})`)
      }
      if (message.missing.length > 0) {
        await appendError($, p.errors, `rules: not handed over, missing: ${message.missing.join(', ')} (scripts/rules)`)
      }
    } catch (err: unknown) {
      tries.failures += 1
      tries.reason = err instanceof Error ? err.message : String(err)
      await appendError($, p.errors, `rules: the hand-over failed (${tries.reason})`)
    }
  }
  const handOver = run().finally(() => {
    S.rulesHandOver = undefined
  })
  S.rulesHandOver = handOver
  return handOver
}

/**
 * Hand the rules over when this session owns a walkthrough and its conversation does not hold them.
 *
 * Called after the call that ran `dw start` or `dw resume`, so that the model's next request has the rules, and at
 * a turn's start, where the conversation is looked at again: a rewind or a restart may have taken the message away.
 * Ownership alone decides (a HUD that did not start is a reason to have the rules, not to go without them).
 * After {@link RULES_FAILURE_LIMIT} failures in a row nothing more is tried here: {@link holdForRules} tells the agent.
 * The count ends with the walkthrough: the call that begins the next one starts it over.
 */
async function handRulesOverIfDue($: EngineInterface): Promise<void> {
  if (!(await isOwner($))) return
  if ((await rulesTries($)).failures >= RULES_FAILURE_LIMIT) return
  const state = await lookAgainAtRules($, () => isOwner($))
  if (state === 'none') await handRulesOver($, 'start')
  else if (state === 'lost') await handRulesOver($, 'lost')
}

/**
 * Decide whether a command that acts may run, by where the rules stand (issue 101).
 *
 * A command that acts is run only while the rules are `in force`: the conversation holds a row after the rules
 * message, so a request carried it. In `none` the message is appended first; in `handed` nothing is appended
 * again, so two tool calls of one response cannot slip an action in between the append and the request that
 * carries it. Called by the `tool.call` hook for the main conversation of the owner's session, after the stop check.
 *
 * @returns
 * - undefined: the command may run (the rules are in force, or the hand-over failed {@link RULES_FAILURE_LIMIT}
 *   times and a request carried the line that tells the agent to read them itself)
 * - the line the call is answered with instead of running
 */
async function holdForRules($: EngineInterface): Promise<string | undefined> {
  const state = await readRulesState($, () => isOwner($))
  if (state === 'in force') return undefined
  if (state === 'handed') return rulesHandedLine($.plugin.name)
  const tries = await rulesTries($)
  if (tries.failures < RULES_FAILURE_LIMIT) {
    await handRulesOver($, 'before acting')
    if (tries.failures === 0) return rulesHandedLine($.plugin.name)
    if (tries.failures < RULES_FAILURE_LIMIT) return rulesRetryLine($.plugin.name, tries.reason)
  }
  // The hand-over cannot be made. The agent is told to read the rules itself, and the commands run once a request
  // of the main loop carried that line: a walkthrough is not left stuck, and no command acts before the model was
  // told (a second command of the same response gets the line again)
  tries.toldAtRequest ??= mainLoopRequests()
  if (mainLoopRequests() > tries.toldAtRequest) return undefined
  return rulesFailedLine($.plugin.name, tries.reason, $.plugin.root)
}

/**
 * End the main loop's turn once when a tool or the control poll sees Stop.
 *
 * @returns True after the engine accepts the abort, false on failure, undefined while idle.
 */
async function abortRunningTurn($: EngineInterface) {
  // A turn that starts during either lookup never inherits this abort.
  const target = S.runningTurn
  const p = await paths($)
  let turnId = target
  if (turnId === undefined) {
    try {
      turnId = (JSON.parse(String(await $.fs.read(p.state))) as { turnId?: string }).turnId
    } catch {
      turnId = undefined
    }
  }
  if (turnId === undefined || S.runningTurn !== target) return
  // Share an in-flight abort. Allow retries if the engine could not end the turn.
  if (S.abort?.turnId === turnId) return S.abort.done
  const done = $.turn.abort({ turnId }).then(
    () => {
      if (S.runningTurn === turnId) endAnswer('stop', turnId)
      return true
    },
    async (err: unknown) => {
      if (S.abort?.turnId === turnId) S.abort = undefined
      await appendError($, p.errors, `turn.abort(${turnId}) failed: ${String(err)}`)
      return false
    },
  )
  S.abort = { turnId, done }
  return done
}

/**
 * Rewrite the feed file with the newest entries (the HUD re-reads it on change).
 *
 * @param force - Write even without new entries: used when this session takes the HUD over,
 *   so a feed left by another session is replaced.
 */
async function pushFeed($: EngineInterface, entries: FeedEntry[], force = false) {
  if (entries.length === 0 && !force) return
  S.feed = [...S.feed, ...entries].slice(-FEED_LIMIT)
  await $.fs.write((await paths($)).feed, S.feed.map(e => JSON.stringify(e)).join('\n') + '\n')
}

async function writeState($: EngineInterface) {
  const state = {
    busy: S.runningTurn !== undefined,
    turnId: S.runningTurn,
    stopped: await isStopOn($),
    sessionId: await $.session.id(),
    at: Date.now(),
    // Tells StatusHUD this Bridge maintains `bridge/tool-running` so it can tell thinking from acting
    tools: true,
    // Tells `dw start` that this Bridge hands the rules of a walkthrough to the agent (issue 101): a session that
    // loaded the plugin before that answers without it, and dw start then says what to do
    rules: true,
    // The folder this Bridge was loaded from: rules that another version's folder handed over are not in force (issue
    // 223), and the agent can call either version's `dw`
    root: $.plugin.root,
  }
  await $.fs.write((await paths($)).state, JSON.stringify(state))
}

/** Serialize updates to `bridge/tool-running` so an older stalled write cannot recreate a removed marker. */
function syncToolRunning($: EngineInterface, p: Paths, expectedOwnerKey?: string): Promise<void> {
  const run = async () => {
    const owned =
      expectedOwnerKey !== undefined ? await isSameActiveOwner($, p, expectedOwnerKey) : await isActive($)
    if (!owned) return
    const latest = S.runningTools[S.runningTools.length - 1]
    if (!latest) {
      await $.fs.remove(p.toolRunning).catch(() => undefined)
      return
    }
    await $.fs
      .write(
        p.toolRunning,
        JSON.stringify({ count: S.runningTools.length, class: latest.toolClass, startedAt: latest.startedAt }),
      )
      .catch(() => undefined)
  }
  const next = S.toolSyncChain.then(run, run)
  S.toolSyncChain = next
  return next
}

/** Tools that only look: they leave the class of the call before them. The bar's sentence is not theirs to write. */
const QUIET_TOOLS: ReadonlySet<string> = new Set(['Read', 'Grep', 'Glob', 'ToolSearch', 'TodoWrite'])

/** What a tool call is, for the state the bar shows at its trailing end. */
export type ToolClass = 'skill' | 'waiting' | 'other'

/**
 * Match a versioned marketplace install like the checkout when classifying work for the Status bar.
 * Only classifyTool uses this spelling. Commands and paths passed to tools stay untouched.
 */
const MARKETPLACE_INSTALL = /plugins\/cache\/desktop-walkthrough\/desktop-walkthrough\/[\w.+-]+(?=[/\s'";&|)]|$)/g
/** Keep runtime state and unrelated folders named desktop-walkthrough out of the source files. */
const SKILL_FILE = /(?:skills|repository)\/desktop-walkthrough\/|\.config\/desktop-walkthrough\/notes\.md/
/**
 * A Bash command that works on the skill rather than with it: it names a source folder of the
 * skill or any script under `desktop-walkthrough/scripts/` except `dw`, runs one of the skill's
 * check scripts from inside the skill folder (`scripts/hud-unit`, `scripts/handout-check`, …),
 * changes into the skill folder, builds or runs the HUD binary, or drives a scratch HUD.
 * Merely calling `…/desktop-walkthrough/scripts/dw` is using the skill and does not match.
 */
const SKILL_COMMAND =
  /desktop-walkthrough\/(hud|hud-tests|hooks|explainer|references|\.claude-plugin|SKILL\.md|README\.md|scripts\/(?!dw(?![\w-]))[\w-]+)|(?:^|[\s;&|(])(?:\.\/)?scripts\/(hud-unit|hud-acting-check|hud-preview-check|hud-golden|handout-check|typecheck-hooks)(?![\w-])|cd\s+\S*(?:skills|repository)\/desktop-walkthrough(?=\/*(?:[\s'";&|)]|$))|\bStatusHUD\b|\bDW_HOME=/
/** Tools that exist to wait: for the user, for a timer, for a background task. */
const WAITING_TOOLS: ReadonlySet<string> = new Set(['AskUserQuestion', 'Monitor', 'ScheduleWakeup'])

/**
 * Class of a tool call, so the HUD can tell "updating the skill" and "waiting" from other work.
 * Whether the walkthrough itself is acting is not decided here: `dw` reports that when it runs.
 *
 * Why it exists: the bar showed a stop button all the time, also while the agent edited its own
 * skill or waited for an answer. Called by the `tool.call` hook, which writes the result for the HUD.
 *
 * @param tool - Name of the tool being called.
 * @param input - Its input (`command`, `file_path`, `run_in_background`, …).
 * @returns The class, or undefined for a tool that only looks at something outside the skill:
 *   the class of the call before it stays.
 *
 * @example
 * classifyTool('Edit', { file_path: '/x/repository/desktop-walkthrough/hud/Bar.swift' }) // 'skill'
 * classifyTool('Bash', { command: '$DW wait-user "読んでください"' })                  // 'waiting'
 * classifyTool('Bash', { command: 'git status' })                                    // 'other'
 */
export function classifyTool(tool: string, input: Record<string, unknown>): ToolClass | undefined {
  const text = (key: string) => (typeof input[key] === 'string' ? (input[key] as string) : '')
  if (WAITING_TOOLS.has(tool)) return 'waiting'
  if (tool === 'Bash') {
    const command = text('command')
    // A wait in the background returns at once: the agent goes on working
    if (input.run_in_background !== true && waitsForUser(command)) return 'waiting'
    return SKILL_COMMAND.test(command.replace(MARKETPLACE_INSTALL, 'repository/desktop-walkthrough')) ? 'skill' : 'other'
  }
  const target = text('file_path') || text('path') || text('notebook_path')
  if (SKILL_FILE.test(target.replace(MARKETPLACE_INSTALL, 'repository/desktop-walkthrough'))) return 'skill'
  // Looking at a file outside the skill says nothing about what the agent is busy with
  return QUIET_TOOLS.has(tool) ? undefined : 'other'
}

/** One line describing a tool call: the Bash description when the model gave one. */
function describeTool(tool: string, input: Record<string, unknown>): string {
  const pick = (k: string) => (typeof input[k] === 'string' ? (input[k] as string) : undefined)
  // Bash: the description and the whole command, never shortened, so the user can follow every step
  if (tool === 'Bash') {
    const desc = pick('description')
    const command = pick('command') ?? ''
    return `${tool}${desc ? `: ${desc}` : ''}\n$ ${command}${input.run_in_background === true ? '\n(background)' : ''}`
  }
  const detail = pick('description') ?? pick('file_path') ?? pick('pattern') ?? pick('url') ?? pick('query') ?? pick('name_path_pattern') ?? pick('relative_path') ?? pick('prompt') ?? ''
  return `${tool}${detail ? `: ${detail}` : ''}`
}

/** Compute UTF-8 byte length of a string without depending on DOM/Node globals. */
function utf8ByteLength(text: string): number {
  let bytes = 0
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i)
    if (code <= 0x7f) {
      bytes += 1
    } else if (code <= 0x7ff) {
      bytes += 2
    } else if (code >= 0xd800 && code <= 0xdbff && i + 1 < text.length) {
      const next = text.charCodeAt(i + 1)
      if (next >= 0xdc00 && next <= 0xdfff) {
        bytes += 4
        i += 1
      } else {
        bytes += 3
      }
    } else {
      bytes += 3
    }
  }
  return bytes
}

type JsonlEntry = {
  startOffset: number
  endOffset: number
  complete: boolean
  parsed?: Record<string, unknown>
}

/**
 * Read the bytes appended to a HUD → mod file since the last poll, tracking exact UTF-8 byte
 * offsets per line so failed deliveries can retry the same line without advancing past it.
 *
 * Uses a single `stat` call on an idle tick (no `exists` check first; a missing file counts as empty).
 */
type ReadLinesResult = { lines: JsonlEntry[]; offset: number; reset: boolean }

/** True only when a filesystem error specifically reports a missing file (ENOENT / no such file). */
function isNotFoundError(err: unknown): boolean {
  const code = (err as { code?: unknown } | null)?.code
  if (code === 'ENOENT') return true
  return /\bENOENT\b|no such file|not found/i.test(String(err))
}

/** Confirm a failed `stat` is a genuinely absent file (not a transient permission/IO error on an existing file). */
async function isConfirmedMissing($: EngineInterface, path: string, err: unknown): Promise<boolean> {
  if (isNotFoundError(err)) return true
  try {
    return !(await $.fs.exists(path))
  } catch {
    return false
  }
}

async function readNewLines($: EngineInterface, path: string, offset: number): Promise<ReadLinesResult> {
  let size: number
  try {
    size = (await $.fs.stat(path)).size
  } catch (err: unknown) {
    // Only a confirmed missing file resets to 0; propagate permission/IO errors so cursors stay intact
    if (await isConfirmedMissing($, path, err)) return { lines: [] as JsonlEntry[], offset: 0, reset: offset > 0 }
    throw err
  }
  // First poll (or a truncated file): start at the end so old lines are not replayed
  if (offset < 0 || size < offset) return { lines: [] as JsonlEntry[], offset: size, reset: true }
  if (size === offset) return { lines: [] as JsonlEntry[], offset, reset: false }
  const added = String(await $.fs.read(path, { offset, length: size - offset }))
  const lines: JsonlEntry[] = []
  let cursor = offset
  let pos = 0
  while (pos < added.length) {
    const nl = added.indexOf('\n', pos)
    const complete = nl !== -1
    const rawEnd = complete ? nl + 1 : added.length
    const chunk = added.slice(pos, rawEnd)
    const trimmed = (complete ? added.slice(pos, nl) : chunk).trim()
    const startOffset = cursor
    const endOffset = cursor + utf8ByteLength(chunk)
    cursor = endOffset
    pos = rawEnd
    let parsed: Record<string, unknown> | undefined
    // Wait for the terminating newline before parsing so a half-written JSONL record is never acted on early
    if (complete && trimmed !== '') {
      try {
        const value: unknown = JSON.parse(trimmed)
        if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
          parsed = value as Record<string, unknown>
        }
      } catch {
        parsed = undefined
      }
    }
    lines.push({ startOffset, endOffset, complete, parsed })
  }
  return { lines, offset: size, reset: false }
}

/** Pull the conversation rows stored since the last poll into the feed. */
async function syncFeed($: EngineInterface) {
  const fresh = await $.session.messages(S.seenMessage === undefined ? { last: 60 } : { after: S.seenMessage })
  if (!Array.isArray(fresh)) return
  const entries: FeedEntry[] = []
  for (const m of fresh) {
    if (m.uuid) S.seenMessage = m.uuid
    const text = m.text.trim()
    // The person's prompts; reminders and tool results are left out of the mirror
    if (m.role === 'user' && text !== '' && !text.startsWith('<') && (m.toolResults ?? []).length === 0) {
      entries.push({ role: 'you', text, ts: Date.now() })
    }
    if (m.role === 'assistant') {
      if (text !== '') entries.push({ role: 'agent', text, ts: Date.now() })
      for (const use of m.toolUses) entries.push({ role: 'tool', text: describeTool(use.tool, use.input), ts: Date.now() })
    }
  }
  await pushFeed($, entries)
}

/** Identify the current walkthrough owner generation (`undefined` on `stat` error so callers never synthesize a bogus key). */
async function ownerGenerationKey($: EngineInterface, ownerPath: string): Promise<string | undefined> {
  const sid = await $.session.id()
  try {
    const st = await $.fs.stat(ownerPath)
    return `${sid}:${st.mtimeMs}`
  } catch {
    return undefined
  }
}

/** True when this session still owns the walkthrough under the exact owner generation that started the operation. */
async function isSameOwner($: EngineInterface, p: Paths, expectedKey: string): Promise<boolean> {
  if (!(await isOwner($))) return false
  return (await ownerGenerationKey($, p.owner)) === expectedKey
}

/** True when this session still actively owns a live HUD under the exact owner generation that read the message. */
async function isSameActiveOwner($: EngineInterface, p: Paths, expectedKey: string): Promise<boolean> {
  if (!(await isActive($))) return false
  return (await ownerGenerationKey($, p.owner)) === expectedKey
}

/** Deactivate only if the HUD is still on `expectedKey`, so a stale poll never clobbers a newer generation. */
async function deactivateIfSameGeneration($: EngineInterface, expectedKey: string) {
  if (S.anchoredOwnerKey !== expectedKey) return
  S.wasActive = false
  const stillOwner = await isOwner($)
  if (!stillOwner && S.anchoredOwnerKey === expectedKey) {
    S.anchoredOwnerKey = undefined
    S.controlAnchoredKey = undefined
    S.inboxAnchoredKey = undefined
  }
}

type PolledStop = { ownerKey: string; endOffset: number; at?: number }
type StopBoundary = { controlSize: number; lastStop?: PolledStop; runningTurn?: string; lifted?: boolean; promptAt?: number }

/**
 * Check whether the control poll handled a newer press while a Prompt was pending.
 * Polling an older record during stat, submission or completion cannot invalidate the Prompt.
 */
function polledNewerStop(boundary: StopBoundary, ownerKey: string) {
  const last = S.lastStop
  if (!last) return false
  // A Stop may have reached the control poll between sending and reading a Mirror Prompt.
  if (last.ownerKey === ownerKey && last.at !== undefined && boundary.promptAt !== undefined && last.at >= boundary.promptAt) return true
  return last !== boundary.lastStop && (last.ownerKey !== ownerKey || last.endOffset > boundary.controlSize)
}

/** Current byte length of `control.jsonl` (0 if absent, -1 on non-ENOENT error), paired with the last Stop that the poller saw. */
async function captureStopBoundary($: EngineInterface, controlPath: string, promptAt?: number): Promise<StopBoundary> {
  const { lastStop, runningTurn } = S
  try {
    return { controlSize: (await $.fs.stat(controlPath)).size, lastStop, runningTurn, promptAt }
  } catch (err: unknown) {
    return { controlSize: (await isConfirmedMissing($, controlPath, err)) ? 0 : -1, lastStop, runningTurn, promptAt }
  }
}

/**
 * Save the control cursor for a Prompt that lifted Stop or followed 解除. A reload must
 * not replay a Stop that the HUD sent without a turnId before the first heartbeat.
 *
 * @param through - Byte offset after the last complete record the Prompt superseded.
 */
async function commitSupersededControls($: EngineInterface, p: Paths, ownerKey: string, boundary: StopBoundary, through: number) {
  if (through <= 0 || !(await isSameOwner($, p, ownerKey)) || polledNewerStop(boundary, ownerKey)) return
  // A queued Prompt cannot retire the Stop until the active turn ends.
  // Keep the furthest complete record if two submissions finish out of order.
  if (boundary.runningTurn !== undefined && boundary.runningTurn === S.runningTurn) {
    if (S.queuedPrompt?.ownerKey !== ownerKey || S.queuedPrompt.through < through) {
      S.queuedPrompt = { boundary, ownerKey, through, lift: false }
    }
    return
  }
  S.controlOffset = S.controlAnchoredKey === ownerKey ? Math.max(S.controlOffset, through) : through
  S.controlAnchoredKey = ownerKey
  await commitCursor($, p, ownerKey, 'control')
}

/**
 * 解除 already turned Stop off. On Prompt acceptance between control polls, skip only
 * the presses it cancelled. A Stop after 解除 or a record completed during submission stays unread.
 */
async function consumePendingResume($: EngineInterface, p: Paths, ownerKey: string, boundary: StopBoundary) {
  if (boundary.controlSize <= 0 || polledNewerStop(boundary, ownerKey)) return
  let through = 0
  try {
    // A heartbeat establishes ownership before a poll has necessarily read the presses.
    const offset =
      S.controlAnchoredKey === ownerKey
        ? S.controlOffset
        : (await anchorStream($, p, ownerKey, 'control')).offset
    if (offset >= boundary.controlSize) return
    const control = await readNewLines($, p.control, offset)
    // A truncated stream no longer has the captured byte range.
    if (control.reset || control.offset < boundary.controlSize) return
    for (const item of control.lines) {
      if (item.endOffset > boundary.controlSize || !item.complete) break
      if (item.parsed?.cmd === 'resume') through = item.endOffset
    }
  } catch {
    // The poll can apply the same boundary once the cursor becomes readable.
    if (S.pendingResume?.ownerKey !== ownerKey || S.pendingResume.boundary.controlSize < boundary.controlSize) {
      S.pendingResume = { ownerKey, boundary }
    }
    return
  }
  await commitSupersededControls($, p, ownerKey, boundary, through)
}

/**
 * Serialize accepted Prompts and the two ways a stopped turn ends. A newer Prompt
 * must see the final flag, including any correction for a racing button press.
 */
function liftStopIfSuperseded(
  $: EngineInterface,
  p: Paths,
  boundary: StopBoundary,
  ownerKey: string,
  requireLiveHud: boolean,
  aborted = false,
) {
  S.stopWriteChain = S.stopWriteChain
    .then(async () => {
      // A newer Prompt can lift the Stop only after the previous write has been repaired.
      await retryCorrection($, p)
      if (S.retryCorrection) S.retryLift = { boundary, ownerKey }
      else await applyAcceptedPrompt($, p, boundary, ownerKey, requireLiveHud, aborted)
    })
    .catch(() => undefined)
  return S.stopWriteChain
}

/**
 * Change the switch for an accepted Prompt while the HUD cannot publish a competing Stop.
 *
 * Perl holds stop.lock until this hook closes its input. A missing timestamp keeps the
 * old HUD's control-cursor check. A Stop in the Prompt's millisecond stays on.
 * @param through - Last complete byte the Prompt can retire, captured before waiting for the lock.
 * @param correct - Recheck a racing Stop after the initial off write already succeeded.
 * @returns The last switch value written, or undefined if a newer press or owner won.
 * @throws When the lock or switch is unavailable so the next poll or tool call retries.
 */
async function writeStopFlag(
  $: EngineInterface,
  p: Paths,
  boundary: StopBoundary,
  ownerKey: string,
  through: number,
  correct = false,
): Promise<'on' | 'off' | undefined> {
  const { token } = await $.process.open({
    argv: [
      '/usr/bin/perl', '-MFcntl=:flock', '-e',
      'open(my $lock, "+>>", $ARGV[0]) or die $!; alarm(2); flock($lock, LOCK_EX) or die $!; alarm(0); $|=1; print "1"; scalar <STDIN>;',
      p.stopLock,
    ],
  })
  try {
    const ready = await $.process.read({ token })
    if (!('text' in ready) || ready.stream !== 'stdout' || ready.text !== '1') throw new Error('Could not acquire stop.lock')
    // A blocked HUD still publishes the press time, even if it cannot append a control line.
    const newerPress = async () => {
      if (boundary.promptAt === undefined || !(await $.fs.exists(p.stopAt))) return false
      const at = Number(await $.fs.read(p.stopAt))
      return !Number.isFinite(at) || at >= boundary.promptAt
    }
    // A HUD that cannot lock still appends before it writes. Recheck even if the switch is now off.
    const verify = async (flag: 'off' | 'on') => {
      for (;;) {
        const after = await readNewLines($, p.control, through)
          .catch(() => readNewLines($, p.control, through))
          .catch(() => undefined)
        const last = after?.lines.filter(item => item.parsed?.cmd === 'stop' || item.parsed?.cmd === 'resume').at(-1)
        const uncertain = !after || after.reset || after.lines.some(item => !item.complete)
        // If Stop raced the final write, restore its switch. A later explicit resume still wins.
        const pressed = last ? last.parsed?.cmd === 'stop' : await newerPress().catch(() => true)
        const expected = uncertain || pressed ? 'on' : 'off'
        if (expected === flag) {
          S.retryCorrection = undefined
          return flag
        }
        S.retryCorrection = { boundary, ownerKey, through }
        if (!(await isSameOwner($, p, ownerKey))) return
        await $.fs.write(p.stop, expected)
        flag = expected
      }
    }
    // A failed correction needs the current flag and control records, not another lift.
    if (correct) return await verify(String(await $.fs.read(p.stop)).trim() === 'on' ? 'on' : 'off')
    // The control poll can lag behind the inbox, and stop-at can fail independently of the line.
    // While a poll is in flight its in-memory offset may already include an unprocessed press.
    let start = through
    if (through > 0 && boundary.promptAt !== undefined) {
      const offset = S.controlAnchoredKey === ownerKey && !S.controlPolling
        ? S.controlOffset
        : (await anchorStream($, p, ownerKey, 'control')).offset
      start = Math.min(through, offset)
      // A reloaded Bridge can have a committed cursor but no lastStop. Read this walkthrough's
      // earlier presses for their timestamps only. The poll cursor must never move backwards.
      if (start > 0 && S.lastStop?.ownerKey !== ownerKey) {
        start = await walkthroughOffset($, p, 'control', start)
      }
    }
    const pending = await readNewLines($, p.control, start)
    if (pending.reset || pending.offset < through) return
    let activeStopAt: number | undefined
    for (const item of pending.lines) {
      if (!item.complete) return
      if (item.parsed?.cmd === 'stop') {
        // A Stop past the captured boundary always wins, including one from an older HUD.
        if (item.endOffset > through) return
        activeStopAt = typeof item.parsed.at === 'number' ? item.parsed.at : undefined
      } else if (item.parsed?.cmd === 'resume') {
        activeStopAt = undefined
      }
    }
    if (activeStopAt !== undefined && boundary.promptAt !== undefined && activeStopAt >= boundary.promptAt) return
    if (String(await $.fs.read(p.stop)).trim() !== 'on') return
    if (await newerPress()) return
    // A reload before the next poll must not replay the prefix this Prompt supersedes.
    if (!(await isSameOwner($, p, ownerKey)) || polledNewerStop(boundary, ownerKey)) return
    if (through > 0) {
      await $.fs.write(cursorPath(p, ownerKey, 'lift'), JSON.stringify({ owner: ownerKey, offset: through }))
      if (!(await isSameOwner($, p, ownerKey)) || polledNewerStop(boundary, ownerKey)) return
    }
    await $.fs.write(p.stop, 'off')
    return await verify('off')
  } finally {
    await $.process.close({ token }).catch(() => undefined)
  }
}

/**
 * Lift `bridge/stop` only when no newer `stop` command arrived (processed or still unread in
 * `control.jsonl`) after `boundary` was captured, and the original owner generation still holds the HUD.
 *
 * @param aborted - The engine accepted the abort for the turn preceding the queued Prompt.
 */
async function applyAcceptedPrompt(
  $: EngineInterface,
  p: Paths,
  boundary: StopBoundary,
  ownerKey: string,
  requireLiveHud: boolean,
  aborted = false,
) {
  if (polledNewerStop(boundary, ownerKey) || boundary.controlSize < 0) return
  if (boundary.lifted) return
  // 解除 can precede a newer Stop. Consume only through 解除 even in that case.
  await consumePendingResume($, p, ownerKey, boundary)
  if (!(await isStopOn($))) return
  let through = boundary.controlSize
  try {
    let newer = await readNewLines($, p.control, through)
    // A truncated stream has a different byte range. Never advance into an incomplete Stop.
    if (newer.reset) through = 0
    if (through > 0 && String(await $.fs.read(p.control, { offset: through - 1, length: 1 })) !== '\n') return
    if (newer.reset && newer.offset > 0) {
      newer = await readNewLines($, p.control, 0)
    }
    if (newer.lines.some(item => !item.complete || item.parsed?.cmd === 'stop')) return
  } catch {
    // If control.jsonl became unreadable while pending, keep Stop conservative rather than clearing it blindly
    return
  }
  if (polledNewerStop(boundary, ownerKey)) return
  const stillOwned = requireLiveHud ? await isSameActiveOwner($, p, ownerKey) : await isSameOwner($, p, ownerKey)
  // Check again after the ownership read, which can overlap the poll.
  if (!stillOwned || polledNewerStop(boundary, ownerKey)) return
  // Keep dw and tool.call stopped while the previous turn could still act.
  if (!aborted && boundary.runningTurn !== undefined && S.runningTurn === boundary.runningTurn) {
    if (S.queuedPrompt?.ownerKey !== ownerKey || S.queuedPrompt.through <= through) {
      S.queuedPrompt = { boundary, ownerKey, through, lift: true }
    }
    return
  }
  let flag: 'on' | 'off' | undefined
  try {
    flag = await writeStopFlag($, p, boundary, ownerKey, through)
  } catch {
    // Completion can be the only writer. Retry a failed lock or write with the original Prompt boundary.
    if (!S.retryCorrection) S.retryLift = { boundary, ownerKey }
    return
  }
  if (flag === undefined) return
  if (S.retryLift?.ownerKey === ownerKey && S.retryLift.boundary.controlSize <= through) S.retryLift = undefined
  boundary.lifted = true
  if (flag === 'on') return
  await commitSupersededControls($, p, ownerKey, boundary, through)
  await writeState($).catch(() => undefined)
}

/**
 * True when a `control.jsonl` stop record belongs to an ended turn after `bridge/stop` is already off.
 *
 * Why it exists: the HUD attaches `turnId` from `state.json` to stop records and may re-send stop when
 * the first request goes unacknowledged. Once `bridge/stop` is off and another turn begins (or the
 * session goes idle), a delayed stop for an older turn must be dropped so it never aborts the newer turn.
 * Records without `turnId` or arriving while `bridge/stop` is still on are never dropped.
 *
 * @param cmdTurnId - Optional `turnId` field from the `control.jsonl` record.
 * @param runningTurn - Current `S.runningTurn` (undefined when idle).
 * @param stopOn - True when `bridge/stop` is currently `"on"`.
 * @returns True when the stop record is stale and must be ignored.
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

/** Retry the interrupted correction inside the switch write chain, without replaying the lift. */
async function retryCorrection($: EngineInterface, p: Paths) {
  const pending = S.retryCorrection
  if (!pending) return
  const owner = await ownerGenerationKey($, p.owner)
  // A transient stat error is not evidence that the owner changed.
  if (owner === undefined) return
  if (owner !== pending.ownerKey) {
    S.retryCorrection = undefined
    return
  }
  await writeStopFlag($, p, pending.boundary, owner, pending.through, true).catch(() => undefined)
}

/**
 * Retry a failed lift before polling or gating the next tool. Reuse the original boundary so
 * both a change of owner and a later Stop still win, even when the old turn has ended.
 */
async function retryFailedLift($: EngineInterface, p: Paths) {
  if (S.retryCorrection) {
    S.stopWriteChain = S.stopWriteChain.then(() => retryCorrection($, p)).catch(() => undefined)
    await S.stopWriteChain
    if (S.retryCorrection) return
  }
  const retry = S.retryLift
  if (!retry) return
  // Concurrent callers join the serialized writes. A second failed write installs a new retry.
  await liftStopIfSuperseded($, p, retry.boundary, retry.ownerKey, true)
  if (S.retryLift === retry) S.retryLift = undefined
}

/** Apply ⏹ stop / resume requests independently of inbox IO and pending prompt submissions. */
async function pollControl($: EngineInterface) {
  const ownerKey = S.controlAnchoredKey
  if (ownerKey === undefined || ownerKey !== S.anchoredOwnerKey) return
  const p = await paths($)
  if (S.retryCorrection || S.retryLift) {
    await retryFailedLift($, p)
    // A persistent write failure cannot turn the old press into an abort of the new turn.
    if (S.retryLift || S.controlAnchoredKey !== ownerKey) return
  }
  const offset = S.controlOffset
  let control: ReadLinesResult
  try {
    control = await readNewLines($, p.control, offset)
  } catch {
    return
  }
  if (S.controlAnchoredKey !== ownerKey || S.controlOffset !== offset) return
  if (control.lines.length === 0) {
    S.controlOffset = control.offset
    await commitCursor($, p, ownerKey, 'control')
    return
  }
  if (!(await isSameActiveOwner($, p, ownerKey))) {
    await deactivateIfSameGeneration($, ownerKey)
    return
  }

  // Retry an earlier 解除 with the poll's successful read. A Stop arriving
  // after that Prompt, or one for its still running predecessor, stays live.
  const pending = S.pendingResume
  if (pending?.ownerKey === ownerKey) {
    S.pendingResume = undefined
    const { controlSize, runningTurn } = pending.boundary
    if (control.offset >= controlSize && (runningTurn === undefined || runningTurn !== S.runningTurn)) {
      for (const item of control.lines) {
        if (item.endOffset > controlSize) break
        if (item.parsed?.cmd === 'resume') S.controlOffset = Math.max(S.controlOffset, item.endOffset)
      }
      await commitCursor($, p, ownerKey, 'control')
    }
  }

  for (const item of control.lines) {
    if (S.controlAnchoredKey !== ownerKey) return
    // A Prompt can consume a pending Stop during the ownership check above.
    if (item.endOffset <= S.controlOffset) continue
    if (!item.parsed) {
      if (item.complete) S.controlOffset = item.endOffset
      else break
      continue
    }
    S.controlOffset = item.endOffset
    const c = item.parsed
    if (c.cmd === 'stop') {
      // When next() has started a new turn, an older press cannot belong to it.
      // Keep a Stop written during submission live, even before the Prompt returns.
      if (
        [...S.pendingPrompts].some(
          ([boundary, owner]) =>
            owner === ownerKey && boundary.runningTurn !== S.runningTurn && item.endOffset <= boundary.controlSize &&
            !(typeof c.at === 'number' && boundary.promptAt !== undefined && c.at >= boundary.promptAt),
        )
      ) {
        await commitCursor($, p, ownerKey, 'control')
        continue
      }
      // Only check bridge/stop when a turnId is present and differs from the running turn so matching or legacy stops add zero I/O
      const target = S.runningTurn
      const hasTurnId = typeof c.turnId === 'string' && c.turnId.trim() !== ''
      if (hasTurnId && c.turnId !== S.runningTurn) {
        const stopOn = await isStopOn($)
        if (S.controlAnchoredKey !== ownerKey) return
        if (isStaleStopCommand(c.turnId, S.runningTurn, stopOn)) {
          continue
        }
        if (!(await isSameActiveOwner($, p, ownerKey))) return
      }
      // A Prompt can start its own turn while the owner and flag are read.
      if (S.controlAnchoredKey !== ownerKey) return
      if (target !== S.runningTurn || S.controlOffset > item.endOffset) continue
      S.lastStop = { ownerKey, endOffset: item.endOffset, at: typeof c.at === 'number' ? c.at : undefined }
      S.runningTools = []
      // Immediate stop: abort the running turn BEFORE best-effort disk/feed updates so a feed write error cannot block Stop
      const aborted = await abortRunningTurn($)
      if (S.controlAnchoredKey !== ownerKey) return
      // A queued Prompt may have arrived during the abort. Recheck for newer presses before lifting.
      const accepted = S.queuedPrompt
      if (aborted && accepted?.lift && accepted.ownerKey === ownerKey && accepted.boundary.runningTurn === S.runningTurn) {
        await liftStopIfSuperseded($, p, accepted.boundary, ownerKey, true, true)
      }
      await commitCursor($, p, ownerKey, 'control')
      await syncToolRunning($, p, ownerKey)
      if (await isSameActiveOwner($, p, ownerKey)) {
        await pushFeed($, [{ role: 'hud', text: '⏹ 停止ボタンが押されました（処理を中断）', ts: Date.now() }]).catch(() => undefined)
      }
    }
    if (!(await isSameActiveOwner($, p, ownerKey))) return
    await commitCursor($, p, ownerKey, 'control')
    await writeState($).catch(() => undefined)
    // The HUD shows the press as "on its way" until this says the session took it
    await publishAck($, p, 'control', JSON.stringify({ kind: 'control', at: Date.now(), offset: S.controlOffset }))
  }
}

/**
 * Write `bridge/ack`: the HUD takes it for "the session took the input".
 *
 * Why it exists: the ack is the only thing the HUD takes for the delivery of a message (issue 126), and a write
 * that failed was passed over: the bar then said that a message the session had taken had not arrived. An ack
 * that could not be written is kept, one of each kind, and written at the next look at the inbox
 * ({@link pollInbox}); a newer ack of its kind takes its place.
 *
 * A message's ack says how far the Bridge has read, and the HUD takes it for every line up to there. So it is
 * never written while a failure waits to be written into `bridge/inbox-failed.json`: the HUD would read the
 * failed line as delivered (issue 140). The list is written first; when that fails again, the ack waits.
 *
 * @param kind - `inbox` for a message, `control` for a Stop.
 * @param ack - The ack's JSON text.
 */
async function publishAck($: EngineInterface, p: Paths, kind: 'inbox' | 'control', ack: string): Promise<void> {
  if (kind === 'inbox' && S.givenUpUnwritten) {
    await publishGivenUp($, p)
    if (S.givenUpUnwritten) {
      S.ackUnwritten.inbox = ack
      return
    }
  }
  try {
    await $.fs.write(p.ack, ack)
    delete S.ackUnwritten[kind]
  } catch {
    S.ackUnwritten[kind] = ack
  }
}

/** The path of this session's cursor file for an owner generation (`<session id>:<mtime of bridge/owner>`). */
function cursorPath(p: Paths, ownerKey: string, kind: 'inbox' | 'control' | 'lift'): string {
  return `${p.bridge}/${kind}.cursor.${ownerKey.slice(0, ownerKey.lastIndexOf(':'))}.json`
}

/** Read a file of the state folder as text; undefined when it is missing or cannot be read. */
async function readTextOrNothing($: EngineInterface, path: string): Promise<string | undefined> {
  try {
    if (!(await $.fs.exists(path))) return undefined
    return String(await $.fs.read(path))
  } catch {
    return undefined
  }
}

/**
 * The text of a file, or `undefined` when the file is confirmed missing.
 *
 * Unlike {@link readTextOrNothing}, a file that is there and cannot be read is no missing file: the error is
 * thrown, and the caller tries again. Called by {@link anchorInbox} for the Bridge's own cursor: a read that
 * failed once must not make the Bridge start over at `dw start`'s offset and hand the same messages over twice.
 *
 * @param path - The file.
 * @returns Its text, or `undefined` for a file that does not exist.
 * @throws When the file exists and cannot be read.
 */
/**
 * The user answered or closed the question in the chat: the bar stops sending them there.
 *
 * `dw go --ask` and `dw focus-chat` leave the line they put on the bar in `bridge/after-question`, with the one that
 * follows it. The words are dw's; only the moment is the Bridge's, as the agent can take many seconds to its next command.
 * A bar that says something else by now stays (issue 261). Called by the `tool.call` hook after an `AskUserQuestion`.
 */
async function endChatQuestion($: EngineInterface): Promise<void> {
  const p = await paths($)
  const [question, next] = (await readTextIfThere($, `${p.bridge}/after-question`))?.split('\n') ?? []
  if (!question || !next || (await readTextIfThere($, p.status))?.trim() !== question) return
  // Asked last: another session's `dw go --ask` puts the same line on its own bar
  if (!(await isOwner($))) return
  await $.fs.write(p.status, `${next}\n`)
}

async function readTextIfThere($: EngineInterface, path: string): Promise<string | undefined> {
  try {
    return String(await $.fs.read(path))
  } catch (err: unknown) {
    if (await isConfirmedMissing($, path, err)) return undefined
    throw err
  }
}

/**
 * Start each stream at its own saved byte position for this generation. Otherwise use the boundary that
 * dw start published before the owner, so even inputs before the first heartbeat arrive (105, 141).
 * Only fall back to EOF for a missing or invalid boundary. An I/O error retries on the next heartbeat.
 */
async function anchorStream($: EngineInterface, p: Paths, ownerKey: string, kind: 'inbox' | 'control') {
  let size = 0
  try {
    size = (await $.fs.stat(p[kind])).size
  } catch (err: unknown) {
    if (!(await isConfirmedMissing($, p[kind], err))) throw err
  }
  const fits = (offset: unknown): offset is number => typeof offset === 'number' && Number.isSafeInteger(offset) && offset >= 0 && offset <= size
  // Read outside the try below: a cursor that is there and cannot be read is not "no cursor"
  const saved = [await readTextIfThere($, cursorPath(p, ownerKey, kind))]
  if (kind === 'control') saved.push(await readTextIfThere($, cursorPath(p, ownerKey, 'lift')))
  let resumed = -1
  // The regular poll can already have advanced beyond the last lifted Stop.
  for (const cursor of saved) {
    try {
      const own = JSON.parse(cursor ?? 'null') as { owner?: unknown; offset?: unknown } | null
      if (own !== null && own.owner === ownerKey && fits(own.offset)) resumed = Math.max(resumed, own.offset)
    } catch {
      // An invalid cursor cannot displace a valid one.
    }
  }
  if (resumed >= 0) return { offset: resumed, resumed: true }
  return { offset: await walkthroughOffset($, p, kind, size), resumed: false }
}

/** Read dw start's boundary for the first poll and for Stop recovery after a reload.
 * @param limit - Furthest byte this read can use, also the fallback for an absent or invalid offset.
 */
async function walkthroughOffset($: EngineInterface, p: Paths, kind: 'inbox' | 'control', limit: number) {
  const start = (await readTextIfThere($, `${p.bridge}/${kind}.offset`))?.trim() ?? ''
  const offset = Number(start)
  return /^\d+$/.test(start) && Number.isSafeInteger(offset) && offset <= limit ? offset : limit
}

/** A reload keeps the failure list that goes with the inbox cursor. */
async function anchorInbox($: EngineInterface, p: Paths, ownerKey: string) {
  const { offset, resumed } = await anchorStream($, p, ownerKey, 'inbox')
  if (!resumed) return { offset, givenUp: undefined }
  let givenUp: GivenUp[] = []
  try {
    const listed = JSON.parse((await readTextOrNothing($, p.inboxFailed)) ?? 'null') as { failed?: unknown } | null
    if (Array.isArray(listed?.failed)) givenUp = (listed.failed as GivenUp[]).slice(-GIVEN_UP_LIMIT)
  } catch {
    // A list that does not parse: the next failure writes a new one
  }
  return { offset, givenUp }
}

/**
 * Write how far this session's Bridge has dealt with the inbox into its cursor file.
 *
 * Called by {@link pollInbox} after each line it has dealt with, and by the tick after it took the inbox. It
 * writes only when the place or the owner changed, so a look at an unchanged inbox writes nothing. While a
 * failure waits to be written into `bridge/inbox-failed.json`, nothing is written: the cursor on file stays
 * behind that line, and a Bridge that is loaded again deals with the line again and lists it. A write that
 * fails is passed over: the cursor in memory is right, and the next call writes the file.
 *
 * @param ownerKey - The owner generation the cursor belongs to.
 */
async function commitInboxCursor($: EngineInterface, p: Paths, ownerKey: string): Promise<void> {
  if (!S.givenUpUnwritten) await commitCursor($, p, ownerKey, 'inbox')
}

/**
 * Persist Prompt and heartbeat cursor updates in order. The inbox already has a single poller.
 * A stalled first heartbeat must never overwrite a later accepted Prompt on reload.
 */
async function commitCursor($: EngineInterface, p: Paths, ownerKey: string, kind: 'inbox' | 'control') {
  if (kind === 'inbox') return writeCursor($, p, ownerKey, kind)
  S.controlWriteChain = S.controlWriteChain.then(async () => {
    // Read the current offset only when the previous writer has finished.
    if (S.anchoredOwnerKey !== ownerKey && S.controlAnchoredKey !== ownerKey) return
    await writeCursor($, p, ownerKey, kind)
  })
  await S.controlWriteChain
}

/** Save a changed cursor for commitCursor. A failed write remains eligible for retry. */
async function writeCursor($: EngineInterface, p: Paths, ownerKey: string, kind: 'inbox' | 'control') {
  const key = kind === 'inbox' ? 'inboxCursorOnFile' : 'controlCursorOnFile'
  const cursor = JSON.stringify({ owner: ownerKey, offset: kind === 'inbox' ? S.inboxOffset : S.controlOffset })
  if (cursor === S[key]) return
  try {
    await $.fs.write(cursorPath(p, ownerKey, kind), cursor)
    S[key] = cursor
  } catch {
    // Written at the next call
  }
}

/**
 * Write `bridge/inbox-failed.json` from {@link S.inboxGivenUp}: the HUD says of each input listed there that it
 * did not arrive, and puts a typed message back into the Input box.
 *
 * A write that failed is made again at the next look at the inbox ({@link pollInbox}): the cursor has moved past
 * the line by then, and this file is all that says what became of it.
 */
async function publishGivenUp($: EngineInterface, p: Paths): Promise<void> {
  try {
    await $.fs.write(p.inboxFailed, JSON.stringify({ failed: S.inboxGivenUp }))
    S.givenUpUnwritten = false
  } catch {
    S.givenUpUnwritten = true
  }
}

/**
 * List a HUD message that was not handed to the session, for the HUD to say so (issue 126).
 *
 * Called by {@link pollInbox} where it moves the cursor past a line without a delivery: after five failed tries,
 * and for a Dialog's press that is dropped because Stop is on. Without it the HUD saw nothing of the line, and took
 * the ack of the next one for it.
 *
 * @param line - Where the line stands in the inbox.
 * @param text - The message.
 * @param Dialog - True for a press on a Dialog.
 */
async function noteGivenUp(
  $: EngineInterface,
  p: Paths,
  line: { startOffset: number; endOffset: number },
  text: string,
  card: boolean,
): Promise<void> {
  S.inboxGivenUp = [...S.inboxGivenUp, { at: Date.now(), startOffset: line.startOffset, offset: line.endOffset, text, card }].slice(
    -GIVEN_UP_LIMIT,
  )
  await publishGivenUp($, p)
}

/** Deliver messages typed in the HUD sequentially; runs independently of Stop control polling. */
async function pollInbox($: EngineInterface) {
  const ownerKey = S.inboxAnchoredKey
  if (ownerKey === undefined || ownerKey !== S.anchoredOwnerKey) return
  const p = await paths($)
  let inbox: ReadLinesResult
  try {
    inbox = await readNewLines($, p.inbox, S.inboxOffset)
  } catch {
    return
  }
  if (S.inboxAnchoredKey !== ownerKey) return
  // What the HUD reads of the last deliveries and could not be written then: the list first, since a message's
  // ack is not written while the list waits
  if (S.givenUpUnwritten) await publishGivenUp($, p)
  if (S.ackUnwritten.control !== undefined) await publishAck($, p, 'control', S.ackUnwritten.control)
  if (S.ackUnwritten.inbox !== undefined) await publishAck($, p, 'inbox', S.ackUnwritten.inbox)
  if (S.inboxAnchoredKey !== ownerKey) return
  if (inbox.lines.length === 0) {
    S.inboxOffset = inbox.offset
    if (inbox.reset) {
      S.inboxFailedOffset = -1
      S.inboxFailures = 0
      anchorAnswers(ownerKey)
      // The inbox starts over: the places of the lines that were given up mean nothing in it
      S.inboxGivenUp = []
    }
    await commitInboxCursor($, p, ownerKey)
    return
  }
  // Re-verify active ownership under the exact generation that read inbox.jsonl
  if (!(await isSameActiveOwner($, p, ownerKey))) {
    await deactivateIfSameGeneration($, ownerKey)
    return
  }

  for (const item of inbox.lines) {
    if (S.inboxAnchoredKey !== ownerKey) return
    if (!item.parsed) {
      if (item.complete) {
        S.inboxOffset = item.endOffset
        S.inboxFailedOffset = -1
        S.inboxFailures = 0
        await commitInboxCursor($, p, ownerKey)
        continue
      }
      // Partial line without trailing newline: wait for the next tick once writing finishes
      break
    }
    const text = typeof item.parsed.text === 'string' ? item.parsed.text.trim() : ''
    // A press on the Dialog answers a question asked before the Stop and may be a stray click: while
    // stopped it is dropped, and only a typed Prompt goes on (issue 71). Stop is read for Dialog lines alone
    const isCard = item.parsed.card === true
    if (text === '' || (isCard && (await isStopOn($)))) {
      if (S.inboxAnchoredKey !== ownerKey) return
      S.inboxOffset = item.endOffset
      S.inboxFailedOffset = -1
      S.inboxFailures = 0
      // The press went nowhere: the HUD says so, and does not take the next line's ack for it. The cursor goes
      // on file after the list, so that a Bridge that is loaded in between deals with the press again
      if (text !== '') await noteGivenUp($, p, item, text, true)
      await commitInboxCursor($, p, ownerKey)
      continue
    }
    const context = screenContext(item.parsed)
    let droppedCard = false
    let stopBoundary: StopBoundary | undefined
    // True while this delivery's typed message waits for its answer in the timing log (timing.ts)
    let awaitsReply = false
    try {
      if (S.runningTurn !== undefined && !(await isStopOn($))) {
        // A Stop arriving during append still applies to this Prompt.
        const afterTurn = S.abort?.turnId === S.runningTurn ? S.runningTurn : undefined
        // turn.step can start before append resolves. Keep the attempt private until accepted.
        if (!isCard) {
          stagePrompt(item.startOffset, text, item.parsed, afterTurn)
          awaitTimingReply()
          awaitsReply = true
        }
        // Mid-turn: reaches the agent with its next request, like a message typed while it works
        const result = (await $.session.append({
          message: {
            type: 'user',
            content: [
              {
                type: 'text',
                text: `The user sent this message from the HUD while you were working:\n${text}${context}`,
              },
            ],
          },
        })) as { deny?: string } | undefined
        if (result?.deny !== undefined) {
          throw new Error(`session.append denied: ${result.deny}`)
        }
        if (!isCard && S.inboxAnchoredKey === ownerKey) acceptPrompt()
      } else if (isCard && (await isStopOn($))) {
        // Stop came since the look above: the Dialog's press is dropped here too, never submitted as a Prompt
        droppedCard = true
      } else {
        // Idle (or stopped): snapshot Stop boundary before submit so a Stop pressed while pending is preserved
        if (!isCard) {
          const at = typeof item.parsed.at === 'number' ? item.parsed.at : undefined
          stopBoundary = await captureStopBoundary($, p.control, at)
        }
        // For dw timing: armed right before the prompt goes, as the turn it starts can ask the model before
        // the submission returns; taken back below when the prompt is dropped or fails
        if (!isCard) {
          awaitTimingReply()
          awaitsReply = true
          const afterTurn = stopBoundary && !polledNewerStop(stopBoundary, ownerKey) ? stopBoundary.runningTurn : undefined
          stagePrompt(item.startOffset, text, item.parsed, afterTurn)
        }
        // A text that begins with "/" would run a command as the user, and the engine refuses to submit it
        // (issue 126: a file's path pasted at the start of a message). It goes out under the mark a Dialog's press
        // carries, so the session reads it as what it is: a message from the HUD
        const prompt = text.startsWith('/') ? `[HUD] ${text}` : text
        // The engine may start the typed Prompt before it returns from submit.
        if (stopBoundary) S.pendingPrompts.set(stopBoundary, ownerKey)
        S.submitting = prompt + context
        try {
          const result = (await $.prompt.submit({ text: S.submitting, asUser: true })) as { drop?: unknown } | undefined
          if (result?.drop !== undefined) throw new Error('prompt.submit dropped')
        } finally {
          S.submitting = undefined
        }
        if (!isCard && S.inboxAnchoredKey === ownerKey) acceptPrompt()
      }
    } catch (err: unknown) {
      if (stopBoundary) S.pendingPrompts.delete(stopBoundary)
      if (awaitsReply) {
        if (S.inboxAnchoredKey === ownerKey) acceptPrompt(true)
        forgetTimingReply()
      }
      // Do not touch retry/cursor state if ownership moved to a newer generation while delivery was pending
      if (S.inboxAnchoredKey !== ownerKey) return
      if (S.inboxFailedOffset === item.startOffset) {
        S.inboxFailures += 1
      } else {
        S.inboxFailedOffset = item.startOffset
        S.inboxFailures = 1
      }
      if (S.inboxFailures >= MAX_INBOX_RETRIES) {
        // Skip after 5 consecutive failures so one bad delivery cannot block later messages forever
        S.inboxOffset = item.endOffset
        S.inboxFailedOffset = -1
        S.inboxFailures = 0
        if (!(await isSameActiveOwner($, p, ownerKey))) {
          await deactivateIfSameGeneration($, ownerKey)
          return
        }
        await appendError($, p.errors, `inbox delivery failed after ${MAX_INBOX_RETRIES} attempts: ${String(err)}`)
        // The HUD puts a typed message back into the Input box and says that it did not arrive (issue 126). It
        // knows the message by where its line ends in the inbox. Written before the feed's row, which says the
        // same in the Mirror. Not bridge/ack, and a list: the next message's ack, or the next failure, would
        // write over this one within the same poll
        await noteGivenUp($, p, item, text, isCard)
        await commitInboxCursor($, p, ownerKey)
        await pushFeed($, [{ role: 'hud', text: '✉️ メッセージを渡せませんでした', ts: Date.now() }]).catch(() => undefined)
        continue
      }
      // Keep S.inboxOffset before this line and retry on the next fast-timer tick
      break
    }
    // Only commit cursor for the same owner generation (never overwrite a newer generation's EOF anchor)
    // The new turn can start while saving the inbox cursor. Keep the Prompt registered
    // through the lift and remove it on every exit, including an ownership change.
    try {
      if (S.inboxAnchoredKey !== ownerKey) return
      S.inboxOffset = item.endOffset
      S.inboxFailedOffset = -1
      S.inboxFailures = 0
      if (droppedCard) {
        // Stop came between the two looks at it: the press went nowhere, and the HUD says so
        await noteGivenUp($, p, item, text, true)
        await commitInboxCursor($, p, ownerKey)
        continue
      }
      // The session has the message: the cursor goes on file before anything else is written, so that a Bridge
      // that is loaded again does not hand the message over a second time
      await commitInboxCursor($, p, ownerKey)
      // Discard shared-file completion effects if another session took ownership while delivery was pending
      if (!(await isSameActiveOwner($, p, ownerKey))) {
        await deactivateIfSameGeneration($, ownerKey)
        return
      }
      // Only a typed Prompt lifts Stop: a Stop set while a Dialog's press was on its way stays, whichever way it was set
      if (stopBoundary) {
        await liftStopIfSuperseded($, p, stopBoundary, ownerKey, true)
      }
    } finally {
      if (stopBoundary) S.pendingPrompts.delete(stopBoundary)
    }
    if (!(await isSameActiveOwner($, p, ownerKey))) return
    await pushFeed($, [{ role: 'hud', text: `✉️ HUDから送信: ${text}`, ts: Date.now() }]).catch(() => undefined)
    await publishAck(
      $,
      p,
      'inbox',
      JSON.stringify({ kind: 'inbox', at: Date.now(), startOffset: item.startOffset, offset: S.inboxOffset }),
    )
  }
}

/** A window is taken for a question about it only this long after it was asked. */
const SIDE_WINDOW_AGE_MS = 2_000
/** A question older than this was asked of a Bridge that is gone: its answer would come out of nowhere. */
const SIDE_QUESTION_AGE_MS = 10_000
/** One that a reload cut off may be as old as a lookup takes. */
const SIDE_CUT_OFF_AGE_MS = 45_000

/**
 * Take the user's Side questions and hand each to a copy of the conversation (side.ts).
 *
 * Its own file beside the inbox: a Demonstration belongs to the inbox as it is, and a question must not end it.
 * Called by the 100 ms timer while this session owns a live HUD. An answer goes on beside this poll.
 */
async function pollSideQuestions($: EngineInterface) {
  const p = await paths($)
  const ownerKey = S.anchoredOwnerKey
  if (ownerKey === undefined) return
  if (S.sideAnchoredKey !== ownerKey) {
    // dw go removes the file, so a walkthrough's first question is at its beginning, also when this look comes after it
    beginSide(ownerKey)
    heardBefore(await readTextIfThere($, p.sideAnswer).catch(() => undefined))
    S.sideOffset = 0
    S.sideAnchoredKey = ownerKey
  }
  // Nothing is looked at but the file's size while the user asks nothing: this runs ten times a second
  if (isAnsweringSide()) {
    if (!(await isSameActiveOwner($, p, ownerKey))) return stopSide()
    const isStopped = await isStopOn($)
    // It was asked under that Stop. The next one ends it as any other
    if (!isStopped) S.sideAskedUnderStop = false
    else if (!S.sideAskedUnderStop) stopSide()
  }
  const { lines, offset } = await readNewLines($, p.sideQuestions, S.sideOffset)
  if (S.sideAnchoredKey !== ownerKey) return
  if (lines.length > 0 && !(await isSameActiveOwner($, p, ownerKey))) return
  S.sideOffset = lines.find((line) => !line.complete)?.startOffset ?? offset
  // A draft that is over already is not taken, also when both lines are read at once after a reload
  const over = new Set(lines.flatMap(({ parsed }) => (parsed?.kind === 'end' ? [parsed.id] : [])))
  for (const { complete, parsed } of lines) {
    if (!complete || !parsed || typeof parsed.id !== 'string') continue
    if (parsed.kind === 'cancel') cancelSide(parsed.id)
    const window = windowOf(parsed.window)
    const at = typeof parsed.at === 'number' ? parsed.at : Date.now()
    // After a reload of the plugin the file is read from its beginning: nobody writes those questions any more
    const isNew = Date.now() - at <= SIDE_QUESTION_AGE_MS
    if (isNew && parsed.kind === 'prepare' && window && !over.has(parsed.id)) void preparePictures($, p.bridge, parsed.id, window)
    if (isNew && parsed.kind === 'look') void lookAgain($, p.bridge, parsed.id)
    if (parsed.kind === 'end') endPictures()
    if (parsed.kind === 'commit') commitSide($, parsed.id)
    if (parsed.kind !== 'ask' || typeof parsed.question !== 'string' || parsed.question.trim() === '') continue
    if (!isNew && !(wasCutOff(parsed.id) && Date.now() - at <= SIDE_CUT_OFF_AGE_MS)) continue
    // Sent before Stop was pressed, it ends with the rest. The HUD says of each whether Stop was on
    const isStopped = await isStopOn($)
    if (isStopped && parsed.underStop === false) continue
    S.sideAskedUnderStop = isStopped
    // Asked of the Bridge before a reload of the plugin, or long ago: the window may show something else by now
    const isOfNow = at >= S.startedAt && Date.now() - at <= SIDE_WINDOW_AGE_MS
    const ask = {
      at,
      id: parsed.id,
      question: parsed.question,
      screen: typeof parsed.screen === 'string' ? parsed.screen : '',
      ...(parsed.isSpoken === true ? { isSpoken: true } : {}),
      ...(window && isOfNow ? { window } : {}),
      ...(typeof parsed.elements === 'string' ? { elements: parsed.elements } : {}),
      ...(typeof parsed.card === 'string' ? { card: parsed.card } : {}),
    }
    const work = mainWork(S.runningTools.at(-1), S.runningTurn !== undefined, Date.now())
    const place = {
      bridge: p.bridge,
      ownerKey,
      isStillOwner: () => isSameActiveOwner($, p, ownerKey),
      work,
      log: (message: string) => void appendError($, p.errors, message).catch(() => undefined),
    }
    void askSide($, ask, place).catch((error: unknown) => place.log(`a Side question ended: ${String(error)}`))
  }
}

export const register: Register = on => {
  // The Mirror's documents come from watching what the terminal draws (mirror.ts)
  registerMirror(on, () => S.wasActive)

  on('session.start', async ($, e, next) => {
    resetSessionState()
    S.startedAt = Date.now()
    const started = await next(e)
    await logLoaded($).catch(() => undefined)
    // Clear any leftover tool-running marker from an earlier crashed run if we already own the HUD
    if (await isOwner($)) {
      await $.fs.remove((await paths($)).toolRunning).catch(() => undefined)
    }
    // Fast non-overlapping timers for HUD stops and inbox messages while this session owns a live HUD:
    // control polling runs independently of inbox IO/prompt submissions so Stop always aborts immediately.
    $.clock.every(100, () => {
      if (!S.wasActive) return
      // A foreground wait can last minutes. End its Answer while the Dialog is still open.
      for (const tool of S.runningTools) void tool.checkWait?.().catch(() => undefined)
      if (!S.controlPolling && S.controlAnchoredKey !== undefined && S.controlAnchoredKey === S.anchoredOwnerKey) {
        S.controlPolling = true
        void pollControl($)
          .catch(() => undefined)
          .finally(() => {
            S.controlPolling = false
          })
      }
      if (!S.sidePolling && S.anchoredOwnerKey !== undefined) {
        S.sidePolling = true
        void pollSideQuestions($)
          .catch(() => undefined)
          .finally(() => {
            S.sidePolling = false
          })
      }
      if (!S.inboxPolling && S.inboxAnchoredKey !== undefined && S.inboxAnchoredKey === S.anchoredOwnerKey) {
        S.inboxPolling = true
        void pollInbox($)
          .catch(() => undefined)
          .finally(() => {
            S.inboxPolling = false
          })
      }
    })
    $.clock.every(HELD_MARK_RENEWAL_MS, () => renewHeld($))
    // The Mirror's documents are written a few times a second, while this session owns a live HUD
    $.clock.every(200, () => {
      if (!S.wasActive) return
      void (async () => {
        const p = await paths($)
        await flushMirror($, p.bridge, await $.session.id())
      })().catch(() => undefined)
    })
    // Ownership, state file and feed sync; idle unless this session owns a live HUD
    $.clock.every(600, () => {
      // A slow tick must not overlap the next one
      if (S.polling) return
      S.polling = true
      void (async () => {
        const ownerMatch = await isOwner($)
        if (!ownerMatch) {
          S.wasActive = false
          stopSide()
          S.anchoredOwnerKey = undefined
          S.controlAnchoredKey = undefined
          S.inboxAnchoredKey = undefined
          return
        }
        if (!(await isHudAlive($))) {
          // Keep anchoredOwnerKey/controlAnchoredKey/inboxAnchoredKey so a brief heartbeat hiccup preserves unread offsets
          S.wasActive = false
          return
        }
        const p = await paths($)
        const ownerKey = await ownerGenerationKey($, p.owner)
        if (ownerKey === undefined) {
          if (!(await isOwner($))) {
            S.wasActive = false
            S.anchoredOwnerKey = undefined
            S.controlAnchoredKey = undefined
            S.inboxAnchoredKey = undefined
          }
          return
        }
        const taking = !S.wasActive || S.anchoredOwnerKey !== ownerKey
        if (S.anchoredOwnerKey !== ownerKey) {
          S.anchoredOwnerKey = ownerKey
          if (S.retryCorrection?.ownerKey !== ownerKey) S.retryCorrection = undefined
          // Keep the previous live file through a failed cursor or Answer read and the next retry.
          anchorAnswers(undefined)
          // A Prompt may already have set this generation's control cursor.
          if (S.controlAnchoredKey !== ownerKey) S.controlAnchoredKey = undefined
          S.inboxAnchoredKey = undefined
          S.inboxFailedOffset = -1
          S.inboxFailures = 0
        }
        // Anchor control.jsonl and inbox.jsonl independently so an inbox stat failure never disables Stop polling
        if (S.controlAnchoredKey !== ownerKey) {
          try {
            const { offset } = await anchorStream($, p, ownerKey, 'control')
            if (S.anchoredOwnerKey !== ownerKey) return
            // A Prompt accepted while loading the cursor wins over the earlier read.
            if (S.controlAnchoredKey !== ownerKey) S.controlOffset = offset
            S.controlCursorOnFile = undefined
            await commitCursor($, p, ownerKey, 'control')
            if (S.anchoredOwnerKey !== ownerKey) return
            S.controlAnchoredKey = ownerKey
          } catch {
            // Retry on the next 600 ms tick
          }
        }
        if (S.inboxAnchoredKey !== ownerKey) {
          try {
            const anchor = await anchorInbox($, p, ownerKey)
            if (S.anchoredOwnerKey !== ownerKey) return
            S.inboxOffset = anchor.offset
            S.inboxFailedOffset = -1
            S.inboxFailures = 0
            S.givenUpUnwritten = false
            S.ackUnwritten = {}
            S.inboxCursorOnFile = undefined
            if (anchor.givenUp === undefined) {
              anchorAnswers(ownerKey)
              // A new walkthrough: what the last one could not deliver is not its business, and the messages'
              // texts do not stay on file behind it
              S.inboxGivenUp = []
              await $.fs.remove(p.inboxFailed).catch(() => undefined)
            } else {
              // This Bridge was loaded again in a walkthrough that goes on: its list goes on too
              S.inboxGivenUp = anchor.givenUp
            }
            S.inboxAnchoredKey = ownerKey
            await commitInboxCursor($, p, ownerKey)
          } catch {
            // Keep inbox polling disabled until inbox.jsonl anchors on a later 600 ms tick
          }
        }
        // Only the cursor gates delivery. Keep retrying saved Answers independently so a failed
        // live read neither stops the inbox nor lets the 200 ms writer replace unread history.
        let history: { live: string | undefined } | undefined
        if (S.inboxAnchoredKey === ownerKey && !answerState()) {
          try {
            // A confirmed missing file finishes restoration. An I/O error leaves it pending.
            history = { live: await readTextIfThere($, p.bridge + '/mirror-live.json') }
          } catch {
            // New Prompts and replies stay in memory until this owner's live file is readable.
          }
        }
        // Re-verify generation and active ownership after anchoring awaits before writing shared files
        if (S.anchoredOwnerKey !== ownerKey || !(await isSameActiveOwner($, p, ownerKey))) return
        if (history && S.inboxAnchoredKey === ownerKey) {
          restoreAnswers(ownerKey, S.inboxOffset, history.live)
          restoreSideRows(ownerKey, history.live)
        }
        if (taking) {
          // Publish currently executing root tools (or remove any leftover marker from a prior session)
          await syncToolRunning($, p, ownerKey)
        }
        if (S.anchoredOwnerKey !== ownerKey) return
        S.wasActive = true
        // `dw start` deletes the state file and waits for the owning session to write it back
        if (taking || !(await $.fs.exists(p.state))) await writeState($)
        await syncFeed($).catch(() => undefined)
        if (taking && (await isSameActiveOwner($, p, ownerKey))) {
          await pushFeed($, [], true)
          await flushMirror($, p.bridge, await $.session.id(), true).catch(() => undefined)
        }
      })()
        .catch(() => undefined)
        .finally(() => {
          S.polling = false
        })
    })
    return started
  })

  on('turn.start', async ($, e, next) => {
    if (e.agentId === undefined) {
      S.abort = undefined
      S.runningTurn = e.turnId
      // The turn of the oldest /desktop-walkthrough waiting for one. A turn that starts with no text (a continuation) is
      // none of theirs. A prompt typed over the running turn before the command, both waiting, would take the command's
      // mark here: the hooks cannot tell which waiting prompt a turn began with. Claude Code 2.1.354 submits a command
      // only as it leaves the queue, when that prompt's turn has begun already, so there it takes none
      const isCommandTurn = e.text !== '' && S.commandMarks.length > 0
      if (isCommandTurn) S.commandMarks.shift()
      noteTurnStart(e.turnId, isCommandTurn)
      // For dw timing: the turn's lines begin (timing.ts)
      noteTimingTurnStart($)
      if (await isActive($)) {
        // A new turn starts as "other work" until a tool call or `dw` says more
        await $.fs.write((await paths($)).toolClass, 'other').catch(() => undefined)
        await writeState($)
      }
      // A turn that begins without the rules (a rewind, a restart, a hand-over that failed) gets them first
      await handRulesOverIfDue($)
    }
    return next(e)
  })

  // A compacted conversation no longer holds the rules: they are handed over again at once, so that the next
  // request has them (a precompute installs nothing, and a subagent's own transcript is not the walkthrough's)
  on('session.compact', async ($, e, next) => {
    const compacted = await next(e)
    if (e.agentId === undefined && e.trigger !== 'precompute' && compacted.skip === undefined) {
      await forgetRules($)
      // The line that told the agent to read the rules itself went with the rest of the conversation: when this
      // hand-over fails too, the agent is told again before a command acts
      ;(await rulesTries($)).toldAtRequest = undefined
      if (await isOwner($)) await handRulesOver($, 'compaction')
    }
    return compacted
  })

  on('turn.complete', async ($, e, next) => {
    // A queued Prompt can need several writes to clear Stop. Keep newer narration ahead of this turn.
    const endedAt = Date.now()
    const done = await next(e)
    if (e.agentId !== undefined) await endCopy($, e.agentId)
    if (e.agentId === undefined) {
      const queued = S.queuedPrompt
      S.queuedPrompt = undefined
      S.runningTurn = undefined
      S.runningTools = []
      endAnswer(S.abort?.turnId === e.turnId ? 'stop' : 'turn', e.turnId)
      noteTurnComplete()
      noteTimingTurnEnd($)
      // The turn may finish between control polls. Save the cursor before the next turn or a reload.
      if (queued && queued.boundary.runningTurn === e.turnId) {
        // The state file can still name the completed turn. Keep its accepted Prompt
        // visible to the poller until the matching control cursor reaches disk.
        S.pendingPrompts.set(queued.boundary, queued.ownerKey)
        try {
          if (queued.lift) {
            await liftStopIfSuperseded($, await paths($), queued.boundary, queued.ownerKey, false)
          } else {
            await commitSupersededControls($, await paths($), queued.ownerKey, queued.boundary, queued.through)
          }
        } finally {
          S.pendingPrompts.delete(queued.boundary)
        }
      }
      if (await isActive($)) {
        const p = await paths($)
        await syncToolRunning($, p)
        await writeState($)
        await $.fs.write(p.bridge + '/idle-since', String(endedAt)).catch(() => undefined)
        await syncFeed($).catch(() => undefined)
      }
      // The request that carried the rules may be the turn's last, with no command after it: the record on file,
      // which `dw rules` shows, follows the conversation at the turn's end (rules in force are not looked up again)
      if (await isOwner($)) await readRulesState($, () => isOwner($)).catch(() => undefined)
    }
    return done
  })

  // A prompt from the person (typed or sent from the HUD) lifts a prior stop once accepted, in the owning session only
  on('prompt.submit', async ($, e, next) => {
    // pollInbox handles this submission once, at its original send time. A matching chat stays independent.
    if (e.origin?.kind === 'plugin' && e.origin.name === $.plugin.name && e.text === S.submitting) return next(e)
    const promptAt = Date.now()
    const p = await paths($)
    const ownedBefore = await isOwner($)
    const ownerKey = ownedBefore ? await ownerGenerationKey($, p.owner) : undefined
    const boundary = ownedBefore ? await captureStopBoundary($, p.control, promptAt) : undefined
    // For dw timing: the prompt is the first line of the turn it starts. Staged before it is handed on, because
    // the turn can start before that call returns; a prompt that is refused or fails starts none (timing.ts)
    const staged = stageTimingPrompt(Date.now(), e.command)
    // The turn a /desktop-walkthrough starts takes the walkthrough's effort from its first step (mirror.ts): marked
    // before the prompt is handed on, for the same reason as the line above, with a token of its own (issue 181). A
    // prompt that starts its own turn from an idle session (no turnId) takes the marks of commands that started none
    // of their own, also when it is such a command itself; one typed over a running turn leaves them: a command waits
    // behind that turn
    let markToken: number | undefined
    if (e.turnId === undefined) S.commandMarks = []
    if (isSkillCommand(e.command)) {
      S.commandTokens += 1
      markToken = S.commandTokens
      S.commandMarks.push(markToken)
    }
    const dropMark = () => {
      if (markToken !== undefined) S.commandMarks = S.commandMarks.filter((token) => token !== markToken)
    }
    if (ownerKey !== undefined && boundary !== undefined) S.pendingPrompts.set(boundary, ownerKey)
    try {
      const result = await next(e)
      const dropped = (result as { drop?: unknown } | undefined)?.drop !== undefined
      if (dropped) dropTimingPrompt(staged)
      if (dropped) dropMark()
      if (!dropped && ownerKey !== undefined && boundary !== undefined) {
        await liftStopIfSuperseded($, p, boundary, ownerKey, false)
      }
      return result
    } catch (err: unknown) {
      dropTimingPrompt(staged)
      dropMark()
      throw err
    } finally {
      if (boundary !== undefined) S.pendingPrompts.delete(boundary)
    }
  })

  // A plugin's agent reports to the main conversation, which would take a turn for it
  on('agent.report', { subagentType: 'fork' }, async ($, e, next) =>
    (await isReportOfCopy($, e.agentId)) ? { consumed: 'the answer to a Side question went to the HUD' } : next(e),
  )

  on('tool.call', async ($, e, next) => {
    const input = e as unknown as Record<string, unknown>
    // A copy that answers a Side question has rules of its own, and none of the walkthrough's
    const verdict = await copyMayCall($, e.agentId, e.tool, input)
    if (verdict !== undefined) return verdict === 'may' ? next(e) : verdict
    const command = e.tool === 'Bash' && typeof input.command === 'string' ? input.command : ''
    // Asked of every Bash call of every session: read once here
    const starts = startsAWalkthrough(command)
    // A walkthrough starts in a call of its own: the session owns it only once that call ran, so an action in the
    // same call would run before anyone could hand it the rules (issue 101). A subagent's call too: it would make
    // its session the owner and act in one go
    if (starts && actsOnAnApp(command)) {
      return { deny: rulesOwnCallLine($.plugin.name, startStandsInAFile(command)) }
    }
    const startsWalkthrough = starts && e.agentId === undefined
    // A subagent's conversation never holds the rules of the walkthrough (and ⏹ Stop does not reach it): what acts
    // on another app belongs to the main conversation
    if (e.agentId !== undefined && command !== '' && actsOnAnApp(command) && (await isOwner($))) {
      return { deny: rulesSubagentLine($.plugin.name) }
    }
    let wasHeldForQuestion = false
    // Other sessions' tools are never touched: only the walkthrough's owner is gated
    if (e.agentId === undefined && (await isOwner($))) {
      if (S.retryCorrection || S.retryLift) await retryFailedLift($, await paths($))
      if (await isStopOn($)) {
        await abortRunningTurn($)
        return { deny: `${$.plugin.name}: the user pressed ⏹ Stop on the HUD. Do not continue; wait for their message.` }
      }
      // Require a visible result before Bash can repeat a failed action.
      const refusal = actionRefusal(command)
      if (refusal !== undefined) return { deny: refusal }
      // A command that acts on another app runs only while the rules of the walkthrough are in force (whether a
      // HUD runs or not: a walkthrough whose HUD did not start needs its rules all the more)
      if (actsOnAnApp(command)) {
        const held = await holdForRules($)
        if (held !== undefined) return { deny: held }
      }
      const p = await paths($)
      // Write tool-at BEFORE waiting for typing so a call that started before a new HUD message
      // never clears that message's pending "応答を待っています…" bar once the wait ends
      if (await isHudAlive($)) await $.fs.write(p.toolAt, String(Date.now())).catch(() => undefined)
      // What acts on another app waits while the person types a message in the HUD; what only shows something
      // on the HUD does not (waitsWhileTyping)
      if (waitsWhileTyping(command)) {
        const inboxBefore = await inboxSize($, p)
        let waited = false
        for (let typed = await whatIsTyped($); typed !== undefined; typed = await whatIsTyped($)) {
          waited = true
          if (typed === 'question') wasHeldForQuestion = true
          await $.clock.sleep(500, { signal: next.signal })
          if (await isStopOn($)) return { deny: `${$.plugin.name}: stopped from the HUD while waiting.` }
        }
        // Another session may have taken the walkthrough over during the wait: its bar is not this call's to write
        if (waited && !(await isOwner($))) return next(e)
        // Typing ends when the message is sent, too: the message may say not to do this very thing (issue 327)
        if (waited && (await inboxSize($, p)) > inboxBefore) {
          return {
            deny: `${$.plugin.name}: the user sent a message in the HUD, so this did not run. Read their message before you go on.`,
          }
        }
      }
      // The class of this call, for the state badge of the bar. The sentence on the bar is what `dw say` wrote
      const toolClass = classifyTool(e.tool, input)
      if (toolClass !== undefined && (await isHudAlive($))) await $.fs.write(p.toolClass, toolClass).catch(() => undefined)
    }
    // For dw timing: the user's own time over a question in the chat (issue 261)
    const asks = e.tool === 'AskUserQuestion' && e.agentId === undefined
    // `dw` begins after the question: it cannot see that there was one, and that the user may be in another app now
    const held = wasHeldForQuestion ? await markHeld($) : undefined
    if (wasHeldForQuestion && held === undefined) {
      return { deny: `${$.plugin.name}: the user asked a question meanwhile, and the focus may be somewhere else now, so this did not run. Look at the screen, then run it again.` }
    }
    if (asks) noteTimingQuestion($, 'question.asked')
    let result
    try {
      result = await next(e)
    } finally {
      if (held !== undefined) await unmarkHeld($, held)
      if (asks) {
        noteTimingQuestion($, 'question.answered')
        await endChatQuestion($).catch(() => undefined)
      }
    }
    // The call that ran `dw start` or `dw resume` made this session the owner: its rules follow it at once, so the
    // model's next request has them (no other call is looked at: this hook runs in every session). A walkthrough
    // that begins counts its failed hand-overs from none: what stood in the way may be repaired by now
    if (startsWalkthrough) {
      S.rulesTries = undefined
      await handRulesOverIfDue($)
    }
    return result
  })

  // Track executing root tools in memory regardless of HUD availability so heartbeat recovery
  // immediately publishes any tool still in flight; only the active owning session writes bridge/tool-running.
  on('tool.run', async ($, e, next) => {
    if (e.agentId !== undefined) return next(e)
    const p = await paths($)
    const input = e as unknown as Record<string, unknown>
    const entry: RunningTool = {
      id: ++S.nextToolSeq,
      name: describeTool(e.tool, input).replace(/\s+/g, ' ').slice(0, 80),
      toolClass: classifyTool(e.tool, input) ?? 'other',
      startedAt: Date.now(),
    }
    if (entry.toolClass === 'waiting' && e.tool === 'AskUserQuestion') endAnswer('wait')
    S.runningTools.push(entry)
    if (await isActive($)) await syncToolRunning($, p).catch(() => undefined)
    // A foreground command can reject before waiting. Only dw knows when it entered the wait.
    if (entry.toolClass === 'waiting' && e.tool === 'Bash') {
      const finish = waitForAnswer()
      const owner = S.anchoredOwnerKey
      if (finish && owner) {
        const path = p.bridge + '/ask-started'
        const session = await $.session.id()
        const before = await readTextIfThere($, path).catch(() => null)
        const endless = String(input.command).includes('--until-answered')
        if (before !== null) entry.checkWait = async () => {
          const stamp = await readTextIfThere($, path)
          if (!stamp || stamp === before) return
          const [sid, pid, card, until] = stamp.split(' ')
          // An unrelated session or a background --until-answered monitor cannot end this Answer.
          if (sid !== session || !pid || !card || until !== (endless ? '1' : '0')) return
          if (!(await isSameOwner($, p, owner)) || !S.runningTools.includes(entry)) return
          entry.checkWait = undefined
          finish()
        }
      }
    }
    // For dw timing: when the call began and ended, with its class and nothing else (timing.ts)
    noteTimingTool($, 'tool.start', entry.toolClass)
    try {
      return await next(e)
    } finally {
      noteTimingTool($, 'tool.end', entry.toolClass)
      // A quick press can finish the wait between ticks.
      await entry.checkWait?.().catch(() => undefined)
      const idx = S.runningTools.findIndex(item => item.id === entry.id)
      if (idx >= 0) S.runningTools.splice(idx, 1)
      if (await isActive($)) await syncToolRunning($, p).catch(() => undefined)
    }
  })
}
