import { readdirSync, readFileSync, rmSync } from 'node:fs'
import path from 'node:path'

import { expect, test } from 'vitest'

import { holdLock } from '../os/lock.ts'
import type { Scratch } from '../testing/scratch.ts'
import { eventually } from '../testing/scratch.ts'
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

// Value: protects=a key that names no app goes where it was meant to; fails_when=the user clicks into another app with the field
//   open, and `dw ad press return` sends the message they were writing there; seam=agent-desktop's list of windows
test.each([
  { goes: 'another window', args: ['ad', 'press', 'return'], status: 75, sent: [] },
  { goes: 'the same window', args: ['ad', 'press', 'return'], status: 0, sent: ['press return'] },
  {
    goes: 'another window',
    args: ['ad', 'press', 'return', '--app', 'Code'],
    status: 0,
    sent: ['press return --app Code'],
  },
  { goes: 'another window', args: ['ad', 'click', '@s8f3k2p9:e5'], status: 0, sent: ['click @s8f3k2p9:e5'] },
])('dw $args.1 $args.2 after a question, with the focus in $goes, ends with $status', async (each) => {
  // Arrange
  const { scratch } = demonstration()
  scratch.program(
    'agent-desktop',
    `if [ "$1" = list-windows ]; then
  if [ -e "$DW_HOME/elsewhere" ]; then echo '${list({ ...EDITOR, is_focused: false }, { id: 'w-7', app_name: 'Chat', visible: true, is_focused: true, bounds: { height: 600 } })}'; else echo '${FOCUSED}'; fi
  touch "$DW_HOME/looked"
  exit 0
fi
echo '{"ok":true}'`,
  )
  const close = await fieldOpens(scratch)
  // Act
  const pressing = scratch.start(each.args)
  // It has seen where the focus was, unless the command names its target and need not look
  if (each.status === 75 || each.goes === 'the same window')
    await eventually(() => scratch.read('looked') !== undefined)
  await rest(200)
  if (each.goes === 'another window') scratch.write('elsewhere', '')
  close()
  const { status, stderr } = await pressing.done
  // Assert
  expect([status, actions(scratch)]).toEqual([each.status, each.sent])
  if (each.status === 75) {
    expect(stderr).toContain('another window may have the focus now')
    // The key display shows what was sent, and nothing was
    expect(scratch.read('keycast')).toBeUndefined()
  }
})

// Value: protects=two dw at once: the second waits for the act of the first, and then its key goes out; fails_when=that wait counts
//   as a question of the user, and the key ends with 75 and a reason that is not true; seam=the lock, taken by the test
test('dw ad press waits for the act of another dw and is sent after it', async () => {
  // Arrange
  const { scratch } = demonstration()
  inFront(scratch)
  const act = await holdLock(scratch.call().dw, scratch.at('bridge/input.lock'), { wait: 5 })
  // Act
  const pressing = scratch.start(['ad', 'press', 'return'])
  await rest(600)
  const during = actions(scratch)
  act?.release()
  const { status, stderr } = await pressing.done
  // Assert
  expect(during).toEqual([])
  expect([status, stderr]).toEqual([0, ''])
  expect(actions(scratch)).toEqual(['press return'])
})

// Value: protects=a message sent while a question is written is read before the agent acts; fails_when=the command takes the
//   message for one that was there before, and sends its key; seam=a line in the inbox during the wait
test('a message that comes while a command waits for a question ends it', async () => {
  // Arrange
  const { scratch } = demonstration()
  inFront(scratch)
  const close = await fieldOpens(scratch)
  const pressing = scratch.start(['press', 'cmd+k', '--in', 'Code'])
  await rest(400)
  // Act
  scratch.write(
    'bridge/inbox.jsonl',
    `${scratch.read('bridge/inbox.jsonl') ?? ''}{"text":"先にテストを見せて"}\n`,
  )
  close()
  const { status, stderr } = await pressing.done
  // Assert
  expect([status, actions(scratch)]).toEqual([75, []])
  expect(stderr).toContain('the user sent a message in the HUD')
})

// Value: protects=Stop and a message count while a question is written; fails_when=the command waits on after Stop
test('Stop ends a command that waits for a question', async () => {
  // Arrange
  const { scratch } = demonstration()
  inFront(scratch)
  const close = await fieldOpens(scratch)
  const pressing = scratch.start(['press', 'cmd+k', '--in', 'Code'])
  await rest(300)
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
