import type { EngineInterface } from 'claude-code'

import { parseRulesRecord, rulesState } from './rules'
import type { RulesRecord, RulesState } from './rules'
import { stateHome } from './timing'

/**
 * `bridge/rules.json` as the Claude Code Bridge reads and writes it (issue 101).
 *
 * Why it is a file of its own: the `turn.step` hook lives in mirror.ts (an event takes one hook a plugin), and
 * mirror.ts cannot import register.ts, which imports it. So what a model request does to the record stands here,
 * where both can reach it. The hand-over itself is register.ts's (`handRulesOver`).
 */

/** True while the record may say `handed`; module state starts over on every reload, when that is not known. */
let mayBeHanded = true

/** Where the record is: the state folder's `bridge/rules.json`. */
async function rulesRecordPath($: EngineInterface): Promise<string> {
  return `${await stateHome($)}/bridge/rules.json`
}

/**
 * Read the record of the last hand-over.
 *
 * @returns The record, or undefined when there is none or it cannot be read as one.
 */
async function readRulesRecord($: EngineInterface): Promise<RulesRecord | undefined> {
  try {
    const path = await rulesRecordPath($)
    if (!(await $.fs.exists(path))) return undefined
    return parseRulesRecord(String(await $.fs.read(path)))
  } catch {
    return undefined
  }
}

/**
 * Where this session's rules stand.
 *
 * Called by register.ts before a command that acts, after a tool call and at a turn's start.
 *
 * @returns `none` when nothing was handed to this session (also for another session's record or a broken one),
 * else the record's `handed` or `in force`.
 */
export async function readRulesState($: EngineInterface): Promise<RulesState> {
  return rulesState(await readRulesRecord($), await $.session.id())
}

/**
 * Write the record of a hand-over that succeeded: the rules are `handed` from here.
 *
 * Called by register.ts's `handRulesOver`, after the message was appended.
 *
 * @param record - What was handed over, to whom and why.
 */
export async function writeRulesHanded($: EngineInterface, record: RulesRecord): Promise<void> {
  await $.fs.write(await rulesRecordPath($), `${JSON.stringify(record)}\n`)
  mayBeHanded = true
}

/**
 * Put the rules in force when they were handed over: called as a model request is about to be sent.
 *
 * The request holds every message appended before it, so from here the model has the rules and a command that acts
 * may run. The record is read only while a hand-over may be waiting. Called by the `turn.step` hook of mirror.ts,
 * for the main conversation's requests.
 */
export async function putRulesInForce($: EngineInterface): Promise<void> {
  if (!mayBeHanded) return
  mayBeHanded = false
  try {
    const record = await readRulesRecord($)
    if (record === undefined || record.state !== 'handed' || record.session !== (await $.session.id())) return
    await $.fs.write(await rulesRecordPath($), `${JSON.stringify({ ...record, state: 'in force' })}\n`)
  } catch {
    // The record could not be written: looked at again at the next request
    mayBeHanded = true
  }
}

/**
 * Forget that this session was handed the rules: its conversation no longer holds them.
 *
 * Called by register.ts after a compaction and when a turn begins without the message (a rewind, a restart).
 * Another session's record is left alone.
 */
export async function forgetRules($: EngineInterface): Promise<void> {
  try {
    const record = await readRulesRecord($)
    if (record === undefined || record.session !== (await $.session.id())) return
    await $.fs.remove(await rulesRecordPath($))
  } catch {
    // Nothing to forget, or the file cannot be touched: the next hand-over writes it anew
  }
}

/** Start over, as a reload does: called by register.ts when its own state is reset. */
export function resetRulesRecord(): void {
  mayBeHanded = true
}
