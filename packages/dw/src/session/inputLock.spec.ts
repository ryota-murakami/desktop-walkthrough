import { chmodSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import path from 'node:path'

import { expect, test } from 'vitest'

import type { Dw } from '../dw.ts'
import { Exit } from '../exit.ts'
import { holdLock } from '../os/lock.ts'
import type { Scratch } from '../testing/scratch.ts'
import { eventually } from '../testing/scratch.ts'
import { ad } from '../windows/ad.ts'
import { press } from '../windows/press.ts'
import { actions, demonstration, list, user } from '../windows/standIns.ts'

const EDITOR = { id: 'w-42', app_name: 'Code', visible: true, bounds: { height: 800 } }
const FOCUSED = list({ ...EDITOR, is_focused: true })

/** The user opens the Question field, and closes it: what the HUD does to `dw` meanwhile. */
async function fieldOpens(scratch: Scratch): Promise<() => void> {
  scratch.write('side-typing', '')
  const { dw } = scratch.call()
  const lock = await holdLock(dw, scratch.at('bridge/input.lock'), { wait: 5 })
  return () => {
    rmSync(scratch.at('side-typing'), { force: true })
    lock?.release()
  }
}

/** agent-desktop with this window in front, which takes every action. */
const inFront = (scratch: Scratch, windows = FOCUSED): void =>
  scratch.program('agent-desktop', `[ "$1" = list-windows ] && echo '${windows}' || echo '{"ok":true}'`)

const rest = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

/**
 * A command of `dw` in the test's own process, which says when it begins to wait. A `dw` of its own takes a second to start on a
 * busy Mac: what the test does meanwhile would be over before it looks.
 */
function runs(
  scratch: Scratch,
  command: (dw: Dw) => Promise<number>,
): { waits: Promise<void>; done: Promise<{ status: number; said: string }> } {
  let hears = (): void => {}
  const waits = new Promise<void>((resolve) => (hears = resolve))
  const sleep = (ms: number): Promise<void> => {
    hears()
    return rest(ms)
  }
  const done = command(scratch.call({ sleep }).dw).then(
    (status) => ({ status, said: '' }),
    (error: unknown) => {
      if (error instanceof Exit) return { status: error.status, said: error.message }
      throw error
    },
  )
  return { waits, done }
}

// Value: protects=issue 320: a question does not cost the demonstration, and no key of the agent lands in it
//   fails_when=the command ends with 75, sends its key while the field is open, or never goes on
//   seam=a stand-in HUD; no_claim=the field itself (W420, W421)
test('a command waits while the user writes a question, inside a demonstration too, and goes on after it', async () => {
  // Arrange
  const { scratch } = demonstration()
  inFront(scratch)
  const close = await fieldOpens(scratch)
  // Act
  const pressing = scratch.start(['press', 'cmd+k', '--in', 'Code'])
  await rest(600)
  const during = actions(scratch)
  const closedAt = Date.now()
  close()
  const { status } = await pressing.done
  // Assert
  expect(during).toEqual([])
  expect(status).toBe(0)
  expect(actions(scratch)).toEqual(['press cmd+k --app Code'])
  expect(Date.now() - closedAt).toBeLessThan(1500)
  expect(scratch.read('bridge/demonstration')).toBeDefined()
})

// Value: protects=the field that opens between the look and the key: the key goes only where the look said it would
//   fails_when=the key is sent into another app, which the user went to after their question
//   seam=the lock taken by the test right after the look; no_claim=how fast it is
test('a key is looked at again when a question came between the look and the key', async () => {
  // Arrange: the field opens as agent-desktop says that the editor has the focus
  const { scratch } = demonstration()
  scratch.program(
    'agent-desktop',
    `if [ "$1" = list-windows ]; then
  if [ -e "$DW_HOME/elsewhere" ]; then echo '${list({ ...EDITOR, is_focused: false })}'; else echo '${FOCUSED}'; fi
  [ -e "$DW_HOME/looked" ] || { touch "$DW_HOME/side-typing" "$DW_HOME/looked"; }
  exit 0
fi
echo '{"ok":true}'`,
  )
  // Act
  const pressing = scratch.start(['press', 'cmd+k', '--in', 'Code'])
  await eventually(() => scratch.read('looked') !== undefined)
  await rest(300)
  scratch.write('elsewhere', '')
  rmSync(scratch.at('side-typing'))
  const { status, stderr } = await pressing.done
  // Assert
  expect([status, actions(scratch)]).toEqual([1, []])
  expect(stderr).toContain('Code is not focused')
})

// Value: protects=a key goes where it was meant to; fails_when=the user clicks into another app, window or field with the field open,
//   and `dw ad press return` sends the message they were writing there; seam=agent-desktop's stand-in
//   no_claim=that agent-desktop refuses a window that has lost the focus
test.each([
  { args: ['press', 'return'], status: 75, sent: [] },
  // The key goes to whichever window of the app has the focus
  { args: ['press', 'return', '--app', 'Code'], status: 75, sent: [] },
  // Its steps name their places, and `dw` does not read them
  { args: ['batch', '--window-id', 'w-42'], status: 75, sent: [] },
  { args: ['press', 'return', '--window-id', 'w-42'], status: 0, sent: ['press return --window-id w-42'] },
  { args: ['click', '@s8f3k2p9:e5'], status: 0, sent: ['click @s8f3k2p9:e5'] },
])('dw ad $args ends with $status after a question', async (each) => {
  // Arrange
  const { scratch } = demonstration()
  inFront(scratch)
  const close = await fieldOpens(scratch)
  // Act
  const pressing = runs(scratch, (dw) => ad(dw, each.args))
  await pressing.waits
  close()
  const { status, said } = await pressing.done
  // Assert
  expect([status, actions(scratch)]).toEqual([each.status, each.sent])
  if (each.status === 75) {
    expect(said).toContain('the focus may be somewhere else now')
    expect(said.includes('name the place: --window-id')).toBe(each.args[0] !== 'batch')
    // The key display shows what was sent, and nothing was
    expect(scratch.read('keycast')).toBeUndefined()
  }
})

// Value: protects=two dw at once: the second waits for the act of the first, which may move the focus; fails_when=the key is sent while
//   the other one acts, or after it to wherever the focus is then; seam=the lock, taken by the test
test('dw ad press that waited for the act of another dw sends nothing without a target, and its key with one', async () => {
  // Arrange
  const { scratch } = demonstration()
  inFront(scratch)
  const act = await holdLock(scratch.call().dw, scratch.at('bridge/input.lock'), { wait: 5 })
  // Act
  const untargeted = runs(scratch, (dw) => ad(dw, ['press', 'return']))
  const targeted = runs(scratch, (dw) => ad(dw, ['press', 'tab', '--window-id', 'w-42']))
  await Promise.all([untargeted.waits, targeted.waits])
  const during = actions(scratch)
  act?.release()
  const ends = [await untargeted.done, await targeted.done]
  // Assert
  expect(during).toEqual([])
  expect(ends.map(({ status }) => status)).toEqual([75, 0])
  expect(ends[0]?.said).toContain('or for another dw command')
  expect(actions(scratch)).toEqual(['press tab --window-id w-42'])
})

// Value: protects=the usual way of a question: the Bridge holds the command back before dw begins, and the question is over by then
//   fails_when=dw sees no question and sends the key to the window that the user went to; seam=the mark as the Bridge leaves it
//   no_claim=that the Bridge writes it (hooks/register.test.ts)
test('a key without a target is not sent after the Bridge held it back for a question', async () => {
  const { scratch } = demonstration()
  inFront(scratch)
  scratch.write('bridge/held-for-question.1-1', '')
  const untargeted = await scratch.start(['ad', 'press', 'return']).done
  const targeted = await scratch.start(['ad', 'press', 'return', '--window-id', 'w-42']).done
  expect([untargeted.status, targeted.status]).toEqual([75, 0])
  expect(untargeted.stderr).toContain('the focus may be somewhere else now')
  expect(actions(scratch)).toEqual(['press return --window-id w-42'])
  // A session that ended left it: it must not hold every key back for good
  scratch.age('bridge/held-for-question.1-1', 90)
  expect((await scratch.start(['ad', 'press', 'escape']).done).status).toBe(75)
  scratch.age('bridge/held-for-question.1-1', 200)
  expect((await scratch.start(['ad', 'press', 'tab']).done).status).toBe(0)
})

// Value: protects=the same when the folder of the marks cannot be listed; fails_when=an error reads as "no command was held", and the
//   key goes to the window that the user went to; seam=a folder without the right to list it
test('a key without a target is not sent when the folder of the marks cannot be read', async () => {
  const { scratch } = demonstration()
  inFront(scratch)
  const bridge = scratch.at('bridge')
  chmodSync(bridge, 0o300)
  const untargeted = await scratch.start(['ad', 'press', 'return']).done
  chmodSync(bridge, 0o700)
  expect(untargeted.status).toBe(75)
  expect(actions(scratch)).toEqual([])
})

// Value: protects=Stop counts until the key goes out; fails_when=it is pressed while dw looks once more at the focus after its wait, and
//   the key is sent all the same; seam=the lock taken by the test, and agent-desktop's list of windows
test('a key is not sent when the user presses Stop during the last look at the focus', async () => {
  // Arrange: another dw acts, and Stop comes with the first look after that
  const { scratch } = demonstration()
  scratch.program(
    'agent-desktop',
    `if [ "$1" = list-windows ]; then
  if [ -e "$DW_HOME/free" ]; then echo on > "$DW_HOME/bridge/stop"; fi
  echo '${FOCUSED}'
  exit 0
fi
echo '{"ok":true}'`,
  )
  const act = await holdLock(scratch.call().dw, scratch.at('bridge/input.lock'), { wait: 5 })
  // Act
  const pressing = runs(scratch, (dw) => press(dw, ['cmd+k', '--in', 'Code']))
  await pressing.waits
  scratch.write('free', '')
  act?.release()
  const { status } = await pressing.done
  // Assert
  expect([status, actions(scratch)]).toEqual([130, []])
})

// Value: protects=the key display shows what was sent; fails_when=a key is shown before the wait in which a question begins, and then
//   it is not sent; seam=the lock, taken by the test
test('a key is not shown when a question begins while it waits', async () => {
  // Arrange
  const { scratch } = demonstration()
  inFront(scratch)
  const act = await holdLock(scratch.call().dw, scratch.at('bridge/input.lock'), { wait: 5 })
  // Act
  const pressing = runs(scratch, (dw) => ad(dw, ['press', 'return']))
  await pressing.waits
  scratch.write('side-typing', '')
  act?.release()
  await rest(200)
  rmSync(scratch.at('side-typing'))
  const { status } = await pressing.done
  // Assert
  expect([status, actions(scratch), scratch.read('keycast')]).toEqual([75, [], undefined])
})

// Value: protects=a message sent while a question is written is read before the agent acts; fails_when=the command takes the
//   message for one that was there before, and sends its key; seam=a line in the inbox during the wait
test('a message that comes while a command waits for a question ends it', async () => {
  // Arrange
  const { scratch } = demonstration()
  inFront(scratch)
  const close = await fieldOpens(scratch)
  const pressing = runs(scratch, (dw) => press(dw, ['cmd+k', '--in', 'Code']))
  await pressing.waits
  // Act
  scratch.write(
    'bridge/inbox.jsonl',
    `${scratch.read('bridge/inbox.jsonl') ?? ''}{"text":"先にテストを見せて"}\n`,
  )
  close()
  const { status, said } = await pressing.done
  // Assert
  expect([status, actions(scratch)]).toEqual([75, []])
  expect(said).toContain('the user sent a message in the HUD')
})

// Value: protects=Stop and a message count while a question is written; fails_when=the command waits on after Stop
test('Stop ends a command that waits for a question', async () => {
  // Arrange
  const { scratch } = demonstration()
  inFront(scratch)
  const close = await fieldOpens(scratch)
  const pressing = runs(scratch, (dw) => press(dw, ['cmd+k', '--in', 'Code']))
  await pressing.waits
  // Act
  scratch.write('bridge/stop', 'on\n')
  const { status } = await pressing.done
  close()
  // Assert
  expect([status, actions(scratch)]).toEqual([130, []])
  expect(user.stops).toContain('stop')
})

/** What acts on another app: agent-desktop's words, the HUD's modes, and the scripts for Terminal. */
const ACTS = [
  /desktop\(dw, args, \{ stdin/,
  /'press',/,
  /'mouse-click'/,
  /'click', ref/,
  /'launch', app/,
  /'focus-window'/,
  /'move-window'/,
  /'resize-window'/,
  /'--show-window'/,
  /'--raise-window'/,
  /'--leave-full-screen'/,
  /'--focus-project'/,
  /'ActivateProjectToolWindow'/,
  /input: SEND\b/,
  /input: SELECT_TAB\b/,
  /'tell application "Terminal" to do script/,
  /close window id/,
]

// Value: protects=the next act somebody adds: outside the lock its keys can land in the user's question
//   fails_when=a program that acts is run without withInput; seam=the text of the sources
//   no_claim=an act in other words than these
test('every program that acts on another app is run inside withInput', () => {
  // Arrange
  const root = path.join(import.meta.dirname, '..')
  const sources = readdirSync(root, { recursive: true, encoding: 'utf8' }).filter(
    (file) => file.endsWith('.ts') && !/\.spec\.ts$|testing|standIn/.test(file),
  )
  // Act
  const found = sources.flatMap((file) => {
    const text = readFileSync(path.join(root, file), 'utf8').replace(/^\s*(?:\*|\/\/|\/\*\*).*$/gm, '')
    return ACTS.flatMap((act) =>
      [...text.matchAll(new RegExp(act, 'g'))].map(({ index }) => {
        // The call stands around the words or right after them
        const isInside = text.slice(Math.max(0, index - 200), index + 400).includes('withInput(')
        return { file, act: act.source, isInside, line: text.slice(0, index).split('\n').length }
      }),
    )
  })
  // Assert
  expect(found.length).toBeGreaterThanOrEqual(ACTS.length)
  expect(found.filter(({ isInside }) => !isInside)).toEqual([])
})
