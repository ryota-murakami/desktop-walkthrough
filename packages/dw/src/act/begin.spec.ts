import { rmSync } from 'node:fs'

import { expect, test } from 'vitest'

import { arm, asking, dialogOf, send } from '../ask/testing.ts'
import { contained } from '../exit.ts'
import { beginDemonstration, demonstrationContext, demonstrationRequest } from '../session/demonstration.ts'
import { runs } from '../testing/runs.ts'
import { eventually, makeScratch, type Outcome, type Running, type Scratch } from '../testing/scratch.ts'
import { readyToStart, showDemonstrations } from '../testing/walkthrough.ts'
import { actions, walkthrough } from '../windows/standIns.ts'
import { act as actCommand } from './command.ts'
import { act, pretendMac } from './standIns.ts'

// These start the whole dw act: how a demonstration begins, and what keeps it from beginning

const AS_IS = ['--as-is', 'nothing to arrange']
const GRID = ['show the grid', ...AS_IS]

const requestOf = (scratch: Scratch): string | undefined => scratch.read('bridge/demonstration')
const rest = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

/** A HUD that crashed: its program is there, and the walkthrough runs. */
function crashed(): Scratch {
  const scratch = makeScratch()
  readyToStart(scratch, { bridge: 'none' })
  scratch.own()
  return scratch
}

// Value: protects=issue 346: a demonstration begins by itself, whatever screen it names, and says on the bar what it shows
//   fails_when=one of the forms opens a Dialog or waits for a press, or the user does not read what comes
//   no_claim=the real HUD (the VM)
test.each([
  ['--left', 'w-1', '--right', 'w-2'],
  ['--left', 'w-1', '--right', 'explainer'],
  ['--full', 'w-1'],
  ['--as-is', 'アプリはまだ開いていない'],
])('dw act %s %s starts with nothing pressed, and its words stand on the bar', async (...screen) => {
  // Arrange
  const { scratch, hud } = pretendMac()
  scratch.write('explain/index.json', '{"current":1,"pages":[{"n":1}]}')
  scratch.record()
  let dialogs = 0
  hud.also(() => {
    if (scratch.read('ask.json') !== undefined) dialogs++
  })
  // Act
  const { status, stdout } = await act(scratch, ['注文を 1 件開きます', ...screen])
  // Assert
  expect([status, dialogs]).toEqual([0, 0])
  expect(stdout).toMatch(/^demonstration started/)
  expect(scratch.read('status.txt')).toBe('注文を 1 件開きます\n')
  expect(scratch.journal()).toContain('▶ 注文を 1 件開きます')
})

// An idle terminal can need a demonstration for its close even after the HUD crashed
test('dw act restores a crashed HUD and starts the demonstration on it', async () => {
  // Arrange
  const scratch = crashed()
  showDemonstrations(scratch)
  // Act
  const { status, output } = await act(scratch, [
    'Close the walkthrough terminal',
    '--as-is',
    'it only closes',
  ])
  // Assert
  expect(status).toBe(0)
  expect(output).toContain('dw: the HUD was not running: relaunched it\n')
  expect(scratch.hudStarts()).toHaveLength(1)
})

test('dw act leaves a HUD closed by the user alone', async () => {
  // Arrange
  const scratch = crashed()
  scratch.write('hud-closed-by-user', '')
  // Act
  const { status, output } = await act(scratch, ['Close the walkthrough terminal', ...AS_IS])
  // Assert
  expect(status).toBe(1)
  expect(output).toContain('Run dw go first')
  expect([scratch.hudStarts(), requestOf(scratch)]).toEqual([[], undefined])
})

// Value: protects=issue 346: the agent reads why nothing starts while the HUD is out of sight, and the user's Dialog stays
//   fails_when=dw act ends with "did not confirm", which names no reason, or takes the open Dialog away first
//   no_claim=the HUD taking its border off as it hides (W24)
test('dw act says that the user has hidden the HUD, names the keys that bring it back, and leaves the open Dialog', async () => {
  // Arrange
  const { scratch } = walkthrough()
  scratch.write('hud-hidden', '⌃⌥H')
  scratch.write('ask.json', '{"id":"1-1"}')
  // Act
  const { status, output } = await act(scratch, GRID)
  // Assert
  expect(status).toBe(1)
  expect(output).toContain('the user has hidden the HUD (they bring it back with ⌃⌥H)')
  expect([scratch.read('ask.json'), requestOf(scratch)]).toEqual(['{"id":"1-1"}', undefined])
})

/** The files that say that the user writes: in the Input box, and in the Question field. */
const FIELDS = [['typing'], ['side-typing']]

// Value: protects=issue 346: the keyboard stays with a user who writes in the HUD, and the demonstration comes soon after it
//   fails_when=dw act starts over a Draft or a question, or needs another call once they are done
//   no_claim=when the HUD says that they are done (30 s after a Draft was left: W-tests of the Draft)
test.each(FIELDS)('dw act waits while the user writes (%s) and starts by itself after it', async (field) => {
  // Arrange
  const { scratch } = walkthrough()
  scratch.write(field, '')
  // Act
  const acting = runs(scratch, (dw) => actCommand(dw, GRID))
  await acting.waits
  await rest(300)
  const during = requestOf(scratch)
  const doneAt = Date.now()
  rmSync(scratch.at(field))
  await eventually(() => requestOf(scratch) !== undefined)
  const took = Date.now() - doneAt
  const { status } = await acting.done
  // Assert
  expect([during, status]).toEqual([undefined, 0])
  expect(took).toBeLessThan(1500)
})

test.each(FIELDS)(
  'dw act ends with 75 when the user still writes (%s) at its limit, and moves nothing',
  async (field) => {
    // Arrange
    const { scratch } = pretendMac()
    scratch.write(field, '')
    scratch.write('ask.json', '{"id":"1-1"}')
    // Act
    const { status, output } = await scratch.start(['act', 'show the grid', '--full', 'w-1'], {
      env: { DW_GATE_WAIT: '1' },
    }).done
    // Assert
    expect(status).toBe(75)
    expect(output).toContain('the user is still')
    expect([scratch.read('moves'), scratch.read('ask.json'), requestOf(scratch)]).toEqual([
      undefined,
      '{"id":"1-1"}',
      undefined,
    ])
  },
)

// Value: protects=issue 346: what the user writes while dw act waits is read before the Mac is taken
//   fails_when=the size of the inbox is measured again after the wait, so that "not that one" starts the demonstration
//   no_claim=the Bridge's delivery
test.each(FIELDS)(
  'a message that comes while dw act waits (%s) ends it with 75, and the open Dialog stays',
  async (field) => {
    // Arrange
    const { scratch } = walkthrough()
    scratch.write(field, '')
    scratch.write('ask.json', '{"id":"1-1"}')
    // Act
    const acting = runs(scratch, (dw) => actCommand(dw, GRID))
    await acting.waits
    send(scratch, 'それではなく、在庫を見せて')
    rmSync(scratch.at(field))
    const { status, said } = await acting.done
    // Assert
    expect(status).toBe(75)
    expect(said).toContain('the user sent a message in the HUD')
    expect([scratch.read('ask.json'), requestOf(scratch)]).toEqual(['{"id":"1-1"}', undefined])
  },
)

// Value: protects=issue 346: a demonstration never begins in another walkthrough or turn than the one it was meant for
//   fails_when=dw act takes what is there after its wait for its own
//   no_claim=two live sessions
test.each([
  ['another walkthrough', 'bridge/watch.gen', 'generation-2\n'],
  ['another session', 'bridge/owner', 'another-session'],
  ['another turn', 'bridge/state.json', '{"busy":true,"turnId":"two"}'],
])('dw act that waited starts nothing in %s, and leaves its dialog', async (_what, file, now) => {
  // Arrange
  const { scratch } = walkthrough()
  scratch.write('bridge/state.json', '{"busy":true,"turnId":"one"}')
  scratch.write('typing', '')
  // Act
  const acting = runs(scratch, (dw) => actCommand(dw, GRID))
  await acting.waits
  scratch.write(file, now)
  scratch.write('ask.json', '{"id":"2-1"}')
  rmSync(scratch.at('typing'))
  const { status, said } = await acting.done
  // Assert
  expect([status, said]).toEqual([1, expect.stringContaining('is another one since dw act began')])
  expect([scratch.read('ask.json'), requestOf(scratch)]).toEqual(['{"id":"2-1"}', undefined])
})

// Value: protects=issue 185: the Dialog of a walkthrough that began in this very moment stays
//   fails_when=dw act trusts the look before it had the lock under which that Dialog went out
//   seam=the test holds the lock and names another owner meanwhile; no_claim=two live sessions
test('dw act that waited for the lock of the dialog leaves the dialog of a session that took the walkthrough over', async () => {
  // Arrange: a demonstration runs, whose end says that dw act has come to the Dialog
  const { scratch, hud } = walkthrough()
  hud.demonstrate()
  const release = scratch.hold('.ask-lock')
  // Act
  const acting = scratch.start(['act', ...GRID])
  await eventually(() => requestOf(scratch) === undefined)
  scratch.write('bridge/owner', 'another-session')
  scratch.write('ask.json', '{"id":"2-1"}')
  release()
  const { status, output } = await acting.done
  // Assert
  expect([status, output]).toEqual([1, expect.stringContaining('its Dialog stays')])
  expect([scratch.read('ask.json'), requestOf(scratch)]).toEqual(['{"id":"2-1"}', undefined])
})

// Value: protects=issue 346: an open Dialog does not keep the demonstration away, and nobody waits for a Dialog that is gone
//   fails_when=the HUD ends the demonstration beside the Dialog, or the wait of the background task never ends
//   no_claim=the HUD taking the Dialog off the screen (W-test of the acting check)
test.each<[string, number, (scratch: Scratch) => Promise<Running>]>([
  [
    'a Next dialog without a limit',
    77,
    (scratch) => asking(scratch, ['wait-user', '--next', '--no-anchor', '--until-answered']),
  ],
  [
    'a question with a limit',
    75,
    (scratch) => asking(scratch, ['ask', '続けますか'], { env: { DW_ASK_WAIT: '4' } }),
  ],
  ['a dialog with a prepared step', 77, (scratch) => arm(scratch, ['note', 'one; two'])],
])('dw act takes %s away and starts, and the wait for it ends with %i', async (_card, wanted, open) => {
  // Arrange: the HUD shows no demonstration beside a Dialog
  const { scratch, hud } = walkthrough()
  hud.also(() => {
    if (dialogOf(scratch) !== undefined) rmSync(scratch.at('bridge/demonstration'), { force: true })
  })
  const waiting = await open(scratch)
  // Act
  const { status } = await act(scratch, GRID)
  const wait = await waiting.done
  // Assert
  expect([status, wait.status]).toEqual([0, wanted])
  const left = ['ask.json', 'ask-waiter', 'ask-step-file', 'bridge/answered.json', 'bridge/status-card']
  expect(left.filter((name) => scratch.read(name) !== undefined)).toEqual([])
})

/** A dw act whose request is out, on a HUD that has not shown its border yet. */
async function beforeTheBorder(): Promise<{ scratch: Scratch; acting: Running }> {
  const { scratch, hud } = walkthrough()
  hud.showsDemonstrations = false
  const acting = scratch.start(['act', ...GRID])
  await eventually(() => requestOf(scratch) !== undefined)
  return { scratch, acting }
}

// Value: protects=issue 346: Stop, a message and the first letter of a Draft keep the Mac with the user until the last moment
//   fails_when=dw act blames the HUD (1) for a request that the HUD took away because of the user, or leaves the request there
//   seam=a HUD that shows no border; no_claim=a real press
test.each<[string, number, string, (scratch: Scratch) => void]>([
  ['Stop', 130, '⏹ stopped by the user', (scratch) => void scratch.write('bridge/stop', 'on\n')],
  ['a message', 75, 'the user sent a message in the HUD', (scratch) => void send(scratch)],
  ['typing', 75, 'the user has begun to type', (scratch) => void scratch.write('typing', '')],
])(
  '%s before the border shows ends dw act with %i and leaves no request',
  async (_what, wanted, words, happens) => {
    // Arrange
    const { scratch, acting } = await beforeTheBorder()
    // Act
    happens(scratch)
    const { status, output } = await acting.done
    // Assert
    expect([status, output]).toEqual([wanted, expect.stringContaining(words)])
    expect([requestOf(scratch), scratch.read('bridge/demonstration-ready')]).toEqual([undefined, undefined])
  },
)

// Value: protects=issue 346: a Stop that dw sees half way is told as Stop (130), and not as a HUD that failed (1)
//   fails_when=dw act takes the missing request for the last word
//   seam=the pauses of the function: the request goes in the first one and bridge/stop comes in the second, as performStop
//   (hud/HUD.swift) does the one before the other; no_claim=how long the HUD takes between them
test('Stop, whose request went before its file came, ends dw act with 130', async () => {
  // Arrange
  const { scratch, hud } = walkthrough()
  hud.showsDemonstrations = false
  let pauses = 0
  const { dw } = scratch.call({
    sleep: () => {
      pauses++
      if (pauses === 1) rmSync(scratch.at('bridge/demonstration'))
      if (pauses === 2) scratch.write('bridge/stop', 'on\n')
      return Promise.resolve()
    },
  })
  dw.call.inboxAtGate = 0
  // Act
  const status = await contained(async () => {
    await beginDemonstration(dw, demonstrationRequest(dw, demonstrationContext(dw)!))
    return 0
  }, dw.err)
  // Assert
  expect([status, pauses]).toEqual([130, 2])
})

test('dw act that is ended by a signal before the border shows takes its request with it', async () => {
  // Arrange
  const { scratch, acting } = await beforeTheBorder()
  // Act
  process.kill(acting.pid, 'SIGTERM')
  const { status } = await acting.done
  // Assert
  expect([status, requestOf(scratch)]).toEqual([143, undefined])
})

test('a HUD that shows no border ends dw act after 5 s with 1 and what to look at', async () => {
  // Arrange
  const { scratch, acting } = await beforeTheBorder()
  // Act
  const { status, output } = await acting.done
  // Assert
  expect(status).toBe(1)
  expect(output).toContain('the HUD did not confirm the demonstration. Check the bar')
  expect(requestOf(scratch)).toBeUndefined()
})

/** A demonstration that dw act asked for, whose sign the HUD shows once LOOK has ended. */
async function clicks(look: (scratch: Scratch) => Promise<Outcome | undefined>): Promise<{
  scratch: Scratch
  early: Outcome | undefined
  act: Outcome
}> {
  const { scratch, hud } = walkthrough()
  scratch.program('agent-desktop', `echo '{"ok":true}'`)
  hud.showsDemonstrations = false
  const acting = scratch.start(['act', ...GRID])
  await eventually(() => requestOf(scratch) !== undefined)
  const early = await look(scratch)
  hud.showsDemonstrations = true
  return { scratch, early, act: await acting.done }
}

test('a click waits for the HUD display', async () => {
  // Act
  const { scratch, early } = await clicks((one) => one.dw('ad', 'click', '@e2'))
  // Assert
  expect(early!.status).toBe(1)
  expect(early!.output).toContain('outside a demonstration')
  expect(actions(scratch)).toEqual([])
})

test('the matching HUD display allows the first action', async () => {
  // Act
  const { scratch, act: begun } = await clicks(() => Promise.resolve(undefined))
  const click = await scratch.dw('ad', 'click', '@e2')
  // Assert
  expect([begun.status, begun.output]).toEqual([
    0,
    'demonstration started, the screen as it is (nothing to arrange). Run dw act --end after the last action\n',
  ])
  expect([click.status, actions(scratch)]).toEqual([0, ['click @e2']])
})
