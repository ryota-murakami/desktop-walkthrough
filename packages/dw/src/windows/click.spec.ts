import { mkdirSync, readdirSync, renameSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { crc32, deflateSync } from 'node:zlib'

import { expect, test } from 'vitest'

import type { StandInHud } from '../testing/hud.ts'
import { eventually, type Outcome, type Scratch } from '../testing/scratch.ts'
import { actions, demonstration, list, user } from './standIns.ts'

/** One part of a PNG: its length, its name, its data and their sum. */
const chunk = (type: string, data: Buffer): Buffer => {
  const named = Buffer.concat([Buffer.from(type), data])
  const [length, sum] = [Buffer.alloc(4), Buffer.alloc(4)]
  length.writeUInt32BE(data.length)
  sum.writeUInt32BE(crc32(named))
  return Buffer.concat([length, named, sum])
}

/** A gray PNG of that size, as the capture of a window. */
function pngOf(width: number, height: number): Buffer {
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  header[8] = 8
  return Buffer.concat([
    Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(Buffer.alloc((width + 1) * height, 128))),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

/** The picture that screencapture takes of the window. */
const CAPTURE = pngOf(3200, 1602)

/** The window of a table, 1600 × 801 points at 200,60. Its Retina picture has twice the pixels. */
const SHEET = {
  id: 'w-1928',
  app_name: 'Sheet',
  pid: 71,
  visible: true,
  is_focused: true,
  bounds: { x: 200, y: 60, width: 1600, height: 801 },
}

/** The window moves to the right, as shell text. */
const move = `sed -i '' 's/"x":200/"x":300/' windows`

interface Setting {
  /** While the HUD's program looks at the element */
  onLook?: string
  /** While agent-desktop lists the windows */
  onList?: string
  /** The status and the name the look at the element ends with */
  look?: string
}

/**
 * A demonstration over the window of SHEET, with a capture of it, and a HUD's program that finds B4 at 360,459 while the
 * Mirror is off the screen. agent-desktop reads the list in the file `windows`; once the Mirror hides it reads
 * `fresh-windows` when that is there.
 */
function sheet({ onLook = '', onList = '', look = 'echo B4; exit 0' }: Setting = {}): {
  scratch: Scratch
  hud: StandInHud
} {
  const begun = demonstration()
  const { scratch } = begun
  scratch.write('windows', list({ ...SHEET, bounds: { ...SHEET.bounds, x: 100 } }))
  writeFileSync(scratch.at('capture.png'), CAPTURE)
  scratch.program('screencapture', '[ "$*" = "-x -o -l 1928 $5" ] && cp "$DW_HOME/capture.png" "$5"')
  scratch.program(
    'agent-desktop',
    `cd "$DW_HOME"
case "$1" in
  list-windows)
    ${onList}
    if [ -e mirror-suspend ] && [ -e fresh-windows ]; then touch read-fresh; cat fresh-windows; else cat windows; fi ;;
  *) if [ -e fails ]; then echo '{"ok":false,"error":{"code":"CLICK_FAILED"}}'; else echo '{"ok":true}'; fi ;;
esac`,
  )
  scratch.placeHud(elementProgram(onLook, look))
  return begun
}

const elementProgram = (onLook: string, look: string): string => `if [ "$1" = --element-at ]; then
  cd "$DW_HOME"
  [ -e mirror-suspend ] && [ "$*" = "--element-at 360 459 w-1928 71" ] || exit 1
  ${onLook}
  ${look}
fi`

/** Takes the picture; the window then stands at 200,60. Gives the path of the picture. */
async function shotOf(scratch: Scratch): Promise<string> {
  const { status, stdout, output } = await scratch.dw('shot', 'w-1928')
  expect([status, output]).toEqual([0, stdout])
  scratch.write('windows', list(SHEET))
  return stdout.trimEnd()
}

const CLICK = '--headed mouse-click --xy 360,459'

const clickOn = (scratch: Scratch, png: string, pixel: string, ...more: string[]): Promise<Outcome> =>
  scratch.dw('click-xy', '--shot', png, pixel, '--in', 'w-1928', ...more)

const mirrorHidden = (scratch: Scratch): boolean => scratch.read('mirror-suspend') !== undefined

// Value: protects=a user who begins to type while the Mirror goes off the screen gets no click into their message
//   fails_when=the click goes out, or the Mirror stays hidden
test('dw click-xy yields during its suspend pause, removes mirror-suspend, and does not click (exit 75)', async () => {
  // Arrange
  const { scratch, hud } = sheet()
  const clicking = scratch.start(['click-xy', '100,200', '--in', 'Sheet'])
  await eventually(() => mirrorHidden(scratch))
  // Act
  hud.typing(true)
  const { status } = await clicking.done
  // Assert
  expect([status, mirrorHidden(scratch), actions(scratch)]).toEqual([75, false, []])
})

// Value: protects=issue 137: a pixel in column B of a reduced Retina picture is the same cell after the window moved. Another
//   name, another size, another window or a pixel outside the picture refuses the click
//   fails_when=the pixel is halved or sent unchanged, or a look that failed still clicks
//   no_claim=what the app calls the cell
test('dw shot maps the reduced picture to B4 and click-xy refuses a different name, size, window or an out-of-bounds pixel', async () => {
  // Arrange
  const { scratch } = sheet()
  const png = await shotOf(scratch)
  // Act
  const sent = await clickOn(scratch, png, '130,325', '--expect', 'B4')
  const wrongName = await clickOn(scratch, png, '130,325', '--expect', 'C4')
  const outside = await clickOn(scratch, png, '1300,325')
  scratch.write('windows', list({ ...SHEET, bounds: { ...SHEET.bounds, width: 1400 } }))
  const resized = await clickOn(scratch, png, '130,325')
  scratch.write('windows', list({ ...SHEET, id: 'w-1929' }))
  const another = await scratch.dw('click-xy', '--shot', png, '130,325', '--in', 'w-1929')
  // The window moves while the HUD's program looks at the element
  scratch.write('windows', list(SHEET))
  scratch.placeHud(elementProgram(move, 'echo B4; exit 0'))
  const moved = await clickOn(scratch, png, '130,325', '--expect', 'B4')
  // Assert
  expect([sent.status, sent.output]).toEqual([0, '{"ok":true,"error":null}\n'])
  expect([wrongName.status, wrongName.output]).toEqual([
    1,
    "dw: refused: expected 'C4' at 360,459, found 'B4'\n",
  ])
  const retake =
    'dw: refused: point outside the shot, or image, focus or window changed. Run dw shot w-1928 again\n'
  expect([outside.status, outside.output]).toEqual([1, retake])
  expect([resized.status, resized.output]).toEqual([1, retake])
  expect([another.status, another.output]).toEqual([1, retake.replace('w-1928', 'w-1929')])
  expect([moved.status, moved.output]).toEqual([
    1,
    'dw: the window changed during the Accessibility check: take another shot\n',
  ])
  expect([actions(scratch), mirrorHidden(scratch)]).toEqual([[CLICK], false])
})

// seam=a swiftc that puts the program in place and says whether the Mirror was hidden meanwhile
test('dw shot and dw click-xy each finish once and the Mirror stays open during a HUD build', async () => {
  // Arrange: this version's HUD is not built yet
  const { scratch } = sheet()
  mkdirSync(scratch.at('timing'))
  const png = await shotOf(scratch)
  const program = scratch.placeHud(elementProgram('', 'echo B4; exit 0'))
  scratch.program(
    'swiftc',
    `cd "$DW_HOME"; [ ! -e mirror-suspend ] || touch built-while-hidden; cp next-hud "\${!#}"`,
  )
  renameSync(program, scratch.at('next-hud'))
  // Act
  const { status } = await clickOn(scratch, png, '130,325', '--expect', 'B4')
  // Assert
  const events = scratch
    .read('timing/dw.tsv')!
    .trimEnd()
    .split('\n')
    .map((line) => line.split('\t')[1])
  expect(status).toBe(0)
  expect(events).toEqual(['dw.in', 'dw.out', 'dw.in', 'dw.out'])
  expect([scratch.calls('swiftc').length, scratch.read('built-while-hidden')]).toEqual([1, undefined])
})

test('dw click-xy --expect refuses a screen point when the focused window moves during AX', async () => {
  // Arrange
  const { scratch } = sheet({ onLook: move })
  scratch.write('windows', list(SHEET))
  // Act
  const { status, output } = await scratch.dw('click-xy', '360,459', '--in', 'w-1928', '--expect', 'B4')
  // Assert
  expect([status, output]).toEqual([
    1,
    'dw: the window changed during the Accessibility check: check the screen point again\n',
  ])
  expect([actions(scratch), mirrorHidden(scratch)]).toEqual([[], false])
})

test('dw click-xy --expect accepts a screen point in an unchanged focused app', async () => {
  // Arrange
  const { scratch } = sheet()
  // Act
  const { status } = await scratch.dw('click-xy', '360,459', '--in', 'Sheet', '--expect', 'B4')
  // Assert
  expect([status, actions(scratch), mirrorHidden(scratch)]).toEqual([0, [CLICK], false])
})

// Value: protects=a click for B4 of the window is refused when a panel with a B4 of its own covers the point
//   fails_when=the name alone allows the click, or the Mirror stays hidden; no_claim=the macOS window server
test('dw click-xy --expect refuses a matching name on another window for both shot and screen points', async () => {
  // Arrange
  const { scratch } = sheet({ look: 'echo B4; exit 2' })
  const png = await shotOf(scratch)
  // Act
  const onShot = await clickOn(scratch, png, '130,325', '--expect', 'B4')
  const onScreen = await scratch.dw('click-xy', '360,459', '--in', 'Sheet', '--expect', 'B4')
  // Assert
  const words =
    'dw: refused: Accessibility could not confirm w-1928 at 360,459. Check for a covering window\n'
  expect([onShot.status, onShot.output, onScreen.status, onScreen.output]).toEqual([1, words, 1, words])
  expect([actions(scratch), mirrorHidden(scratch)]).toEqual([[], false])
})

// Value: protects=issues 107 and 137: the Input box takes the focus while the element or the focus is looked at
//   fails_when=the click reaches the app, or dw reports a lost focus instead of giving way
//   no_claim=a click that is on its way
test('dw click-xy with a shot or a screen point yields to typing during the AX or final focus check without clicking', async () => {
  // Arrange
  const duringLook: Setting = { onLook: user.types }
  const takesFocus = `if [ -e mirror-suspend ]; then ${user.types}; sed -i '' 's/"is_focused":true/"is_focused":false/' windows; fi`
  const click = async (setting: Setting, args: string[], withShot: boolean): Promise<unknown[]> => {
    const { scratch } = sheet(setting)
    const png = withShot ? await shotOf(scratch) : ''
    const { status } = withShot
      ? await clickOn(scratch, png, '130,325', ...args)
      : await scratch.dw('click-xy', '360,459', '--in', 'w-1928', ...args)
    return [status, actions(scratch), mirrorHidden(scratch)]
  }
  // Act
  const left = await Promise.all([
    click(duringLook, ['--expect', 'B4'], true),
    click(duringLook, ['--expect', 'B4'], false),
    click({ onList: takesFocus }, [], true),
    click({ onList: takesFocus }, [], false),
  ])
  // Assert
  expect(left).toEqual(Array.from({ length: 4 }, () => [75, [], false]))
})

// Value: protects=issue 161: Stop and a message come before the word that the window moved
//   fails_when=the move hides the interruption, dw clicks, or the Mirror stays hidden
test.each([
  ['stop', user.stops, 130],
  ['prompt', user.sends, 75],
])(
  'dw click-xy --shot --expect yields to %s when the focused window moves during AX',
  async (_interruption, doing, wanted) => {
    // Arrange: the window moves while the element is looked at, and the user acts at the list after it
    const { scratch } = sheet({
      onLook: `${move}; touch moved`,
      onList: `if [ -e moved ]; then ${doing}; fi`,
    })
    const png = await shotOf(scratch)
    // Act
    const { status } = await clickOn(scratch, png, '130,325', '--expect', 'B4')
    // Assert
    expect(status).toBe(wanted)
    expect([scratch.read('moved'), actions(scratch), mirrorHidden(scratch)]).toEqual(['', [], false])
  },
)

/** The list of SHEET with one field changed, by the jq that made the change in scripts/dw-check. */
const CHANGES: [string, object][] = [
  ['del(.id)', { ...SHEET, id: undefined }],
  ['del(.pid)', { ...SHEET, pid: undefined }],
  ['.pid = 0', { ...SHEET, pid: 0 }],
  ['del(.bounds.x)', { ...SHEET, bounds: { ...SHEET.bounds, x: undefined } }],
  ['del(.bounds.y)', { ...SHEET, bounds: { ...SHEET.bounds, y: undefined } }],
  ['.bounds.x = "200"', { ...SHEET, bounds: { ...SHEET.bounds, x: '200' } }],
  ['.bounds.width = 0', { ...SHEET, bounds: { ...SHEET.bounds, width: 0 } }],
  ['.bounds.height = -1', { ...SHEET, bounds: { ...SHEET.bounds, height: -1 } }],
  ['.bounds.width = "1600"', { ...SHEET, bounds: { ...SHEET.bounds, width: '1600' } }],
  ['del(.is_focused)', { ...SHEET, is_focused: undefined }],
  ['del(.visible)', { ...SHEET, visible: undefined }],
  ['.is_focused = "false"', { ...SHEET, is_focused: 'false' }],
  ['.visible = "false"', { ...SHEET, visible: 'false' }],
]

// A list that leaves something out: a missing x or y never counts as zero, and an odd window may still have the right app
test.each(
  CHANGES.flatMap(([change, window]) => ['--shot', '--expect'].map((by) => [by, change, window] as const)),
)(
  'dw click-xy %s refuses the fresh inventory after %s and restores the Mirror',
  async (by, _change, window) => {
    // Arrange
    const { scratch } = sheet()
    const png = await shotOf(scratch)
    scratch.write('fresh-windows', JSON.stringify({ ok: true, data: [window] }))
    // Act
    const { status } =
      by === '--shot'
        ? await clickOn(scratch, png, '130,325')
        : await scratch.dw('click-xy', '360,459', '--in', 'Sheet', '--expect', 'B4')
    // Assert
    expect(status).toBe(1)
    expect([scratch.read('read-fresh'), actions(scratch), mirrorHidden(scratch)]).toEqual(['', [], false])
  },
)

// A window left of the primary display
test('dw click-xy --shot maps the pixel from a negative window origin', async () => {
  // Arrange
  const { scratch } = sheet()
  const png = await shotOf(scratch)
  scratch.write('fresh-windows', list({ ...SHEET, bounds: { ...SHEET.bounds, x: -200, y: 0 } }))
  // Act
  const { status } = await clickOn(scratch, png, '130,325')
  // Assert
  expect([status, mirrorHidden(scratch)]).toEqual([0, false])
  expect(actions(scratch)).toEqual(['--headed mouse-click --xy -40,399'])
})

test('dw click-xy reports a failed click with its error code and a nonzero status', async () => {
  // Arrange
  const { scratch } = sheet()
  const png = await shotOf(scratch)
  scratch.write('fails', '')
  // Act
  const { status, output } = await clickOn(scratch, png, '130,325')
  // Assert
  expect([status, output]).toEqual([1, '{"ok":false,"error":"CLICK_FAILED"}\n'])
  expect(mirrorHidden(scratch)).toBe(false)
})

test('dw shot removes a partial capture without disturbing an earlier shot', async () => {
  // Arrange
  const { scratch } = sheet()
  const png = await shotOf(scratch)
  scratch.program('screencapture', 'echo partial > "$5"; exit 1')
  // Act
  const { status, output } = await scratch.dw('shot', 'w-1928')
  // Assert
  expect([status, output]).toEqual([1, 'dw: could not capture w-1928\n'])
  expect(readdirSync(scratch.at('shots'))).toEqual([path.basename(path.dirname(png))])
})

// Value: protects=a click by coordinates lands on the page, and not on the Mirror or a Note that float above every app
//   fails_when=the click goes out without mirror-suspend, or the file stays after it
//   no_claim=that the HUD hides what floats while the file is there (W9)
test('dw click-xy hides the Mirror and the Note for the click (mirror-suspend) and shows them again after it', async () => {
  // Arrange
  const { scratch } = sheet()
  scratch.program(
    'agent-desktop',
    `if [ "$1" = list-windows ]; then echo '${list(SHEET)}'; exit; fi
[ ! -e "$DW_HOME/mirror-suspend" ] || echo "$*" > "$DW_HOME/clicked-while-hidden"
echo '{"ok":true}'`,
  )
  // Act
  const { status, output } = await scratch.dw('click-xy', '100,200', '--in', 'Sheet')
  // Assert
  expect([status, output]).toEqual([0, '{"ok":true,"error":null}\n'])
  expect(scratch.read('clicked-while-hidden')).toBe('--headed mouse-click --xy 100,200\n')
  expect(mirrorHidden(scratch)).toBe(false)
})
