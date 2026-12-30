import { readdirSync, rmSync } from 'node:fs'
import path from 'node:path'

import type { Dw } from '../dw.ts'
import { isThere, works } from '../os/files.ts'

/*
 * What a walkthrough leaves in the state folder, by the names there. A `*` stands for any text in a file's name.
 */

/** What belongs to one walkthrough alone. A start and an end both take it away. */
export const OF_A_WALKTHROUGH = [
  'typing',
  'mirror-suspend',
  'quit',
  'step',
  'place.json',
  // What dw go left to say
  'go-report',
  'go-notice',
  'go-checks',
  'go-rules',
  // The user's yes to the banner, for this walkthrough alone (dw ask --banner)
  'banner-granted',
  // What it said of the two switches (issue 354)
  'surfaces-told',
  '.surfaces-told.*',
  // The Dialog, its waiter and its answer
  'bridge/acting',
  // The Annotations asked for, and how far each request is (issue 319)
  'bridge/annotate',
  'bridge/annotate-shown',
  // The Side questions, the answer to the last one, and the mark of an open Question field (issue 320)
  'bridge/side-questions.jsonl',
  'bridge/side-answer.json',
  'bridge/side-answer.json.part',
  // Pictures of a window for a question (hooks/sidePicture.ts)
  'bridge/side-window-*',
  // What became of the last spoken one (issue 323)
  'bridge/side-spoken.json',
  'bridge/side-spoken.json.part',
  'side-typing',
  // The Bridge held a command back for one of them
  'bridge/held-for-question.*',
  'ask.json',
  'ask-waiter',
  'ask-answer.*',
  // A question that the HUD held as it crashed at the press (issue 366)
  '.ask-pressed.json',
  'ask-step-file',
  // The Notes, those that answered a question too (issue 78), and the run of steps (issue 81)
  'explain/note.json',
  'explain/note-shown.json',
  'explain/kept',
  'explain/steps',
  'activity-action',
  'activity-narration',
] as const

/** The panel of the walkthrough before a start, and what the HUD and the Bridge kept beside it: the HUD would open its last page. */
export const PANEL_BEFORE_A_START = [
  'bridge/demonstration-shown',
  'bridge/idle-since',
  'bridge/status-card',
  'bridge/answered.json',
  'explain/pages',
  'explain/index.json',
  'explain/rendered.json',
  'explain/rendered',
  'explain/selections',
  'explain/on-screen',
  'explain/progress.json',
  'explain/.recording',
  'explain/aside',
  'keycast',
] as const

/** What the Bridge of the walkthrough before a start wrote: its deliveries that failed, and every session's place (issues 105, 140). */
export const BRIDGE_BEFORE_A_START = [
  'bridge/state.json',
  'bridge/ack',
  'bridge/tool-running',
  'bridge/inbox-failed.json',
  'bridge/inbox.cursor.*.json',
  'bridge/control.cursor.*.json',
  'bridge/lift.cursor.*.json',
] as const

/** What says that a walkthrough runs, and whose it is. */
export const AT_AN_END = [
  'hud.pid',
  'owner.pid',
  'chat_window',
  'hud-closed-by-user',
  'hud-hidden',
  'bridge/owner',
  'bridge/watch.gen',
  'bridge/tool-running',
  // Pictures of a browser's page: the Record keeps copies of its own
  'explain/images/pause-*.png',
] as const

/**
 * Takes files and folders of the state folder away, whether or not they are there, and says each that stays: the next
 * walkthrough could take it for its own. It ends no command.
 */
export function takeAway(dw: Dw, names: readonly string[]): void {
  for (const place of names.flatMap((name) => placesOf(path.join(dw.paths.home, name)))) {
    if (works(() => rmSync(place, { recursive: true, force: true }))) continue
    if (isThere(place)) dw.err(`dw: ${place} could not be removed\n`)
  }
}

/** The path, or for a name with a `*` every file that has such a name. */
function placesOf(place: string): string[] {
  const [before, after] = path.basename(place).split('*')
  if (before === undefined || after === undefined) return [place]
  const folder = path.dirname(place)
  let names: string[] = []
  works(() => (names = readdirSync(folder)))
  return names
    .filter((name) => name.startsWith(before) && name.endsWith(after) && name.length > before.length)
    .map((name) => path.join(folder, name))
}
