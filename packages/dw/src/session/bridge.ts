import { writeFileSync } from 'node:fs'
import path from 'node:path'

import type { Dw } from '../dw.ts'
import { isThere, readJson, readPlain, readText, remove, works } from '../os/files.ts'
import { fieldsOf } from '../os/json.ts'

/** The files the user's messages and presses go into, each with the file that says where the Bridge starts to read. */
const INCOMING = [
  ['inbox.jsonl', 'inbox.offset'],
  ['control.jsonl', 'control.offset'],
] as const

/**
 * Tells the Bridge of the walkthrough that starts where to begin in the inbox and in the control file: behind the last
 * whole line there is now, so that no message of an earlier walkthrough is handed over again.
 *
 * A file that cannot be read has no offset: the Bridge then begins at its end. False when what stands there could be
 * neither replaced nor removed: that is an earlier walkthrough's place. Called by a start before it names the owner, so
 * that a Bridge which sees the new owner finds these.
 */
export function publishOffsets(dw: Dw): boolean {
  return INCOMING.every(([incoming, offset]) => {
    const file = path.join(dw.paths.bridge, offset)
    const end = endOfLastLine(path.join(dw.paths.bridge, incoming))
    if (end !== undefined && works(() => writeFileSync(file, `${end}\n`))) return true
    works(() => remove(file))
    return !isThere(file)
  })
}

/** The byte after the last line break of a file, 0 for none; undefined when it is there and cannot be read. */
function endOfLastLine(file: string): number | undefined {
  const found = readPlain(file)
  if (found.kind === 'absent') return 0
  return found.kind === 'read' ? found.bytes.lastIndexOf('\n') + 1 : undefined
}

/** Whether a Bridge of this session has written bridge/state.json: it answers. */
export function bridgeAnswers(dw: Dw): boolean {
  const { sessionId } = fieldsOf(readJson(path.join(dw.paths.bridge, 'state.json')))
  return dw.session !== '' && sessionId === dw.session
}

/**
 * Whether a Bridge of this session wrote its line into bridge/mod.log as it was loaded.
 *
 * The line outlives the session's hooks, and the file keeps the last 50 loads of all sessions: it says that a Bridge was
 * there, not that one is (issue 174).
 */
export function bridgeWasLoaded(dw: Dw): boolean {
  const lines = (readText(path.join(dw.paths.bridge, 'mod.log')) ?? '').split('\n')
  return dw.session !== '' && lines.some((line) => line.trim().split(/\s+/)[1] === dw.session)
}
