import { expect, test } from 'vitest'

import { DebugWalkthrough } from './testing.ts'

/** What dw debug layout keeps for a display of 1728 x 1117 points without a Dock. */
const KEPT = {
  browser: [0, 33, 725, 694],
  ide: [725, 33, 1003, 1084],
  note: { anchor: [0, 735, 1, 1], width: 703 },
}

// Value: protects=issue 50: the browser on the left, the IDE on the right, and under the browser a strip for the Note
//   fails_when=a window lies over another or over the strip, or layout.json differs from what was placed
//   seam=agent-desktop only notes what it is told; no_claim=that the windows take the frames they are given
test("dw debug layout places the Debug browser and the IDE side by side and keeps the Note's place under the browser", async () => {
  // Arrange
  const debugging = await DebugWalkthrough.start()
  // Act
  const { status, output } = await debugging.debug('layout', 'w-7', 'w-9')
  // Assert
  expect([status, output]).toEqual([0, 'debug layout: browser 725x694 | note under it | ide 1003x1084\n'])
  expect(debugging.moves()).toEqual([
    'move-window --window-id w-7 --x 0 --y 33',
    'resize-window --window-id w-7 --width 725 --height 694',
    'move-window --window-id w-9 --x 725 --y 33',
    'resize-window --window-id w-9 --width 1003 --height 1084',
  ])
  expect(debugging.state('layout')).toEqual(KEPT)
  expect(debugging.scratch.read('debug/browser-window')).toBe('w-7\n')
})

// Value: protects=issues 53 and 55: a window that kept its own size fails the layout, and the Note's place stays that of the
//   layout before; the browser's window is remembered for the picture of a Pause
//   fails_when=the layout says done, or the Note goes under a browser frame that no window took
//   seam=the windows of the stand-in keep their size; no_claim=a real app's least size
test("dw debug layout exits 1 when a window kept its own size, remembers the browser's window and keeps the Note's place", async () => {
  // Arrange
  const debugging = await DebugWalkthrough.start()
  await debugging.succeeds('layout', 'w-7', 'w-9')
  debugging.scratch.write('debug/browser-window', 'w-1\n')
  // Act
  const { status, output } = await debugging.debug('layout', 'w-7', 'w-9', '--browser', '50')
  // Assert
  expect(status).toBe(1)
  // Each window that did not take its frame is said: the one after it is placed all the same
  expect(output.match(/the app did not take that place and size/g)).toHaveLength(2)
  expect(debugging.scratch.read('debug/browser-window')).toBe('w-7\n')
  expect(debugging.state('layout')).toEqual(KEPT)
})

// Value: protects=issue 59: a window that took its size and not its place fails the layout too
//   fails_when=only the size is read back: the browser sits 40 points to the right, and the Note covers its left edge
//   no_claim=an app that refuses a place: none was seen to
test("dw debug layout exits 1 when a window took its size and not its place, and keeps the Note's place", async () => {
  // Arrange: the layout before is none that this call would save
  const debugging = await DebugWalkthrough.start()
  const before = { ...KEPT, note: { ...KEPT.note, width: 710 } }
  debugging.scratch.write('debug/layout.json', JSON.stringify(before))
  const window = { visible: true, pid: debugging.chrome }
  debugging.listWindows([
    { ...window, id: 'w-7', app_name: 'Google Chrome', bounds: { x: 40, y: 33, width: 725, height: 694 } },
    { ...window, id: 'w-9', app_name: 'PhpStorm', bounds: { x: 725, y: 33, width: 1003, height: 1084 } },
  ])
  // Act
  const { status, output } = await debugging.debug('layout', 'w-7', 'w-9')
  // Assert
  expect(status).toBe(1)
  expect(output).toContain(
    'debug layout: w-7 is 725x694 at 40,33, not 725x694 at 0,33: the app did not take that place and size\n',
  )
  expect(debugging.state('layout')).toEqual(before)
})

// Value: protects=a layout that the user ends in the middle keeps the Note's place of the layout before
//   fails_when=the next Note goes under a browser frame that no window has
//   seam=the user presses Stop as agent-desktop moves the browser; no_claim=the Stop button itself
test("dw debug layout ended by the gate while it moves the windows keeps the Note's place of the layout before", async () => {
  // Arrange
  const debugging = await DebugWalkthrough.start()
  debugging.scratch.write('debug/layout.json', JSON.stringify(KEPT))
  debugging.scratch.program(
    'agent-desktop',
    `case "$1" in
  list-windows) cat "$DW_HOME/windows" ;;
  list-displays) echo '{"data":[{"is_primary":true,"bounds":{"width":1728,"height":1117}}]}' ;;
  move-window) echo on > "$DW_HOME/bridge/stop" ;;
esac`,
  )
  // Act
  const { status } = await debugging.debug('layout', 'w-7', 'w-9', '--browser', '50')
  // Assert
  expect([status, debugging.moves()]).toEqual([130, ['move-window --window-id w-7 --x 0 --y 33']])
  expect(debugging.state('layout')).toEqual(KEPT)
})

// Value: protects=the room of a Dock at the bottom is a whole number of points also when its tiles are stored with a fraction, and
//   84 when their size is no number
//   fails_when=the sum fails on 35.4, and dw debug layout stops with a usage error whenever the Dock stays on screen
//   seam=defaults is a stand-in; no_claim=the Dock's real height beyond its tiles and 20 points
test('the room of the Dock is a whole number for a tile size with a fraction, and that of 64 for one that is no number', async () => {
  // Arrange
  const debugging = await DebugWalkthrough.start()
  const heightWithTiles = async (tiles: string): Promise<number> => {
    const setting = `case "$3" in autohide) echo 0 ;; orientation) echo bottom ;; tilesize) echo ${tiles} ;; esac`
    debugging.scratch.program('defaults', setting)
    const { output } = await debugging.debug('layout', 'w-7', 'w-9')
    return Number(/ide [0-9]+x([0-9]+)$/m.exec(output)?.[1])
  }
  // Act
  const fraction = await heightWithTiles('35.4')
  const noNumber = await heightWithTiles('big')
  // Assert: of the 1084 points under the menu bar
  expect([1084 - fraction, 1084 - noNumber]).toEqual([55, 84])
})
