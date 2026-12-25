import { rmSync } from 'node:fs'

import { expect, test } from 'vitest'

import { makeScratch, type Scratch } from '../testing/scratch.ts'
import { approveOnHud, debuggerProgram, hudBeside, readyToStart } from '../testing/walkthrough.ts'
import { terminalWindow, user } from '../windows/standIns.ts'

/** A walkthrough that no HUD shows any more. */
function withoutHud(): Scratch {
  const scratch = makeScratch()
  readyToStart(scratch)
  scratch.own()
  return scratch
}

/** A walkthrough whose HUD, a process of its own, shows a demonstration that the user said yes to. */
async function inDemonstration(): Promise<Scratch> {
  const scratch = makeScratch()
  await hudBeside(scratch)
  // The turn of the agent goes with the file
  rmSync(scratch.at('bridge/state.json'))
  approveOnHud(scratch)
  return scratch
}

const isKept = (scratch: Scratch): boolean => scratch.read('term/main/window') !== undefined
const isOwned = (scratch: Scratch): boolean => scratch.read('bridge/owner') !== undefined
const wasClosed = (scratch: Scratch): boolean =>
  scratch.calls('osascript').some((call) => call.join(' ').includes('close window'))
/** Whether the terminal is on record, a walkthrough runs, and a window was closed. */
const left = (scratch: Scratch): boolean[] => [isKept(scratch), isOwned(scratch), wasClosed(scratch)]

const STAYS_OPEN = "  terminal 'main' stays open. You can close it in Terminal.\n"

// A terminal outlives dw end; a new demonstration needs a new walkthrough
test('dw end leaves terminals open and explains how to close them after the HUD exits', async () => {
  // Arrange
  const scratch = withoutHud()
  terminalWindow(scratch)
  // Act
  const { status, output } = await scratch.dw('end')
  // Assert
  expect([status, output]).toEqual([
    0,
    "ended: HUD closed, agent-desktop session ended. Windows from 'dw term open' stay open. You can close them in Terminal.\n",
  ])
  expect(left(scratch)).toEqual([true, false, false])
})

// Value: protects=after dw end no HUD can ask for approval: the window stays, and the owner reads how to close it
//   fails_when=the agent is sent to a dw act that cannot come
test('dw clear after dw end keeps an idle terminal open and offers a usable next step', async () => {
  // Arrange
  const scratch = withoutHud()
  rmSync(scratch.at('bridge/owner'))
  terminalWindow(scratch)
  // Act
  const { status, output } = await scratch.dw('clear')
  // Assert
  expect(status).toBe(0)
  expect(output).toContain(STAYS_OPEN)
  expect(output).not.toContain('dw act')
  expect([isKept(scratch), wasClosed(scratch)]).toEqual([true, false])
})

// Value: protects=dw clear on a stopped walkthrough whose last Terminal window is gone
//   fails_when=forgetting its record waits for an approval
test('dw clear forgets an already closed terminal and ends even on Stop', async () => {
  // Arrange
  const scratch = withoutHud()
  terminalWindow(scratch, { isOpen: 'false' })
  scratch.write('bridge/stop', 'on\n')
  // Act
  const { status } = await scratch.dw('clear')
  // Assert
  expect(status).toBe(0)
  expect(left(scratch)).toEqual([false, false, false])
})

test('dw clear keeps the terminal and its record when it cannot lock the Bridge', async () => {
  // Arrange
  const scratch = await inDemonstration()
  terminalWindow(scratch)
  scratch.hold('bridge/bridge.lock')
  // Act
  const { status } = await scratch.start(['clear'], { env: { DW_LOCK_WAIT: '0' } }).done
  // Assert
  expect(status).toBe(1)
  expect(left(scratch)).toEqual([true, true, false])
})

// Value: protects=a slow Terminal leaves the Bridge free, and a walkthrough that started meanwhile runs on
//   fails_when=dw clear holds the lock while it asks Terminal, or ends whatever walkthrough runs then
//   seam=Terminal's second answer, during which another start writes its generation
test('dw clear leaves the Bridge free during Terminal cleanup and keeps a new walkthrough running', async () => {
  // Arrange
  const scratch = withoutHud()
  const lock =
    'perl -MFcntl=:flock -e \'open(my $f, ">>", $ARGV[0]) or exit 1; print flock($f, LOCK_EX | LOCK_NB) ? "free" : "held"\''
  terminalWindow(scratch, {
    isOpen: `if [ -e "$DW_HOME/asked" ]; then ${lock} "$DW_HOME/bridge/bridge.lock" > "$DW_HOME/lock"; echo replacement > "$DW_HOME/bridge/watch.gen"; fi; touch "$DW_HOME/asked"; false`,
  })
  // Act
  const { status, output } = await scratch.dw('clear')
  // Assert
  expect(status).toBe(75)
  expect(output).toContain('the walkthrough changed while closing Terminal windows')
  expect([scratch.read('lock'), scratch.read('bridge/watch.gen')]).toEqual(['free', 'replacement\n'])
  expect(isOwned(scratch)).toBe(true)
})

test('dw clear leaves a newly idle terminal open without a demonstration', async () => {
  // Arrange: the command ends between the look before the clear and the close
  const scratch = withoutHud()
  terminalWindow(scratch)
  scratch.program('pgrep', '[ "$1" != -P ] || { [ ! -e "$DW_HOME/looked" ] && touch "$DW_HOME/looked"; }')
  // Act
  const { status, output } = await scratch.dw('clear')
  // Assert
  expect(status).toBe(0)
  expect(output).toContain(STAYS_OPEN)
  expect(output).not.toMatch(/dw term close|nothing of the walkthrough/)
  expect(left(scratch)).toEqual([true, false, false])
})

test('dw clear closes an idle terminal during a demonstration and ends the walkthrough', async () => {
  // Arrange
  const scratch = await inDemonstration()
  terminalWindow(scratch)
  // Act
  const { status, output } = await scratch.dw('clear')
  // Assert
  expect(status).toBe(0)
  expect(output).toContain("  closed terminal 'main'\n")
  expect(left(scratch)).toEqual([false, false, true])
})

test('dw clear requires approval before closing an idle terminal in a walkthrough', async () => {
  // Arrange
  const scratch = withoutHud()
  terminalWindow(scratch)
  // Act
  const { status, output } = await scratch.dw('clear')
  // Assert
  expect(status).toBe(1)
  expect(output).toContain('First run dw act "')
  expect(left(scratch)).toEqual([true, true, false])
})

test('dw clear after quitting the HUD ends the walkthrough and leaves an idle terminal open', async () => {
  // Arrange
  const scratch = withoutHud()
  scratch.write('hud-closed-by-user', '')
  terminalWindow(scratch)
  // Act
  const { status, output } = await scratch.dw('clear')
  // Assert
  expect(status).toBe(0)
  expect(output).toContain(STAYS_OPEN)
  expect(output).not.toContain('dw act')
  expect(left(scratch)).toEqual([true, false, false])
})

// The busy terminal is the only one, so nothing needs the Mac
test('dw clear reports a running command without asking for a demonstration', async () => {
  // Arrange
  const scratch = withoutHud()
  terminalWindow(scratch, { busy: true })
  // Act
  const { status, output } = await scratch.dw('clear')
  // Assert
  expect(status).toBe(0)
  expect(output).toContain("terminal 'main' is still running a command")
  expect(output).not.toMatch(/dw term close|nothing of the walkthrough/)
})

// Value: protects=issues 91 and 93: Stop and typing during dw clear end it, and the walkthrough stays
//   fails_when=the status of the close is lost behind its indented lines
//   seam=the user acts while Terminal looks for the window, after the first gate; no_claim=a key pressed on a real Mac
test.each([
  ['stop', 130, user.stops],
  ['typing', 75, user.types],
])(
  'dw clear leaves the walkthrough and its terminal open on %s (exit %i)',
  async (_interruption, wanted, doing) => {
    // Arrange
    const scratch = await inDemonstration()
    terminalWindow(scratch, {
      isOpen: `if [ -e "$DW_HOME/asked" ]; then ${doing}; fi; touch "$DW_HOME/asked"`,
    })
    // Act
    const { status } = await scratch.dw('clear')
    // Assert
    expect(status).toBe(wanted)
    expect(left(scratch)).toEqual([true, true, false])
  },
)

// Value: protects=issue 93: the user takes the Mac back during the last close
//   fails_when=dw clear or dw end takes the HUD down although the user acted during its last call
//   seam=Terminal and the debugger, in whose last answer the user acts
test.each([
  ['clear', 'stop', 130, user.stops],
  ['clear', 'typing', 75, user.types],
  ['clear', 'message', 75, user.sends],
  ['end', 'stop', 130, user.stops],
  ['end', 'typing', 75, user.types],
  ['end', 'message', 75, user.sends],
])(
  'dw %s keeps the HUD and releases the Bridge when %s arrives during the last close',
  async (shutdown, _interruption, wanted, doing) => {
    // Arrange
    const scratch = await inDemonstration()
    if (shutdown === 'clear') {
      terminalWindow(scratch)
      scratch.program(
        'osascript',
        `case "$*" in *"return id"*) echo 42 ;; *"close window"*) touch "$DW_HOME/closed"; ${doing} ;; esac`,
      )
    } else {
      scratch.write('debug/browser.json', '{}')
      debuggerProgram(scratch, `[ "$1" != end ] || { touch "$DW_HOME/closed"; ${doing}; }`)
    }
    // Act
    const { status } = await scratch.dw(shutdown)
    // Assert
    expect(status).toBe(wanted)
    expect([scratch.read('closed'), scratch.read('quit')]).toEqual(['', undefined])
    expect([isOwned(scratch), scratch.read('hud.pid') !== undefined]).toEqual([true, true])
    expect(scratch.isHeld('bridge/bridge.lock')).toBe(false)
  },
)
