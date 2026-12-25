import { mkdirSync } from 'node:fs'

import { expect, test } from 'vitest'

import type { Outcome, Scratch } from '../testing/scratch.ts'
import { debuggerProgram } from '../testing/walkthrough.ts'
import { demonstration, user } from './standIns.ts'

const PROFILE = 'JavaScriptDebugger/chrome-profiles/1/test'

/**
 * An IDE that attaches a session and opens a Chrome with two windows on the left of a measured Default Layout: w-7 is small,
 * w-42 reaches from the menu bar to the Dock.
 *
 * @param inventory - What agent-desktop answers to list-windows, as shell text: `cat windows` gives both windows.
 * @param chrome - False for an IDE whose Chrome never starts.
 */
function attaching(inventory: string, chrome = true): Scratch {
  const { scratch } = demonstration()
  const window = { app_name: 'Google Chrome', pid: 1234, visible: true, is_focused: false }
  scratch.write(
    'layout.json',
    JSON.stringify({ pid: process.pid, primary: true, screen: [0, 0, 1728, 1117], top: 60, bottom: 1027 }),
  )
  scratch.write(
    'windows',
    JSON.stringify({
      ok: true,
      data: [
        { ...window, id: 'w-7', bounds: { x: 920, y: 30, width: 730, height: 522 } },
        { ...window, id: 'w-42', is_focused: true, bounds: { x: 38, y: 30, width: 816, height: 997 } },
      ],
    }),
  )
  const profile = scratch.writeAt(`${scratch.folder}/PhpStorm2026.3/${PROFILE}/DevToolsActivePort`, '41234\n')
  scratch.program(
    'ps',
    chrome
      ? `case "$1" in -axww) echo '1234 /Applications/Google Chrome --user-data-dir=${profile.replace('/DevToolsActivePort', '')}' ;; esac`
      : ':',
  )
  debuggerProgram(
    scratch,
    `case "$1" in
  attach)
    echo '{"fe":{"ideBrowserProfile":"test","ide":"phpstorm"}}' > "$DW_DEBUG_STATE_DIR/sessions.json"
    echo 'debug attach: fe running' ;;
  browser-record) touch "$DW_HOME/browser-recorded" ;;
  *) exit 1 ;;
esac`,
  )
  mkdirSync(scratch.at('debug'))
  scratch.program(
    'agent-desktop',
    `cd "$DW_HOME"
case "$1" in
  list-windows) ${inventory} ;;
  move-window|resize-window)
    echo "$*" >> moves
    jq -c --arg id "$3" --arg call "$1" --argjson a "$5" --argjson b "$7" \\
      '(.data[] | select(.id == $id).bounds) += (if $call == "move-window" then {x:$a,y:$b} else {width:$a,height:$b} end)' \\
      windows > part && mv part windows ;;
esac`,
  )
  return scratch
}

const attach = (scratch: Scratch): Promise<Outcome> => scratch.dw('debug', 'attach', 'fe')

// Value: protects=issue 104: an attach keeps its session and its browser, and says that the browser could not be placed
//   fails_when=a list that failed gives a window that looks right, or a missing window counts as success
test.each([
  ['failed', 'exit 1', 1],
  ['partial', 'cat windows; exit 1', 1],
  ['empty', ':', 1],
  ['rejected', `jq '.ok = false' windows`, 1],
  ['stop-failed', `${user.stops}; exit 1`, 130],
])(
  'dw debug attach keeps the browser and refuses an unverified move (%s)',
  async (_inventory, answer, wanted) => {
    // Arrange
    const scratch = attaching(answer)
    // Act
    const { status } = await attach(scratch)
    // Assert
    expect(status).toBe(wanted)
    expect([scratch.read('browser-recorded'), scratch.read('moves')]).toEqual(['', undefined])
  },
)

// The IDE's Chrome is waited for: 10 s
test('dw debug attach also reports failed placement if Chrome never starts', async () => {
  // Arrange
  const scratch = attaching('cat windows', false)
  // Act
  const { status, output } = await attach(scratch)
  // Assert
  expect(status).toBe(1)
  expect(output).toContain('was not found')
  expect(output).toContain('cannot place the Debug browser in Default Layout. The session is attached.')
  expect(scratch.read('moves')).toBeUndefined()
})

// Value: protects=issue 104: Chrome can give its port before its window is there, and the largest window is the page
//   fails_when=a part of the list is fitted, or both windows are
test.each([
  ['partial-browser', `jq 'del(.data[1])' windows; exit 1`],
  ['late-browser', `echo '{"data":[]}'; exit 0`],
])(
  'dw debug attach waits for Chrome and fits only its largest visible window (%s)',
  async (_inventory, first) => {
    // Arrange: the first list comes before the window
    const scratch = attaching(`if [ ! -e starting ]; then touch starting; ${first}; fi; cat windows`)
    // Act
    const { status, output } = await attach(scratch)
    // Assert
    expect(status).toBe(0)
    expect(output).toContain('debug browser: w-42 pid 1234')
    const { data } = JSON.parse(scratch.read('windows')!) as { data: { bounds: { y: number } }[] }
    expect(data.map(({ bounds }) => bounds.y)).toEqual([30, 60])
  },
)
