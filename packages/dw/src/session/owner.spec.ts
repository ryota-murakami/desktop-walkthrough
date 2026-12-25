import { spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { existsSync, rmSync } from 'node:fs'
import path from 'node:path'

import { expect, onTestFinished, test } from 'vitest'

import { asking, press } from '../ask/testing.ts'
import { isAlive } from '../os/process.ts'
import { eventually, makeScratch, SESSION, type Outcome, type Scratch } from '../testing/scratch.ts'
import { approveOnHud, debuggerProgram, hudBeside, readyToStart } from '../testing/walkthrough.ts'
import { noteOwner } from './owner.ts'

const OTHER = 'sess-b'
const OUTSIDE_WORDS = 'the walkthrough was started outside a Claude Code session'

const belongsTo = (command: string, owner: string, what = 'this command'): string =>
  `dw ${command}: the walkthrough belongs to session "${owner}", not to this one: ${what} is not taken.\n`
const LEAVE_IT = 'Fix: leave the HUD to that session, and answer in this chat.'
const LET_GO =
  "Fix: that session's Claude Code has let the walkthrough go (it quit, or it is this one after /clear): end it with dw end, or start it here with dw go.\n"

/** The pid of a program that has ended. */
const deadPid = (): string => String(spawnSync('/usr/bin/true').pid)

/** A program that stands for a Claude Code that runs, until the test ends or it is ended. */
function runningClaude(): { pid: string; end: () => Promise<void> } {
  const program = spawn('/bin/sleep', ['120'], { stdio: 'ignore' })
  const end = async (): Promise<void> => {
    if (program.exitCode !== null || program.signalCode !== null) return
    program.kill('SIGKILL')
    await once(program, 'exit')
  }
  onTestFinished(end)
  return { pid: String(program.pid), end }
}

/** A walkthrough of the session OWNER with a HUD that is a process of its own; the calls come from this test's session. */
async function walkthroughOf(owner: string): Promise<Scratch> {
  const scratch = makeScratch()
  await hudBeside(scratch)
  scratch.write('bridge/owner', owner)
  rmSync(scratch.at('owner.pid'))
  return scratch
}

// Value: protects=issue 185: a session that does not own the walkthrough changes nothing of it: it is refused before the
//   demonstration ends, the bar's line goes or the walkthrough is taken down; what only reads is taken, and a start too
//   fails_when=the refusal comes after the look at the demonstration or after the mark in the timing log, a read is refused,
//   or the refusal covers dw go: the user could start no walkthrough while the owner's Claude Code runs
//   no_claim=a dw go of another session after the dispatcher's look
test("a session that does not own the walkthrough changes nothing of it: its demonstration, its dw act card, the bar's line, its timing log and the walkthrough stay; reads are taken, and dw go and dw resume reach their own checks", async () => {
  // Arrange: a demonstration that is on, and a card of dw act that waits
  const scratch = await walkthroughOf(OTHER)
  approveOnHud(scratch)
  const card =
    '{"id": "act-2", "text": "実演中は Mac を操作します。", "ok": "実演を始める", "no": "今はしない"}\n'
  scratch.write('bridge/caption.json', '{}')
  scratch.write('bridge/demonstration-pending.act-2', 'ctx/act-2')
  scratch.write('ask.json', card)
  scratch.write('status.txt', '在庫を確保します')
  scratch.write('timing/walkthrough', '')
  const meaning = scratch.writeAt(path.join(scratch.folder, 'meaning.md'), 'この行で注文を保存します。\n')
  const state = (): Record<string, string> =>
    scratch.stamps(
      ...[
        'bridge/owner',
        'bridge/demonstration',
        'bridge/caption.json',
        'bridge/demonstration-pending.act-2',
      ],
      ...['ask.json', 'status.txt', 'timing/dw.tsv', 'owner.pid'],
    )
  const before = state()
  const refused = [
    ['gate'],
    ['ask', '--wait'],
    ['pause', 'cart', '--at', 'src/store.ts:42', '--title', '保存', '--meaning', meaning],
    ['act', '--end'],
    ['say', '在庫を戻します'],
    ['end'],
  ]
  const step = ['wait-user', '--read', '読んでください', '--until-answered', '--then', 'note', '次']
  // Act
  const said: Outcome[] = []
  for (const args of refused) said.push(await scratch.dw(...args))
  const armed = await scratch.dw(...step)
  // A call outside a session (dw in Terminal) arms no step either
  const fromTerminal = await scratch.start(step, { env: { CLAUDE_CODE_SESSION_ID: undefined } }).done
  const go = await scratch.dw('go', 'a/b')
  const resume = await scratch.dw('resume', '無い記録')
  const after = state()
  const reads: Outcome[] = []
  for (const args of [['timing'], ['explain', '--progress'], ['record']])
    reads.push(await scratch.dw(...args))
  // Assert
  expect(said.map(({ status, output }) => [status, output])).toEqual(
    refused.map(([command]) => [2, `${belongsTo(command!, OTHER)}${LEAVE_IT}\n`]),
  )
  for (const { status, output } of [armed, fromTerminal])
    expect([status, output]).toEqual([2, `${belongsTo('wait-user', OTHER, '--then')}${LEAVE_IT}\n`])
  expect(go.output).toContain('usage: dw go <record name>')
  expect(resume.output).toContain('no such record: ')
  expect(after).toEqual(before)
  for (const { output } of reads) expect(output).not.toContain('not to this one')
  // The log takes marks: each read is a command of the walkthrough
  expect(scratch.read('timing/dw.tsv')!.match(/\tdw\.in\t/g)).toHaveLength(3)
}, 60_000)

/** Every command, with the words that make a difference to who may run it. */
const CALLS = `say 在庫を戻します
step 確保
explain page.md
explain --progress
explain --hide
note 次です
note --clear
note --clear n-1
ask 続けますか
ask --wait
wait-user 確認してください
wait-user --read 読んでください --until-answered --then note 次
wait-user --read 読んでください --button --then
gate
act 実演します
act --end
front w-1
press cmd+c --in w-1
keycast cmd+c
click-xy 1,2 --in w-1
layout w-1 w-2
stage w-1
code a.ts:1 --in w-1
pause s --at a.ts:1 --title t --meaning m.md
diff open https://github.com/acme/shop/pull/42 --map m.json
diff show 1
diff progress
debug status
debug wait
debug show s
debug end
debug end s
term open
term text
clear
end
effort
effort low
record
record 新しい名前
records
timing
handout
rules
doctor
windows
shot w-1
ad list-windows
focus-chat`.split('\n')

/** The calls of CALLS that a session may run on a walkthrough: each on a folder of its own, eight at a time. */
async function takenFrom(from: { session?: string; owner: string; ownerPid?: string }): Promise<string[]> {
  const isTaken = async (words: string): Promise<boolean> => {
    const scratch = makeScratch()
    readyToStart(scratch)
    scratch.write('bridge/owner', from.owner)
    scratch.write('bridge/watch.gen', 'generation-1\n')
    if (from.ownerPid !== undefined) scratch.write('owner.pid', from.ownerPid)
    const env = { CLAUDE_CODE_SESSION_ID: from.session, DW_ASK_WAIT: '0', DW_GATE_WAIT: '1' }
    const { status, output } = await scratch.start(words.split(' '), { env }).done
    const isRefused = status === 2 && /^dw [a-z-]+: the walkthrough .* is not taken\.$/m.test(output)
    return !isRefused
  }
  const taken = new Set<string>()
  const left = [...CALLS]
  const work = async (): Promise<void> => {
    for (let words = left.shift(); words !== undefined; words = left.shift())
      if (await isTaken(words)) taken.add(words)
  }
  await Promise.all(Array.from({ length: 8 }, work))
  return CALLS.filter((words) => taken.has(words))
}

const READS = [
  ...[
    'explain --progress',
    'diff progress',
    'debug status',
    'effort',
    'record',
    'records',
    'timing',
    'handout',
  ],
  ...['rules', 'doctor', 'windows', 'shot w-1'],
]

// Value: protects=issue 185: what another session may run is a list of what only reads: a command that is added later is
//   refused until it is listed
//   fails_when=a command that changes the HUD or the walkthrough is taken, a read is refused, or a call without a session is
//   refused more than its --then
//   no_claim=what each command does once it is taken
test('a session that does not own the walkthrough may run only the commands that read; a call with no session id is refused its --then alone', async () => {
  // Act
  const fromAnother = await takenFrom({ session: SESSION, owner: OTHER })
  const ofNobody = await takenFrom({ session: SESSION, owner: '' })
  const fromTerminal = await takenFrom({ owner: OTHER })
  const scratch = makeScratch()
  scratch.own('')
  scratch.env['CLAUDE_CODE_SESSION_ID'] = SESSION
  const { output } = await scratch.dw('say', '次')
  // Assert
  expect(fromAnother).toEqual(READS)
  expect(ofNobody).toEqual(READS)
  expect(CALLS.filter((words) => !fromTerminal.includes(words))).toEqual([
    'wait-user --read 読んでください --until-answered --then note 次',
  ])
  expect(output).toBe(
    `dw say: ${OUTSIDE_WORDS}: this command is not taken.\nFix: leave the HUD to whoever started the walkthrough, and answer in this chat.\n`,
  )
}, 180_000)

// Value: protects=issue 185: the user can always end a walkthrough from the session they work in
//   fails_when=a form of dw note --clear or dw debug end stays refused, or a call that changes the HUD is taken
test("once the owner's Claude Code has quit, another session may run the commands that read and each form of a call that ends the walkthrough, and nothing else", async () => {
  // Act
  const taken = await takenFrom({ session: SESSION, owner: OTHER, ownerPid: deadPid() })
  // Assert
  const ends = ['note --clear', 'note --clear n-1', 'debug end', 'debug end s', 'clear', 'end']
  expect(taken).toEqual(CALLS.filter((words) => [...READS, ...ends].includes(words)))
}, 120_000)

/** dw end waits for bridge.lock, which MEANWHILE is written under. Gives how dw end ended. */
async function endMeets(scratch: Scratch, meanwhile: () => void): Promise<Outcome> {
  const release = scratch.hold('bridge/bridge.lock')
  const running = scratch.start(['end'])
  // It asks for the lock by then. One that is slower is refused by its first look, with the same words
  await new Promise((resolve) => setTimeout(resolve, 800))
  meanwhile()
  release()
  return running.done
}

/** Another session's dw go has finished. */
function takeOver(scratch: Scratch, pid?: string): void {
  scratch.write('bridge/owner', OTHER)
  scratch.write('bridge/watch.gen', 'generation-2\n')
  if (pid !== undefined) scratch.write('owner.pid', pid)
}

/** The walkthrough of the other session is as its dw go left it, its HUD too. */
function isStillThere(scratch: Scratch): void {
  expect([scratch.read('bridge/owner'), scratch.read('bridge/watch.gen')]).toEqual([OTHER, 'generation-2\n'])
  expect([isAlive(scratch.read('hud.pid')!), scratch.read('quit')]).toEqual([true, undefined])
}

// Value: protects=issue 185: dw end looks at the owner again once it holds bridge.lock
//   fails_when=it goes by the dispatcher's look, and takes down the walkthrough that another session just started
test("dw end leaves a walkthrough that another session's dw go took over while it waited for bridge.lock", async () => {
  // Arrange
  const scratch = await walkthroughOf(SESSION)
  // Act
  const { status, output } = await endMeets(scratch, () => takeOver(scratch))
  // Assert
  expect(status).toBe(2)
  expect(output).toContain(belongsTo('end', OTHER))
  isStillThere(scratch)
})

test("dw end ends no Debug session of a walkthrough that another session's dw go took over while it waited for bridge.lock", async () => {
  // Arrange
  const scratch = await walkthroughOf(SESSION)
  scratch.write('debug/sessions.json', '{}')
  debuggerProgram(scratch, ':')
  // Act
  const { status, output } = await endMeets(scratch, () => takeOver(scratch))
  // Assert
  expect(status).toBe(2)
  expect(output).toContain(belongsTo('end', OTHER))
  const debuggerCalls = scratch
    .calls('node')
    .filter(([file, verb]) => file!.endsWith('/debug.mjs') && verb === 'end')
  expect(debuggerCalls).toEqual([])
  isStillThere(scratch)
})

// Value: protects=issue 185: the same for a dw end that was let through because the owner's Claude Code had quit
//   fails_when=dw end goes by the owner that the dispatcher read
test("dw end let through for an owner that quit leaves a walkthrough that another session's dw go took over while it waited for bridge.lock", async () => {
  // Arrange
  const scratch = await walkthroughOf('sess-gone')
  scratch.write('owner.pid', deadPid())
  const other = runningClaude()
  // Act
  const { status, output } = await endMeets(scratch, () => takeOver(scratch, other.pid))
  // Assert
  expect([status, output]).toEqual([
    2,
    `${belongsTo('end', OTHER)}${LEAVE_IT} To run this command here, the user must first quit that session's Claude Code (process ${other.pid}).\n`,
  ])
  isStillThere(scratch)
})

/** A walkthrough of the session sess-gone, whose Claude Code is OWNER_PID, with a Note on file. */
async function leftBySession(ownerPid: string): Promise<Scratch> {
  const scratch = await walkthroughOf('sess-gone')
  scratch.write('owner.pid', ownerPid)
  scratch.write('explain/note.json', '{"id": "n-1"}\n')
  return scratch
}

// Value: protects=issue 185: a walkthrough whose session was closed, cleared or lost can be ended from where the user works
//   fails_when=the four stay refused whatever became of the owner's Claude Code, a refusal does not say how to run them
//   here, or dw say is let through; no_claim=what dw debug end does to a paused session
test("another session ends a walkthrough whose owner's Claude Code has quit or is its own (dw end, dw clear, dw debug end, dw note --clear), and is told to have it quit while it runs; dw say and a --then stay refused", async () => {
  // Arrange: this call's own Claude Code is this process. /clear gave its session a new id
  const quitOrOwn = [deadPid(), String(process.pid)]
  const other = runningClaude()
  for (const ownerPid of quitOrOwn) {
    const scratch = await leftBySession(ownerPid)
    const cleared = await leftBySession(ownerPid)
    // Act
    const say = await scratch.dw('say', '次へ進みます')
    const step = await scratch.dw('wait-user', '--read', '読んでください', '--then', 'note', '次')
    const card = scratch.read('ask.json')
    const clearsNotes = await scratch.dw('note', '--clear')
    const note = scratch.read('explain/note.json')
    const debugEnd = await scratch.dw('debug', 'end')
    const end = await scratch.dw('end')
    const clear = await cleared.dw('clear')
    // Assert
    expect([say.status, say.output]).toEqual([2, `${belongsTo('say', 'sess-gone')}${LET_GO}`])
    expect([step.status, step.output, card]).toEqual([
      2,
      `${belongsTo('wait-user', 'sess-gone', '--then')}${LET_GO}`,
      undefined,
    ])
    expect([clearsNotes.status, clearsNotes.stdout, note]).toEqual([0, 'note: cleared\n', undefined])
    expect([debugEnd.status, end.status, clear.status]).toEqual([0, 0, 0])
    expect(debugEnd.output).toContain('debug end: no sessions')
    for (const [ended, one] of [
      [end, scratch],
      [clear, cleared],
    ] as const) {
      expect(ended.output).toContain('ended: HUD closed')
      expect(one.read('bridge/owner')).toBeUndefined()
    }
  }
  // Act: the owner's Claude Code runs
  const scratch = await leftBySession(other.pid)
  const refused: Outcome[] = []
  const calls = [['note', '--clear'], ['debug', 'end'], ['end'], ['clear']]
  for (const args of calls) refused.push(await scratch.dw(...args))
  // Assert
  expect(refused.map(({ status, output }) => [status, output])).toEqual(
    calls.map(([command]) => [
      2,
      `${belongsTo(command!, 'sess-gone')}${LEAVE_IT} To run this command here, the user must first quit that session's Claude Code (process ${other.pid}).\n`,
    ]),
  )
  expect(scratch.read('bridge/owner')).toBe('sess-gone')
  expect(scratch.read('explain/note.json')).toBeDefined()
}, 60_000)

// Value: protects=issue 185: the pid of the earlier owner's Claude Code never lands under another session's walkthrough
//   fails_when=dw writes by the owner it read before that dw go: the earlier owner's dw end would then end the new one
//   seam=dw asks ps for its Claude Code: the other session's dw go lands while ps answers
test("a call of the earlier owner leaves the pid that another session's dw go wrote meanwhile, and writes its own pid otherwise", async () => {
  // Arrange
  const pidAfter = async (meanwhile: string): Promise<(string | undefined)[]> => {
    const scratch = makeScratch()
    scratch.own()
    scratch.hud()
    scratch.env['CLAUDE_PID'] = undefined
    scratch.write('owner.pid', '1111')
    scratch.program('ps', `${meanwhile}\necho claude`)
    await scratch.dw('gate')
    return [scratch.read('owner.pid'), scratch.read('bridge/owner')]
  }
  // Act
  const takenOver = await pidAfter(
    `cd "$DW_HOME" && printf sess-b > bridge/owner && echo gen-b > bridge/watch.gen && printf 2222 > owner.pid`,
  )
  const alone = await pidAfter(':')
  // Assert: the parent of the call is this process
  expect([takenOver, alone]).toEqual([
    ['2222', 'sess-b'],
    [String(process.pid), SESSION],
  ])
})

/**
 * The part of another session's dw go that names it: for each file `go-<n>` it waits for bridge.lock, writes its session and
 * its pid under it, and leaves `gone-<n>`.
 */
const NAMES_ITSELF = `const { closeSync, existsSync, openSync, writeFileSync } = require('node:fs')
const [state] = process.argv.slice(1)
const O_EXLOCK = 0x20
writeFileSync(state + '/ready', '')
for (let round = 0; ; round++) {
  while (!existsSync(state + '/go-' + round)) {}
  const lock = openSync(state + '/bridge/bridge.lock', 0x2 | 0x200 | O_EXLOCK, 0o644)
  writeFileSync(state + '/bridge/owner', 'sess-b')
  writeFileSync(state + '/owner.pid', '2222')
  closeSync(lock)
  writeFileSync(state + '/gone-' + round, '')
}`

// Value: protects=issue 185: dw writes the pid under the lock that dw go names its session under, and never waits for it
//   fails_when=the earlier owner's pid is written between that dw go's session and its pid; or each call of the owner is
//   held up while another dw has the lock, whatever DW_LOCK_WAIT says; or a call keeps the lock
//   seam=the function beside a dw go that lands at the same moment, forty times
test("note_owner writes the pid under bridge.lock: another session's dw go waits for the write, and while another dw holds the lock the write is left to the next call", async () => {
  // Arrange
  const race = makeScratch()
  race.own()
  const go = spawn(process.execPath, ['-e', NAMES_ITSELF, race.state], { stdio: 'ignore' })
  onTestFinished(() => void go.kill('SIGKILL'))
  await eventually(() => existsSync(race.at('ready')))
  const { dw } = race.call()
  // Act: the two at once
  const left = new Set<string>()
  for (let round = 0; round < 40; round++) {
    race.write('bridge/owner', SESSION)
    race.write('owner.pid', '1111')
    race.write(`go-${round}`, '')
    await noteOwner(dw)
    await eventually(() => existsSync(race.at(`gone-${round}`)))
    left.add(`${race.read('owner.pid')} of ${race.read('bridge/owner')}`)
  }
  // Act: another dw holds the lock during a call
  const held = makeScratch()
  held.own()
  held.hud()
  held.write('owner.pid', '1111')
  const release = held.hold('bridge/bridge.lock')
  const from = performance.now()
  await held.start(['gate'], { env: { DW_LOCK_WAIT: '8' } }).done
  const ms = performance.now() - from
  const whileHeld = held.read('owner.pid')
  release()
  await held.dw('gate')
  // Assert
  expect([...left]).toEqual(['2222 of sess-b'])
  expect(ms).toBeLessThan(6000)
  expect([whileHeld, held.read('owner.pid'), held.isHeld('bridge/bridge.lock')]).toEqual([
    '1111',
    String(process.pid),
    false,
  ])
})

// Value: protects=issue 185: a Claude Code that restarted under its session owns the walkthrough again from its first call
//   fails_when=only some commands write its pid: another session's dw end is then taken for the whole of a wait
//   no_claim=what each command does once it runs
test('every call of the owning session writes the pid of its restarted Claude Code into owner.pid (wait-user, ask, act, gate, step, front, press, say)', async () => {
  // Arrange
  const scratch = await walkthroughOf(SESSION)
  const old = deadPid()
  const calls = [
    ['wait-user', '--read', '読んでください'],
    ['ask', '--wait'],
    ['act', '--end'],
    ['gate'],
    ['step', '確保'],
    ['front', 'w-1'],
    ['press', 'cmd+c', '--in', 'w-1'],
    ['say', '在庫を確保します'],
  ]
  // Act
  const written: [string, string | undefined][] = []
  for (const args of calls) {
    scratch.write('owner.pid', old)
    await scratch.start(args, { env: { DW_ASK_WAIT: '0', DW_GATE_WAIT: '1' } }).done
    written.push([args[0]!, scratch.read('owner.pid')])
  }
  // Assert
  expect(written).toEqual(calls.map(([command]) => [command, String(process.pid)]))
})

// Value: protects=issue 185: a wait can be the owner's only call for minutes: it writes the pid itself once it can
//   fails_when=only the dispatcher does: owner.pid names the gone process for the whole wait
test("a wait of the owning session writes the pid of its restarted Claude Code once bridge.lock is free, when the dispatcher's write was left to it", async () => {
  // Arrange
  const scratch = makeScratch()
  scratch.own()
  scratch.hud()
  const old = deadPid()
  scratch.write('owner.pid', old)
  const release = scratch.hold('bridge/bridge.lock')
  const { card, done } = await asking(scratch, ['wait-user', '--read', '読んでください'])
  const whileHeld = scratch.read('owner.pid')
  // Act
  release()
  await eventually(() => scratch.read('owner.pid') === String(process.pid))
  press(scratch, card)
  const { status } = await done
  // Assert
  expect([whileHeld, status]).toEqual([old, 0])
})

// Value: protects=issue 185: a wait, or a background task, that outlives its Claude Code leaves the pid of the restarted one
//   fails_when=it writes the pid it was started with: the HUD quits 10 min later, and another session's dw end is taken
//   no_claim=whether Claude Code ends its background tasks when it quits
test('a wait that outlives its own Claude Code, and a call after it, leave the pid of the restarted one in owner.pid', async () => {
  // Arrange
  const scratch = makeScratch()
  scratch.own()
  scratch.hud()
  const mine = runningClaude()
  scratch.env['CLAUDE_PID'] = mine.pid
  scratch.write('owner.pid', mine.pid)
  const { card, done } = await asking(scratch, ['wait-user', '--read', '読んでください'])
  // Act: this wait's Claude Code ends, and the restarted one's first call writes its pid. The wait looks once a second
  await mine.end()
  const restarted = String(process.pid)
  scratch.write('owner.pid', restarted)
  await new Promise((resolve) => setTimeout(resolve, 2300))
  const afterLooks = scratch.read('owner.pid')
  press(scratch, card)
  const { status } = await done
  const later = await scratch.dw('say', '次の行です')
  // Assert
  expect([afterLooks, status]).toEqual([restarted, 0])
  expect([later.status, scratch.read('status.txt'), scratch.read('owner.pid')]).toEqual([
    0,
    '次の行です\n',
    restarted,
  ])
})
