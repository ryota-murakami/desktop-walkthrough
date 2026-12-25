import { appendFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'

import type { Dw } from '../dw.ts'
import { isThere, isWritable, plainOrAbsent, replaceFile, touch, works, writes } from '../os/files.ts'

/** The kinds of line `dw` writes on the Status bar. Each has its row in hud/NavigationRules.swift (scripts/check). */
export type StatusTemplate = 'starting' | 'narration' | 'chatQuestion'

/**
 * Writes the line of the Status bar. False, with the reason said, when it cannot.
 *
 * The HUD reads the text and its age from one open file, so the whole file is replaced. The one writer of status.txt.
 *
 * @param _template - Names the Navigation row that covers this line: scripts/check reads it out of each call.
 */
export function writeStatus(dw: Dw, _template: StatusTemplate, text: string): boolean {
  const file = path.join(dw.paths.home, 'status.txt')
  const writable = plainOrAbsent(file) && (!isThere(file) || isWritable(file))
  if (writable && works(() => replaceFile(file, `${text}\n`, 0o600))) return true
  dw.err(`dw: the line was not shown (${file} could not be written)\n`)
  return false
}

/**
 * Sends the user to the question in the chat that comes next.
 *
 * bridge/after-question holds this line and the one that follows it: once the user has answered, the Bridge puts the
 * second in the place of the first (endChatQuestion in hooks/register.ts), as the agent can take many seconds to its next
 * command. dw step and dw say write over both. Called by dw go --ask and by dw focus-chat (issue 261).
 */
export function showChatQuestion(dw: Dw): void {
  const line = '💬 チャットで質問しています。ターミナルで答えてください'
  if (!writeStatus(dw, 'chatQuestion', line)) return
  works(() => writeFileSync(path.join(dw.paths.bridge, 'after-question'), `${line}\n準備中…\n`))
}

/** Says that the agent is at work, for the age the bar shows. Only `dw act` gives it the Mac. */
export function markAction(dw: Dw): void {
  works(() => touch(path.join(dw.paths.home, 'activity-action')))
}

/** Says that the agent has just told the user something. */
export function markNarration(dw: Dw): void {
  works(() => touch(path.join(dw.paths.home, 'activity-narration')))
}

/**
 * Has the HUD draw the keys that the walkthrough sends, large at the bottom-left of the screen.
 *
 * Why: a key leaves no trace there, so the user could not tell a shortcut from a click. One line a combination; the HUD
 * only reads the file. `DW_KEYCAST=0` leaves it out. False, with the reason said, when the line could not be written.
 * Called once a key went out.
 */
export function keycast(dw: Dw, combo: string): boolean {
  if (dw.env['DW_KEYCAST'] === '0') return true
  const file = path.join(dw.paths.home, 'keycast')
  return writes(file, dw.err, () => appendFileSync(file, `${Math.floor(dw.now() / 1000)}\t${combo}\n`))
}
