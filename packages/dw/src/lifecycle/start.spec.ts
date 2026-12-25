import { spawnSync } from 'node:child_process'
import {
  chmodSync,
  existsSync,
  linkSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import path from 'node:path'

import { expect, onTestFinished, test } from 'vitest'

import { createDw } from '../dw.ts'
import { rulesLine } from '../rules/list.ts'
import { timingArchive, timingBegin, timingMark, timingTag } from '../session/timing.ts'
import { makeScratch, SESSION, type Outcome, type Scratch } from '../testing/scratch.ts'
import { readyToStart, succeeds, type Around } from '../testing/walkthrough.ts'

/** The names of scripts/rules, in its order. */
const RULES =
  'skill, this-mac, notes, pitfalls, hud, explainer-markup, records, handout, debug, playground, agent-desktop, agent-desktop-macos'

function ready(around: Around = {}): Scratch {
  const scratch = makeScratch()
  readyToStart(scratch, around)
  return scratch
}

const start = (scratch: Scratch, name: string): Promise<Outcome> => scratch.dw('start', '--name', name)
const lineOf = ({ stdout }: Outcome, label: string): string | undefined =>
  stdout.split('\n').find((line) => line.startsWith(`${label}:`))

// Value: protects=issue 185: whoever reads bridge/owner finds a name in it, and a start that cannot write it leaves none: the
//   session before beside the new generation would take the walkthrough
//   fails_when=the owner is written in place (an empty file is a walkthrough started outside Claude Code), or the start goes on
//   with the earlier owner
//   seam=a second name for the file, which keeps the earlier one's text; a bridge/ that takes no new file; a folder
//   no_claim=the Bridge's own read (hooks/register.ts)
test('dw go puts the new owner in place by rename, never empty, and a start whose owner cannot be put in place ends with 1 and leaves no owner', async () => {
  // Arrange: everything that a start writes in place is there already in the folder that takes no new file
  const [free, full, folder] = [ready(), ready(), ready()]
  for (const scratch of [free, full]) scratch.write('bridge/owner', 'session-old')
  linkSync(free.at('bridge/owner'), free.at('owner-before'))
  for (const name of ['stop', 'inbox.offset', 'control.offset', 'watch.gen', 'bridge.lock'])
    full.write(`bridge/${name}`, '')
  spawnSync('/bin/chmod', ['+a', 'everyone deny add_file', full.at('bridge')])
  onTestFinished(() => void spawnSync('/bin/chmod', ['-N', full.at('bridge')]))
  mkdirSync(folder.at('bridge/owner'), { recursive: true })
  // Act
  const [taken, refused, refusedByFolder] = await Promise.all([
    free.dw('go', 'owned'),
    full.dw('start'),
    folder.dw('start'),
  ])
  // Assert
  expect([taken.status, free.read('bridge/owner'), free.read('owner-before')]).toEqual([
    0,
    SESSION,
    'session-old',
  ])
  expect([
    refused.status,
    existsSync(full.at('bridge/owner')),
    existsSync(full.at('bridge/watch.gen')),
  ]).toEqual([1, false, false])
  expect(refused.stderr).toContain(
    `dw: the walkthrough's owner could not be written into ${full.at('bridge/owner')}: nothing was started. Fix: remove a folder of that name, or make ${full.at('bridge')} writable, then run dw go again.\n`,
  )
  expect([refusedByFolder.status, readdirSync(folder.at('bridge/owner'))]).toEqual([1, []])
})

// Value: protects=commands outside Claude Code own no session; fails_when=dw makes one up or loses the one it was given
//   no_claim=that Claude Code exports its id
test('session_id reports only the session exported by Claude Code', () => {
  // Act and assert
  expect(createDw({ CLAUDE_CODE_SESSION_ID: 'cc-1' }).session).toBe('cc-1')
  expect(createDw({ CLAUDE_CODE_SESSION_ID: '' }).session).toBe('')
  expect(createDw({}).session).toBe('')
})

// Value: protects=a start outside Claude Code claims no inbox of the session before it
//   fails_when=the old owner stays, or the HUD promises a delivery that nobody makes
test('dw start without a Claude Code session leaves the owner empty and reports how to load the Bridge', async () => {
  // Arrange
  const scratch = ready({ bridge: 'none' })
  scratch.env['CLAUDE_CODE_SESSION_ID'] = undefined
  scratch.write('bridge/owner', 'session-earlier')
  // Act
  const started = await start(scratch, 'no-session')
  // Assert
  expect([started.status, scratch.read('bridge/owner')]).toEqual([0, ''])
  expect(lineOf(started, 'bridge')).toMatch(/^bridge: {3}not loaded in this session: .*\/reload-plugins/)
})

// Value: protects=a new walkthrough begins with its own messages: the owner, the generation and the inbox's end are there
//   fails_when=the session is lost, old messages are handed over again, or nobody hears of /reload-plugins
//   no_claim=the Bridge's own timer
test('cmd_start records the Claude Code session, generation and inbox offset and shows /reload-plugins', async () => {
  // Arrange: a message of 33 bytes from before
  const scratch = ready({ bridge: 'none' })
  scratch.write('bridge/inbox.jsonl', '{"text":"前のメッセージ"}\n')
  // Act
  const { status, stdout } = await start(scratch, 'cc-smoke')
  // Assert
  expect([status, scratch.read('bridge/owner'), scratch.read('bridge/inbox.offset')]).toEqual([
    0,
    SESSION,
    '33\n',
  ])
  expect(scratch.read('bridge/watch.gen')).toMatch(/^[0-9]+-[0-9]+-[0-9]+\n$/)
  expect(stdout).toContain('/reload-plugins')
})

// Value: protects=a walkthrough whose Record cannot be made still runs, and the agent knows that nothing is kept
//   fails_when=the start ends in the middle, with a HUD and an owner and a panel that takes no page
//   why_new=the TypeScript dw makes the Record itself; no_claim=the bash dw, which goes on with the errors of its programs
test.skipIf(process.env['DW_IMPL'] === 'bash')(
  'a start whose Record cannot be made says so and goes on without one',
  async () => {
    // Arrange
    const scratch = ready()
    chmodSync(scratch.records, 0o555)
    onTestFinished(() => chmodSync(scratch.records, 0o755))
    // Act
    const { status, stderr } = await start(scratch, 'refused')
    const said = await scratch.dw('say', '進みます')
    // Assert
    expect([status, scratch.read('record_dir')]).toEqual([0, undefined])
    expect(stderr).toContain(
      `dw: the Record ${path.join(scratch.records, 'refused')} could not be made (check the folder's permissions): this walkthrough is not recorded\n`,
    )
    expect([said.status, scratch.read('explain/.walkthrough')]).toEqual([0, scratch.read('bridge/watch.gen')])
  },
)

/** The calls of agent-desktop, each after the session it was made in. */
const inSessions = (scratch: Scratch): string[] =>
  (scratch.read('in-sessions') ?? '')
    .split('\n')
    .filter((call) => /session (?:start|end)|cursor-overlay/.test(call))

// Value: protects=no cursor overlay outlives its walkthrough: seven of them were alive after one day
//   fails_when=a start leaves the session before it open, or the overlay is not taken off first
//   no_claim=that the HUD takes it off when the user quits it (hud/HUD.swift)
test('dw start ends the agent-desktop session an earlier walkthrough left open, overlay first, and dw end ends its own', async () => {
  // Arrange
  const scratch = ready()
  scratch.write('ad_session', 'old-1\n')
  scratch.program(
    'agent-desktop',
    `echo "\${AGENT_DESKTOP_SESSION:-none} $*" >> "$DW_HOME/in-sessions"
case "$1 $2" in "session start") echo '{"data":{"session_id":"new-2"}}' ;; *) echo '{"ok":true,"data":[]}' ;; esac`,
  )
  // Act
  await succeeds(scratch, 'start', '--name', 'ad-sessions')
  const started = [inSessions(scratch), scratch.read('ad_session')]
  scratch.write('in-sessions', '')
  await succeeds(scratch, 'end')
  // Assert
  expect(started).toEqual([
    [
      'old-1 cursor-overlay disable',
      'old-1 session end',
      'none session start --cursor --name desktop-walkthrough',
    ],
    'new-2\n',
  ])
  expect([inSessions(scratch), scratch.read('ad_session')]).toEqual([
    ['new-2 cursor-overlay disable', 'new-2 session end'],
    undefined,
  ])
})

// Value: protects=no walkthrough is taken apart by a command that then cannot go on
//   fails_when=pages, owner or generation change, or a HUD or a session comes or goes, before the lock is had
test('cmd_start, cmd_resume, and cmd_end fail without dismantling state or mutating journal/ownership when bridge.lock is contended', async () => {
  // Arrange: a walkthrough of this session with its HUD, and a Record that could be taken up
  const scratch = ready()
  scratch.own()
  const hud = scratch.hud()
  scratch.write('explain/pages/001.md', '# 今のページ\n')
  scratch.write('bridge/inbox.jsonl', '{"text":"まだ読んでいない"}\n')
  scratch.write('bridge/inbox.offset', '0\n')
  const journal = scratch.writeAt(path.join(scratch.records, 'paused/journal.md'), '# paused\n')
  const files = [
    'explain/pages/001.md',
    'bridge/owner',
    'bridge/watch.gen',
    'bridge/inbox.offset',
    'owner.pid',
  ]
  const before = scratch.stamps(...files)
  scratch.hold('bridge/bridge.lock')
  scratch.env['DW_LOCK_WAIT'] = '0'
  // Act
  const outcomes = []
  for (const args of [['start'], ['resume', 'paused'], ['end']]) outcomes.push(await scratch.dw(...args))
  // Assert
  for (const { status, stderr } of outcomes) {
    expect(status).toBe(1)
    expect(stderr).toContain('is being changed by another dw: nothing changed')
  }
  expect(scratch.stamps(...files)).toEqual(before)
  expect(readFileSync(journal, 'utf8')).toBe('# paused\n')
  expect([scratch.calls('agent-desktop'), scratch.hudStarts()]).toEqual([[], []])
  expect([scratch.read('quit'), scratch.read('hud.pid')]).toEqual([undefined, String(hud.pid)])
})

// Value: protects=issue 80: the report says at which level the agent thinks, when a Bridge is there to see to it
//   fails_when=the line names another level than dw effort, or a level that nothing applies
//   no_claim=that the Bridge sends it (hooks/register.test.ts)
test('dw start reports effort only when the Claude Code Bridge answers', async () => {
  // Arrange
  const [answering, silent] = [ready(), ready({ bridge: 'none' })]
  for (const scratch of [answering, silent]) scratch.write('agent-effort', 'high\n')
  // Act
  const [connected, without] = await Promise.all([start(answering, 'effort'), start(silent, 'effort')])
  // Assert
  expect(lineOf(connected, 'effort')).toBe(
    'effort:   high during this walkthrough (dw effort low|medium|high|session)',
  )
  expect([without.status, lineOf(without, 'effort')]).toEqual([0, undefined])
})

// Value: protects=issue 165: the agent knows whether the Bridge answers, and the HUD and dw focus-chat know the chat's window
//   fails_when=the line names another state, or owner.pid or chat_window hold something else than the process and its window
//   seam=ps and Terminal answer for the process of the test; no_claim=that a real Bridge answers within the wait
test("dw start says whether the Claude Code Bridge is connected, loaded or not loaded, and keeps the session's process and Terminal window", async () => {
  // Arrange
  const all = [ready(), ready({ bridge: 'none' }), ready({ bridge: 'none' })]
  const tools = readFileSync(path.join(all[0]!.plugin, 'scripts/test-tools'), 'utf8')
  for (const scratch of all) {
    scratch.program('ps', `[ "$*" = "-o tty= -p ${process.pid}" ] || exec /bin/ps "$@"; echo ttys042`)
    scratch.program('pgrep', 'exit 0')
    scratch.env['DW_TOOLS'] = scratch.writeAt(
      path.join(scratch.folder, 'tools'),
      `${tools}PGREP_BIN=${path.join(scratch.bin, 'pgrep')}\n`,
    )
    scratch.program('osascript', 'cat > /dev/null; [ "$2" = /dev/ttys042 ] && echo 31337')
  }
  all[1]!.write('bridge/mod.log', `2026-12-19T00:00:00Z ${SESSION}\n`)
  // Act
  const [connected, loaded, without] = await Promise.all(all.map((scratch) => start(scratch, 'bridge')))
  // Assert
  expect([lineOf(connected!, 'bridge'), lineOf(connected!, 'owner')]).toEqual([
    'bridge:   connected (mirror, message box and ⏹ are live)',
    `owner:    ${process.pid} chat window w-31337 (never send input there)`,
  ])
  expect([all[0]!.read('owner.pid'), all[0]!.read('chat_window')]).toEqual([String(process.pid), '31337'])
  expect(lineOf(loaded!, 'bridge')).toMatch(/^bridge: {3}loaded in this session but not answering yet: /)
  expect(lineOf(without!, 'bridge')).toMatch(/^bridge: {3}not loaded in this session: /)
})

const COMING =
  'rules:    the plugin hands them to you with its next message (12 files): start nothing that acts in this call'
const HELD = 'rules:    in your conversation since 03:04 (12 files): the plugin handed them to you'

/** The last hand-over of the rules to a session, as a Bridge writes it, at 03:04 UTC. */
const handOver = (state: string, root?: string): string =>
  JSON.stringify({
    session: SESSION,
    state,
    at: 1_797_476_642_664,
    why: 'start',
    files: [],
    missing: [],
    ...(root !== undefined && { root }),
  })

// Value: protects=issue 101: the agent knows whether the rules come, are there, or are its own to read
//   fails_when=the line promises a message that no Bridge can send, tells a session that holds the rules to wait for them,
//   counts a message that waits for a request or another version's hand-over (issue 223), or a start removes the record of it
//   seam=files as a Bridge writes them; no_claim=that a Bridge hands the rules over (hooks/register.test.ts)
test('dw start says who hands the rules to the agent: the plugin with its next message, the conversation that already holds them, or dw rules with an older bridge or none', async () => {
  // Arrange
  const [older, newer] = ['/p/desktop-walkthrough/0.21.1', '/p/desktop-walkthrough/0.21.2']
  const answers = (state: object): Around => ({
    bridge: 'none',
    hud: `echo '${JSON.stringify({ sessionId: SESSION, ...state })}' > "$1/bridge/state.json"`,
  })
  const all = [
    ready(answers({ rules: true, root: newer })),
    ready(answers({ rules: true, root: newer })),
    ready(answers({})),
    ready({ bridge: 'none' }),
  ]
  for (const scratch of all) scratch.env['TZ'] = 'UTC'
  all[1]!.write('bridge/rules.json', handOver('in force', newer))
  // Act
  const outcomes = await Promise.all(all.map((scratch) => start(scratch, 'rules')))
  // Act: what counts as handed over
  const scratch = makeScratch()
  scratch.own()
  const line = (state: string, from: string | undefined, bridge: string | undefined): string => {
    scratch.write('bridge/rules.json', handOver(state, from))
    const root = bridge === undefined ? {} : { root: bridge }
    scratch.write('bridge/state.json', JSON.stringify({ sessionId: SESSION, rules: true, ...root }))
    return rulesLine(scratch.call().dw, true, SESSION).replace(/since [0-9:]{5}/, 'since 03:04')
  }
  // Assert
  expect(outcomes.map(({ status }) => status)).toEqual([0, 0, 0, 0])
  expect(outcomes.map((outcome) => lineOf(outcome, 'rules'))).toEqual([
    COMING,
    HELD,
    `rules:    this session's bridge was loaded before the plugin handed the rules over, so nothing hands them to you: ask the user to run /reload-plugins and run dw go again, or run 'dw rules <name>' for each of: ${RULES}`,
    `rules:    no bridge in this session, so nothing hands you the rules: before you act, run 'dw rules <name>' for each of: ${RULES}`,
  ])
  expect(all[1]!.read('bridge/rules.json')).toBe(handOver('in force', newer))
  expect(line('handed', undefined, undefined)).toBe(COMING)
  // After an update and /reload-plugins, whichever version's dw is called; before it; and one version alone
  expect(line('in force', older, newer)).toBe(COMING)
  expect(line('in force', newer, older)).toBe(COMING)
  expect(line('in force', older, older)).toBe(HELD)
  // A version from before issue 223 names no folder
  expect(line('in force', undefined, newer)).toBe(COMING)
  expect(line('in force', undefined, undefined)).toBe(HELD)
})

/** The folders of the logs that a Record keeps. */
const logsOf = (record: string): string[] => {
  const folder = path.join(record, 'timing')
  return existsSync(folder) && statSync(folder).isDirectory() ? readdirSync(folder) : []
}

/** Puts a log of two events in place; both logs of a test begin in the same second. */
function writeLog(scratch: Scratch): void {
  scratch.write('timing/dw.tsv', '1797340000100\tdw.start\t\n1797340002000\tdw.hud\t\n')
  scratch.write('timing/hud.tsv', '1797340001000\thud.shown\t\n')
}

// Value: protects=issue 80: the log is of one walkthrough, and goes with it into its Record
//   fails_when=one walkthrough's log runs on into the next, a text given as a detail is written, a mark after dw end makes the
//   folder again, a second log of the same second lands inside the first, or a Record that cannot take a log loses it
//   seam=the functions for the marks and the moves that no command makes; no_claim=the HUD's and the Bridge's lines
test('dw start begins the timing log afresh and names its walkthrough, dw end moves it into the record, nothing is written after it, and no log is lost or mixed on the way', async () => {
  // Arrange: a late writer of the walkthrough before made the folder again
  const scratch = ready()
  scratch.write('timing/turn-d1ad5422-1797000000000-1.tsv', '1797000000000\tprompt\tskill\n')
  const record = path.join(scratch.records, 'timed')
  const { dw, printed } = scratch.call()
  // Act: a start
  await succeeds(scratch, 'start', '--name', 'timed')
  const generation = scratch.read('bridge/watch.gen')!.trim()
  const begun = [
    (statSync(scratch.at('timing')).mode & 0o777).toString(8),
    scratch.read('timing/dw.tsv')!.split('\t')[1],
    scratch.read('timing/walkthrough') === timingTag(SESSION, generation),
    readdirSync(scratch.at('timing')).filter((name) => name.startsWith('turn-')),
  ]
  // Act: an end, a mark that comes after it, and the log of the Record
  writeFileSync(scratch.at('timing/hud.tsv'), `${Date.now()}\thud.shown\t\n`)
  await succeeds(scratch, 'end')
  const kept = logsOf(record)
  timingMark(dw, 'dw.note', 'step')
  const afterEnd = existsSync(scratch.at('timing'))
  const ofRecord = await scratch.dw('timing', 'timed', '--tsv')
  const none = await scratch.dw('timing')
  // Act: two logs that began in one second, then a Record that cannot take one, then no place for it either
  scratch.write('record_dir', record)
  for (let log = 0; log < 2; log++) {
    writeLog(scratch)
    timingArchive(dw)
  }
  const both = logsOf(record)
  rmSync(path.join(record, 'timing'), { recursive: true })
  scratch.writeAt(path.join(record, 'timing'), '')
  writeLog(scratch)
  timingArchive(dw)
  const [unfiled] = readdirSync(scratch.at('timing-unfiled'))
  const isUnfiled = existsSync(scratch.at('timing-unfiled', unfiled!, 'hud.tsv'))
  rmSync(scratch.at('timing-unfiled'), { recursive: true })
  scratch.write('timing-unfiled', '')
  writeLog(scratch)
  timingArchive(dw)
  const beside = readdirSync(scratch.state).filter((name) => name.startsWith('timing.unfiled-'))
  // Act: a log that is still in place as the next walkthrough begins
  writeLog(scratch)
  const stays = scratch.stamps('timing/dw.tsv')
  timingBegin(dw, 1_797_340_999_000, SESSION, 'generation-9')
  // Assert
  expect(begun).toEqual(['700', 'dw.start', true, []])
  expect([kept.length, afterEnd]).toEqual([1, false])
  expect([ofRecord.status, ofRecord.stdout.split('\t')[0]]).toEqual([0, 'hud'])
  expect([none.status, none.output.includes('there is no timing log here')]).toEqual([1, true])
  expect(both).toHaveLength(3)
  expect([isUnfiled, beside.length, existsSync(scratch.at(beside[0]!, 'hud.tsv'))]).toEqual([true, 1, true])
  expect(printed().match(/could not be moved into the record/g)).toHaveLength(2)
  expect(printed()).toContain('this walkthrough keeps none')
  expect(scratch.stamps('timing/dw.tsv')).toEqual(stays)
})

// This test goes with the bash dw. Value: protects=the change from the bash dw to this one in the middle of a walkthrough: a
//   session keeps its version of the plugin until /reload-plugins
//   fails_when=one kind of dw does not find what the other left: its HUD stays, or the Record's pages do not come back
test.each([
  ['bash', undefined],
  [undefined, 'bash'],
])(
  'a walkthrough that one kind of dw began is ended and resumed by the other (DW_IMPL=%s, then %s)',
  async (first, second) => {
    // Arrange
    const scratch = ready()
    const runs = (kind: string | undefined, ...args: string[]): Promise<Outcome> =>
      scratch.start(args, { env: { DW_IMPL: kind } }).done
    const page = scratch.writeAt(path.join(scratch.folder, 'page.md'), '# 一枚目\n\n本文\n')
    // Act
    const began = await runs(first, 'start', '--name', 'shared')
    await runs(first, 'explain', page, '--back')
    const hud = scratch.read('hud.pid')
    const ended = await runs(second, 'end')
    const left = ['bridge/owner', 'bridge/watch.gen', 'record_dir', 'hud.pid', 'ad_session', 'timing'].filter(
      (name) => existsSync(scratch.at(name)),
    )
    const again = await runs(second, 'start', '--name', 'other')
    const resumed = await runs(first, 'resume', 'shared')
    const last = await runs(second, 'end')
    // Assert
    expect([began.status, ended.status, again.status, resumed.status, last.status]).toEqual([0, 0, 0, 0, 0])
    expect(left).toEqual([])
    expect(spawnSync('/bin/kill', ['-0', hud!]).status).not.toBe(0)
    expect(resumed.stdout).toContain('resumed:  1 page(s) back in the explainer')
    const journal = readFileSync(path.join(scratch.records, 'shared/journal.md'), 'utf8')
    expect(journal.match(/■ ウォークスルーを終了/g)).toHaveLength(2)
    expect(logsOf(path.join(scratch.records, 'shared'))).toHaveLength(2)
  },
  60_000,
)

/** Puts a cut-off binary in the place of a program: macOS refuses to start it. */
function damage(file: string): void {
  writeFileSync(file, Buffer.from('cffaedfe0c000001', 'hex'))
  chmodSync(file, 0o755)
}

/** The same for the HUD's program, which still counts as built: its digest is the newer file. */
function damageHud(scratch: Scratch): void {
  const program = scratch.placeHud()
  damage(program)
  const later = new Date(Date.now() + 1000)
  utimesSync(`${program}.sources`, later, later)
}

// Value: protects=the walkthrough goes on, starts and ends without agent-desktop when its program is damaged
//   fails_when=dw go stops after it has ended the walkthrough before, or dw end leaves ad_session, at which every later start
//   stops too
test('dw go starts and dw end ends a walkthrough whose agent-desktop cannot be started', async () => {
  // Arrange
  const scratch = ready()
  damage(path.join(scratch.bin, 'agent-desktop'))
  scratch.write('ad_session', 'run-0-0-0')
  // Act
  const started = await scratch.dw('start', '--name', 'damaged')
  const ended = await scratch.dw('end')
  // Assert
  expect([started.status, ended.status]).toEqual([0, 0])
  expect(lineOf(started, 'session')).toContain('agent-desktop')
  expect(scratch.read('ad_session') ?? '').toBe('')
})

// Value: protects=a HUD that cannot be started takes the start back, as one that ends at once does
//   fails_when=dw go ends with a stack trace and leaves an owner without a HUD
test.each([
  ['its program is damaged', (scratch: Scratch) => damageHud(scratch)],
  ['hud.log cannot be opened', (scratch: Scratch) => void mkdirSync(scratch.at('hud.log'))],
])(
  'dw go ends with 3 and leaves no owner and no Record when the HUD cannot start because %s',
  async (_why, breaks) => {
    // Arrange
    const scratch = ready()
    breaks(scratch)
    // Act
    const { status, output } = await scratch.dw('go', 'no-hud')
    // Assert
    expect(status).toBe(3)
    expect(output).toContain('dw go: the HUD did not start.')
    expect([scratch.read('bridge/owner'), scratch.read('record_dir')]).toEqual([undefined, undefined])
  },
)

// Value: protects=a start that fails once the walkthrough before has ended leaves nothing half-begun: pages of dw explain would
//   go into a panel that no Record keeps
//   fails_when=an error of the disk leaves bridge/owner, the mark of the panel or agent-desktop's session
//   seam=a folder in the place of a file, as a locked file refuses; no_claim=the bash dw, which went on without the file
test.skipIf(process.env['DW_IMPL'] === 'bash')(
  'dw go that fails once the walkthrough before has ended takes the start back: no owner, no mark of the panel, no session of agent-desktop',
  async () => {
    // Arrange
    const scratch = ready()
    mkdirSync(scratch.at('bridge/watch.gen/taken'), { recursive: true })
    // Act
    const { status, output } = await scratch.dw('go', 'half')
    // Assert
    expect(status).toBe(1)
    expect(output).toContain('dw: go could not go on')
    const names = ['bridge/owner', 'record_dir', 'explain/.walkthrough', 'ad_session']
    expect(names.filter((name) => existsSync(scratch.at(name)))).toEqual([])
    const asked = scratch.calls('agent-desktop').map((args) => args.slice(0, 2).join(' '))
    expect(asked).toContain('session end')
  },
)

// Value: protects=a file of the HUD's that cannot be written stops no walkthrough: the HUD goes on without it
//   fails_when=the start ends, with the walkthrough before gone
test.each(['owner.pid', 'chat_window'])('dw go goes on when %s cannot be written', async (name) => {
  // Arrange
  const scratch = ready()
  mkdirSync(scratch.at(name, 'taken'), { recursive: true })
  // Act
  const { status } = await scratch.dw('go', 'goes-on')
  // Assert
  expect(status).toBe(0)
  expect(scratch.read('bridge/owner')).toBe(SESSION)
})
