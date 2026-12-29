import { writeFileSync } from 'node:fs'
import path from 'node:path'

import type { Dw } from '../dw.ts'
import { Exit } from '../exit.ts'
import { firstLine, isFile, readText, writes } from '../os/files.ts'
import { holdLock } from '../os/lock.ts'
import { isAlive } from '../os/process.ts'

/**
 * The session that owns the walkthrough when it is another one than this call's; undefined when it is this one's or
 * nobody's.
 *
 * '' stands for a walkthrough started outside Claude Code. Compared byte for byte, so a walkthrough started with no
 * session takes a call with none. Called by the dispatcher, by a Dialog before it arms a step, at every look of a
 * prepared step, and by dw end once it holds bridge.lock (issue 185).
 */
export function ownerOfAnother(dw: Dw): string | undefined {
  // One read decides: a dw end can take the file away at any moment, and nobody owns the walkthrough then
  const text = readText(path.join(dw.paths.bridge, 'owner'))
  if (text === undefined) return undefined
  const owner = text.split('\n', 1)[0]!.replace(/\r$/, '')
  return owner === dw.session ? undefined : owner
}

/** Whether the Claude Code that owns the walkthrough has let it go, and its process when it has not. */
export interface OwnerProcess {
  letGo: boolean
  /** The owner's Claude Code that still runs; undefined when none is on file. */
  pid?: string
}

/**
 * Whether the owner's Claude Code has let the walkthrough go: the process of owner.pid has ended, or it is this call's
 * own Claude Code, whose session was cleared (/clear gives it a new id).
 *
 * A Claude Code that restarted under the owning session counts as ended until that session's next `dw` call. With no
 * pid on file (dw go ran outside Claude Code) nothing has let it go. Called where a call of another session is judged.
 */
export function ownerProcess(dw: Dw): OwnerProcess {
  const pid = firstLine(path.join(dw.paths.home, 'owner.pid'))
  if (!/^[0-9]+$/.test(pid)) return { letGo: false }
  if (pid === dw.env['CLAUDE_PID'] || !isAlive(pid)) return { letGo: true }
  return { letGo: false, pid }
}

/**
 * The words that say why a call of another session is not taken, and what to do.
 *
 * @param command - The command, such as `end`.
 * @param what - What is not taken: `--then` or `this command`.
 * @param owner - The owner `ownerOfAnother` read, '' for a walkthrough started outside Claude Code.
 * @param process - The owner's Claude Code. Its pid is named only when quitting it lets this very call through.
 */
export function anotherSessionRefused(
  command: string,
  what: string,
  owner: string,
  process: OwnerProcess,
): string {
  const quit = owner === '' ? 'process' : "that session's Claude Code (process"
  const thenHere =
    !process.letGo && process.pid
      ? ` To run this command here, the user must first quit ${quit} ${process.pid}${owner === '' ? '' : ')'}.`
      : ''
  if (owner === '') {
    return (
      `dw ${command}: the walkthrough was started outside a Claude Code session: ${what} is not taken.\n` +
      `Fix: leave the HUD to whoever started the walkthrough, and answer in this chat.${thenHere}`
    )
  }
  const fix = process.letGo
    ? "that session's Claude Code has let the walkthrough go (it quit, or it is this one after /clear): end it with dw end, or start it here with dw go."
    : `leave the HUD to that session, and answer in this chat.${thenHere}`
  return `dw ${command}: the walkthrough belongs to session "${owner}", not to this one: ${what} is not taken.\nFix: ${fix}`
}

/** What a command does to a walkthrough, for a call of a session that does not own it. */
export type Access =
  /** It reads: any session may */
  | 'reads'
  /** It ends the walkthrough, its Debug sessions or its Notes: taken once the owner has let the walkthrough go */
  | 'ends'
  | 'changes'

/**
 * Ends the call, with 2, when another session owns the walkthrough and the command is not for it (issue 185).
 *
 * A call outside Claude Code (Terminal, scripts/dw-bench) is no session that lost the walkthrough: it is taken, except
 * for a step it would arm on the owner's Dialog. Nothing is refused while nobody owns a walkthrough. Called by the
 * dispatcher before anything else runs, for every command that does not start a walkthrough.
 *
 * @param armsStep - The command is a Dialog with `--then`: a prepared step runs for the owner alone.
 */
export function refuseAnotherSession(dw: Dw, command: string, access: Access, armsStep = false): void {
  const owner = ownerOfAnother(dw)
  if (owner === undefined) return
  if (armsStep) {
    const { letGo } = ownerProcess(dw)
    throw new Exit(2, anotherSessionRefused('wait-user', '--then', owner, { letGo }))
  }
  if (dw.session === '' || access === 'reads') return
  const process = ownerProcess(dw)
  if (process.letGo && access === 'ends') return
  // Only a call that ends goes through once the owner's Claude Code has quit
  const shown = access === 'ends' ? process : { letGo: process.letGo }
  throw new Exit(2, anotherSessionRefused(command, 'this command', owner, shown))
}

/**
 * Keeps the pid of the owning session's Claude Code in owner.pid.
 *
 * The HUD follows that process and quits 10 minutes after it is gone. Claude Code can restart under the same session
 * with a new pid. Written under bridge.lock and only while the owner is still this session: a dw go of another session
 * keeps its own pid (issue 185). A held lock leaves it to the next call. Called by the dispatcher for every command but
 * the ones that start a walkthrough.
 */
export async function noteOwner(dw: Dw): Promise<void> {
  const owner = path.join(dw.paths.bridge, 'owner')
  const isMine = (): boolean => isFile(owner) && ownerOfAnother(dw) === undefined
  if (dw.session === '' || !isMine()) return
  const file = path.join(dw.paths.home, 'owner.pid')
  const pid = dw.env['CLAUDE_PID'] || (await ownerPid(dw))
  // Never the pid of a Claude Code that has ended: a wait can outlive its own
  if (pid === '' || pid === firstLine(file) || !isAlive(pid)) return
  const lock = await holdLock(dw, path.join(dw.paths.bridge, 'bridge.lock'), {
    wait: 0,
    fixed: true,
    quiet: true,
  })
  if (!lock) return
  if (isMine()) writes(file, dw.err, () => writeFileSync(file, pid))
  lock.release()
}

/**
 * The process of the agent's CLI that this call belongs to: an ancestor named like one, else the ancestor that a login
 * shell started; '' when there is neither.
 *
 * Called by dw go, and by `noteOwner` when Claude Code gave no `CLAUDE_PID`.
 */
export async function ownerPid(dw: Dw): Promise<string> {
  let pid = String(process.ppid)
  let fallback = ''
  while (Number(pid) > 1) {
    const command = await processField(dw, 'comm', pid)
    const parent = await processField(dw, 'ppid', pid)
    if (['claude', 'codex', 'opencode', 'cursor-agent'].includes(path.basename(command))) return pid
    // A name that begins with "-" is a login shell: its direct child is what the user started
    if (fallback === '' && parent !== '' && (await processField(dw, 'comm', parent)).startsWith('-'))
      fallback = pid
    pid = parent
  }
  return fallback
}

/** One field of `ps` for a process, '' when it is gone. */
export async function processField(
  dw: Dw,
  field: 'comm' | 'ppid' | 'tty' | 'command',
  pid: string,
): Promise<string> {
  const { stdout } = await dw.run('ps', ['-o', `${field}=`, '-p', pid], { stderr: 'ignore' })
  return stdout.trim()
}
