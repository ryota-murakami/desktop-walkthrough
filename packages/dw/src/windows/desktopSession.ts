import { writeFileSync } from 'node:fs'
import path from 'node:path'

import { match } from 'ts-pattern'

import type { Dw } from '../dw.ts'
import { readBody, remove, works } from '../os/files.ts'
import { fieldsOf, textOf } from '../os/json.ts'
import { groupMembers } from '../os/process.ts'
import type { RunResult } from '../os/run.ts'
import { answerOf, desktop } from './desktop.ts'

/** The name `dw` gives its sessions of agent-desktop. */
const NAME = 'desktop-walkthrough'

/**
 * The id of a session: run-<ms>-<pid>-<n>, the pid being the process that ran session start (agent-desktop 1.4.1, checked
 * in the VM on 2026-12-22).
 */
const ID = /^run-([0-9]+)-([0-9]+)-[0-9]+$/

/** How long the list of sessions, and each end of one, may take. */
const CLEAN_UP_MS = 5000

const sessionFile = (dw: Dw): string => path.join(dw.paths.home, 'ad_session')

/** What a look for the sessions of a start that its limit ended came to. */
type LeftSessions =
  | 'none'
  /** Each one it had made was ended */
  | 'ended'
  /** One may still be open */
  | 'open'

/** How the start of the walkthrough's session of agent-desktop ended. */
export type SessionStart =
  /** By itself: the session's id, '' when it failed */
  | { kind: 'answered'; id: string }
  /** At its limit: the id it had printed until then, '' for none, and its other sessions */
  | { kind: 'late'; id: string; others: LeftSessions }

/** How long a session start has: `DW_AD_SESSION_LIMIT` in whole seconds from 1 to 10, else 10, as the HUD has for its first heartbeat. */
function limitOf(dw: Dw): number {
  const asked = dw.env['DW_AD_SESSION_LIMIT'] ?? ''
  return /^(?:[1-9]|10)$/.test(asked) ? Number(asked) : 10
}

/**
 * Starts the walkthrough's session of agent-desktop, which draws the cursor overlay, and keeps its id for `desktop`.
 *
 * Why it has a limit: a start waits for this while it holds bridge.lock, and an agent-desktop that never answered held dw
 * go, and with it dw end and dw step, for good (issue 191). At the limit the program goes with everything it started, and
 * the sessions it had made are ended: their overlay would stay on screen with no id that dw end knows (issue 208). The
 * same when a signal ends `dw` meanwhile. An id it had printed before stays the walkthrough's, for dw end.
 *
 * Called by a start, beside the launch of the HUD.
 */
export async function startDesktopSession(dw: Dw): Promise<SessionStart> {
  // In whole seconds, as macOS gives a pid again: what an earlier start made is older
  const began = Math.floor(dw.now() / 1000) * 1000
  const processes = new Set<number>()
  // Runs once the end of the program was passed on: a clean-up that came later goes first
  const forget = dw.onExit(async () => {
    if (processes.size > 0) await endSessionsOf(dw, processes, began)
  })
  const { stdout, ended } = await dw.run(
    dw.tools.AGENT_DESKTOP_BIN,
    ['session', 'start', '--cursor', '--name', NAME],
    {
      stderr: 'ignore',
      limitMs: limitOf(dw) * 1000,
      beforeEnd: (pid) => {
        for (const one of [pid, ...groupMembers(pid)]) processes.add(one)
      },
    },
  )
  const id = textOf(fieldsOf(answerOf(stdout)?.['data'])['session_id'])
  if (id !== '') works(() => writeFileSync(sessionFile(dw), `${id}\n`))
  if (ended === undefined) {
    // One that a signal ended still has its sessions ended by the clean-up
    if (processes.size === 0) forget()
    return { kind: 'answered', id }
  }
  const others = await endSessionsOf(dw, processes, began, id)
  forget()
  return { kind: 'late', id, others }
}

/**
 * Ends the open sessions that the processes of one start made, but KEPT. A session of another start, of another state
 * folder, stays: its id carries another pid, or it is older. So does one whose id has another form: nothing tells whose it
 * is.
 */
async function endSessionsOf(
  dw: Dw,
  processes: ReadonlySet<number>,
  began: number,
  kept = '',
): Promise<LeftSessions> {
  const listed = await bounded(dw, ['session', 'list'], '')
  const answer = didIt(listed) ? answerOf(listed.stdout) : undefined
  if (answer === undefined) return 'open'
  const { sessions } = fieldsOf(answer['data'])
  const open = (Array.isArray(sessions) ? sessions : [])
    .map(fieldsOf)
    .filter((one) => one['name'] === NAME && (one['ended_at'] ?? null) === null)
    .map((one) => textOf(one['session_id']))
  const own = open.filter((id) => {
    const [, at, pid] = ID.exec(id) ?? []
    return at !== undefined && id !== kept && Number(at) >= began && processes.has(Number(pid))
  })
  if (own.length === 0) return open.some((id) => !ID.test(id)) ? 'open' : 'none'
  let left: LeftSessions = 'ended'
  for (const id of own) {
    await bounded(dw, ['cursor-overlay', 'disable'], id)
    if (!didIt(await bounded(dw, ['session', 'end'], id))) left = 'open'
  }
  return left
}

function bounded(dw: Dw, args: readonly string[], session: string): Promise<RunResult> {
  return dw.run(dw.tools.AGENT_DESKTOP_BIN, args, {
    stderr: 'ignore',
    limitMs: CLEAN_UP_MS,
    ...(session !== '' && { env: { AGENT_DESKTOP_SESSION: session } }),
  })
}

const didIt = ({ status, ended }: RunResult): boolean => status === 0 && ended === undefined

/**
 * Ends the walkthrough's session, its cursor overlay first.
 *
 * Why: a process of the session draws the overlay and outlives the HUD and `dw`. A session that was replaced without an end
 * kept its arrow and label on screen: seven of them after one day of resumes. Called before a start's own session, and by dw
 * end.
 */
export async function endDesktopSession(dw: Dw): Promise<void> {
  if (readBody(sessionFile(dw)) === '') return
  await desktop(dw, ['cursor-overlay', 'disable'], { stdout: 'ignore', stderr: 'ignore' })
  await desktop(dw, ['session', 'end'], { stdout: 'ignore', stderr: 'ignore' })
  works(() => remove(sessionFile(dw)))
}

/** The report's line for a session start that its limit ended (issue 208). Called by dw go and dw start. */
export function lateSessionLine(dw: Dw, { id, others }: Extract<SessionStart, { kind: 'late' }>): string {
  const limit = `${limitOf(dw)} s`
  const mayBeOpen = 'it made may still be open (agent-desktop session list shows it)'
  const said = ((): string => {
    if (id !== '') {
      // dw end ends the session of that id alone
      const another = others === 'open' ? `, and another session ${mayBeOpen}` : ''
      return `${id}, but agent-desktop's session start did not finish within ${limit}: dw end ends it${another}`
    }
    return match(others)
      .with('none', () => `agent-desktop did not start within ${limit}`)
      .with('ended', () => `agent-desktop did not start within ${limit} (the session it made was ended)`)
      .with('open', () => `agent-desktop did not start within ${limit}, and a session ${mayBeOpen}`)
      .exhaustive()
  })()
  return `session:  ${said}. Fix: run dw doctor.`
}
