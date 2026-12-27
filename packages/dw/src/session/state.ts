import path from 'node:path'

import type { Dw } from '../dw.ts'
import { fileSize, firstLine, isFile, readBody, readWord } from '../os/files.ts'
import { isAlive } from '../os/process.ts'

/** Whether the HUD of this walkthrough runs: the process that hud.pid names. */
export function hudAlive(dw: Dw): boolean {
  return isAlive(firstLine(path.join(dw.paths.home, 'hud.pid')))
}

/** Whether the user pressed Stop. The Bridge and the HUD write the file. */
export function stopOn(dw: Dw): boolean {
  return firstLine(path.join(dw.paths.bridge, 'stop')) === 'on'
}

/** Whether the user is typing in the HUD: only a live HUD says so, as a flag left by one that is gone is stale. */
export function userTypes(dw: Dw): boolean {
  return hudAlive(dw) && isFile(path.join(dw.paths.home, 'typing'))
}

/** The size of the Mirror's inbox: a message of the user makes it grow. */
export function inboxSize(dw: Dw): number {
  return fileSize(path.join(dw.paths.bridge, 'inbox.jsonl'))
}

/**
 * Says that the user has taken the HUD off the screen, with the keys that bring it back; undefined while it is there.
 *
 * Called by {@link hiddenNote}, and by dw act, which needs the border and the Stop button on the screen.
 *
 * @returns
 * - Undefined while the HUD is in sight, or gone
 * - A clause without its full stop: `the user has hidden the HUD (they bring it back with ⌃⌥H)`
 *
 * @example
 * hiddenHud(dw) // => 'the user has hidden the HUD (they bring it back with ⌃⌥H)'
 */
export function hiddenHud(dw: Dw): string | undefined {
  const file = path.join(dw.paths.home, 'hud-hidden')
  if (!isFile(file) || !hudAlive(dw)) return undefined
  const keys = readBody(file)
  return `the user has hidden the HUD${keys ? ` (they bring it back with ${keys})` : ''}`
}

/**
 * Tells the agent that what was just shown waits out of sight: the user has taken the HUD off the screen.
 *
 * Called by the commands that show something, after they did.
 *
 * @param what - What was shown, such as `the page`.
 */
export function hiddenNote(dw: Dw, what: string): void {
  const hidden = hiddenHud(dw)
  if (hidden === undefined) return
  dw.err(
    `note: ${hidden}: ${what} shows when they do. Leave it hidden; say in the chat what is waiting if it cannot wait.\n`,
  )
}

/** The words of a one-line state file of the Bridge. */
export function bridgeWord(dw: Dw, name: string): string {
  return readWord(path.join(dw.paths.bridge, name))
}
