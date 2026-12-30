import path from 'node:path'

import type { Dw } from '../dw.ts'
import { objectOf, readObject, textOf } from '../os/json.ts'
import { gate, yieldToUser } from '../session/gate.ts'
import { isAtPlace, pauseArguments } from './pauseArguments.ts'
import { resumeSession } from './resume.ts'
import { showPause } from './show.ts'
import { waitForPause, WAIT_TIMES } from './wait.ts'

/**
 * `dw pause <session> --at <file>:<line> --title "<name>" --meaning <file> [--first] [--no-page]`: lets the session run on,
 * waits for the next Pause, and shows it with the explanation that was prepared for that line. With --first nothing is
 * resumed.
 *
 * Why: the agent prepares it while the user reads, and 次へ starts it without a new turn (dw wait-user --then pause …). A
 * step of a frontend may stop in another watched session, so the session that has paused is shown, whichever it is. 2:
 * arguments. 3: no Pause came. 4: another place, or a Note that the HUD did not show whole; the horizontal scroll of the
 * code and folded rows do not count.
 */
export async function pause(dw: Dw, args: string[], times = WAIT_TIMES): Promise<number> {
  const { session, title, meaning, first, noPage, at, atFull } = pauseArguments(dw, args)
  await gate(dw)
  if (!first) {
    const resumed = await resumeSession(dw, session)
    if (resumed !== 0) return resumed
  }
  const { status, lines } = await waitForPause(dw, ['--json'], times)
  if (status === 75 && lines.startsWith('running ')) {
    dw.err(
      `dw pause ${session}: no Pause of ${session} within ${WAIT_TIMES.usual} s (the IDE reports it running).\nFix: check the request was sent, then dw pause ${session} --first.\n`,
    )
    return 3
  }
  if (status !== 0) {
    if (lines !== '') dw.err(`${lines}\n`)
    return status
  }
  const { name, place, project } = objectOf(JSON.parse(lines)) ?? {}
  const paused = textOf(name)
  const reported = textOf(place)
  // A place outside the session's project is reported in full already
  const full = reported.startsWith('/') ? reported : `${textOf(project)}/${reported}`
  const expected = { at, atFull }
  if (!isAtPlace(dw, paused, { place: reported, full }, expected)) return 4
  // A Next dialog ends any demonstration: the Pause is shown without bringing the IDE to the front
  yieldToUser(dw)
  const ask = {
    session: paused,
    title,
    meaning,
    values: '',
    window: '',
    picture: true,
    note: true,
    step: true,
  }
  // Asked again there, with the frame just read: the user may have resumed meanwhile
  const shown = await showPause(dw, { ...ask, page: !noPage }, expected)
  if (shown.status !== 0 || shown.isPageAlone) return shown.status
  return isShownWhole(dw, paused, shown.note) ? 0 : 4
}

/** Whether the HUD shows this very Note, and all of it. Says it when not. */
function isShownWhole(dw: Dw, session: string, note: string | undefined): boolean {
  const { id, whole } = readObject(path.join(dw.paths.explain, 'note-shown.json')) ?? {}
  if (note === undefined || id !== note || typeof whole !== 'boolean') {
    dw.err(
      `dw pause ${session}: no matching Note receipt. Fix: check the HUD and run dw debug show ${session}.\n`,
    )
    return false
  }
  if (!whole) {
    dw.err(
      `dw pause ${session}: the Note is cut ("whole": false in note-shown.json).\nFix: shorten the meaning file, then dw debug show ${session} --title … --meaning ….\n`,
    )
  }
  return whole
}
