import { mkdirSync, readdirSync, readFileSync, symlinkSync } from 'node:fs'
import path from 'node:path'

import { expect, test } from 'vitest'

import type { Scratch } from '../testing/scratch.ts'
import {
  demonstration,
  sentTo,
  terminalPrograms,
  terminalWindow,
  user,
  walkthrough,
} from '../windows/standIns.ts'

/** Terminal, which opens window 99 on /dev/ttys042, and a login shell there. DOING runs as it opens the window. */
function newTerminal(scratch: Scratch, shell: string, doing = ':'): void {
  terminalPrograms(scratch)
  scratch.program(
    'osascript',
    `case "$*" in
  "- "*) cat > /dev/null ;;
  *'do script ""'*) ${doing}; echo "tab 1 of window id 99" ;;
  *"return tty"*) echo /dev/ttys042 ;;
esac`,
  )
  scratch.program(
    'ps',
    `case "$*" in
  "-t ttys042 -o pid=,comm=") echo "4240 login"; echo "4242 -${shell}" ;;
  "-o comm= -p 4242") echo "-${shell}" ;;
esac`,
  )
}

// Value: protects=Stop holds for dw term close whatever an environment of an earlier version says
//   fails_when=the variable that dw clear once set lets the close through
test('dw term close honors Stop even with the former dw clear bypass set', async () => {
  // Arrange
  const { scratch } = demonstration()
  terminalWindow(scratch)
  scratch.write('bridge/stop', 'on\n')
  // Act
  const alone = await scratch.dw('term', 'close')
  const clearing = await scratch.start(['term', 'close'], { env: { DW_CLEAR_CLOSING: '1' } }).done
  // Assert
  expect([alone.status, clearing.status]).toEqual([130, 130])
  expect(scratch.calls('osascript').filter((call) => call.join(' ').includes('close window'))).toEqual([])
})

test('dw term open yields after opening before sending its shell hook (exit 75)', async () => {
  // Arrange: the user begins to type as the window opens
  const { scratch } = demonstration()
  newTerminal(scratch, 'zsh', user.types)
  // Act
  const { status } = await scratch.dw('term', 'open', '/tmp')
  // Assert
  expect([status, sentTo(scratch)]).toEqual([75, []])
})

test('dw term run yields before sending the command and leaves no journal entry (exit 75)', async () => {
  // Arrange: the user begins to type as dw looks whether the shell is busy
  const { scratch } = demonstration()
  scratch.record()
  terminalWindow(scratch)
  scratch.program('pgrep', `[ "$1" != -P ] || { ${user.types}; exit 1; }`)
  // Act
  const { status } = await scratch.dw('term', 'run', 'echo hi')
  // Assert
  expect([status, sentTo(scratch)]).toEqual([75, []])
  expect(scratch.journal()).not.toContain('echo hi')
})

// Value: protects=what the user types into the terminal never merges with a command of the agent's, and no command goes into
//   another program: it is sent by the window's id, with Control-U in front, which clears the prompt line
//   fails_when=the Control-U or the window's id goes, or a command is sent while another one runs
//   no_claim=what Terminal does with the script
test('dw term run sends the command to its window by id after Control-U, and refuses while a command runs', async () => {
  // Arrange
  const [free, busy] = [demonstration().scratch, demonstration().scratch]
  terminalWindow(free)
  terminalWindow(busy, { busy: true })
  // Act
  const sent = await free.dw('term', 'run', 'php artisan migrate')
  const refused = await busy.dw('term', 'run', 'php artisan migrate')
  // Assert
  expect([sent.status, sent.output]).toEqual([0, 'started: php artisan migrate\n'])
  expect(sentTo(free)).toEqual([['42', 'php artisan migrate']])
  expect(free.read('sent-script')).toContain(
    'tell application "Terminal" to do script ((ASCII character 21) & (item 2 of argv)) in window id ((item 1 of argv) as integer)',
  )
  expect([refused.status, refused.output]).toEqual([
    1,
    "dw: terminal 'main' is busy with a running command: dw term check\n",
  ])
  expect(sentTo(busy)).toEqual([])
})

// A window that could not be placed is still open: its busy check and its exit-status hook stay usable
test('dw term open can check the shell even after placement yields to typing', async () => {
  // Arrange: the user begins to type as dw looks at the window's frame, which a measured layout asks for
  const { scratch } = demonstration()
  newTerminal(scratch, 'zsh')
  scratch.write(
    'layout.json',
    JSON.stringify({ pid: process.pid, primary: true, screen: [0, 0, 1728, 1117], top: 60, bottom: 1027 }),
  )
  scratch.program('agent-desktop', `${user.types}; exit 1`)
  // Act
  const { status } = await scratch.dw('term', 'open', '/tmp')
  // Assert
  expect(status).toBe(75)
  expect(scratch.read('term/main/shell_pid')).toBe('4242\n')
  expect(sentTo(scratch)[0]![1]).toContain('precmd_functions')
})

// Value: protects=a failed build is seen at once, and not after a wait for a word of success that never comes: the shell
//   writes each command's exit status into a file, which dw term check reads
//   fails_when=the hook of a shell is gone, or dw term check guesses the result from the text or waits on
//   no_claim=that each shell runs its hook
test('dw term open hooks the exit status of fish, zsh and bash into a file, and dw term check answers FAILED from it at once (exit 1)', async () => {
  // Arrange
  const shells = ['fish', 'zsh', 'bash'].map((shell) => {
    const { scratch } = demonstration()
    newTerminal(scratch, shell)
    return scratch
  })
  const { scratch: failed } = walkthrough()
  terminalWindow(failed)
  failed.write('term/main/last_cmd', 'make build')
  failed.write('term/main/status', '2\n')
  failed.write('terminal-text', 'Last login\n\n$ make build\n(output)\n')
  // Act
  const opened = await Promise.all(shells.map((scratch) => scratch.dw('term', 'open', '/tmp')))
  const checked = await failed.dw('term', 'check')
  // Assert
  expect(opened.map(({ status, output }) => [status, output])).toEqual(
    ['fish', 'zsh', 'bash'].map((shell) => [
      0,
      `terminal[main]: w-99 /dev/ttys042 shell=${shell} pid=4242 (exit-status hook installed)\n`,
    ]),
  )
  const [fish, zsh, bash] = shells.map((scratch) => scratch.at('term/main/status'))
  expect(shells.map((scratch) => sentTo(scratch))).toEqual([
    [['99', `cd /tmp; function __dw_status --on-event fish_postexec; echo $status > ${fish}; end; clear`]],
    [
      [
        '99',
        `cd /tmp; __dw_status() { echo $? > ${zsh} }; precmd_functions=(__dw_status $precmd_functions); clear`,
      ],
    ],
    [['99', `cd /tmp; PROMPT_COMMAND='echo $? > ${bash};'"\${PROMPT_COMMAND:-}"; clear`]],
  ])
  expect([checked.status, checked.output]).toEqual([
    1,
    '$ make build\n(output)\n❌ FAILED (exit 2): make build\n',
  ])
})

// Value: protects=the session never waits for a command: dw term run gives back once it is sent, and dw term check looks for
//   the seconds it was given alone, twice a second
//   fails_when=dw term run waits for the command, or dw term check waits until it ends
//   no_claim=how long a tool call may take
test('dw term run returns once the command is sent, and dw term check looks for its seconds only, then answers RUNNING (exit 2)', async () => {
  // Arrange
  const { scratch } = demonstration()
  terminalWindow(scratch)
  scratch.write('terminal-text', '$ pnpm build\n(output)\n')
  const looks = (): number => scratch.calls('pgrep').filter(([flag]) => flag === '-P').length
  // Act
  const ran = await scratch.dw('term', 'run', 'pnpm build')
  const looksOfRun = looks()
  terminalPrograms(scratch, { busy: true })
  const checked = await scratch.dw('term', 'check', '1')
  // Assert
  expect([ran.status, ran.output, looksOfRun]).toEqual([0, 'started: pnpm build\n', 1])
  expect([checked.status, checked.output]).toEqual([2, '$ pnpm build\n(output)\n⏳ RUNNING: pnpm build\n'])
  // Two looks in its second, and one after it
  expect(looks() - looksOfRun).toBe(3)
})

const ALREADY_CLOSED = (name: string): string =>
  `terminal '${name}' was already closed: its record is removed\n`

// Value: protects=a terminal that the user closed is forgotten, and Terminal is not started to ask
//   fails_when=the record stays (each later dw clear answered that it no longer exists), Terminal is asked while it does not
//   run, or a close is sent to a window that is gone; no_claim=what Terminal answers for such a window
test('dw term close forgets a terminal whose window is gone, without starting Terminal or sending it a close', async () => {
  // Arrange: Terminal does not run; Terminal runs without the window
  const [notRunning, running] = [demonstration().scratch, demonstration().scratch]
  terminalWindow(notRunning)
  notRunning.program('pgrep', 'exit 1')
  terminalWindow(running, { isOpen: 'false' })
  // Act
  const results = await Promise.all([notRunning, running].map((scratch) => scratch.dw('term', 'close')))
  // Assert
  expect(results.map(({ status, output }) => [status, output])).toEqual([
    [0, ALREADY_CLOSED('main')],
    [0, ALREADY_CLOSED('main')],
  ])
  const asked = new Set(running.calls('osascript').map((args) => args.join(' ')))
  expect(notRunning.calls('osascript')).toEqual([])
  expect([...asked]).toEqual(['-e tell application "Terminal" to return id of window id 42'])
  expect([notRunning, running].map((scratch) => scratch.read('term/main/window'))).toEqual([
    undefined,
    undefined,
  ])
})

test('dw term close -n forgets the closed window without asking for a demonstration', async () => {
  // Arrange
  const { scratch } = walkthrough()
  terminalWindow(scratch, { name: 'example', isOpen: 'false' })
  // Act
  const { status, output } = await scratch.dw('term', 'close', '-n', 'example')
  // Assert
  expect([status, output]).toEqual([0, ALREADY_CLOSED('example')])
  expect(scratch.read('term/example/window')).toBeUndefined()
})

// Value: protects=issue 93: a window is closed only in a demonstration, also one that came back since the first look
//   fails_when=the look that found only a record lets the close through
test.each([
  ['open', 'true'],
  ['reopened', '[ -e "$DW_HOME/probed" ] || { touch "$DW_HOME/probed"; false; }'],
])('dw term close -n requires a demonstration for a window that is %s', async (_state, isOpen) => {
  // Arrange
  const { scratch } = walkthrough()
  terminalWindow(scratch, { name: 'example', isOpen })
  // Act
  const { status, output } = await scratch.dw('term', 'close', '-n', 'example')
  // Assert
  expect(status).toBe(1)
  expect(output).toContain('First run dw act "')
  expect(scratch.read('term/example/window')).toBe('42\n')
  expect(scratch.calls('osascript').filter((call) => call.join(' ').includes('close window'))).toEqual([])
})

const SOURCES = path.resolve(import.meta.dirname, '..')
const flagsOf = (text: string): string[] =>
  [...text.matchAll(/PGREP_BIN,\s*\['(-[A-Za-z]+)'/g)].map(([, flags]) => flags!)

// Value: protects=dw finds a Terminal or an IDE that the agent runs inside: macOS's pgrep leaves out its own ancestors
//   without -a, and dw term run once answered that the terminal no longer exists with its window open
//   fails_when=a look for a program by its exact name comes without -a
//   seam=the sources of dw read as text, and a line that has such a look, so the reader is seen to find one
test('every pgrep -x of scripts/dw carries -a, which finds a Terminal or an IDE the agent runs inside', () => {
  // Arrange
  const wrong = (text: string): string[] =>
    flagsOf(text).filter((flags) => flags.includes('x') && !flags.includes('a'))
  const files = readdirSync(SOURCES, { recursive: true, encoding: 'utf8' }).filter(
    (name) => name.endsWith('.ts') && !name.endsWith('.spec.ts'),
  )
  // Act
  const text = files.map((name) => readFileSync(path.join(SOURCES, name), 'utf8')).join('\n')
  // Assert
  expect(wrong("dw.run(dw.tools.PGREP_BIN, ['-xq', 'Terminal'])")).toEqual(['-xq'])
  expect(flagsOf(text).length).toBeGreaterThan(1)
  expect(wrong(text)).toEqual([])
})

// Value: protects=the Terminal opens in the folder by the name the caller knows it by
//   fails_when=the path of the folder behind a link is typed instead
test('dw term open without a folder opens the folder of the caller by the name it has there, a link too', async () => {
  // Arrange
  const { scratch } = demonstration()
  newTerminal(scratch, 'zsh')
  const real = path.join(scratch.folder, 'real')
  const link = path.join(scratch.folder, 'link')
  mkdirSync(real)
  symlinkSync(real, link)
  // Act
  const { status } = await scratch.start(['term', 'open'], { cwd: link, env: { PWD: link } }).done
  // Assert
  expect(status).toBe(0)
  expect(sentTo(scratch)[0]![1]).toContain(`cd ${link}`)
})
