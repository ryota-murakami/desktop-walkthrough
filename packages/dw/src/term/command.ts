import { mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'

import type { Dw } from '../dw.ts'
import { contained, die } from '../exit.ts'
import { markAction } from '../narration/status.ts'
import { isFile, isFolder, readBody, remove, touch, works } from '../os/files.ts'
import { journal } from '../record/store.ts'
import { processField } from '../session/owner.ts'
import { withInput } from '../session/inputLock.ts'
import { ACT_FORM, closeNeedsWalkthrough, type DemonstrationNeed } from '../session/demonstration.ts'
import { gate, yieldToUser } from '../session/gate.ts'
import { stopGate } from '../session/stop.ts'
import { fitWindow } from '../windows/place.ts'
import {
  isBusy,
  isOpen,
  linesOf,
  requireOpen,
  requireRecord,
  send,
  tell,
  terminalNamed,
  type Terminal,
} from './terminal.ts'

/** The shells a terminal can have. */
const SHELL = /(?:^|[-/])(?:fish|zsh|bash|sh)$/

/**
 * `dw term open|run|check|text|close [-n NAME] …`: a window of the Terminal for the walkthrough, whose commands never hold
 * the session up.
 */
export async function term(dw: Dw, args: string[]): Promise<number> {
  const { sub, name, rest } = termArguments(args)
  const terminal = terminalNamed(dw, name)
  switch (sub) {
    case 'open':
      return open(dw, terminal, rest[0] || dw.env['PWD'] || process.cwd())
    case 'run':
      return runLine(dw, terminal, rest.join(' '))
    case 'check':
      return check(dw, terminal, rest)
    case 'close':
      return close(dw, terminal, 'asked')
    case 'text': {
      await requireOpen(dw, terminal)
      const lines = await linesOf(dw, terminal)
      dw.out(lastLines(lines, count(rest[0], 20)))
      return 0
    }
    default:
      return die('usage: dw term open|run|check|text|close [-n NAME] ...')
  }
}

function termArguments([sub = '', ...rest]: readonly string[]): {
  sub: string
  name: string
  rest: string[]
} {
  if (rest[0] !== '-n') return { sub, name: 'main', rest }
  return { sub, name: rest[1] || die('-n needs a name'), rest: rest.slice(2) }
}

const count = (text: string | undefined, standard: number): number => {
  if (!text) return standard
  return /^[0-9]+$/.test(text)
    ? Number(text)
    : die('usage: dw term check [-n NAME] [SECONDS] [LINES] | dw term text [-n NAME] [LINES]')
}

const lastLines = (lines: readonly string[], most: number): string =>
  (most === 0 ? [] : lines.slice(-most)).map((line) => `${line}\n`).join('')

/**
 * Opens a window, has its shell write the exit status of every command into a file, and goes to the folder.
 *
 * The status is read from the shell itself, instead of being guessed from a prompt's theme.
 */
async function open(dw: Dw, { name, folder }: Terminal, start: string): Promise<number> {
  await gate(dw)
  mkdirSync(folder, { recursive: true })
  yieldToUser(dw)
  const script = 'tell application "Terminal" to do script ""'
  const opened = await withInput(dw, () => dw.run('osascript', ['-e', script], { stderr: 'pipe' }))
  const said = `${opened.stdout}${opened.stderr}`.trimEnd()
  if (opened.status !== 0) die(`cannot drive Terminal.app (grant Automation permission): ${said}`)
  const [, window] = /window id ([0-9]+)/.exec(said) ?? []
  if (window === undefined) die(`unexpected answer from Terminal: ${said}`)
  writeFileSync(path.join(folder, 'window'), `${window}\n`)
  // Its shell takes a moment to start
  await dw.sleep(1200)
  yieldToUser(dw)
  const tty = (await tell(dw, `return tty of (first tab of window id ${window})`)) ?? ''
  const pid = await shellOn(dw, tty.replace(/^\/dev\//, ''))
  if (pid === undefined) die(`no shell found on ${tty}`)
  writeFileSync(path.join(folder, 'shell_pid'), `${pid}\n`)
  const shell = path.basename((await processField(dw, 'comm', pid)).replace(/^-/, ''))
  const hook = statusHook(shell, path.join(folder, 'status'))
  yieldToUser(dw)
  const line = [`cd ${quoted(start)}`, ...(hook === '' ? [] : [hook]), 'clear'].join('; ')
  await send(dw, { name, folder, window }, line)
  await dw.sleep(800)
  // Placing it can give way to the user, or fail: dw term check can use the open window in either case
  await fitWindow(dw, `w-${window}`)
  const installed = hook === '' ? '' : ' (exit-status hook installed)'
  dw.out(`terminal[${name}]: w-${window} ${tty} shell=${shell} pid=${pid}${installed}\n`)
  if (hook === '') {
    dw.out(`note: unknown shell '${shell}': term check can report finished/running but not the exit status\n`)
  }
  return 0
}

/** The first shell that runs on a tty. */
async function shellOn(dw: Dw, tty: string): Promise<string | undefined> {
  const { stdout } = await dw.run('ps', ['-t', tty, '-o', 'pid=,comm='])
  for (const line of stdout.split('\n')) {
    const [pid, command = ''] = line.trim().split(/\s+/)
    if (pid && SHELL.test(command)) return pid
  }
  return undefined
}

/** The line that has a shell write each command's exit status into a file; '' for a shell `dw` does not know. */
function statusHook(shell: string, file: string): string {
  const hooks: Record<string, string> = {
    fish: `function __dw_status --on-event fish_postexec; echo $status > ${file}; end`,
    zsh: `__dw_status() { echo $? > ${file} }; precmd_functions=(__dw_status $precmd_functions)`,
    bash: `PROMPT_COMMAND='echo $? > ${file};'"\${PROMPT_COMMAND:-}"`,
  }
  return hooks[shell] ?? ''
}

/** A path as one word of fish, zsh and bash. */
const quoted = (text: string): string =>
  text.replace(/[^\p{L}\p{M}\p{N}_./:=@%+~-]/gu, '\\$&').replace(/^~/, '\\~')

/** Starts a command and gives back at once. */
async function runLine(dw: Dw, terminal: Terminal, line: string): Promise<number> {
  if (line === '') die('usage: dw term run [-n NAME] "<command>"')
  await gate(dw)
  await requireOpen(dw, terminal)
  if (await isBusy(dw, terminal))
    die(`terminal '${terminal.name}' is busy with a running command: dw term check`)
  await fitWindow(dw, `w-${terminal.window}`)
  // Right before it is sent: a user who typed or stopped gets no command, and no line in the journal
  yieldToUser(dw)
  markAction(dw)
  remove(path.join(terminal.folder, 'status'), path.join(terminal.folder, 'journaled'))
  writeFileSync(path.join(terminal.folder, 'last_cmd'), line)
  if (!(await send(dw, terminal, line))) die(`could not reach Terminal window ${terminal.window}`)
  journal(dw, `\`$ ${line}\``)
  dw.out(`started: ${line}\n`)
  return 0
}

/**
 * Says how the last command stands: OK (0), FAILED (1), RUNNING (2), or finished without a status (3).
 *
 * It looks for the seconds it was given alone, twice a second: a long command is checked again later.
 */
async function check(dw: Dw, terminal: Terminal, [wait, most]: readonly string[]): Promise<number> {
  const looks = count(wait, 8) * 2
  const tail = count(most, 12)
  await requireOpen(dw, terminal)
  const line = readBody(path.join(terminal.folder, 'last_cmd'))
  const file = path.join(terminal.folder, 'status')
  for (let look = 0; look < looks; look++) {
    if (!(await isBusy(dw, terminal)) && isFile(file)) break
    await dw.sleep(500)
  }
  const found = outputOf(line, await linesOf(dw, terminal))
  // An empty line stands for a terminal that shows nothing
  const lines = found.length === 0 ? [''] : found
  if (await isBusy(dw, terminal)) {
    dw.out(`${lastLines(lines, 5)}⏳ RUNNING: ${line}\n`)
    return 2
  }
  dw.out(lastLines(lines, tail))
  if (!isFile(file)) {
    dw.out('❓ finished, but no exit status was recorded: read the output above\n')
    return 3
  }
  const status = readBody(file).replace(/[^0-9]/g, '')
  const journaled = path.join(terminal.folder, 'journaled')
  // Once, however often the command is checked
  if (!isFile(journaled)) {
    touch(journaled)
    journal(dw, status === '0' ? '  → OK (exit 0)' : `  → FAILED (exit ${status})`)
  }
  if (status === '0') {
    dw.out(`✅ OK (exit 0): ${line}\n`)
    return 0
  }
  dw.out(`❌ FAILED (exit ${status}): ${line}\n`)
  return 1
}

/** The lines from the last one that shows the command; all of them when no command was sent. */
function outputOf(command: string, lines: readonly string[]): string[] {
  if (command === '') return [...lines]
  // Of a command over several lines, the prompt shows the first one
  const [first] = command.split('\n').filter((line) => line.trim() !== '')
  const at = lines.findLastIndex((line) => line.includes(first ?? command))
  return at === -1 ? [] : lines.slice(at)
}

/**
 * Closes the terminal's window and forgets it. One that the user has closed already is only forgotten: its record would
 * answer every later dw clear with "no longer exists".
 *
 * @param why - `clearing` for dw clear, which closes nothing without a demonstration.
 */
async function close(dw: Dw, terminal: Terminal, why: 'asked' | 'clearing'): Promise<number> {
  const { name, folder, window } = terminal
  const inDemonstration = dw.call.demonstration !== ''
  if (why === 'asked' || inDemonstration) await gate(dw)
  requireRecord(terminal)
  const forget = (): void => rmSync(folder, { recursive: true, force: true })
  if (!(await isOpen(dw, terminal))) {
    forget()
    dw.out(`terminal '${name}' was already closed: its record is removed\n`)
    return 0
  }
  if (await isBusy(dw, terminal)) die(`terminal '${name}' is still running a command`)
  if (why === 'clearing' && !inDemonstration) {
    // The walkthrough has ended already, or a busy command has finished since the look before this call
    dw.out(`terminal '${name}' stays open. You can close it in Terminal.\n`)
    return 0
  }
  // The window may have come back since the look that found only a record
  if (!inDemonstration) die(`outside a demonstration. First run ${ACT_FORM}`)
  yieldToUser(dw)
  await withInput(dw, () => tell(dw, `close window id ${window}`))
  forget()
  dw.out(`closed terminal '${name}'\n`)
  return 0
}

/**
 * What `dw term` does with the demonstration: a check hands the Mac back, a text is only read.
 *
 * A window that the user has closed is forgotten without a demonstration (issue 93). Called by the dispatcher.
 */
export async function termDemonstration(dw: Dw, args: string[]): Promise<DemonstrationNeed> {
  const [sub] = args
  if (sub === 'open' || sub === 'run') return 'acts'
  if (sub === 'check') return 'ends'
  if (sub !== 'close') return 'none'
  stopGate(dw)
  const terminal = terminalNamed(dw, termArguments(args).name)
  return terminal.window !== '' && !(await isOpen(dw, terminal)) ? 'none' : 'acts'
}

/** The walkthrough's terminals, by their names. */
function terminals(dw: Dw): Terminal[] {
  const folder = path.join(dw.paths.home, 'term')
  let names: string[] = []
  works(() => (names = readdirSync(folder).toSorted()))
  return names
    .filter((name) => !name.startsWith('.') && isFolder(path.join(folder, name)))
    .map((name) => terminalNamed(dw, name))
}

/**
 * Whether dw clear has a window to close, which only a demonstration may do: one that is open, with no command running.
 *
 * Not once no HUD is there to show it: the window then stays open for the user. Called by the dispatcher's look at dw
 * clear, for `closesTerminal`.
 */
export async function terminalNeedsDemonstration(dw: Dw): Promise<boolean> {
  if (closeNeedsWalkthrough(dw)) return false
  for (const terminal of terminals(dw))
    if ((await isOpen(dw, terminal)) && !(await isBusy(dw, terminal))) return true
  return false
}

/**
 * Closes the walkthrough's idle terminals, for dw clear. Gives 0, or the status of Stop (130) and of typing or a message
 * (75), which end the whole command: the HUD then stays. A terminal that is busy stays open and holds nothing up.
 *
 * Called without bridge.lock, before the HUD is asked to quit.
 */
export async function clearTerminals(dw: Dw): Promise<number> {
  for (const terminal of terminals(dw)) {
    let said = ''
    const note = (text: string): void => void (said += text)
    const status = await contained(() => close({ ...dw, out: note, err: note }, terminal, 'clearing'), note)
    dw.out(said.replace(/^(?=.)/gm, '  '))
    if (status === 75 || status === 130) return status
  }
  return 0
}
