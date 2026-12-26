import path from 'node:path'

import type { Dw } from '../dw.ts'
import { die } from '../exit.ts'
import { readBody } from '../os/files.ts'
import { withInput } from '../session/inputLock.ts'

/** A window of the Terminal that belongs to the walkthrough, by the name the agent gave it. */
export interface Terminal {
  name: string
  /** `<state>/term/<name>`: window, shell_pid, last_cmd, status and journaled */
  folder: string
  /** The id Terminal knows the window by; '' when none was opened under the name */
  window: string
}

/** Types into a window by its id: no focus, no clipboard and no input method takes part. */
const SEND = `on run argv
  tell application "Terminal" to do script ((ASCII character 21) & (item 2 of argv)) in window id ((item 1 of argv) as integer)
end run
`

/** The walkthrough's terminal of that name, whether or not its window is there. */
export function terminalNamed(dw: Dw, name: string): Terminal {
  const folder = path.join(dw.paths.home, 'term', name)
  return { name, folder, window: readBody(path.join(folder, 'window')) }
}

/** Whether a command runs in it: its shell then has a child process. */
export async function isBusy(dw: Dw, { folder }: Terminal): Promise<boolean> {
  const shell = readBody(path.join(folder, 'shell_pid'))
  if (shell === '') return false
  const quiet = { stdout: 'ignore', stderr: 'ignore' } as const
  return (await dw.run(dw.tools.PGREP_BIN, ['-P', shell], quiet)).status === 0
}

/**
 * Whether its window is still open. Asked only of a Terminal that runs: the question itself would start the app.
 *
 * `-a`: macOS's pgrep leaves out its own ancestors, and the agent itself runs inside Terminal.
 */
export async function isOpen(dw: Dw, { window }: Terminal): Promise<boolean> {
  const quiet = { stdout: 'ignore', stderr: 'ignore' } as const
  if ((await dw.run(dw.tools.PGREP_BIN, ['-axq', 'Terminal'], quiet)).status !== 0) return false
  return (await tell(dw, `return id of window id ${window}`)) !== undefined
}

/** Ends the command for a terminal that was never opened, or whose window the user has closed. */
export async function requireOpen(dw: Dw, terminal: Terminal): Promise<void> {
  requireRecord(terminal)
  if (await isOpen(dw, terminal)) return
  die(
    `walkthrough terminal '${terminal.name}' (w-${terminal.window}) no longer exists (closed?): run dw term open again`,
  )
}

/** Ends the command for a terminal that was never opened. */
export function requireRecord({ name, window }: Terminal): void {
  if (window === '') die(`no walkthrough terminal '${name}': run dw term open first`)
}

/** The lines on its screen and above it that are not blank. */
export async function linesOf(dw: Dw, { window }: Terminal): Promise<string[]> {
  const text = (await tell(dw, `return history of (first tab of window id ${window})`)) ?? ''
  return text.split('\n').filter((line) => line.trim() !== '')
}

/** Asks Terminal one thing. Undefined when it answers with an error. */
export async function tell(dw: Dw, request: string): Promise<string | undefined> {
  const script = `tell application "Terminal" to ${request}`
  const { status, stdout } = await dw.run('osascript', ['-e', script], { stderr: 'ignore' })
  return status === 0 ? stdout.replace(/\n+$/, '') : undefined
}

/**
 * Types a line and Return into the terminal. False when its window cannot be reached.
 *
 * Control-U goes first: what already stands on the prompt line, which the user may have typed, never merges with it.
 */
export async function send(dw: Dw, { window }: Terminal, line: string): Promise<boolean> {
  const typed = await withInput(dw, () =>
    dw.run('osascript', ['-', window, line], { input: SEND, stdout: 'ignore' }),
  )
  return typed.status === 0
}
