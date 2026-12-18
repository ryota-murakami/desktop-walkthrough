/**
 * The hand-over of a walkthrough's rules on Antigravity (issue 101).
 *
 * Why it exists: a rule file the agent must choose to read is skipped. On Antigravity the bridge puts every rule
 * file into the conversation as one injected user message at `PreInvocation`, so the model request that follows
 * holds them. This module keeps `bridge/rules.json` (the last Hand-over), `bridge/rules-failed.json` (tries
 * in this Walkthrough) and one pending CHECKPOINT per Session, independent of the shared transcript cursor.
 * The message's text and the record's shape are the shared ones of hooks/rules.ts, which Claude Code's Bridge uses
 * too. Called by `handleHookEvent` in hooks.ts.
 */
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import {
  RULES_FAILURE_LIMIT,
  parseRulesList,
  parseRulesRecord,
  rulePath,
  rulesBlockedLine,
  rulesFailedLine,
  rulesFor,
  rulesHandedLine,
  rulesMessage,
  rulesRetryLine,
  rulesState,
  rulesSubagentLine,
  type RuleText,
  type RulesMessage,
  type RulesRecord,
  type RulesWhy,
} from '../../../hooks/rules'
import { atomicWrite, logBridgeError, readJson, readTrimmed } from './fs'
import { latestCheckpoint, type RulesCheckpoint } from './transcript'
import type { BridgePaths } from './types'

/** The plugin's name in the lines an agent reads, as Claude Code's Bridge writes it. */
const PLUGIN_NAME = 'desktop-walkthrough'

/** Where the bridge finds the rule files: the plugin's folder and the user's home folder. */
export interface RulesRoots {
  /** The plugin's folder, which holds `scripts/rules`. */
  pluginRoot: string
  /** The user's home folder, for a path of the list that begins with `~/`. */
  home: string
}

/** `bridge/rules-failed.json`: the tries of one session in one walkthrough that failed in a row. */
interface RulesFailures extends Partial<RulesCheckpoint> {
  /** The session the tries belong to. */
  session: string
  /**
   * The walkthrough the tries belong to: `bridge/watch.gen` as `dw start` and `dw resume` wrote it. A walkthrough
   * that begins counts from none, since what stood in the way may be repaired by then.
   */
  gen: string
  /** How many hand-overs failed in a row. */
  count: number
  /** Why the last one failed. */
  reason: string
  /**
   * Whether the agent was told to read the rules itself: `false` not yet, `'said'` a command was answered with
   * that line, `true` a model request went out after it (the request carried the line). Only then do the commands
   * that act run without the rules, so a second command of the same response does not slip past the line.
   */
  told: false | 'said' | true
}

/**
 * The folders the rule files are read from, as this process finds them.
 *
 * The plugin's folder is three folders above this file: `packages/agy-bridge/src` in a test, and
 * `packages/agy-bridge/dist` for the committed bundle.
 *
 * @returns The plugin's folder and the home folder.
 *
 * @example
 * defaultRulesRoots() // => { pluginRoot: '/Users/u/.gemini/config/plugins/desktop-walkthrough', home: '/Users/u' }
 */
export function defaultRulesRoots(): RulesRoots {
  return {
    pluginRoot: path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..'),
    home: os.homedir(),
  }
}

/** Read the record of the last hand-over; undefined when there is none or it cannot be read as one. */
function readRulesRecord(p: BridgePaths): RulesRecord | undefined {
  try {
    return parseRulesRecord(fs.readFileSync(p.rules, 'utf8'))
  } catch {
    return undefined
  }
}

/**
 * A rewritten transcript can repeat a checkpoint or reuse its step index.
 * Compare created_at only when both observations have it. Elapsed time never counts.
 */
function isNewCheckpoint(previous: Partial<RulesCheckpoint>, latest: RulesCheckpoint | undefined): boolean {
  if (!latest) return false
  return (
    latest.checkpoint !== previous.checkpoint ||
    (latest.checkpointAt !== undefined &&
      previous.checkpointAt !== undefined &&
      latest.checkpointAt !== previous.checkpointAt)
  )
}

/** Each new checkpoint needs its own tries and warning, even in the same walkthrough. */
function readRulesFailures(p: BridgePaths, sessionId: string, checkpoint?: RulesCheckpoint): RulesFailures {
  const gen = readTrimmed(p.watchGen)
  const failures = readJson<Partial<RulesFailures>>(p.rulesFailed)
  if (
    failures?.session !== sessionId ||
    failures.gen !== gen ||
    typeof failures.count !== 'number' ||
    isNewCheckpoint(failures, checkpoint)
  ) {
    return { session: sessionId, gen, ...checkpoint, count: 0, reason: '', told: false }
  }
  return {
    ...failures,
    session: sessionId,
    gen,
    count: failures.count,
    reason: typeof failures.reason === 'string' ? failures.reason : '',
    told: failures.told === true || failures.told === 'said' ? failures.told : false,
  }
}

/** Extract only the completed CHECKPOINT. Never carry a retry count or warning into a new Walkthrough. */
function checkpointOf(record?: Partial<RulesCheckpoint>): RulesCheckpoint | undefined {
  const { checkpoint, checkpointAt } = record ?? {}
  if (checkpoint === undefined || !Number.isSafeInteger(checkpoint) || checkpoint < 0) return undefined
  return {
    checkpoint,
    ...(checkpointAt !== undefined && Number.isFinite(checkpointAt) ? { checkpointAt } : {}),
  }
}

/**
 * Keep the Session's latest compaction even if the next hook omits transcriptPath.
 *
 * PreToolUse records its observation before waiting for bridge.lock. A different Session can replace
 * both shared files while that wait runs. PreInvocation also saves a new observation before writing
 * stdout. Only the successful Hand-over supersedes it, even if a stale cursor remains readable.
 *
 * @param observed - The action's first read, in case its transcript vanished while waiting for the lock.
 */
export function rulesCheckpoint(
  p: BridgePaths,
  sessionId: string,
  transcriptPath: string | undefined,
  mode: 'peek' | 'save',
  observed?: RulesCheckpoint,
): RulesCheckpoint | undefined {
  const key = createHash('sha256').update(sessionId).digest('hex')
  const file = path.join(p.bridge, `rules-checkpoint-${key}.json`)
  const saved = readJson<RulesCheckpoint & { cursor?: string; sourcePath?: string }>(file)
  const shared = readJson<{ sessionId: string; latest?: RulesCheckpoint; sourcePath?: string }>(
    p.rulesCheckpoint,
  )
  const cursor = shared?.sessionId === sessionId ? shared : undefined
  // Only supersede the cursor this hook read. An untimed checkpoint can rotate to a lower index.
  const version = cursor && createHash('sha256').update(JSON.stringify(cursor)).digest('hex')
  const remembered = !cursor || saved?.cursor === version ? checkpointOf(saved) : undefined
  const record = readRulesRecord(p)
  const covered = record?.session === sessionId ? checkpointOf(record) : undefined
  // Older Bridges stored their only copy in the failure record. Its generation limits tries only.
  const failures = readJson<Partial<RulesFailures>>(p.rulesFailed)
  const failed = failures?.session === sessionId ? checkpointOf(failures) : undefined
  const pending = isNewCheckpoint(covered ?? {}, remembered) ? remembered : failed
  // A read-only state folder may have prevented every write. Recheck this Session's own source
  // on recovery, even if the caller omitted it. An unchanged cursor needs no transcript read.
  const source = cursor?.sourcePath ?? saved?.sourcePath
  const fallback = !pending && !observed && typeof source === 'string' ? source : undefined
  const latest = latestCheckpoint(
    p,
    sessionId,
    transcriptPath ?? fallback,
    mode,
    pending ?? observed ?? remembered ?? (cursor?.latest ? undefined : covered),
  )
  if (latest && isNewCheckpoint(saved ?? {}, latest)) {
    try {
      atomicWrite(file, JSON.stringify({ cursor: version, sourcePath: transcriptPath ?? source, ...latest }))
    } catch (err) {
      // The locked cursor and retry record can still retain the observation independently.
      logBridgeError(p, 'rules checkpoint for Session', err)
    }
  }
  return latest
}

/**
 * Both the model request and an action need a hand-over covering the latest compaction.
 */
export function rulesNeed(
  p: BridgePaths,
  sessionId: string,
  checkpoint: RulesCheckpoint | undefined,
): RulesWhy | undefined {
  const record = readRulesRecord(p)
  if (rulesState(record, sessionId) === 'none' || record === undefined) return 'start'
  return isNewCheckpoint(record, checkpoint) ? 'compaction' : undefined
}

/**
 * Say whether the rules are to be handed over now, and why.
 *
 * Called at `PreInvocation`.
 *
 * @param p - Resolved bridge paths.
 * @param sessionId - The conversation that owns the walkthrough.
 * @param checkpoint - The latest completed compaction in the conversation.
 * @returns
 * - `start`: nothing was handed to this session
 * - `compaction`: a completed checkpoint follows the hand-over
 * - undefined: the rules are in force, or the hand-over failed {@link RULES_FAILURE_LIMIT} times in a row (the
 *   agent is then told by {@link holdForRules})
 *
 * @example
 * rulesDue(p, 'conv-1', undefined) // => 'start' in a session that was handed nothing
 */
export function rulesDue(
  p: BridgePaths,
  sessionId: string,
  checkpoint: RulesCheckpoint | undefined,
): RulesWhy | undefined {
  if (readRulesFailures(p, sessionId, checkpoint).count >= RULES_FAILURE_LIMIT) return undefined
  return rulesNeed(p, sessionId, checkpoint)
}

/**
 * Read a file that must be a plain file, without waiting for one that is not.
 *
 * Why it exists: a path of the list can be under the home folder (the private notes). A named pipe there would
 * hold the read until someone wrote to it, and with it the hook and `bridge.lock`. Opened without waiting and read
 * only when what is open is a plain file.
 *
 * @param file - The path to read.
 * @returns The file's text.
 * @throws When the path cannot be opened or is no plain file.
 */
function readPlainFile(file: string): string {
  const descriptor = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NONBLOCK)
  try {
    if (!fs.fstatSync(descriptor).isFile()) throw new Error(`${file} is not a plain file`)
    return fs.readFileSync(descriptor, 'utf8')
  } finally {
    fs.closeSync(descriptor)
  }
}

/**
 * Read the rule files of `scripts/rules` and build the message that hands them over to an Antigravity agent.
 *
 * @param roots - Where the plugin's folder and the home folder are.
 * @returns The message; a file that cannot be read is named in it as missing.
 * @throws When `scripts/rules` cannot be read, or none of its files can.
 *
 * @example
 * composeRules(defaultRulesRoots()).files.map((file) => file.name) // => ['skill', 'antigravity', 'this-mac', …]
 */
export function composeRules(roots: RulesRoots): RulesMessage {
  const list = readPlainFile(path.join(roots.pluginRoot, 'scripts', 'rules'))
  const texts: RuleText[] = rulesFor(parseRulesList(list), 'antigravity').map((file) => {
    try {
      return { file, text: readPlainFile(rulePath(file, roots.pluginRoot, roots.home)) }
    } catch {
      // Named in the message as missing; the others are still handed over
      return { file, text: undefined }
    }
  })
  const message = rulesMessage(texts)
  // A list that names nothing, or of which no file can be read, hands nothing over: a failure, not rules in force
  if (message.files.length === 0) throw new Error('no rule file of scripts/rules could be read')
  return message
}

/**
 * Record a hand-over that reached Antigravity: the rules are in force from this request on, and the try counted
 * before it ({@link countRulesTry}) is taken away.
 *
 * Called only after the hook's output was written, so a broken pipe never counts as a hand-over.
 *
 * @param p - Resolved bridge paths.
 * @param sessionId - The conversation the message was handed to.
 * @param message - What was handed over.
 * @param why - What made it due.
 * @param nowMs - The time, in milliseconds.
 * @param checkpoint - The last completed compaction at the start of this request.
 *
 * @example
 * commitRulesHandOver(p, 'conv-1', composeRules(roots), 'start', Date.now(), undefined)
 */
export function commitRulesHandOver(
  p: BridgePaths,
  sessionId: string,
  message: RulesMessage,
  why: RulesWhy,
  nowMs: number,
  checkpoint: RulesCheckpoint | undefined,
): void {
  const record: RulesRecord = {
    session: sessionId,
    state: 'in force',
    at: nowMs,
    why,
    ...checkpoint,
    files: message.files,
    missing: message.missing,
  }
  atomicWrite(p.rules, `${JSON.stringify(record)}\n`)
  fs.rmSync(p.rulesFailed, { force: true })
  if (message.missing.length > 0) {
    logBridgeError(p, 'rules', `not handed over, missing: ${message.missing.join(', ')} (scripts/rules)`)
  }
}

/**
 * Count a hand-over that failed before anything was injected (the rule files could not be read), and say so in
 * `bridge/errors.txt`.
 *
 * @param p - Resolved bridge paths.
 * @param sessionId - The conversation the hand-over was for.
 * @param error - What went wrong.
 * @param checkpoint - The compaction that needs this hand-over, if any.
 *
 * @example
 * noteRulesFailure(p, 'conv-1', new Error('ENOENT: no such file or directory'))
 */
export function noteRulesFailure(
  p: BridgePaths,
  sessionId: string,
  error: unknown,
  checkpoint?: RulesCheckpoint,
): void {
  const reason = error instanceof Error ? error.message : String(error)
  const failures = readRulesFailures(p, sessionId, checkpoint)
  logBridgeError(p, 'rules', `the hand-over failed (${reason})`)
  try {
    atomicWrite(p.rulesFailed, `${JSON.stringify({ ...failures, count: failures.count + 1, reason })}\n`)
  } catch (err) {
    logBridgeError(p, 'rules noteRulesFailure', err)
  }
}

/**
 * Count a hand-over before its message goes out: as failed, until {@link commitRulesHandOver} takes the count away.
 *
 * Why the count comes first: every hook is a process of its own, so the file is the bridge's one memory. A message
 * that goes out without having been counted could go out again at every request (over 100,000 characters each)
 * when nothing can be written afterwards. So what cannot be counted is not injected.
 *
 * @param p - Resolved bridge paths.
 * @param sessionId - The conversation the hand-over is for.
 * @param checkpoint - The compaction that needs this hand-over, if any.
 * @returns False when the count could not be written: the message must not go out.
 *
 * @example
 * if (!countRulesTry(p, 'conv-1')) return undefined // nothing is injected
 */
export function countRulesTry(p: BridgePaths, sessionId: string, checkpoint?: RulesCheckpoint): boolean {
  const failures = readRulesFailures(p, sessionId, checkpoint)
  try {
    atomicWrite(
      p.rulesFailed,
      `${JSON.stringify({ ...failures, count: failures.count + 1, reason: 'the hand-over was not confirmed' })}\n`,
    )
    return true
  } catch (err) {
    logBridgeError(
      p,
      'rules',
      `not handed over: the try could not be counted (${err instanceof Error ? err.message : String(err)})`,
    )
    return false
  }
}

/**
 * Say why a hand-over that was counted ({@link countRulesTry}) failed: in `bridge/errors.txt`, and in the count's
 * file for the line the agent reads.
 *
 * @param p - Resolved bridge paths.
 * @param sessionId - The conversation the hand-over was for.
 * @param error - What went wrong (the hook's output or the record could not be written).
 *
 * @example
 * noteRulesReason(p, 'conv-1', new Error('EPIPE'))
 */
export function noteRulesReason(p: BridgePaths, sessionId: string, error: unknown): void {
  const reason = error instanceof Error ? error.message : String(error)
  logBridgeError(p, 'rules', `the hand-over failed (${reason})`)
  try {
    atomicWrite(p.rulesFailed, `${JSON.stringify({ ...readRulesFailures(p, sessionId), reason })}\n`)
  } catch (err) {
    logBridgeError(p, 'rules noteRulesReason', err)
  }
}

/**
 * Note that a model request goes out after the agent was told to read the rules itself: that request carries the
 * line, and from then on the commands that act run.
 *
 * Called at `PreInvocation` for the owner's main conversation.
 *
 * @param p - Resolved bridge paths.
 * @param sessionId - The conversation that owns the walkthrough.
 *
 * @example
 * confirmRulesTold(p, 'conv-1')
 */
export function confirmRulesTold(p: BridgePaths, sessionId: string): void {
  const failures = readRulesFailures(p, sessionId)
  if (failures.told !== 'said') return
  try {
    atomicWrite(p.rulesFailed, `${JSON.stringify({ ...failures, told: true })}\n`)
  } catch (err) {
    logBridgeError(p, 'rules confirmRulesTold', err)
  }
}

/**
 * Decide whether a command that acts on another app may run, by where the rules stand.
 *
 * Called at `PreToolUse` for the owner's main conversation, after the stop check. The rules are missing here only
 * when the session came to own the walkthrough inside this invocation (`dw start` and an action in one response),
 * or when the rules need to be handed over again after a compaction: the next `PreInvocation` injects
 * them, and the command runs when it is sent again.
 *
 * @param p - Resolved bridge paths.
 * @param sessionId - The conversation that owns the walkthrough.
 * @param checkpoint - The latest completed compaction in the conversation.
 * @returns
 * - undefined: the command may run (the rules were handed over, or the agent was told to read them itself and a
 *   model request went out since)
 * - the reason the call is denied with: the rules are on their way, the agent is told to read them itself, or the
 *   bridge cannot keep count of its tries and the person must be asked
 *
 * @example
 * holdForRules(p, 'conv-1', undefined) // => 'desktop-walkthrough: the plugin has just handed you the rules of this walkthrough …'
 */
export function holdForRules(
  p: BridgePaths,
  sessionId: string,
  checkpoint: RulesCheckpoint | undefined,
): string | undefined {
  if (rulesNeed(p, sessionId, checkpoint) === undefined) return undefined
  const failures = readRulesFailures(p, sessionId, checkpoint)
  if (failures.count < RULES_FAILURE_LIMIT) {
    // The count is the bridge's one memory of its tries. Where it cannot be written no message goes out
    // ({@link countRulesTry}), so none is on its way: the agent is told what is wrong, not to wait for it
    try {
      atomicWrite(p.rulesFailed, `${JSON.stringify(failures)}\n`)
    } catch (err) {
      return rulesBlockedLine(PLUGIN_NAME, err instanceof Error ? err.message : String(err))
    }
    // A try that failed handed nothing over: the agent is told why and to try again, not to read a message
    // that did not come. With no try so far, the next PreInvocation injects the message
    return failures.count > 0 ? rulesRetryLine(PLUGIN_NAME, failures.reason) : rulesHandedLine(PLUGIN_NAME)
  }
  // The agent was told, and a request carried the line: a walkthrough is not left stuck behind a hand-over that
  // cannot be made
  if (failures.told === true) return undefined
  if (failures.told === false) {
    try {
      atomicWrite(p.rulesFailed, `${JSON.stringify({ ...failures, told: 'said' })}\n`)
    } catch (err) {
      // What cannot be remembered is said again: the command is not run without the line
      logBridgeError(p, 'rules holdForRules', err)
    }
  }
  return rulesFailedLine(PLUGIN_NAME, failures.reason)
}

/**
 * The answer to a subagent's command that acts in a walkthrough.
 *
 * A subagent's conversation is never given the rules (the bridge serves the main conversation alone), so what acts
 * on another app is refused there. Called at `PreToolUse` for a subagent whose root conversation owns the walkthrough.
 *
 * @returns The reason the call is denied with.
 *
 * @example
 * subagentMayNotAct() // => 'desktop-walkthrough: a subagent does not hold the rules of this walkthrough, …'
 */
export function subagentMayNotAct(): string {
  return rulesSubagentLine(PLUGIN_NAME)
}
