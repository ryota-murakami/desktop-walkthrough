import { spawnSync } from 'node:child_process'
import { rmSync } from 'node:fs'

import { expect, test } from 'vitest'

import { contained } from '../exit.ts'
import type { Scratch } from '../testing/scratch.ts'
import { stage } from './command.ts'
import { layoutRoom, placeWindow } from './place.ts'
import { actions, demonstration, sentTo, terminalWindow, user } from './standIns.ts'

/** A primary display of 1728 × 1117 pt beside another one, windows that go where they are sent, and a Dock. */
function stageOn(dock: 'hidden' | 'on screen' = 'hidden'): Scratch {
  const { scratch } = demonstration()
  scratch.program(
    'agent-desktop',
    `[ "$1" != list-displays ] || echo '{"data":[{"is_primary":false,"bounds":{"width":1920,"height":1080}},{"is_primary":true,"bounds":{"width":1728,"height":1117}}]}'`,
  )
  scratch.program(
    'defaults',
    dock === 'hidden'
      ? '[ "$3" != autohide ] || echo 1'
      : 'case "$3" in autohide) echo 0 ;; tilesize) echo 64 ;; orientation) echo bottom ;; esac',
  )
  return scratch
}

/** layout.json as the HUD writes it: `top` while its Status bar is in Default Layout. */
const layoutFile = (scratch: Scratch, layout: { top?: number; pid?: number; primary?: boolean }): string =>
  scratch.write(
    'layout.json',
    JSON.stringify({
      name: 'Default Layout',
      pid: process.pid,
      screen: [0, 0, 1728, 1117],
      bar: [0, 1017, 1728, 24],
      primary: true,
      ...layout,
    }),
  )

/** What dw stage did: its status, its words, place.json and the calls that move windows. */
async function staged(scratch: Scratch): Promise<unknown[]> {
  const { status, output } = await scratch.dw('stage', 'w-42')
  return [status, output, placeFile(scratch), actions(scratch)]
}

const placeFile = (scratch: Scratch): unknown => {
  const text = scratch.read('place.json')
  return text === undefined ? undefined : JSON.parse(text)
}

const placed = (id: string, x: number, y: number, width: number, height: number): string[] => [
  `move-window --window-id ${id} --x ${x} --y ${y}`,
  `resize-window --window-id ${id} --width ${width} --height ${height}`,
]

/** dw stage without a layout: the app from 33 pt, the bar's strip of 68 pt under it, the Explainer beside both. */
const AS_BEFORE = [
  0,
  'stage: w-42 1003pt wide on the left | explainer 725pt on the right | status bar under the app\n',
  { bar: [6, 4, 991], explain: [1003, 0, 725, 1084] },
  placed('w-42', 0, 33, 1003, 1016),
]

// Value: protects=issue 14: with the Status bar in Default Layout (a `top` of 76) the app and the Explainer start 76 pt
//   under the screen's top, reach down to the Dock, and the bar stays where it is
//   fails_when=dw stage keeps its 33 pt and its strip, or moves the bar back under the app
//   no_claim=that the HUD writes layout.json (W37) and applies place.json (W1)
test('dw stage starts the app and the Explainer under a Status bar in Default Layout, down to the Dock, and asks for no bar', async () => {
  // Arrange
  const scratch = stageOn()
  layoutFile(scratch, { top: 76 })
  // Act
  const did = await staged(scratch)
  // Assert
  expect(did).toEqual([
    0,
    'stage: w-42 1003pt wide on the left | explainer 725pt on the right | status bar under the menu bar\n',
    { explain: [1003, 0, 725, 1041] },
    placed('w-42', 0, 76, 1003, 1041),
  ])
})

// Value: protects=issue 14: a bar dragged out of Default Layout (no `top`) leaves dw stage as it was
//   fails_when=dw stage reads a top that is not there, or drops the bar from place.json whenever layout.json exists
test('dw stage with a Status bar out of its layout puts the app at 33 pt and the bar in its strip under the app, as before', async () => {
  // Arrange
  const scratch = stageOn()
  layoutFile(scratch, {})
  // Act
  const did = await staged(scratch)
  // Assert
  expect(did).toEqual(AS_BEFORE)
})

// Value: protects=issue 14: a layout.json whose pid is not the one in hud.pid is no layout
//   fails_when=dw stage takes the `top` of any layout.json
test("dw stage takes no top from a layout.json of another HUD's process", async () => {
  // Arrange
  const scratch = stageOn()
  layoutFile(scratch, { top: 76, pid: process.pid + 1 })
  // Act
  const did = await staged(scratch)
  // Assert
  expect(did).toEqual(AS_BEFORE)
})

// Value: protects=issue 14: the files of a HUD that was killed still agree, and are no layout
//   fails_when=the two files are compared alone, so dw stage leaves room for a bar that is not there
//   seam=the function: without a HUD that lives, the program refuses to act; no_claim=a pid another process took since
test('dw stage takes no top from the layout.json of a HUD that has ended', async () => {
  // Arrange
  const scratch = stageOn()
  const { pid } = spawnSync('/usr/bin/true')
  scratch.write('hud.pid', `${pid}\n`)
  layoutFile(scratch, { top: 76, pid })
  const { dw, printed } = scratch.call()
  // Act
  const status = await contained(() => stage(dw, ['w-42']), dw.err)
  // Assert
  expect([status, printed(), placeFile(scratch), actions(scratch)]).toEqual(AS_BEFORE)
})

// Value: protects=issues 14 and 22: a bar in Default Layout on another display gives no top, and stays on that display
//   fails_when=dw stage takes that bar's top, or writes a `bar` that pulls it off the other display
//   no_claim=which display the HUD calls primary
test('dw stage with the bar in Default Layout on another display places primary windows from 33 pt and leaves the bar there', async () => {
  // Arrange
  const scratch = stageOn()
  layoutFile(scratch, { top: 76, primary: false })
  // Act
  const did = await staged(scratch)
  // Assert
  expect(did).toEqual([
    0,
    'stage: w-42 1003pt wide on the left | explainer 725pt on the right | status bar on another display\n',
    { explain: [1003, 0, 725, 1084] },
    placed('w-42', 0, 33, 1003, 1084),
  ])
})

// Value: protects=issues 14 and 22: a layout.json that is no JSON, lacks its pid, primary or top, or holds an odd top is no
//   layout, and stops nothing
//   fails_when=a broken file stops dw stage, or a top as high as the screen is taken
test('a broken or odd layout.json (48.0, >= screen, trailing garbage, missing fields) or missing hud.pid leaves dw stage as before', async () => {
  // Arrange
  const pid = process.pid
  const broken = [
    'not json {',
    `{"pid": ${pid}, "top": 76}`,
    '{"primary": true, "top": 76}',
    `{"pid": ${pid}, "primary": true}`,
    `{"pid": ${pid}, "primary": true, "top": -5}`,
    `{"pid": ${pid}, "primary": true, "top": 76.5}`,
    `{"pid": ${pid}, "primary": true, "top": 48.0}`,
    `{"pid": ${pid}, "primary": true, "top": "76"}`,
    `{"pid": ${pid}, "primary": true, "top": 1117}`,
    `{"pid": ${pid}, "primary": true, "top": 2000}`,
    `{"pid": ${pid}, "primary": true, "top": 48} trailing_garbage`,
  ]
  // Act
  const did = await Promise.all(
    broken.map((text) => {
      const scratch = stageOn()
      scratch.write('layout.json', `${text}\n`)
      return staged(scratch)
    }),
  )
  // Arrange: a good layout.json, and no hud.pid that says whose it is
  const scratch = stageOn()
  layoutFile(scratch, { top: 76 })
  rmSync(scratch.at('hud.pid'))
  // Assert
  expect(did).toEqual(broken.map(() => AS_BEFORE))
  expect(layoutRoom(scratch.call().dw)).toBeUndefined()
})

// Value: protects=issue 14: dw layout starts both windows under a Status bar in Default Layout, and at 33 pt otherwise
//   fails_when=both title bars lie under the bar, or dw layout reads a top it may not use
test('dw layout starts both windows under a Status bar in Default Layout, and at 33 pt without one', async () => {
  // Arrange
  const under = stageOn()
  layoutFile(under, { top: 76 })
  const without = stageOn()
  layoutFile(without, {})
  // Act
  const results = await Promise.all([under, without].map((scratch) => scratch.dw('layout', 'w-41', 'w-42')))
  // Assert
  expect(results.map(({ status, output }) => [status, output])).toEqual([
    [0, 'layout: w-41 | w-42 (864pt each)\n'],
    [0, 'layout: w-41 | w-42 (864pt each)\n'],
  ])
  expect(actions(under)).toEqual([...placed('w-41', 0, 76, 864, 1041), ...placed('w-42', 864, 76, 864, 1041)])
  expect(actions(without)).toEqual([
    ...placed('w-41', 0, 33, 864, 1084),
    ...placed('w-42', 864, 33, 864, 1084),
  ])
})

// Value: protects=issue 14: under a Status bar in Default Layout the two still end 84 pt above the bottom for a Dock that
//   stays on screen
//   fails_when=the app's lower part and the Explainer's lie behind the Dock
//   no_claim=a Dock at the left or the right, whose room is not kept
test('dw stage under a Status bar in Default Layout keeps the room of a Dock that stays on screen', async () => {
  // Arrange
  const scratch = stageOn('on screen')
  layoutFile(scratch, { top: 76 })
  // Act
  const did = await staged(scratch)
  // Assert
  expect(did).toEqual([
    0,
    'stage: w-42 1003pt wide on the left | explainer 725pt on the right | status bar under the menu bar\n',
    { explain: [1003, 84, 725, 957] },
    placed('w-42', 0, 76, 1003, 957),
  ])
})

// The size of the display takes its time to read, and so does the first window
test('dw layout yields after list-displays without moving any window (exit 75)', async () => {
  // Arrange
  const { scratch } = demonstration()
  scratch.program(
    'agent-desktop',
    `[ "$1" != list-displays ] || { ${user.types}; echo '{"data":[{"is_primary":true,"bounds":{"width":1440,"height":900}}]}'; }`,
  )
  // Act
  const { status } = await scratch.dw('layout', 'w-1', 'w-2')
  // Assert
  expect([status, actions(scratch)]).toEqual([75, []])
})

test('dw stage yields before writing place.json when the user begins typing (exit 75)', async () => {
  // Arrange
  const { scratch } = demonstration()
  scratch.program('defaults', 'echo 1')
  scratch.program(
    'agent-desktop',
    `case "$1" in
  list-displays) echo '{"data":[{"is_primary":true,"bounds":{"width":1440,"height":900}}]}' ;;
  resize-window) ${user.types} ;;
esac`,
  )
  // Act
  const { status } = await scratch.dw('stage', 'w-1')
  // Assert
  expect([status, scratch.read('place.json')]).toEqual([75, undefined])
})

/** What agent-desktop, the app or the user does in a case with a measured Default Layout: shell text of the stand-in. */
const CASES = {
  active: '',
  // Lists that cannot prove a frame
  failed: 'listing && exit 1',
  partial: 'listing && { cat windows; exit 1; }',
  empty: 'listing && exit 0',
  rejected: `listing && { jq '.ok = false' windows; exit 0; }`,
  'missing-x': `listing && { jq 'del(.data[1].bounds.x)' windows; exit 0; }`,
  'stop-failed': 'listing && { echo on > bridge/stop; exit 1; }',
  // The same after the first call that moves a window
  'partial-after': 'listing && [ -s moves ] && { cat windows; exit 1; }',
  'rejected-after': `listing && [ -s moves ] && { jq '.ok = false' windows; exit 0; }`,
  'duplicate-after': `listing && [ -s moves ] && { jq '.data += .data' windows; exit 0; }`,
  'busy-once': 'listing && [ "$(moved)" = 1 ] && exit 1',
  'busy-always': 'listing && [ "$(moved)" -gt 0 ] && exit 1',
  // The focus is there, and the look at the frame that comes after it fails
  'failed-third': 'listing && { echo >> lists; [ "$(grep -c "" lists)" -lt 3 ] || exit 1; }',
  // Where the window is
  short: `listing && { jq '.data[1].bounds += {"height":100,"y":90}' windows; exit 0; }`,
  hidden: `listing && { jq '.data[1].visible = false' windows; exit 0; }`,
  elsewhere: `listing && { jq '.data[1].bounds.x = 1900' windows; exit 0; }`,
  // What the user does
  stop: 'moving && echo on > bridge/stop',
  'stop-read': 'listing && [ -s moves ] && echo on > bridge/stop',
  off: `moving && { jq 'del(.top, .bottom)' layout.json > part; mv part layout.json; }`,
  'bar-after': `listing && [ "$(moved)" -gt 0 ] && { jq '.top = 90' layout.json > part; mv part layout.json; }`,
  // What the app takes of a frame
  immovable: '[ "$1" = move-window ] && { note "$*"; exit 1; }',
  refused: 'moving && { note "$*"; exit 0; }',
  fixed: '[ "$1" = resize-window ] && { note "$*"; exit 0; }',
  minimum: '[ "$1" = resize-window ] && [ "$7" -lt 480 ] && set -- "$1" "$2" "$3" "$4" "$5" "$6" 480',
} as const

const MEASURED = { pid: process.pid, primary: true, screen: [0, 0, 1728, 1117], top: 60, bottom: 1027 }

/**
 * A Default Layout that the HUD has measured, 60 to 1027 pt, over two windows of one app: w-7 is short, w-42 has the focus
 * and reaches from the menu bar to the Dock. Each takes the frame it is given. w-42 is the walkthrough's terminal.
 */
function measured(
  what: keyof typeof CASES,
  short: { y: number; height: number } = { y: 30, height: 522 },
): Scratch {
  const { scratch } = demonstration()
  const window = { app_name: 'Editor', visible: true }
  scratch.write('layout.json', JSON.stringify(MEASURED))
  scratch.write(
    'windows',
    JSON.stringify({
      data: [
        { ...window, id: 'w-7', is_focused: false, bounds: { x: 920, width: 730, ...short } },
        { ...window, id: 'w-42', is_focused: true, bounds: { x: 38, y: 30, width: 816, height: 997 } },
      ],
    }),
  )
  scratch.program('defaults', 'echo 1')
  scratch.program(
    'agent-desktop',
    `cd "$DW_HOME"
note() { echo "$*" >> moves; }
moved() { grep -c '^move-window' moves 2>/dev/null || :; }
listing() { [ "$call" = list-windows ]; }
moving() { [ "$call" = move-window ] || [ "$call" = resize-window ]; }
call="$1"
${CASES[what]}
case "$1" in
  list-displays) echo '{"data":[{"is_primary":true,"bounds":{"width":1728,"height":1117}}]}' ;;
  list-windows) cat windows ;;
  move-window|resize-window)
    note "$*"
    jq -c --arg id "$3" --arg call "$1" --argjson a "$5" --argjson b "$7" \\
      '(.data[] | select(.id == $id).bounds) += (if $call == "move-window" then {x:$a,y:$b} else {width:$a,height:$b} end)' \\
      windows > part && mv part windows ;;
esac`,
  )
  terminalWindow(scratch)
  return scratch
}

/** The frames of w-7 and w-42 now: x, y, width and height. */
const framesOf = (scratch: Scratch): number[][] => {
  const { data } = JSON.parse(scratch.read('windows')!) as {
    data: { bounds: { x: number; y: number; width: number; height: number } }[]
  }
  return data.map(({ bounds: { x, y, width, height } }) => [x, y, width, height])
}

const moves = (scratch: Scratch): string[] => scratch.read('moves')?.trimEnd().split('\n') ?? []
const isMove = (call: string): boolean => call.startsWith('move-window')

/** Fits w-7 as a command that shows it does: it is the terminal that dw term run sends to. */
function fitShortWindow(scratch: Scratch): ReturnType<Scratch['dw']> {
  scratch.write('term/main/window', '7\n')
  return scratch.dw('term', 'run', 'echo measured')
}

// Value: protects=issue 104: a window that dw shows fits between the Status bar and the Dock. Showing it again takes no more
//   height, and the other window of its app stays as it is
//   fails_when=dw front raises a covered title bar, or takes 30 pt off the height every time
//   no_claim=the app's willingness to move (the VM)
test('dw front shows only the named window under the bar and above the Dock, once', async () => {
  // Arrange
  const scratch = measured('active')
  // Act
  const byApp = await scratch.dw('front', 'Editor')
  const byId = await scratch.dw('front', 'w-42')
  // Assert
  expect([byApp.status, byId.status]).toEqual([0, 0])
  expect(framesOf(scratch)).toEqual([
    [920, 30, 730, 522],
    [38, 60, 816, 967],
  ])
  expect(moves(scratch)).toHaveLength(2)
})

const CANNOT_READ = 'dw: cannot read the frame of w-42\n'

// Value: protects=issue 104: the frame is verified before a command goes to the Terminal
//   fails_when=a failed or incomplete list of windows counts as a window that is clear
test.each([
  ['failed', 1, CANNOT_READ],
  ['partial', 1, CANNOT_READ],
  ['empty', 1, CANNOT_READ],
  ['rejected', 1, CANNOT_READ],
  ['missing-x', 1, CANNOT_READ],
  ['stop-failed', 130, '⏹ stopped by the user: do not continue, wait for their message\n'],
] as const)(
  'dw term run stops before sending when list-windows cannot verify the frame (%s)',
  async (what, wanted, words) => {
    // Arrange
    const scratch = measured(what)
    // Act
    const { status, output } = await scratch.dw('term', 'run', 'echo measured')
    // Assert
    expect([status, output]).toEqual([wanted, words])
    expect([sentTo(scratch), moves(scratch)]).toEqual([[], []])
  },
)

// Value: protects=issue 104: a small Terminal that stands under the bar already can run a command
//   fails_when=the look at one window drops short ones
test('dw term run uses a visible 100 pt window that already fits without moving it', async () => {
  // Arrange
  const scratch = measured('short')
  // Act
  const { status } = await scratch.dw('term', 'run', 'echo measured')
  // Assert
  expect(status).toBe(0)
  expect([sentTo(scratch), moves(scratch)]).toEqual([[['42', 'echo measured']], []])
})

// Value: protects=issue 104: the last frame fits the Status bar as it is now
//   fails_when=the bar moves during the last look and dw goes by the old one
test('a changed Status bar during the final window read prevents the Terminal command', async () => {
  // Arrange
  const scratch = measured('bar-after')
  // Act
  const { status, output } = await scratch.dw('term', 'run', 'echo measured')
  // Assert
  expect(status).toBe(1)
  expect(output).toContain('Default Layout changed')
  expect(sentTo(scratch)).toEqual([])
})

// Even the frame that was asked for cannot rescue a look that failed
test.each(['partial-after', 'rejected-after', 'duplicate-after'] as const)(
  'dw term run requires a successful final frame check (%s)',
  async (what) => {
    // Arrange
    const scratch = measured(what)
    // Act
    const { status } = await scratch.dw('term', 'run', 'echo measured')
    // Assert
    expect(status).toBe(1)
    expect(moves(scratch)).not.toEqual([])
    expect(sentTo(scratch)).toEqual([])
  },
)

test.each(['hidden', 'elsewhere'] as const)(
  'Default Layout leaves an unrelated window alone (%s)',
  async (what) => {
    // Arrange
    const scratch = measured(what)
    // Act
    const { status } = await scratch.dw('term', 'run', 'echo measured')
    // Assert
    expect([status, moves(scratch)]).toEqual([0, []])
  },
)

// Value: protects=issue 104: the focus alone does not prove that the title bar is clear
//   fails_when=dw front reports success after list-windows failed at the last look
test('dw front refuses a missing window inventory after verifying focus', async () => {
  // Arrange
  const scratch = measured('failed-third')
  // Act
  const { status, output } = await scratch.dw('front', 'w-42')
  // Assert
  expect([status, output]).toEqual([1, CANNOT_READ])
  expect(moves(scratch)).toEqual([])
})

// Value: protects=issue 104: both windows and the Explainer end at the Dock that the HUD measured
//   fails_when=dw layout uses the whole screen, or dw stage estimates the Dock from its tiles
test('dw layout and dw stage place both sides from the Status bar to the measured Dock', async () => {
  // Arrange
  const both = measured('active')
  const beside = measured('active')
  // Act
  const [tiled, arranged] = await Promise.all([both.dw('layout', 'w-42', 'w-7'), beside.dw('stage', 'w-42')])
  // Assert
  expect([tiled.status, arranged.status]).toEqual([0, 0])
  expect(framesOf(both)).toEqual([
    [864, 60, 864, 967],
    [0, 60, 864, 967],
  ])
  expect(framesOf(beside)[1]).toEqual([0, 60, 1003, 967])
  expect(placeFile(beside)).toEqual({ explain: [1003, 90, 725, 967] })
})

test('dw stage withholds the Explainer frame if the Status bar moves during verification', async () => {
  // Arrange
  const scratch = measured('bar-after')
  // Act
  const { status, output } = await scratch.dw('stage', 'w-42')
  // Assert
  expect(status).toBe(1)
  expect(output).toContain('Default Layout changed')
  expect(scratch.read('place.json')).toBeUndefined()
})

// Value: protects=issue 104: Stop and 解除 between a move and a resize prevent the next call. A frame that was refused never
//   counts as success, and an odd measurement moves nothing
//   fails_when=dw applies its first measurement after the layout went away, or trusts a move that was answered with ok
test('dw front respects Stop and 解除, reports a refused frame and ignores invalid measurements', async () => {
  // Arrange
  const [stopped, off, refused] = [measured('stop'), measured('off'), measured('refused')]
  const { top: _top, bottom: _bottom, ...unmeasured } = MEASURED
  const odd = [
    unmeasured,
    { ...MEASURED, pid: process.pid + 1 },
    { ...MEASURED, primary: false },
    { ...MEASURED, bottom: 50 },
    { ...MEASURED, bottom: 1200 },
    { ...MEASURED, bottom: '1027' },
  ].map((layout) => {
    const scratch = measured('active')
    scratch.write('layout.json', JSON.stringify(layout))
    return scratch
  })
  // Act
  const results = await Promise.all(
    [stopped, off, refused, ...odd].map((scratch) => scratch.dw('front', 'w-42')),
  )
  // Assert
  expect(results.map(({ status }) => status)).toEqual([130, 1, 1, 0, 0, 0, 0, 0, 0])
  expect([moves(stopped).length, moves(off).length]).toEqual([1, 1])
  expect(odd.map(moves)).toEqual(odd.map(() => []))
})

// Value: protects=issue 104: an app with a least height fits after it moved down, even if it cannot shrink
//   fails_when=dw takes the old lower edge of a short window for the Dock
test('a window at its minimum height fits under the Status bar on the first move', async () => {
  // Arrange
  const scratch = measured('fixed')
  // Act
  const { status } = await fitShortWindow(scratch)
  // Assert
  expect(status).toBe(0)
  expect(framesOf(scratch)[0]).toEqual([920, 60, 730, 522])
  expect(moves(scratch)).toHaveLength(2)
})

// Value: protects=issue 104: a busy app can miss the first look after a move
//   fails_when=dw stops at the first missing frame, or succeeds without ever reading it
test('dw front retries a missing frame and refuses placement after three unreadable frames', async () => {
  // Arrange
  const [once, always] = [measured('busy-once'), measured('busy-always')]
  // Act
  const [recovered, failed] = await Promise.all([once.dw('front', 'w-42'), always.dw('front', 'w-42')])
  // Assert
  expect([recovered.status, moves(once).filter(isMove).length]).toEqual([0, 2])
  expect([failed.status, failed.output, moves(always).filter(isMove).length]).toEqual([1, CANNOT_READ, 3])
})

// A height that cannot be read is refused before the window that was made smaller moves
test.each(['partial-after', 'rejected-after', 'duplicate-after'] as const)(
  'Default Layout verifies the accepted height before moving the window (%s)',
  async (what) => {
    // Arrange: w-7 stands behind the Dock
    const scratch = measured(what, { y: 600, height: 522 })
    // Act
    const { status, output } = await fitShortWindow(scratch)
    // Assert
    expect([status, output]).toEqual([1, 'dw: cannot read the frame of w-7\n'])
    expect(moves(scratch).filter(isMove)).toEqual([])
  },
)

const MAKE_ROOM = 'Leave full screen or choose Layout > 解除（前の配置に戻す）, then retry.'

// Value: protects=issue 104: a fit that was refused tells the reader how to make room before the next try
//   fails_when=dw front recommends itself, or dw stage loses its hint about the desktop
//   no_claim=which of these an app in full screen reports
test('dw front explains how to retry a failed move without recommending itself', async () => {
  // Arrange
  const scratch = measured('immovable')
  // Act
  const { status, output } = await scratch.dw('front', 'w-42')
  // Assert
  expect([status, output]).toEqual([1, `dw: cannot move w-42. ${MAKE_ROOM}\n`])
})

test('dw front gives the actual frame and a remedy when the app ignores placement', async () => {
  // Arrange
  const scratch = measured('refused')
  // Act
  const { status, output } = await scratch.dw('front', 'w-42')
  // Assert
  expect([status, output]).toEqual([
    1,
    `layout: w-42 is 816x997 at 38,30, not 816x967 at 38,60: the app did not take that place and size. ${MAKE_ROOM}\n`,
  ])
})

test('automatic fitting gives a remedy when the app cannot shrink enough', async () => {
  // Arrange
  const scratch = measured('fixed', { y: 600, height: 997 })
  // Act
  const { status, output } = await fitShortWindow(scratch)
  // Assert
  expect([status, output]).toEqual([
    1,
    `dw: no room for w-7 between the Status bar and the Dock. ${MAKE_ROOM}\n`,
  ])
})

test('dw stage keeps the desktop hint when its move fails', async () => {
  // Arrange
  const scratch = measured('immovable')
  // Act
  const { status, output } = await scratch.dw('stage', 'w-42')
  // Assert
  expect([status, output]).toEqual([1, 'dw: cannot move w-42 (on another desktop? run: dw front w-42)\n'])
})

// Value: protects=issue 104: the top stays if the app can shrink, else the window moves up by what is too much alone
//   fails_when=dw repeats a size that the app refused, or goes by the first height after the app took a part of it
test('a window behind the Dock moves up only as far as its accepted height requires', async () => {
  // Arrange
  const behind = { y: 600, height: 522 }
  const windows = [measured('active', behind), measured('minimum', behind), measured('fixed', behind)]
  // Act
  const results = await Promise.all(windows.map(fitShortWindow))
  // Assert
  expect(results.map(({ status }) => status)).toEqual([0, 0, 0])
  expect(windows.map((scratch) => framesOf(scratch)[0])).toEqual([
    [920, 600, 730, 427],
    [920, 547, 730, 480],
    [920, 505, 730, 522],
  ])
})

// Value: protects=issue 104: a fit honors Stop and refuses a frame that cannot be
//   fails_when=dw moves after Stop, covers the bar, or changes the frame that dw debug layout gives the Debug browser
//   seam=the function for the exact frame, which dw debug layout alone asks for
test('fitting above the Dock honors Stop, refuses impossible heights and keeps explicit Debug browser frames', async () => {
  // Arrange
  const behind = { y: 600, height: 522 }
  const stopped = measured('stop-read', behind)
  const tooTall = measured('fixed', { y: 600, height: 997 })
  const noRoom = measured('active', { y: 1027, height: 522 })
  const exact = measured('fixed', behind)
  const { dw } = exact.call()
  // Act
  const results = await Promise.all([stopped, tooTall, noRoom].map(fitShortWindow))
  const frame = { x: 920, y: 600, width: 730, height: 427 }
  const browser = await contained(async () => {
    await placeWindow(dw, 'w-7', frame, layoutRoom(dw), { match: 'exact', command: 'debug layout' })
    return 0
  }, dw.err)
  // Assert
  expect(results.map(({ status }) => status)).toEqual([130, 1, 1])
  expect([moves(stopped).length, framesOf(tooTall)[0]![1], moves(noRoom)]).toEqual([1, 600, []])
  expect([browser, framesOf(exact)[0]![1]]).toEqual([1, 600])
})
