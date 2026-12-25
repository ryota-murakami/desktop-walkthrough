import path from 'node:path'

import type { StandInHud } from '../testing/hud.ts'
import { makeScratch, type Scratch } from '../testing/scratch.ts'

/** Programs that would reach the screen of whoever runs the tests. A test that needs one gives it an answer of its own. */
const REACH_THE_SCREEN = ['agent-desktop', 'osascript', 'screencapture', 'defaults']

/** A walkthrough of this session with a HUD, and stand-ins that refuse for every program that reaches the screen. */
export function walkthrough(): { scratch: Scratch; hud: StandInHud } {
  const scratch = makeScratch()
  scratch.own()
  for (const program of REACH_THE_SCREEN) scratch.program(program, 'exit 1')
  return { scratch, hud: scratch.hud() }
}

/** The same with a demonstration that the user said yes to: a command may act. */
export function demonstration(): { scratch: Scratch; hud: StandInHud } {
  const begun = walkthrough()
  begun.hud.approve()
  return begun
}

/** What the user does while a program runs, as shell text for its stand-in. */
export const user = {
  types: 'touch "$DW_HOME/typing"',
  stops: 'echo on > "$DW_HOME/bridge/stop"',
  sends: `echo '{"text":"ちょっと待って"}' >> "$DW_HOME/bridge/inbox.jsonl"`,
}

/** One window as agent-desktop lists it. */
export interface ListedWindow {
  id: string
  app_name: string
  pid?: number
  title?: string
  is_focused?: boolean
  visible?: boolean
  bounds: { x?: number; y?: number; width?: number; height: number }
}

/** agent-desktop's answer to list-windows. */
export const list = (...windows: ListedWindow[]): string => JSON.stringify({ ok: true, data: windows })

/** The arguments of the calls of agent-desktop that did something, one text each. */
export const actions = (scratch: Scratch): string[] =>
  scratch
    .calls('agent-desktop')
    .map((args) => args.join(' '))
    .filter((call) => !/^(?:list-windows|list-displays|snapshot)/.test(call))

/**
 * A window of the Terminal that belongs to the walkthrough: its record, and stand-ins for Terminal (osascript), pgrep and
 * ps. What dw sends to its shell is in `sentTo`.
 *
 * @param options.busy - Its shell runs a command.
 * @param options.isOpen - Shell text that ends with 0 while the window is there.
 */
export function terminalWindow(
  scratch: Scratch,
  options: { window?: string; name?: string; busy?: boolean; isOpen?: string } = {},
): void {
  const { window = '42', name = 'main', busy = false, isOpen = 'true' } = options
  scratch.write(`term/${name}/window`, `${window}\n`)
  scratch.write(`term/${name}/shell_pid`, '4242\n')
  terminalPrograms(scratch, { busy, isOpen })
}

/** Terminal and pgrep. scripts/test-tools leaves pgrep where macOS has it, so these tests name the programs themselves. */
export function terminalPrograms(scratch: Scratch, { busy = false, isOpen = 'true' } = {}): void {
  scratch.env['DW_TOOLS'] = scratch.writeAt(
    path.join(scratch.folder, 'tools'),
    ['AGENT_DESKTOP:agent-desktop', 'JQ:jq', 'NODE:node', 'GIT:git', 'PGREP:pgrep', 'PYTHON:python3']
      .map((one) => one.split(':'))
      .map(([tool, program]) => `${tool}_BIN=$(type -P ${program} || true)\n`)
      .join(''),
  )
  scratch.program('pgrep', `case "$1" in -P) ${busy ? 'true' : 'false'} ;; *) true ;; esac`)
  scratch.program(
    'osascript',
    `case "$*" in
  "- "*) cat > "$DW_HOME/sent-script" ;;
  *"return id of window id"*) { ${isOpen}; } && echo "\${2##* }" ;;
  *"return history"*) cat "$DW_HOME/terminal-text" ;;
esac`,
  )
}

/** The lines that dw typed into terminals, with the id of the window. */
export const sentTo = (scratch: Scratch): [string, string][] =>
  scratch
    .calls('osascript')
    .filter(([dash]) => dash === '-')
    .map(([, window, line]) => [window!, line!])
