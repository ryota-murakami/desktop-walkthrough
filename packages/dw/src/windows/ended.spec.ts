import { existsSync } from 'node:fs'

import { expect, test } from 'vitest'

import { isAlive } from '../os/process.ts'
import { eventually, standWhile } from '../testing/scratch.ts'
import { demonstration, list } from './standIns.ts'

const FOCUSED = list({
  id: 'w-42',
  app_name: 'TextEdit',
  is_focused: true,
  visible: true,
  bounds: { x: 0, y: 0, width: 800, height: 600 },
})

// Value: protects=no key and no mouse button of the user's Mac stays down when a dw is ended in the middle of its event
//   fails_when=the signal cuts agent-desktop off between down and up, dw ends before the event is over (at a second signal,
//   too), or the Mirror comes
//   back over the app while the click is still on its way; no_claim=how long the real agent-desktop takes for one
test.each([
  [['press', 'cmd+c', '--in', 'TextEdit']],
  [['click-xy', '100,200', '--in', 'TextEdit']],
  [['ad', 'press', 'cmd+c', '--app', 'TextEdit']],
  [['ad', 'mouse-click', '--xy', '100,200']],
])('a dw %s that is ended in the middle of its event waits until the event is over', async (args) => {
  // Arrange
  const { scratch } = demonstration()
  scratch.program(
    'agent-desktop',
    `if [ "$1" = list-windows ]; then echo '${FOCUSED}'; exit; fi
cd "$DW_HOME"; echo down >> event
${standWhile('[ ! -e go-on ]')}
[ ! -e mirror-suspend ] || echo hidden >> event
echo up >> event; echo '{"ok":true}'`,
  )
  const acting = scratch.start(args)
  await eventually(() => scratch.read('event') === 'down\n')
  // Act
  // Two, as from a user who presses Ctrl-C again
  process.kill(acting.pid, 'SIGTERM')
  await new Promise((resolve) => setTimeout(resolve, 100))
  if (isAlive(acting.pid)) process.kill(acting.pid, 'SIGTERM')
  await new Promise((resolve) => setTimeout(resolve, 100))
  const early = scratch.read('event')
  scratch.write('go-on', '')
  const { status } = await acting.done
  // Assert
  expect([status, early]).toEqual([143, 'down\n'])
  expect(scratch.read('event')).toBe(args[0] === 'click-xy' ? 'down\nhidden\nup\n' : 'down\nup\n')
  expect(existsSync(scratch.at('mirror-suspend'))).toBe(false)
})

// Value: protects=a field or the clipboard gets the text that was piped to dw ad
//   fails_when=agent-desktop reads nothing and still says ok: the agent goes on as if the text had arrived
test('dw ad gives agent-desktop the standard input of dw', async () => {
  // Arrange
  const { scratch } = demonstration()
  scratch.program('agent-desktop', `cat > "$DW_HOME/piped"; echo '{"ok":true}'`)
  // Act
  await scratch.start(['ad', 'clipboard-set', '--stdin'], { input: '貼り付ける文' }).done
  // Assert
  expect(scratch.read('piped')).toBe('貼り付ける文')
})
