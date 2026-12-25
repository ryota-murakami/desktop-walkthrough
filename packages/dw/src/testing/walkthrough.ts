import { spawn } from 'node:child_process'
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'

import { onTestFinished } from 'vitest'

import { eventually, SESSION, type Outcome, type Scratch } from './scratch.ts'

/**
 * Makes a scratch folder ready for the real dw start, dw go, dw resume and dw end: a Bridge of this session that answers
 * at once, sounds, a HUD's program that runs as a process of its own, and nothing that reaches the screen.
 *
 * Why a process of its own: dw end quits the HUD and ends a process that does not go, which must not be the test's.
 *
 * @param options.windows - agent-desktop's answer to list-windows.
 * @param options.hud - Shell text that the HUD's program runs first (`placeHud`).
 */
export function readyToStart(scratch: Scratch, options: { windows?: string; hud?: string } = {}): void {
  scratch.env['CLAUDE_CODE_SESSION_ID'] = SESSION
  scratch.env['CLAUDE_PID'] = String(process.pid)
  // The checks behind dw go ask for an IDE: nobody listens there
  scratch.env['DW_DEBUG_MCP_URL'] = 'http://127.0.0.1:9/mcp'
  scratch.write('bridge/state.json', `{"sessionId":"${SESSION}","rules":true}`)
  scratch.program('python3', 'mkdir -p "$3" && echo "{}" > "$3/sounds.json"')
  scratch.program('claude', 'echo "[]"')
  // No library is downloaded, and nothing of this Mac's is read
  for (const program of ['curl', 'osascript', 'defaults']) scratch.program(program, 'exit 1')
  scratch.program(
    'agent-desktop',
    `case "$1 $2" in
  "session start") echo '{"data":{"session_id":"s-1"}}' ;;
  list-windows*) echo '${options.windows ?? '{"ok":true,"data":[]}'}' ;;
  *) echo '{"ok":true}' ;;
esac`,
  )
  scratch.placeHud(options.hud)
}

/**
 * A walkthrough of this session whose HUD is a process of its own, without the time that dw start takes.
 *
 * For tests in which dw ends the HUD. The process ends with the scratch folder.
 */
export async function hudBeside(scratch: Scratch): Promise<void> {
  readyToStart(scratch)
  scratch.own()
  spawn(scratch.placeHud(), [scratch.state], { detached: true, stdio: 'ignore' }).unref()
  await eventually(() => scratch.read('hud.alive') !== undefined)
}

/** Runs a dw that has to end with 0, for the arrangement of a test. */
export async function succeeds(scratch: Scratch, ...args: string[]): Promise<Outcome> {
  const outcome = await scratch.dw(...args)
  if (outcome.status !== 0)
    throw new Error(`dw ${args.join(' ')} ended with ${outcome.status}: ${outcome.output}`)
  return outcome
}

/**
 * The user said yes to a demonstration on the HUD that hud.pid names, and its screen is arranged. That HUD's program is no
 * HUD: the test renews its sign, as the HUD does while the demonstration is on.
 *
 * @param turn - The turn of the agent, as bridge/state.json has it; `none` without that file.
 */
export function approveOnHud(scratch: Scratch, turn = 'none'): void {
  const word = (name: string): string => scratch.read(name)?.trim() ?? ''
  const inbox = Buffer.byteLength(scratch.read('bridge/inbox.jsonl') ?? '')
  const request = `${word('hud.pid')}/${word('bridge/watch.gen')}/${turn}/${inbox}/act-1`
  scratch.write('bridge/demonstration', request)
  scratch.write('bridge/demonstration-ready', request)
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
