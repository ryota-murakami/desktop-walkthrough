import type { EngineInterface } from 'claude-code'

import { parseRulesRecord, rulesMessageStart } from './rules'
import type { RulesRecord, RulesState } from './rules'
import { stateHome } from './timing'

/**
 * Where the rules of this session stand, for the Claude Code Bridge (issue 101).
 *
 * Why it is a file of its own: the answer is read from the conversation, not from a guess about when an appended
 * message is sent. The engine may hold an appended row back for a later request (a result that takes no folded
 * text), and a rewind or a restart can take the row away again. So:
 * - The Bridge remembers the row it appended, by the id the append answered: here in memory, and in
 *   `bridge/rules.json`, so that a reloaded plugin knows it and `dw` can show it.
 * - The row is `handed` while it waits. It is `in force` once the conversation holds a row after it: the engine
 *   stores an appended row where a request carries it, and nothing is after it while it waits.
 * - A row the conversation no longer holds is forgotten: the rules are `none` again.
 * - A conversation that cannot be asked (both reads fail) says nothing: the Bridge then counts the requests the
 *   main loop sent, and takes the first one after the hand-over to have carried the message. Without that, every
 *   command that acts would hand the rules over again and be refused, with no end.
 * The hand-over itself (reading the files, the append, the failures) is register.ts's.
 */

/** The name of the appended row: by it the row is found again after the engine stored it under a new id. */
const RULES_ROW = 'desktop-walkthrough.rules'

/** What this process knows of one session's hand-over; undefined until the record on file was looked at. */
let known: { session: string; record: RulesRecord | undefined } | undefined

/** How many requests the main loop sent since the plugin was loaded ({@link noteMainLoopRequest}). */
let requests = 0

/** {@link requests} as it stood when the record now known was handed over, or was read from the file. */
let requestsWhenHanded = 0

/**
 * Count a request of the main loop.
 *
 * Called by mirror.ts's `turn.step` hook (the plugin's one hook on that event) before the request goes out.
 */
export function noteMainLoopRequest(): void {
  requests += 1
}

/**
 * How many requests the main loop sent since the plugin was loaded.
 *
 * Called by register.ts, which lets the commands run after a failed hand-over only once a request carried the line
 * that tells the agent so.
 *
 * @returns The count.
 */
export function mainLoopRequests(): number {
  return requests
}

/** Where the record is: the state folder's `bridge/rules.json`. */
async function rulesRecordPath($: EngineInterface): Promise<string> {
  return `${await stateHome($)}/bridge/rules.json`
}

/**
 * The record of this session's hand-over.
 *
 * Memory comes first: a record that could not be written to the file still counts, so nothing is appended twice.
 * After a load, a reload, or a change of the session's id (`/clear`), the file is looked at once. A record of rules
 * that another version's folder handed over (the Bridge was loaded again after an update) does not count: the agent
 * would go on with that version's manual and `dw` under this one's Bridge (issue 223). A record that names no folder
 * is of a version from before that issue.
 *
 * @returns The record, or undefined when nothing was handed to this session.
 */
async function recordOf($: EngineInterface): Promise<RulesRecord | undefined> {
  const session = await $.session.id()
  if (known?.session === session) return known.record
  let onFile: RulesRecord | undefined
  try {
    const path = await rulesRecordPath($)
    onFile = (await $.fs.exists(path)) ? parseRulesRecord(String(await $.fs.read(path))) : undefined
  } catch {
    onFile = undefined
  }
  const counts = onFile?.session === session && onFile.root === $.plugin.root
  known = { session, record: counts ? onFile : undefined }
  requestsWhenHanded = requests
  return known.record
}

/**
 * Keep a record: in memory at once, and in `bridge/rules.json` while this session owns the walkthrough.
 *
 * @param record - The session's hand-over as it stands now.
 * @param ownsWalkthrough - Asked right before the file is written: another session's walkthrough has its own record.
 * @throws When the file cannot be written (the record is kept in memory all the same).
 */
async function keep(
  $: EngineInterface,
  record: RulesRecord,
  ownsWalkthrough: () => Promise<boolean>,
): Promise<void> {
  known = { session: record.session, record }
  if (!(await ownsWalkthrough())) return
  await $.fs.write(await rulesRecordPath($), `${JSON.stringify(record)}\n`)
}

/**
 * How many rows the conversation holds after the row of that id.
 *
 * @returns The count (0 while the row still waits), or undefined when the id names no row of the conversation.
 */
async function rowsAfter($: EngineInterface, row: string): Promise<number | undefined> {
  try {
    const rows = await $.session.messages({ after: row })
    return Array.isArray(rows) ? rows.length : undefined
  } catch {
    return undefined
  }
}

/**
 * Where the appended row stands in the conversation.
 *
 * @returns
 * - `carried`: a request was sent with it (a row is after it)
 * - `waiting`: it waits for a request
 * - `gone`: the conversation no longer holds it (a rewind, a restart that lost a waiting row)
 * - `unknown`: the conversation could not be asked (the read by id failed, and the read by name too or the read
 *   of what stands after the row it found)
 * together with the id the row has now: the engine stores a row under a new id when it is sent after a restart.
 */
async function rowStanding(
  $: EngineInterface,
  record: RulesRecord,
): Promise<{ standing: 'carried' | 'waiting' | 'gone' | 'unknown'; row: string | undefined }> {
  if (record.row !== undefined) {
    const after = await rowsAfter($, record.row)
    if (after !== undefined) return { standing: after > 0 ? 'carried' : 'waiting', row: record.row }
  }
  // The id names nothing any more: the row is found by its name, or it is gone
  let named: readonly { uuid?: string; text: string }[] | undefined
  try {
    const rows = await $.session.messages({ name: RULES_ROW })
    named = Array.isArray(rows) ? rows : undefined
  } catch {
    named = undefined
  }
  // Neither read was answered: nothing is known, and nothing is forgotten for it
  if (named === undefined) return { standing: 'unknown', row: record.row }
  // After a rewind the last one can be another version's, with that version's manual and dw: it does not count, and
  // neither does one of this version's before it
  const last = named.at(-1)
  const row = last?.text.startsWith(rulesMessageStart($.plugin.root)) ? last.uuid : undefined
  if (row === undefined) return { standing: 'gone', row: undefined }
  const after = await rowsAfter($, row)
  // The row is there, but what stands after it cannot be read: nothing is known of where it stands
  if (after === undefined) return { standing: 'unknown', row }
  return { standing: after > 0 ? 'carried' : 'waiting', row }
}

/**
 * Look at the conversation for a record, and bring the record in line with it.
 *
 * @returns `lost` when the conversation no longer holds the row (the record is forgotten), else the row's state.
 *   A record that is in force stays in force while the row is there.
 */
async function lookAtRow(
  $: EngineInterface,
  record: RulesRecord,
  ownsWalkthrough: () => Promise<boolean>,
): Promise<'lost' | Exclude<RulesState, 'none'>> {
  const { standing, row } = await rowStanding($, record)
  if (standing === 'gone') {
    await forgetRules($)
    return 'lost'
  }
  // A conversation that cannot be asked: a request the main loop sent since the hand-over is taken to have
  // carried the message (the engine holds a row back only for a result that takes no folded text)
  const carried = standing === 'carried' || (standing === 'unknown' && requests > requestsWhenHanded)
  const state = carried || record.state === 'in force' ? 'in force' : 'handed'
  if (state !== record.state || row !== record.row) {
    // The file is a copy for `dw` and for a reloaded plugin: what could not be written is kept in memory
    await keep($, { ...record, state, row }, ownsWalkthrough).catch(() => undefined)
  }
  return state
}

/**
 * Where this session's rules stand, for a command that acts.
 *
 * Called by register.ts's `holdForRules`. Rules that are in force are not looked up again here (one command after
 * the other acts in a walkthrough); the conversation is asked only while the message may still wait.
 *
 * @param ownsWalkthrough - True while this session owns the walkthrough: only then is the record's file written.
 * @returns
 * - `none`: nothing was handed to this session, or the conversation lost the message
 * - `handed`: the message waits for a request
 * - `in force`: a request carried it
 *
 * @example
 * (await readRulesState($, () => isOwner($))) === 'in force' // the commands that act may run
 */
export async function readRulesState(
  $: EngineInterface,
  ownsWalkthrough: () => Promise<boolean>,
): Promise<RulesState> {
  const record = await recordOf($)
  if (record === undefined) return 'none'
  if (record.state === 'in force') return 'in force'
  const state = await lookAtRow($, record, ownsWalkthrough)
  return state === 'lost' ? 'none' : state
}

/**
 * Where this session's rules stand, with a fresh look at the conversation.
 *
 * Called by register.ts once a turn and after the call that began a walkthrough: a rewind, or a restart that lost
 * a waiting message, takes the rules away without the Bridge hearing of it.
 *
 * @param ownsWalkthrough - True while this session owns the walkthrough: only then is the record's file written.
 * @returns As {@link readRulesState}, and `lost` when a message that was handed over is no longer in the conversation.
 *
 * @example
 * if ((await lookAgainAtRules($, () => isOwner($))) === 'lost') await handRulesOver($, 'lost')
 */
export async function lookAgainAtRules(
  $: EngineInterface,
  ownsWalkthrough: () => Promise<boolean>,
): Promise<'lost' | RulesState> {
  const record = await recordOf($)
  if (record === undefined) return 'none'
  return lookAtRow($, record, ownsWalkthrough)
}

/**
 * Record a hand-over that succeeded: the row is appended and waits for a request.
 *
 * Called by register.ts's `handRulesOver`, after the append.
 *
 * @param record - What was handed over, to whom, why and under which row id.
 * @param ownsWalkthrough - True while this session owns the walkthrough: only then is the record's file written.
 * @throws When the file cannot be written; the hand-over still counts for this process.
 */
export async function writeRulesHanded(
  $: EngineInterface,
  record: RulesRecord,
  ownsWalkthrough: () => Promise<boolean>,
): Promise<void> {
  requestsWhenHanded = requests
  await keep($, record, ownsWalkthrough)
}

/**
 * Forget that this session was handed the rules: its conversation no longer holds them.
 *
 * Called by register.ts after a compaction, and here when the row is gone. Another session's record on file is
 * left alone.
 */
export async function forgetRules($: EngineInterface): Promise<void> {
  const session = await $.session.id()
  known = { session, record: undefined }
  try {
    const path = await rulesRecordPath($)
    if (!(await $.fs.exists(path))) return
    const onFile = parseRulesRecord(String(await $.fs.read(path)))
    if (onFile !== undefined && onFile.session !== session) return
    await $.fs.remove(path)
  } catch {
    // The file cannot be touched: the next hand-over writes it anew
  }
}

/** Start over, as a reload does: called by register.ts when its own state is reset. */
export function resetRulesRecord(): void {
  known = undefined
  requests = 0
  requestsWhenHanded = 0
}
