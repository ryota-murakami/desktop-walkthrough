import { spawn, spawnSync } from 'node:child_process'
import { closeSync, constants, existsSync, openSync, readdirSync, rmSync } from 'node:fs'
import path from 'node:path'

import { expect, onTestFinished, test } from 'vitest'

import { Exit } from '../exit.ts'
import { type PreparedWait, preparedStepStatus } from '../session/preparedStep.ts'
import { eventually, makeScratch, SESSION, type Outcome, type Scratch } from '../testing/scratch.ts'
import { refuseStepOfAnother } from './dialog.ts'
import { runStep } from './runStep.ts'
import {
  arm,
  armAgain,
  type Asking,
  dialogOf,
  dialogWalkthrough,
  press,
  pressAndCrash,
  received,
  send,
  stepIs,
  stepOf,
  YES,
} from './testing.ts'

const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

/** `chflags uchg`: macOS refuses to replace the file. The function it gives takes that back. */
function lockFile(file: string): () => void {
  spawnSync('/usr/bin/chflags', ['uchg', file])
  return () => void spawnSync('/usr/bin/chflags', ['nouchg', file])
}

/** A walkthrough whose steps run BODY, and the words of its Note. */
function armable(body = 'echo "the step ran"'): Scratch {
  const { scratch } = dialogWalkthrough()
  stepIs(scratch, body)
  return scratch
}
const NOTE = ['note', 'next']

// Value: protects=issue 80: a Draft in the Input box leaves the Next dialog alone
//   fails_when=typing alone ends the wait, or keeps the step from running once it has ended
//   no_claim=that the HUD says typing for a Draft
test('wait-user --then still runs the step once on 次へ after typing ends', async () => {
  // Arrange
  const scratch = armable()
  const { dialog, done } = await arm(scratch, NOTE)
  // Act
  scratch.write('typing', '')
  await pause(300)
  rmSync(scratch.at('typing'))
  press(scratch, dialog)
  const { status, stdout } = await done
  // Assert
  expect([status, stdout, received(scratch)]).toEqual([0, `${YES}the step ran\n`, NOTE])
})

test('wait-user --then waits through a Draft and exits 76 on the sent Prompt', async () => {
  // Arrange
  const scratch = armable()
  const { dialog, done } = await arm(scratch, NOTE)
  // Act
  scratch.write('typing', '')
  await pause(300)
  send(scratch, 'question')
  const { status, stdout } = await done
  // Assert
  expect([status, stdout, received(scratch)]).toEqual([76, '', undefined])
  expect(dialogOf(scratch)?.id).toBe(dialog.id)
})

const ofAnother = (owner: string): string =>
  `dw wait-user: the walkthrough belongs to session "${owner}", not to this one: --then is not taken.\nFix: leave the HUD to that session, and answer in this chat.\n`
const OUTSIDE =
  'dw wait-user: the walkthrough was started outside a Claude Code session: --then is not taken.\nFix: leave the HUD to whoever started the walkthrough, and answer in this chat.\n'

const CARD_B = '{"id": "dialog-b", "text": "読んでください", "ok": "次へ", "no": "", "read": true}\n'

/**
 * Takes a file away and puts it back, as fast as a process can, until the test ends. The signal 0 throws, and so ends it,
 * once the process of the tests is gone.
 */
async function flickers(scratch: Scratch, name: string): Promise<void> {
  const [file, held, ready] = [
    scratch.at(name),
    path.join(scratch.folder, 'held'),
    path.join(scratch.folder, 'ready'),
  ]
  const code = `const { renameSync, writeFileSync } = require('node:fs')
const [file, held, ready] = process.argv.slice(1)
writeFileSync(ready, '')
while (process.kill(${process.pid}, 0)) { renameSync(file, held); renameSync(held, file) }`
  const program = spawn(process.execPath, ['-e', code, file, held, ready], { stdio: 'ignore' })
  onTestFinished(() => void program.kill('SIGKILL'))
  await eventually(() => existsSync(ready))
}

// Value: protects=issue 185: only the session that owns the walkthrough arms a step: another one is refused before it writes
//   anything, and reads who owns the walkthrough
//   fails_when=--wait takes the Dialog and the waiter of the other walkthrough, --read opens a Dialog on it, an owner without a
//   session is named "", or the owner is read a second time for the words, after a dw end took the file away
//   seam=for that last one, the refusal as a function beside a program that takes the file away and puts it back
//   no_claim=the other commands of such a session
test('wait-user refuses --then from a session that does not own the walkthrough, names the owner its decision read (also when a dw end follows that read) or says that it was started outside a Claude Code session, and leaves its Dialog and waiter as they were; with no session on either side it arms the step', async () => {
  // Arrange
  const call = async (owner: string, ...args: string[]): Promise<unknown[]> => {
    const scratch = armable()
    scratch.write('bridge/owner', owner)
    // The Claude Code of that session runs
    scratch.write('owner.pid', String(process.ppid))
    if (args[0] === '--wait') {
      scratch.write('ask.json', CARD_B)
      scratch.write('ask-waiter', '99999 dialog-b')
    }
    const { status, output } = await scratch.dw('wait-user', ...args, '--until-answered', '--then', ...NOTE)
    return [status, output, scratch.read('ask.json'), scratch.read('ask-waiter'), received(scratch)]
  }
  // Act
  const again = await call('sess-b', '--wait')
  const fresh = await call('sess-b', '--next')
  const outside = await call('', '--next')
  // Neither the walkthrough nor the call has a session: scripts/dw-bench
  const bare = armable()
  bare.write('bridge/owner', '')
  bare.env['CLAUDE_CODE_SESSION_ID'] = undefined
  const armed = await arm(bare, NOTE)
  press(bare, armed.dialog)
  const ran = await armed.done
  // The owner's file comes and goes beside the look
  const flickering = makeScratch()
  flickering.own('sess-b')
  flickering.env['CLAUDE_CODE_SESSION_ID'] = 'sess-a'
  await flickers(flickering, 'bridge/owner')
  const { dw } = flickering.call()
  const said = new Set<string>()
  // A busy Mac can leave the other program standing through many looks: go on until the file was there once
  const end = Date.now() + 20_000
  for (let look = 0; look < 3000 || (!said.has(ofAnother('sess-b')) && Date.now() < end); look++) {
    try {
      refuseStepOfAnother(dw)
      said.add('taken')
    } catch (error) {
      if (!(error instanceof Exit)) throw error
      said.add(`${error.message}\n`)
    }
  }
  // Assert
  expect(again).toEqual([2, ofAnother('sess-b'), CARD_B, '99999 dialog-b', undefined])
  expect(fresh).toEqual([2, ofAnother('sess-b'), undefined, undefined, undefined])
  expect(outside).toEqual([2, OUTSIDE, undefined, undefined, undefined])
  expect([ran.status, received(bare)]).toEqual([0, NOTE])
  said.delete('taken')
  expect([...said]).toEqual([ofAnother('sess-b')])
})

// Value: protects=issue 185: the owner is read at every look of the wait: another session's dw go writes its generation a
//   moment before its name, so a wait can hold the new generation beside the old name
//   fails_when=the looks compare the generation alone; no_claim=how often a dw go falls into that moment
test('a prepared step (a Note, a page or a Pause) does not run once another session owns the walkthrough, also with the generation the wait read', async () => {
  // Act
  const ends = await Promise.all(
    (['note', 'explain', 'pause'] as const).map(async (kind) => {
      const scratch = armable()
      const { dialog, done } = await arm(scratch, stepOf(scratch, kind))
      scratch.write('bridge/owner', 'sess-b')
      press(scratch, dialog)
      const { status, stderr } = await done
      return [status, stderr.includes('the --then step did not run'), received(scratch)]
    }),
  )
  // Assert
  expect(ends).toEqual([77, 77, 77].map((status) => [status, true, undefined]))
})

/** Another session's dw go has finished, and its first Dialog is out: its generation, its name, its Dialog and its waiter. */
function anotherTakesOver(scratch: Scratch): void {
  scratch.write('bridge/watch.gen', 'generation-2\n')
  scratch.write('bridge/owner', 'sess-b')
  scratch.write('ask.json', CARD_B)
  scratch.write('ask-waiter', '99999 dialog-b')
  scratch.write('ask-step-file', 'dialog-b /drafts/b.txt')
}

const filesOfB = (scratch: Scratch): (string | undefined)[] =>
  ['ask.json', 'ask-waiter', 'ask-step-file'].map((name) => scratch.read(name))
const LEFT_AS_B_HAS_THEM = [CARD_B, '99999 dialog-b', 'dialog-b /drafts/b.txt']

/** The names in the state folder of a Dialog that is written and not published. */
const unpublished = (scratch: Scratch): string[] =>
  readdirSync(scratch.state).filter((name) => /^\.?ask\.json\../.test(name))

// Value: protects=issue 185: a step's Dialog goes out only while its session still owns the walkthrough, looked at again under
//   the lock that every Dialog goes out under
//   fails_when=the owner is looked at once: a dw go that finishes before the lock is had has its Dialog and waiter replaced
test("a --then dialog whose session lost the walkthrough while it waited for the Dialog's lock is refused, and the new walkthrough's dialog and waiter stay", async () => {
  // Arrange: the Dialog is written, and waits for the lock
  const scratch = armable()
  const release = scratch.hold('.ask-lock')
  const running = scratch.start(['wait-user', '--next', '--until-answered', '--then', ...NOTE])
  await eventually(() => unpublished(scratch).length > 0)
  // Act
  anotherTakesOver(scratch)
  release()
  const { status, output } = await running.done
  // Assert
  expect([status, output]).toEqual([2, ofAnother('sess-b')])
  expect([filesOfB(scratch), unpublished(scratch), received(scratch)]).toEqual([
    LEFT_AS_B_HAS_THEM,
    [],
    undefined,
  ])
})

// Value: protects=issue 185: the same for a step armed again: it becomes the Dialog's waiter under that lock
//   fails_when=--wait compares the Dialog's id alone under the lock, and takes the waiter and the kept file of a new Dialog
//   no_claim=a dw go of the same session, which the first look of the wait ends by its generation
test("a --then armed again with --wait after its session lost the walkthrough is refused under the Dialog's lock, and the new walkthrough's waiter and kept file stay", async () => {
  // Arrange: dw says that the HUD is hidden right before it asks for the lock
  const scratch = armable()
  scratch.write('hud-hidden', '⌃⌥H')
  scratch.write('ask.json', CARD_B.replace('dialog-b', 'dialog-a'))
  const file = scratch.writeAt(path.join(scratch.folder, 'next.txt'), '# 次\n')
  const release = scratch.hold('.ask-lock')
  const running = scratch.start(['wait-user', '--wait', '--until-answered', '--then', 'note', file])
  await eventually(() => running.output().includes('the user has hidden the HUD'))
  // Act
  anotherTakesOver(scratch)
  release()
  const { status, stderr } = await running.done
  // Assert
  expect(status).toBe(2)
  expect(stderr.endsWith(ofAnother('sess-b'))).toBe(true)
  expect([filesOfB(scratch), scratch.read('bridge/ask-started'), received(scratch)]).toEqual([
    LEFT_AS_B_HAS_THEM,
    undefined,
    undefined,
  ])
})

/** Arms STEP, ends its wait by a message (what the button 読んでいます sends), and arms it again on the Dialog that stayed. */
async function armedAgain(
  scratch: Scratch,
  step: string[],
  meanwhile: (first: Asking) => void = () => {},
): Promise<{ first: number; second: Asking }> {
  const first = await arm(scratch, step)
  meanwhile(first)
  send(scratch, '[HUD] フィードバック「読んでいます」')
  const { status } = await first.done
  expect(received(scratch)).toBeUndefined()
  return { first: status, second: await armAgain(scratch, step) }
}

// Value: protects=issue 80: after a message the step that was prepared is armed again on the Dialog that is still open
//   fails_when=--wait refuses --then, or the step runs twice or for the wait that the message ended
//   no_claim=a press that comes between the two waits
test('wait-user --wait --then arms the prepared step again on the open Next dialog after a message, and 次へ runs it once', async () => {
  // Arrange
  const scratch = armable('echo "$*" >> "$DW_HOME/steps"')
  // Act
  const { first, second } = await armedAgain(scratch, NOTE)
  press(scratch, second.dialog)
  const { status, output } = await second.done
  // Assert
  expect([first, status, output]).toEqual([76, 0, YES])
  expect([scratch.read('steps'), scratch.read('ask-waiter')]).toEqual(['note next\n', undefined])
})

const NEWER = '{"id": "dialog-newer", "text": "次を読んでください", "ok": "次へ", "no": "", "read": true}\n'
const CAME: [number, string, (scratch: Scratch, armed: Asking) => void][] = [
  [76, '✍️ a new HUD message arrived', (scratch) => void send(scratch)],
  [130, '⏹ stopped by the user', (scratch) => void scratch.write('bridge/stop', 'on\n')],
  [
    75,
    '✍️ the user is typing in the HUD',
    (scratch, { dialog }) => {
      scratch.write('typing', '')
      press(scratch, dialog)
    },
  ],
  [
    77,
    '⏭ superseded (newer dialog, another walkthrough or dw end)',
    (scratch) => void scratch.write('ask.json', NEWER),
  ],
]

// Value: protects=issue 182: a step armed again gives way during its second wait as one armed with --read does
//   fails_when=the second wait does not look at one of them, or ends with a line that does not name the step
test('a step armed again with --wait does not run after a message, Stop, typing at the press or a newer Dialog during its second wait', async () => {
  // Act
  const ends = await Promise.all(
    CAME.map(async ([, , comes]) => {
      const scratch = armable()
      const { second } = await armedAgain(scratch, NOTE)
      comes(scratch, second)
      const { status, stderr } = await second.done
      return [status, stderr.split(': the --then step did not run.')[0], received(scratch)]
    }),
  )
  // Assert
  expect(ends).toEqual(CAME.map(([status, why]) => [status, why, undefined]))
})

// Value: protects=issue 185: a new Dialog that cannot go out leaves the open one its kept file, and a Note armed again on that
//   Dialog runs at 次へ
//   fails_when=the kept file goes before the new Dialog's file is kept, or 次へ then runs nothing
//   seam=ask-step-file is locked (chflags uchg); no_claim=a new Dialog whose own rename fails, after the kept file went
test("a new Dialog that cannot keep its Note's file leaves the open Dialog and its kept file, and a Note armed again on it runs at 次へ", async () => {
  // Arrange
  const scratch = armable()
  const dialogA = CARD_B.replace('dialog-b', 'dialog-a')
  scratch.write('ask.json', dialogA)
  const unlock = lockFile(scratch.write('ask-step-file', 'dialog-a /drafts/older.txt'))
  const file = scratch.writeAt(path.join(scratch.folder, 'next.txt'), '# 次\n')
  // Act
  const fresh = await scratch.dw('wait-user', '--next', '--no-anchor', '--then', 'note', file)
  const left = ['ask.json', 'ask-step-file'].map((name) => scratch.read(name))
  unlock()
  const armed = await armAgain(scratch, ['note', file])
  press(scratch, armed.dialog)
  const { status, output } = await armed.done
  // Assert
  expect([fresh.status, fresh.output]).toEqual([
    2,
    `dw: the step's file could not be kept with its Dialog in ${scratch.at('ask-step-file')}\n`,
  ])
  expect(left).toEqual([dialogA, 'dialog-a /drafts/older.txt'])
  expect([status, output, received(scratch)]).toEqual([0, `${YES}the step ran\n`, ['note', file]])
})

// Value: protects=issue 80: a press takes ask.json away by rename, and is no newer Dialog
//   fails_when=the look asks whether the file is there and then reads it: a rename in between ends the wait with 77
//   seam=the look itself, beside a program that takes the Dialog away and puts it back; no_claim=how often a press falls there
test("a Dialog taken away by a press during the wait's look is never read as a replaced Dialog", async () => {
  // Arrange: this process is the HUD and the waiter
  const { scratch } = dialogWalkthrough()
  scratch.write('ask.json', '{"id": "dialog-1", "text": "read"}\n')
  const wait = waiterHere(scratch)
  const { dw } = scratch.call()
  await flickers(scratch, 'ask.json')
  // Act
  const looks = new Set<number>()
  for (let look = 0; look < 3000; look++) looks.add(preparedStepStatus(dw, wait, true))
  // Assert
  expect([...looks]).toEqual([0])
})

/** This process as the waiter of the Dialog dialog-1, and what its step gives way to. */
function waiterHere(scratch: Scratch): PreparedWait {
  const owner = `${process.pid} dialog-1`
  scratch.write('ask-waiter', owner)
  return { owner, generation: 'generation-1', inbox: 0 }
}

// Value: protects=issue 80: Stop is heard whatever stands at ask.json
//   fails_when=the look opens a pipe there and waits for a writer that never comes
//   seam=the look itself: from outside, dw could open the Dialog just before the pipe takes its place
//   no_claim=how a pipe got there
test("a pipe at ask.json does not hold the wait's look: Stop is read", () => {
  // Arrange: a pipe whose writer is there and writes nothing
  const { scratch } = dialogWalkthrough()
  const wait = waiterHere(scratch)
  spawnSync('/usr/bin/mkfifo', [scratch.at('ask.json')])
  const writer = openSync(scratch.at('ask.json'), constants.O_RDWR | constants.O_NONBLOCK)
  onTestFinished(() => closeSync(writer))
  const { dw } = scratch.call()
  // Act
  const before = preparedStepStatus(dw, wait, true)
  scratch.write('bridge/stop', 'on\n')
  const after = preparedStepStatus(dw, wait, true)
  // Assert
  expect([before, after]).toEqual([0, 130])
})

// Value: protects=issue 197: a wait with a step that Stop ends says that the step did not run, also when Stop comes right
//   after the wait's look
//   fails_when=the check behind that look prints the line of a wait without a step
//   seam=Stop comes at eight moments of the turn that a wait takes from look to look
test('a wait with a prepared step that Stop ends right after its look says that the step did not run', async () => {
  // Act
  const ends = await Promise.all(
    Array.from({ length: 8 }, async (_none, turn) => {
      const scratch = armable()
      const { done } = await arm(scratch, NOTE)
      await pause(turn * 13)
      scratch.write('bridge/stop', 'on\n')
      const { status, stderr } = await done
      return [status, stderr, received(scratch)]
    }),
  )
  // Assert
  expect(ends).toEqual(
    ends.map(() => [130, '⏹ stopped by the user: the --then step did not run.\n', undefined]),
  )
})

const ANSWER_FIRST =
  '✍️ a new HUD message arrived: the --then step did not run.\nFix: 次へ closed its Dialog: answer the message first, then run the step yourself (dw note …).\n'
const WAIT_FIRST =
  '✍️ the user is typing in the HUD: the --then step did not run.\nFix: 次へ closed its Dialog: wait for the user (dw gate) and read their message, then run the step yourself (dw note …).\n'

// Value: protects=issue 182: 次へ closed the Dialog, so the agent is told to run the step itself: armed again with --wait it
//   would wait for a Dialog that is gone
//   fails_when=the line says only that the step did not run, or a step runs whose typing ended right after the press
//   seam=dw stands still (SIGSTOP) while the press and the event are written, at some moment of its turn; the last one as a
//   call of the function that runs the step; no_claim=what the agent does with the line
test("a step that a message or typing keeps from running at 次へ says that 次へ closed its Dialog and what to do, before the wait's look or after it, also when the typing has ended by the step's own look", async () => {
  // Arrange
  const pressWith = async (event: (scratch: Scratch) => void, turn: number): Promise<unknown[]> => {
    const scratch = armable()
    const { pid, dialog, done } = await arm(scratch, NOTE)
    await pause(turn * 25)
    process.kill(pid, 'SIGSTOP')
    press(scratch, dialog)
    event(scratch)
    process.kill(pid, 'SIGCONT')
    const { status, stdout, stderr } = await done
    return [status, stdout, stderr, received(scratch)]
  }
  const { scratch } = dialogWalkthrough()
  const wait = waiterHere(scratch)
  const { dw, printed } = scratch.call()
  const step = {
    kind: 'note' as const,
    args: ['next'],
    source: 'next',
    wasFile: false,
    input: 'none' as const,
  }
  // Act
  const messages = await Promise.all([0, 1, 2, 3].map((turn) => pressWith((one) => void send(one), turn)))
  const typed = await Promise.all(
    [0, 1, 2, 3].map((turn) => pressWith((one) => void one.write('typing', ''), turn)),
  )
  const ended = await runStep(dw, { step, wait, running: undefined }, 75)
  // Assert
  expect(messages).toEqual(messages.map(() => [76, YES, ANSWER_FIRST, undefined]))
  expect(typed).toEqual(typed.map(() => [75, YES, WAIT_FIRST, undefined]))
  expect([ended, printed()]).toEqual([75, WAIT_FIRST])
})

// Value: protects=issue 366: a 次へ that a crash of the HUD cut off is taken as any other, also when a message came with it: the
//   agent hears that 次へ closed the Dialog and that the step is its own to run
//   fails_when=the look that finds the message does not see the answer of a HUD that is gone, and says only that the step did
//   not run; seam=dw stands still (SIGSTOP) while the files are written; no_claim=the crash itself
test('a step whose 次へ a crash of the HUD cut off does not run beside a message, and dw says that 次へ closed its Dialog', async () => {
  // Arrange
  const { scratch, hud } = dialogWalkthrough()
  stepIs(scratch)
  const { pid, dialog, done } = await arm(scratch, NOTE)
  // Act
  process.kill(pid, 'SIGSTOP')
  send(scratch)
  pressAndCrash(scratch, hud, dialog, 'held')
  process.kill(pid, 'SIGCONT')
  const { status, stdout, stderr } = await done
  // Assert
  expect([status, stdout, stderr, received(scratch)]).toEqual([76, YES, ANSWER_FIRST, undefined])
  expect([scratch.read(`ask-answer.${dialog.id}.pressed`), scratch.read('.ask-pressed.json')]).toEqual([
    undefined,
    undefined,
  ])
})

/** Arms a Note on the file NAME, lets its wait end without an answer, removes the file and arms it again: 次へ comes. */
async function armedAgainWithout(
  name: string,
): Promise<{ scratch: Scratch; file: string; outcome: Outcome }> {
  const scratch = armable()
  const file = scratch.writeAt(path.join(scratch.folder, name), '# 次\n\n本文\n')
  const words = ['wait-user', '--next', '--no-anchor', '--then', 'note', file]
  await scratch.start(words, { env: { DW_ASK_WAIT: '0' } }).done
  rmSync(file)
  const { dialog, done } = await armAgain(scratch, ['note', file])
  press(scratch, dialog)
  return { scratch, file, outcome: await done }
}

const goneNote = (file: string): string =>
  `dw wait-user: --then note cannot run as given: no such file: ${file}.\n`

// Value: protects=issue 172: a Note's file is kept with its Dialog: gone by 次へ, it shows no Note, also in a wait that never
//   saw it; fails_when=the second wait takes the path for the Note's text; no_claim=a file removed after the check at 次へ
test("a Note's file armed again with --wait on its open Dialog does not run at 次へ once the file is gone", async () => {
  // Act
  const { scratch, file, outcome } = await armedAgainWithout('next.txt')
  // Assert
  expect([outcome.status, received(scratch)]).toEqual([2, undefined])
  expect(outcome.stderr).toContain(goneNote(file))
  expect(outcome.stderr).toContain('the --then step did not run')
})

// Value: protects=issue 172: the kept name is the file's, byte for byte; fails_when=a line break at its end is lost
test('a Note file whose name ends in a newline, armed again with --wait, does not run at 次へ once the file is gone', async () => {
  // Act
  const { scratch, file, outcome } = await armedAgainWithout('next.txt\n')
  // Assert
  expect([outcome.status, received(scratch)]).toEqual([2, undefined])
  expect(outcome.stderr).toContain(goneNote(file))
})

// Value: protects=issue 172: the file of a step is kept under the Dialog's lock, before the Dialog goes out
//   fails_when=it is written after the lock: over the line of a newer Dialog that another dw opened meanwhile
//   seam=the test takes the lock the moment dw lets it go, and opens the newer Dialog under it
test("a dw whose dialog a newer one replaced leaves the newer dialog's kept file as it is", async () => {
  // Arrange
  const scratch = armable()
  const file = scratch.writeAt(path.join(scratch.folder, 'older.txt'), '# 前\n')
  const running = scratch.start(['wait-user', '--next', '--until-answered', '--then', 'note', file])
  const release = await eventually(() => {
    if (dialogOf(scratch) === undefined || scratch.isHeld('.ask-lock')) return undefined
    return scratch.hold('.ask-lock')
  })
  const keptAtRelease = scratch.read('ask-step-file')
  const { id } = dialogOf(scratch)!
  // Act: the newer Dialog, of this session
  anotherTakesOver(scratch)
  scratch.write('bridge/owner', SESSION)
  release()
  const { status } = await running.done
  // Assert
  expect(keptAtRelease).toBe(`${id} ${file}`)
  expect([status, filesOfB(scratch), received(scratch)]).toEqual([77, LEFT_AS_B_HAS_THEM, undefined])
})
