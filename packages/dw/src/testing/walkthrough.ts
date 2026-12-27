import { spawn } from 'node:child_process'
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'

import { onTestFinished } from 'vitest'

import { hudProgram } from '../hud/program.ts'
import { isAlive } from '../os/process.ts'
import { eventually, SESSION, type Outcome, type Scratch } from './scratch.ts'

/** What a start finds outside `dw`. */
export interface Around {
  /** agent-desktop's answer to list-windows */
  windows?: string
  /** Shell text that the HUD's program runs as it starts (`placeHud`) */
  hud?: string
  /**
   * Whether a Bridge of this session answers: it writes bridge/state.json once the HUD is there. Without one dw go waits
   * 2 s for it and dw start 3 s. A demonstration of a test goes by the turn in that file, so it wants none.
   */
  bridge?: 'answers' | 'none'
}

/**
 * Lets the real dw go, dw start, dw resume and dw end run in a scratch folder, for the session SESSION: stand-ins for every
 * program they start, for the Bridge and for the HUD's program. The one set-up for it.
 *
 * The HUD is a process of its own: dw end quits the HUD and ends a process that does not go, which must not be the test's.
 * A test that has a HUD of `scratch.hud()` stops that one first.
 */
export function readyToStart(scratch: Scratch, around: Around = {}): void {
  scratch.env['CLAUDE_CODE_SESSION_ID'] = SESSION
  scratch.env['CLAUDE_PID'] = String(process.pid)
  // The checks behind dw go ask for an IDE: nobody listens there
  scratch.env['DW_DEBUG_MCP_URL'] = 'http://127.0.0.1:9/mcp'
  scratch.program('python3', 'mkdir -p "$3" && echo "{}" > "$3/sounds.json"')
  scratch.program('claude', 'echo "[]"')
  // Nothing of this Mac's is read
  for (const program of ['osascript', 'defaults']) scratch.program(program, 'exit 1')
  scratch.program(
    'agent-desktop',
    `case "$1 $2" in
  "session start") echo '{"data":{"session_id":"run-1-1-1"}}' ;;
  list-windows*) echo '${around.windows ?? '{"ok":true,"data":[]}'}' ;;
  *) echo '{"ok":true}' ;;
esac`,
  )
  const answer = `echo '{"sessionId":"${SESSION}","rules":true}' > "$1/bridge/state.json"`
  scratch.placeHud(`${around.bridge === 'none' ? '' : answer}\n${around.hud ?? ''}`)
}

/** Ends the HUD that the last start left, for a test that puts one of `scratch.hud()` in its place. */
export async function endHud(scratch: Scratch): Promise<void> {
  const pid = Number(scratch.read('hud.pid') ?? 0)
  if (pid === 0 || pid === process.pid || !isAlive(pid)) return
  process.kill(pid, 'SIGKILL')
  await eventually(() => !isAlive(pid))
}

/**
 * A walkthrough of this session whose HUD is a process of its own, without the time that dw start takes.
 *
 * For tests in which dw ends the HUD. The process ends with the scratch folder.
 */
export async function hudBeside(scratch: Scratch, around: Around = { bridge: 'none' }): Promise<void> {
  readyToStart(scratch, around)
  scratch.own()
  const program = hudProgram(scratch.call().dw)!.file
  spawn(program, [scratch.state], { detached: true, stdio: 'ignore' }).unref()
  await eventually(() => scratch.read('hud.alive') !== undefined)
}

/** Runs `dw go`. When it started a walkthrough, its checks behind it have ended too: nothing writes any more. */
export async function go(
  scratch: Scratch,
  name: string,
  env: Record<string, string | undefined> = {},
): Promise<Outcome> {
  const outcome = await scratch.start(['go', name], { env }).done
  if (outcome.status === 0) {
    await eventually(() => existsSync(scratch.at('go-report')), 30_000)
    // agent-desktop's stand-in is a script, which the next command would say
    rmSync(scratch.at('go-notice'), { force: true })
  }
  return outcome
}

/** Runs a dw that has to end with 0, for the arrangement of a test. */
export async function succeeds(scratch: Scratch, ...args: string[]): Promise<Outcome> {
  const outcome = await scratch.dw(...args)
  if (outcome.status !== 0)
    throw new Error(`dw ${args.join(' ')} ended with ${outcome.status}: ${outcome.output}`)
  return outcome
}

/**
 * Shows every demonstration that is asked for, as a HUD does. For the HUD that `placeHud` puts there, whose program is none.
 * It ends with the test.
 */
export function showDemonstrations(scratch: Scratch): void {
  const shown = scratch.at('bridge/demonstration-shown')
  const show = (): void => {
    try {
      if (!existsSync(scratch.at('bridge/demonstration'))) return
      writeFileSync(`${shown}.part`, readFileSync(scratch.at('bridge/demonstration')))
      renameSync(`${shown}.part`, shown)
    } catch {
      // The demonstration ended in this very moment
    }
  }
  show()
  const timer = setInterval(show, 100)
  onTestFinished(() => clearInterval(timer))
}

/**
 * A demonstration on the HUD that hud.pid names, whose screen is arranged. That HUD's program is no HUD: the test renews its
 * sign, as the HUD does while the demonstration is on.
 *
 * @param turn - The turn of the agent, as bridge/state.json has it; `none` without that file.
 */
export function demonstrateOnHud(scratch: Scratch, turn = 'none'): void {
  const word = (name: string): string => scratch.read(name)?.trim() ?? ''
  const inbox = Buffer.byteLength(scratch.read('bridge/inbox.jsonl') ?? '')
  const request = `${word('hud.pid')}/${word('bridge/watch.gen')}/${turn}/${inbox}/act-1`
  scratch.write('bridge/demonstration', request)
  scratch.write('bridge/demonstration-ready', request)
  showDemonstrations(scratch)
}

/**
 * Puts BODY in the place of packages/debug: the arguments behind dw debug are in "$@". Every other program of Node runs.
 *
 * For tests that look at what dw does around the debugger. No IDE and no Chrome is reached.
 */
export function debuggerProgram(scratch: Scratch, body: string): void {
  scratch.program(
    'node',
    `case "$1" in */debug.mjs) shift ;; *) exec '${process.execPath}' "$@" ;; esac\n${body}`,
  )
}
