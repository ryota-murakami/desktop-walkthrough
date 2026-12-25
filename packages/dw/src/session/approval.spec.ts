import { spawnSync } from 'node:child_process'
import { readFileSync, rmSync, statSync } from 'node:fs'

import { expect, test } from 'vitest'

import { contained } from '../exit.ts'
import { makeScratch, type Outcome, type Scratch } from '../testing/scratch.ts'
import { approveOnHud, debuggerProgram, hudBeside, readyToStart } from '../testing/walkthrough.ts'
import { actions, demonstration, list, walkthrough } from '../windows/standIns.ts'
import { beginDemonstration, checkDemonstration, demonstrationContext } from './demonstration.ts'
import { yieldToUser } from './gate.ts'

/** What the agent reads when a command needs a demonstration. */
const ASK_FIRST = 'outside a demonstration. First run dw act "'

/** Everything that takes the focus, sends keys or moves a window. */
const TAKES_THE_MAC = [
  ['front', 'w-10'],
  ['say', '--near', '1,2,3,4', '金額を確認します'],
  ['click-xy', '40,50', '--in', 'w-10'],
  ['press', 'return', '--in', 'w-10'],
  ['code', 'demo.php:3', '--in', 'w-10'],
  ['note', 'read', '--in', 'w-10', '--code', 'demo.php:3'],
  ['note', 'read', '--step', '--title', '--code', 'demo.php:3', '--in', 'w-10'],
  // The file of a --local pair can have the name of an option, and the option after it still counts
  [
    'note',
    'read',
    '--local',
    'https://github.com/acme/shop/blob/main/a.ts',
    '--title',
    '--code',
    'demo.php:3',
    '--in',
    'w-10',
  ],
  ['layout', 'w-10', 'w-11'],
  ['stage', 'w-10'],
  ['focus-chat'],
  ['term', 'open'],
  ['term', 'run', 'ls'],
  ['term', 'close'],
  ['debug', 'attach', 'app'],
  ['debug', 'layout', 'w-10', 'w-11'],
  ['ad', '--headed', 'click', '@e2'],
  ['ad', 'snapshot', '--headed'],
  ['ad', 'click', '@e2'],
  ['ad', 'batch'],
  ['ad', 'launch', 'Finder'],
]

// Value: protects=no command takes the focus, sends keys or moves a window before the user has said yes
//   fails_when=the dispatcher lets one of them through, or reads the value of an option as the option itself
test.each(TAKES_THE_MAC.map((args) => [args.join(' '), args] as const))(
  'dw %s cannot take the Mac outside a demonstration',
  async (_words, args) => {
    // Arrange
    const { scratch } = walkthrough()
    // Act
    const { status, output } = await scratch.dw(...args)
    // Assert
    expect(status).toBe(1)
    expect(output).toContain(ASK_FIRST)
    expect([actions(scratch), scratch.calls('osascript')]).toEqual([[], []])
  },
)

/** A demonstration of this session in its turn `one`. */
function inTurnOne(): ReturnType<typeof walkthrough> {
  const begun = walkthrough()
  begun.scratch.write('bridge/state.json', '{"busy":true,"turnId":"one"}')
  begun.hud.approve('one')
  return begun
}

const YEARS = 200_000_000

// Value: protects=an old yes is no yes: it ends with the idle limit, a HUD that hangs, another walkthrough, a new turn, a
//   message and typing
//   fails_when=one of them no longer counts
test.each<[string, string[], (begun: ReturnType<typeof walkthrough>) => void]>([
  ['ad click @e4', ['ad', 'click', '@e4'], ({ scratch }) => scratch.age('bridge/demonstration', YEARS)],
  ['front w-14', ['front', 'w-14'], ({ scratch }) => void scratch.write('bridge/watch.gen', 'another\n')],
  ['press tab --in w-10', ['press', 'tab', '--in', 'w-10'], ({ hud }) => hud.typing(true)],
  [
    'ad click @e3',
    ['ad', 'click', '@e3'],
    ({ scratch, hud }) => {
      hud.showsDemonstrations = false
      scratch.age('bridge/demonstration-shown', YEARS)
    },
  ],
  [
    'front w-11',
    ['front', 'w-11'],
    ({ scratch }) => void scratch.write('bridge/state.json', '{"busy":true,"turnId":"two"}'),
  ],
  ['front w-12', ['front', 'w-12'], ({ scratch }) => void scratch.write('bridge/inbox.jsonl', '{}\n')],
])('dw %s cannot take the Mac outside a demonstration', async (_words, args, end) => {
  // Arrange
  const begun = inTurnOne()
  end(begun)
  // Act
  const { status, output } = await begun.scratch.dw(...args)
  // Assert
  expect(status).toBe(1)
  expect(output).toContain(ASK_FIRST)
  expect(actions(begun.scratch)).toEqual([])
})

// seam=the function: the dispatcher refuses a call of a session that does not own the walkthrough before this look
test('dw front w-13 cannot take the Mac outside a demonstration', async () => {
  // Arrange
  const { scratch } = inTurnOne()
  scratch.write('bridge/owner', 'other')
  const { dw, printed } = scratch.call()
  // Act
  const status = await contained(async () => {
    await checkDemonstration(dw, 'acts')
    return 0
  }, dw.err)
  // Assert
  expect(status).toBe(1)
  expect(printed()).toContain(ASK_FIRST)
})

const mtime = (scratch: Scratch, name: string): number => statSync(scratch.at(name)).mtimeMs

// A fresh acknowledgment can outlive the request while the HUD's next look is still to come
test('a fresh HUD acknowledgment cannot renew an expired demonstration', async () => {
  // Arrange
  const { scratch } = inTurnOne()
  scratch.age('bridge/demonstration', YEARS)
  const before = mtime(scratch, 'bridge/demonstration')
  // Act
  const { status } = await scratch.dw('ad', 'click', '@e4')
  // Assert
  expect(status).toBe(1)
  expect(mtime(scratch, 'bridge/demonstration')).toBe(before)
})

test('Stop overrides a demonstration', async () => {
  // Arrange
  const { scratch } = inTurnOne()
  scratch.write('bridge/stop', 'on\n')
  // Act
  const { status } = await scratch.dw('front', 'w-10')
  // Assert
  expect([status, actions(scratch)]).toEqual([130, []])
})

// Value: protects=the file of a --local pair can have the name of an option
//   fails_when=dw takes the file for the option; no_claim=reading a linked file
test('dw note can link a file named --code without asking for the Mac', async () => {
  // Arrange
  const { scratch } = walkthrough()
  scratch.program('curl', 'exit 1')
  scratch.writeAt(`${scratch.folder}/--code`, 'export const a = 1\n')
  // Act
  const url = 'https://github.com/acme/shop/blob/main/a.ts'
  const { output } = await scratch.dw('note', 'read', '--no-anchor', '--local', url, '--code')
  // Assert
  expect(output).not.toContain(ASK_FIRST)
  expect(scratch.read('explain/note.json')).toBeDefined()
})

// Value: protects=issue 93: one dw command may act for longer than the idle limit of 30 s, and each action renews the request
//   fails_when=an approved action does not renew it, or one that was withdrawn is renewed
//   seam=the function between two actions of one command
test.each([
  ['shown', 0, true],
  ['withdrawn', 75, false],
])(
  'dw renews a demonstration between actions only with the display shown (%s)',
  async (display, wanted, isRenewed) => {
    // Arrange
    const { scratch, hud } = inTurnOne()
    const { dw } = scratch.call()
    dw.call.demonstration = scratch.read('bridge/demonstration')!
    if (display === 'withdrawn') {
      hud.showsDemonstrations = false
      rmSync(scratch.at('bridge/demonstration-shown'))
    }
    scratch.age('bridge/demonstration', 20)
    const before = mtime(scratch, 'bridge/demonstration')
    // Act
    const status = await contained(() => {
      yieldToUser(dw)
      return 0
    }, dw.err)
    // Assert
    expect(status).toBe(wanted)
    expect(mtime(scratch, 'bridge/demonstration') > before).toBe(isRenewed)
  },
)

/** The user presses 実演を始める on a card that has been open for years, whose request may have been withdrawn. */
async function approveLate(request: 'open' | 'withdrawn'): Promise<{
  scratch: Scratch
  status: number
  printed: string
}> {
  const { scratch, hud } = walkthrough()
  // As HUD.requestedDemonstration does: a request that is over goes at the HUD's first look
  hud.showsDemonstrations = false
  hud.also(() => {
    const file = scratch.at('bridge/demonstration')
    const written = statSync(file, { throwIfNoEntry: false })?.mtimeMs
    if (written === undefined) return
    if (Date.now() - written >= 30_000) rmSync(file, { force: true })
    else scratch.write('bridge/demonstration-shown', readFileSync(file, 'utf8'))
  })
  const { dw, printed } = scratch.call()
  dw.call.actContext = demonstrationContext(dw)!
  if (request === 'open') {
    scratch.write('bridge/demonstration-pending.act-late', `${dw.call.actContext}/act-late\n`)
    scratch.age('bridge/demonstration-pending.act-late', YEARS)
  }
  const status = await contained(async () => {
    await beginDemonstration(dw, 'act-late')
    return 0
  }, dw.err)
  return { scratch, status, printed: printed() }
}

// Value: protects=issue 93: the idle limit of 30 s begins with the approval, however long the card was open
//   fails_when=the HUD's first look sees the age of the card
//   seam=the function that takes the answer
test('dw act publishes a fresh request when the user approves after more than 30 seconds', async () => {
  // Act
  const { scratch, status } = await approveLate('open')
  // Assert
  expect(status).toBe(0)
  expect(scratch.read('bridge/demonstration-shown')).toMatch(/\/act-late\n$/)
})

test('dw act cannot recreate a withdrawn request on a late approval', async () => {
  // Act
  const { scratch, status, printed } = await approveLate('withdrawn')
  // Assert
  expect(status).toBe(1)
  expect(printed).toContain('no longer current')
  expect([scratch.read('bridge/demonstration'), scratch.read('bridge/demonstration-shown')]).toEqual([
    undefined,
    undefined,
  ])
})

const RETRY =
  'The Debug browser may still be open. When the user requests a new walkthrough, run dw go, then dw act "デバッグ用のブラウザを閉じます" --as-is "閉じるだけ". After approval, retry the command.'
const OWNER_RETRY =
  'Retry with dw act in the owning session. If it is gone, wait for the user to request a new walkthrough, run dw go, then dw act … --as-is "<reason>" and retry after approval.'

/** A debugger that would end what it is asked to end, and no HUD. */
function withDebugFiles(files: { browser?: object; sessions?: object }): Scratch {
  const scratch = makeScratch()
  readyToStart(scratch)
  rmSync(scratch.at('bridge/state.json'))
  debuggerProgram(scratch, ':')
  if (files.browser) scratch.write('debug/browser.json', JSON.stringify(files.browser))
  if (files.sessions) scratch.write('debug/sessions.json', JSON.stringify(files.sessions))
  return scratch
}

const debuggerCalls = (scratch: Scratch): string[] =>
  scratch
    .calls('node')
    .filter(([file]) => file!.endsWith('/debug.mjs'))
    .map(([, ...args]) => args.join(' '))

const BROWSERS = [
  ['managed', { browser: {} }],
  ['ide', { sessions: { demo: { ideBrowserProfile: 'test' } } }],
] as const
const CLOSES = [['debug', 'end', 'demo'], ['clear'], ['end']]
const CLOSE_CASES = CLOSES.flatMap((args) =>
  BROWSERS.map(([kind, files]) => [args.join(' '), kind, args, files] as const),
)

// Value: protects=issue 93: the close of a Debug browser, tried again after dw end took the HUD away, needs an approval, and
//   the agent reads where it can get one
//   fails_when=the retry takes the focus without one, or sends the agent to a card that cannot come
//   no_claim=what the IDE does once the user approved
test.each(CLOSE_CASES)(
  'dw %s explains which session can approve the Debug browser close (%s)',
  async (_words, _kind, args, files) => {
    // Arrange: the Claude Code of the owning session has quit, so another session may end the walkthrough
    const scratch = withDebugFiles(files)
    scratch.write('bridge/owner', 'owner')
    scratch.write('owner.pid', String(spawnSync('/usr/bin/true').pid))
    // Act
    const { status, output } = await scratch.dw(...args)
    // Assert
    expect([status, output]).toEqual([1, `dw: ${OWNER_RETRY}\n`])
    expect(debuggerCalls(scratch)).toEqual([])
  },
)

test.each(CLOSE_CASES)(
  'dw %s explains how to approve the Debug browser close after dw end (%s)',
  async (_words, _kind, args, files) => {
    // Arrange
    const scratch = withDebugFiles(files)
    // Act
    const { status, output } = await scratch.dw(...args)
    // Assert
    expect([status, output]).toEqual([1, `dw: ${RETRY}\n`])
    expect(debuggerCalls(scratch)).toEqual([])
  },
)

// A quit from the HUD's settings leaves the walkthrough its owner, and dw act starts no HUD
test.each(CLOSE_CASES)(
  'dw %s explains how to approve the Debug browser close after quitting the HUD (%s)',
  async (_words, _kind, args, files) => {
    // Arrange
    const scratch = withDebugFiles(files)
    scratch.own()
    scratch.write('hud-closed-by-user', '')
    // Act
    const { status, output } = await scratch.dw(...args)
    // Assert
    expect([status, output]).toEqual([1, `dw: ${RETRY}\n`])
    expect(debuggerCalls(scratch)).toEqual([])
  },
)

const SESSION_WITH_PAGE = { fe: { ideBrowserProfile: 'page' } }

/** A walkthrough of session `owner` with a Debug session, its browser and an agent-desktop session. */
function withDebugSession(): Scratch {
  const scratch = withDebugFiles({ browser: { profile: 'page' }, sessions: SESSION_WITH_PAGE })
  scratch.write('bridge/owner', 'owner')
  scratch.write('ad_session', 's-1')
  return scratch
}

const endKeepingDebug = (scratch: Scratch, session: string | undefined): Promise<Outcome> =>
  scratch.start(['end', '--keep-debug'], { env: { CLAUDE_CODE_SESSION_ID: session, CLAUDE_PID: undefined } })
    .done

const endedSession = (scratch: Scratch): boolean =>
  scratch.calls('agent-desktop').some((call) => call.join(' ') === 'session end')
const debugFiles = (scratch: Scratch): (string | undefined)[] => [
  scratch.read('debug/sessions.json'),
  scratch.read('debug/browser.json'),
]
const KEPT = ['{"fe":{"ideBrowserProfile":"page"}}', '{"profile":"page"}']

// Value: protects=issues 93 and 185: --keep-debug is for the owner who was asked about the Debug browser
//   fails_when=another session, or a call from no session, takes the walkthrough down with it
test("dw end --keep-debug cannot tear down another session's walkthrough", async () => {
  // Arrange
  const scratch = withDebugSession()
  // Act
  const other = await endKeepingDebug(scratch, 'other')
  const none = await endKeepingDebug(scratch, undefined)
  // Assert
  expect(other.status).toBe(2)
  expect(other.output).toContain('the walkthrough belongs to session "owner", not to this one')
  expect([none.status, none.output]).toEqual([1, 'dw: Run dw end --keep-debug in the owning session.\n'])
  expect([scratch.read('bridge/owner'), endedSession(scratch)]).toEqual(['owner', false])
})

// Value: protects=issue 93: a walkthrough can end after the user declined to close the Debug browser
//   fails_when=the HUD cannot end alone, or the IDE's session or browser loses its record
test('dw end --keep-debug releases the walkthrough and preserves both Debug records after a refusal', async () => {
  // Arrange
  const scratch = withDebugSession()
  // Act
  const { status, output } = await endKeepingDebug(scratch, 'owner')
  // Assert
  expect(status).toBe(0)
  expect(output).toContain('A paused program can still be waiting. Check dw debug status')
  expect([scratch.read('bridge/owner'), endedSession(scratch)]).toEqual([undefined, true])
  expect([debugFiles(scratch), debuggerCalls(scratch)]).toEqual([KEPT, []])
})

// Value: protects=issue 185: once the owner's Claude Code has quit, the session the user works in ends the walkthrough
//   fails_when=the look of --keep-debug compares the sessions alone and sends the user to one that is gone
//   no_claim=what the Debug browser and a paused program do meanwhile
test("dw end --keep-debug from another session ends a walkthrough whose owner's Claude Code quit, and keeps both Debug records", async () => {
  // Arrange
  const scratch = withDebugSession()
  scratch.write('owner.pid', String(spawnSync('/usr/bin/true').pid))
  // Act
  const { status } = await endKeepingDebug(scratch, 'other')
  // Assert
  expect(status).toBe(0)
  expect([scratch.read('bridge/owner'), endedSession(scratch)]).toEqual([undefined, true])
  expect([debugFiles(scratch), debuggerCalls(scratch)]).toEqual([KEPT, []])
})

const FE_OWNS_THE_BROWSER = {
  fe: { ideBrowserProfile: 'page' },
  be: { ideBrowserProfile: null, ideBrowser: null },
}

// Value: protects=issue 93: the end of a named Debug session closes its own browser alone
//   fails_when=another session's Chrome holds up the end of one that has none
test('dw debug end be allows IDE cleanup when only fe owns the Debug browser, also with --forget', async () => {
  // Arrange
  const scratch = withDebugFiles({ browser: { profile: '/tmp/page' }, sessions: FE_OWNS_THE_BROWSER })
  // Act
  const results = [
    await scratch.dw('debug', 'end', 'be'),
    await scratch.dw('debug', 'end', '--forget', 'be'),
    await scratch.dw('debug', 'end', 'be', '--forget'),
  ]
  // Assert
  expect(results.map(({ status }) => status)).toEqual([0, 0, 0])
  expect(debuggerCalls(scratch)).toEqual(['end be', 'end be --forget', 'end be --forget'])
})

const FIELDS = {
  ideBrowserProfile: FE_OWNS_THE_BROWSER,
  ideBrowser: { fe: { ideBrowser: { pid: 42, port: 1234, profile: '/tmp/page' } }, be: {} },
}

test.each(
  (['ideBrowserProfile', 'ideBrowser'] as const).flatMap((field) =>
    [
      'debug end fe',
      'debug end --forget fe',
      'debug end fe --forget',
      'debug end',
      'debug end --forget',
      'clear',
      'end',
    ].map((words) => [words, field] as const),
  ),
)("dw %s asks for approval to close fe's browser (%s), dw debug end be does not", async (words, field) => {
  // Arrange
  const scratch = withDebugFiles({ sessions: FIELDS[field] })
  // Act
  const be = await scratch.dw('debug', 'end', 'be')
  const { status, output } = await scratch.dw(...words.split(' '))
  // Assert
  expect(be.status).toBe(0)
  expect([status, output]).toEqual([1, `dw: ${RETRY}\n`])
  expect(debuggerCalls(scratch)).toEqual(['end be'])
})

test('dw front stays off the Mac and directs the agent to chat after the user quits the HUD', async () => {
  // Arrange
  const scratch = withDebugFiles({})
  scratch.own()
  scratch.write('hud-closed-by-user', '')
  // Act
  const { status, output } = await scratch.dw('front', 'w-10')
  // Assert
  expect([status, output]).toEqual([
    1,
    'dw: outside a demonstration. The user quit the HUD. Continue in chat until the user requests a new walkthrough.\n',
  ])
})

const REMOVE_THEM = 'dw: dw ad wait gives the Mac back: remove --headed and --modifiers\n'

// A wait hands the Mac back even when the user has just said yes, and another yes cannot mend these options
test.each(['--headed', '--modifiers=shift'])('dw ad %s wait also gives the Mac back', async (option) => {
  // Arrange
  const { scratch } = demonstration()
  // Act
  const { status, output } = await scratch.dw('ad', option, 'wait', '50')
  // Assert
  expect([status, output]).toEqual([1, REMOVE_THEM])
  expect([scratch.read('bridge/demonstration'), actions(scratch)]).toEqual([undefined, []])
})

test.each(['--headed', '--modifiers=shift'])(
  'dw ad wait explains how to drop %s without asking for a new demonstration',
  async (option) => {
    // Arrange
    const { scratch } = demonstration()
    // Act
    const { status, output } = await scratch.dw('ad', 'wait', '50', option)
    // Assert
    expect([status, output]).toEqual([1, REMOVE_THEM])
    expect([scratch.read('bridge/demonstration'), actions(scratch)]).toEqual([undefined, []])
  },
)

// What only shows or reads something. The words behind the command are the test's
test.each([
  ['say', ['進みます']],
  ['step', ['確認']],
  ['explain', ['--progress']],
  ['note', ['--clear']],
  ['windows', []],
  ['shot', ['w-10']],
  ['ad snapshot', []],
  ['ad list-windows', []],
  ['debug status', []],
])('dw %s stays available without a demonstration', async (command, more) => {
  // Arrange
  const { scratch } = walkthrough()
  debuggerProgram(scratch, ':')
  const window = {
    id: 'w-10',
    app_name: 'Shop',
    pid: 71,
    visible: true,
    is_focused: true,
    bounds: { x: 0, y: 0, width: 800, height: 600 },
  }
  scratch.program('agent-desktop', `echo '${list(window)}'`)
  // Act
  const { status, output } = await scratch.dw(...command.split(' '), ...more)
  // Assert: the capture of dw shot is refused by the stand-in alone
  expect([status, output.includes('outside a demonstration')]).toEqual([command === 'shot' ? 1 : 0, false])
  if (command === 'shot') expect(output).toBe('dw: could not capture w-10\n')
})

/** A Debug browser on record, and a demonstration on a HUD that is a process of its own: dw clear ends it. */
async function closingInDemonstration(): Promise<Scratch> {
  const scratch = makeScratch()
  await hudBeside(scratch)
  // The turn of the agent goes with the file
  rmSync(scratch.at('bridge/state.json'))
  debuggerProgram(scratch, ':')
  scratch.write('debug/browser.json', '{}')
  approveOnHud(scratch)
  return scratch
}

// Value: protects=issue 93: the session that owns the HUD closes the Debug browser in a demonstration
//   fails_when=the look at the owner refuses this very session; no_claim=the close of a real browser
test('dw clear accepts the owning Claude Code session during a demonstration', async () => {
  // Arrange
  const scratch = await closingInDemonstration()
  // Act
  const { status } = await scratch.dw('clear')
  // Assert
  expect([status, debuggerCalls(scratch)]).toEqual([0, ['end']])
})

test('dw debug end accepts the owning Claude Code session during a demonstration', async () => {
  // Arrange
  const scratch = await closingInDemonstration()
  // Act
  const { status } = await scratch.dw('debug', 'end', 'demo')
  // Assert
  expect([status, debuggerCalls(scratch)]).toEqual([0, ['end demo']])
})

test.each([
  ['ask', ['続けますか']],
  ['wait-user', ['ログインしてください']],
  ['gate', []],
  ['pause', []],
  ['debug wait', ['--timeout', '1']],
  ['term check', []],
  ['ad wait', ['50']],
])('dw %s gives the Mac back', async (command, more) => {
  // Arrange
  const { scratch } = demonstration()
  debuggerProgram(scratch, ':')
  scratch.program('agent-desktop', `echo '{"ok":true}'`)
  // Act: a card is not waited for
  const { output } = await scratch.start([...command.split(' '), ...more], { env: { DW_ASK_WAIT: '0' } }).done
  // Assert
  expect(output).not.toContain('outside a demonstration')
  expect(scratch.read('bridge/demonstration')).toBeUndefined()
})

// Value: protects=dw debug, which waited for the IDE or for Chrome, moves the focus only while the demonstration it began in
//   is on
//   fails_when=a newer request passes for that one, an old one is renewed, or the look writes into the timing log
//   seam=the internal form that packages/debug runs, with the request in its environment
test('dw --check-demonstration lets the debugger act only in the demonstration it began in, and Stop ends it with 130', async () => {
  // Arrange
  const { scratch } = inTurnOne()
  scratch.write('timing/walkthrough', '')
  const request = scratch.read('bridge/demonstration')!
  const check = (began: string | undefined): Promise<Outcome> =>
    scratch.start(['--check-demonstration'], { env: { DW_DEBUG_DEMONSTRATION: began } }).done
  // Act
  const same = await check(request)
  const newer = await check(request.replace('act-1', 'act-0'))
  const none = await check(undefined)
  scratch.write('bridge/stop', 'on\n')
  const stopped = await check(request)
  // Assert
  expect([same, newer, none, stopped].map(({ status }) => status)).toEqual([0, 75, 75, 130])
  expect(newer.output).toContain('the demonstration ended')
  expect(none.output).toContain(ASK_FIRST)
  expect(scratch.read('timing/dw.tsv')).toBeUndefined()
})
