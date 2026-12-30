import { spawn } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'

import { expect, onTestFinished, test } from 'vitest'

import { startStandInChrome } from '../../../../fixtures/debug/stand-in-chrome.mjs'
import { DebugWalkthrough, linesOf, PAGE, runningProcess } from './testing.ts'

/** One request of the Chrome DevTools Protocol that a Chrome received. */
interface CdpRequest {
  method: string
  params?: { cookies?: Record<string, unknown>[] }
}

/** A stand-in for the debugging port of a Chrome whose process is one of the test's. It ends with the test. */
class DebuggedChrome {
  readonly pid: number
  readonly port: number
  readonly #folder: string

  private constructor(folder: string, pid: number, port: number) {
    this.#folder = folder
    this.pid = pid
    this.port = port
  }

  static async start({ scratch }: DebugWalkthrough, name: string): Promise<DebuggedChrome> {
    const folder = path.join(scratch.folder, `chrome-${name}`)
    mkdirSync(folder)
    const files = { sceneFile: path.join(folder, 'scene.json'), requestsFile: path.join(folder, 'requests') }
    writeFileSync(files.sceneFile, '{}')
    writeFileSync(files.requestsFile, '')
    const pid = runningProcess('/bin/sleep', ['600']).pid!
    const server = await startStandInChrome({ ...files, browserPid: pid })
    onTestFinished(() => server.close())
    return new DebuggedChrome(folder, pid, server.port)
  }

  /** What it says of its processes from now on. */
  names(processes: { type: string; id: number }[]): void {
    const answers = { 'SystemInfo.getProcessInfo': { processInfo: processes } }
    writeFileSync(path.join(this.#folder, 'scene.json'), JSON.stringify({ answers }))
  }

  /** The methods it was asked for since the last look, each with the cookie it was given. */
  heard(): [string, Record<string, unknown> | undefined][] {
    const file = path.join(this.#folder, 'requests')
    const requests = linesOf<CdpRequest>(file)
    writeFileSync(file, '')
    return requests.map(({ method, params }) => [method, params?.cookies?.[0]])
  }
}

const SHOP = 'http://localhost:8080'

/** The page session `fe` on the shop's address, and the Chrome that its IDE opened for it. */
async function shopIsDebugged(): Promise<{ debugging: DebugWalkthrough; chrome: DebuggedChrome }> {
  const debugging = await DebugWalkthrough.start({})
  const chrome = await DebuggedChrome.start(debugging, 'shop')
  const profile = debugging.profile('JavascriptDebugType_dw_debug__http___localhost_8080')
  debugging.openChrome({ pid: chrome.pid, port: chrome.port, profile, url: `${SHOP}/` })
  await debugging.succeeds('attach', 'fe', ...debugging.page(`${SHOP}/`))
  return { debugging, chrome }
}

const ASKED_ITS_PROCESS = ['SystemInfo.getProcessInfo', undefined]

/** Whether a file of the Record or of dw debug's state holds a text. */
function isWritten(text: string, { scratch, record }: DebugWalkthrough): boolean {
  const files = [`${record}/journal.md`, scratch.at('debug/browser.json'), scratch.at('debug/sessions.json')]
  return files.some((file) => readFileSync(file, 'utf8').includes(text))
}

// Value: protects=a cookie can hold a session: its value is in no journal and no output
//   fails_when=the cookie is not sent, or its value is written somewhere
//   seam=the stand-in Chrome logs the request; no_claim=that Chrome stores the cookie
test('dw debug cookie sets the cookie in the Debug browser and journals its name, never its value', async () => {
  // Arrange
  const { debugging, chrome } = await shopIsDebugged()
  // Act
  const { status, output } = await debugging.debug('cookie', 'XDEBUG_SESSION=value-9f3', '--url', SHOP)
  // Assert
  expect([status, output]).toEqual([0, `debug cookie: XDEBUG_SESSION set for ${SHOP}\n`])
  expect(chrome.heard()).toEqual([
    ASKED_ITS_PROCESS,
    ['Storage.setCookies', { name: 'XDEBUG_SESSION', value: 'value-9f3', url: SHOP }],
  ])
  expect(debugging.scratch.journal('debug-check')).toContain(
    '🍪 Debug browser に cookie「XDEBUG_SESSION」を設定\n',
  )
  expect(isWritten('value-9f3', debugging)).toBe(false)
})

// Value: protects=issue 53: the value of a cookie that is given by its name alone comes from standard input, and is no argument of
//   dw or of Node, which the process list shows
//   fails_when=it is handed on to Node as an argument, or printed or journaled
//   seam=a Node of the test's notes its arguments; no_claim=what a real process list shows
test('dw debug cookie <name> takes the value from standard input, passes it to Node there and never as an argument, and refuses without one', async () => {
  // Arrange
  const { debugging, chrome } = await shopIsDebugged()
  const { scratch } = debugging
  scratch.program('node', `exec '${process.execPath}' "$@"`)
  // Act
  const fromInput = await debugging.start(['cookie', 'SID', '--url', SHOP], { input: 'value-s7d\n' }).done
  const heard = chrome.heard()
  const withoutInput = await debugging.debug('cookie', 'SID', '--url', SHOP)
  // Assert
  expect([fromInput.status, fromInput.output]).toEqual([0, `debug cookie: SID set for ${SHOP}\n`])
  expect(heard).toEqual([
    ASKED_ITS_PROCESS,
    ['Storage.setCookies', { name: 'SID', value: 'value-s7d', url: SHOP }],
  ])
  const nodeCalls = scratch.calls('node').map((args) => args.join(' '))
  expect(nodeCalls.filter((call) => call.includes('debug.mjs cookie SID --url'))).toHaveLength(1)
  expect(nodeCalls.filter((call) => call.includes('value-s7d'))).toEqual([])
  expect(isWritten('value-s7d', debugging)).toBe(false)
  expect(withoutInput.status).toBe(1)
  expect(withoutInput.stderr).toContain('dw: dw debug cookie: no value on standard input for the cookie SID')
  expect(chrome.heard()).toEqual([])
})

// Value: protects=the way of giving a value that the command's own message names: `< file`, and a here-string
//   fails_when=Node ends with a failed assertion, no cookie is set, and macOS writes a crash report
//   why_new=the test above gives a pipe, which does not show it: the descriptor of a file is closed with the stream
test('dw debug cookie <name> takes the first line of a file as the value', async () => {
  // Arrange
  const { debugging, chrome } = await shopIsDebugged()
  const { scratch } = debugging
  const file = scratch.writeAt(path.join(scratch.folder, 'value.txt'), 'value-f1\nanother line\n')
  // Act
  const { status, output } = await debugging.start(['cookie', 'SID', '--url', SHOP], { inputFrom: { file } })
    .done
  // Assert
  expect([status, output]).toEqual([0, `debug cookie: SID set for ${SHOP}\n`])
  expect(chrome.heard()).toContainEqual(['Storage.setCookies', { name: 'SID', value: 'value-f1', url: SHOP }])
})

// Value: protects=issue 59: dw debug cookie <name> never waits at a terminal for typing
//   fails_when=the command stands there until a line is typed, and a credential typed there is shown
//   seam=script(1) gives dw a terminal as its standard input; no_claim=the terminal of a real session
test('dw debug cookie <name> refuses a terminal as its standard input at once, and says how to give the value', async () => {
  // Arrange
  const debugging = await DebugWalkthrough.start()
  const { scratch } = debugging
  const command = [path.join(scratch.plugin, 'scripts/dw'), 'debug', 'cookie', 'SID', '--url', SHOP]
  const env = Object.fromEntries(Object.entries(scratch.env).filter(([, value]) => value !== undefined))
  // Act
  const child = spawn('/usr/bin/script', ['-q', '/dev/null', ...command], {
    env: env as NodeJS.ProcessEnv,
    stdio: ['ignore', 'pipe', 'ignore'],
    timeout: 20_000,
  })
  let output = ''
  child.stdout.setEncoding('utf8').on('data', (text: string) => (output += text))
  const status = await new Promise((resolve) => child.on('close', resolve))
  // Assert
  expect(status).toBe(1)
  expect(output).toContain(
    'dw: dw debug cookie: the value of SID comes from standard input, and that is a terminal: pipe it in',
  )
  expect(output).toContain('or give SID=<value>')
})

// Value: protects=a cookie goes to the Debug browser only while the recorded process has its port
//   fails_when=the browser is gone, another program listens there by now, and the cookie is sent to it
//   seam=lsof names another process as the listener; no_claim=the check inside packages/debug
test('dw debug cookie sends nothing when the Debug browser no longer owns its debugging port', async () => {
  // Arrange
  const { debugging, chrome } = await shopIsDebugged()
  debugging.scratch.write('listeners', `${chrome.port} 1\n`)
  // Act
  const { status, stderr } = await debugging.debug('cookie', 'SID=value-9f3', '--url', SHOP)
  // Assert
  expect(status).toBe(1)
  expect(stderr).toMatch(
    new RegExp(`^dw: DEBUG_BROWSER the Debug browser no longer runs on port ${chrome.port}`),
  )
  expect(chrome.heard()).toEqual([])
})

// Value: protects=the cookie is sent once the browser on the port names the process that dw has just checked as its own
//   fails_when=a browser that took the port after that look gets the credential
//   seam=the stand-in Chrome answers for its processes as the test says; no_claim=that a real Chrome answers this way
test('dw debug cookie is sent only to the browser that names the process dw checked as its own', async () => {
  // Arrange
  const { debugging, chrome } = await shopIsDebugged()
  const send = (value: string): ReturnType<typeof debugging.debug> =>
    debugging.debug('cookie', `SID=${value}`, '--url', SHOP)
  // Act
  chrome.names([{ type: 'browser', id: 1 }])
  const another = await send('value-p1')
  const heardByAnother = chrome.heard()
  chrome.names([{ type: 'renderer', id: 7 }])
  const unnamed = await send('value-p3')
  const heardByUnnamed = chrome.heard()
  chrome.names([{ type: 'browser', id: chrome.pid }])
  const checked = await send('value-p2')
  // Assert
  expect([another.status, another.stderr]).toEqual([
    1,
    `dw: DEBUG_BROWSER the browser on port ${chrome.port} is not the process dw checked (pid ${chrome.pid}): the cookie was not sent\n`,
  ])
  expect([unnamed.status, unnamed.stderr]).toEqual([
    1,
    `dw: DEBUG_BROWSER the browser on port ${chrome.port} did not name its process, so dw cannot tell that it is the one it checked (pid ${chrome.pid}): the cookie was not sent\n`,
  ])
  expect([heardByAnother, heardByUnnamed]).toEqual([[ASKED_ITS_PROCESS], [ASKED_ITS_PROCESS]])
  expect([checked.status, checked.output]).toEqual([0, `debug cookie: SID set for ${SHOP}\n`])
  expect(chrome.heard()).toMatchObject([ASKED_ITS_PROCESS, ['Storage.setCookies', { value: 'value-p2' }]])
})

// Value: protects=a refusal says what to do, and nothing is sent
//   fails_when=dw answers as if it had set the cookie, or names no way on
test('dw debug cookie with no Debug browser, or for a session that has none, is refused and says what to do', async () => {
  // Arrange
  const debugging = await DebugWalkthrough.attached()
  // Act
  const noBrowser = await debugging.debug('cookie', 'SID=value-n1', '--url', SHOP)
  const noneOfS = await debugging.debug('cookie', 'SID=value-n2', '--url', SHOP, '--session', 's')
  // Assert
  expect([noBrowser.status, noBrowser.output]).toEqual([
    1,
    'dw: DEBUG_BROWSER no Debug browser runs: dw debug attach a page session first (the Chrome the IDE opens for it is the Debug browser)\n',
  ])
  expect([noneOfS.status, noneOfS.output]).toEqual([
    1,
    'dw: DEBUG_BROWSER session "s" has no browser dw knows of: name the session of the page the cookie is for\n',
  ])
})

const SECOND_PAGE = 'http://localhost:3458/'

/** The page session `fe` with its Chrome, and `fe2` in a second project on another origin. */
async function twoPages(options: { secondChrome: boolean }): Promise<{
  debugging: DebugWalkthrough
  first: DebuggedChrome
  second: DebuggedChrome
  said: string
}> {
  const debugging = await DebugWalkthrough.start({})
  const first = await DebuggedChrome.start(debugging, 'a')
  const second = await DebuggedChrome.start(debugging, 'b')
  debugging.openChrome({ pid: first.pid, port: first.port, profile: debugging.profile() })
  if (options.secondChrome) {
    const profile = debugging.profile('JavascriptDebugType_dw_debug__http___localhost_3458')
    debugging.openChrome({ pid: second.pid, port: second.port, profile, url: SECOND_PAGE })
  }
  const web2 = path.join(debugging.scratch.folder, 'web2')
  mkdirSync(web2)
  await debugging.succeeds('attach', 'fe', ...debugging.page())
  const { output } = await debugging.succeeds('attach', 'fe2', ...debugging.page(SECOND_PAGE, web2))
  return { debugging, first, second, said: output }
}

// Value: protects=issue 55: with page sessions on two origins, a cookie goes to the Chrome of the session whose page has its
//   origin, and to no other
//   fails_when=it goes to the browser of the session that was attached last, or the Debug browser is forgotten while another
//   session's Chrome runs; no_claim=that PhpStorm opens one Chrome per origin on these profiles
test("a cookie goes to the Chrome of the session whose page has its origin, an address of neither origin needs --session, and the Debug browser passes to the other session's Chrome", async () => {
  // Arrange
  const { debugging, first, second } = await twoPages({ secondChrome: true })
  // Act
  const toFirst = await debugging.debug('cookie', 'SID=value-a1', '--url', `${PAGE}login`)
  const heardByFirst = first.heard()
  const refused = await debugging.debug('cookie', 'XDEBUG_SESSION=value-x2', '--url', SHOP)
  const toNamed = await debugging.debug(
    'cookie',
    'XDEBUG_SESSION=value-x3',
    '--url',
    SHOP,
    '--session',
    'fe2',
  )
  const heardBySecond = second.heard()
  await debugging.succeeds('end', 'fe2')
  const afterOne = debugging.state('browser')
  await debugging.succeeds('end', 'fe')
  // Assert
  expect([toFirst.status, toFirst.output]).toEqual([0, 'debug cookie: SID set for http://localhost:3457\n'])
  expect(heardByFirst).toEqual([
    ASKED_ITS_PROCESS,
    ['Storage.setCookies', { name: 'SID', value: 'value-a1', url: `${PAGE}login` }],
  ])
  expect([refused.status, refused.stderr]).toEqual([
    1,
    `dw: DEBUG_BROWSER ${SHOP} is the page of none of the 2 Debug browsers: fe (http://localhost:3457), fe2 (http://localhost:3458): name the session the cookie is for with --session <name>\n`,
  ])
  expect([toNamed.status, toNamed.output]).toEqual([0, `debug cookie: XDEBUG_SESSION set for ${SHOP}\n`])
  expect(heardBySecond).toEqual([
    ASKED_ITS_PROCESS,
    ['Storage.setCookies', { name: 'XDEBUG_SESSION', value: 'value-x3', url: SHOP }],
  ])
  expect(first.heard()).toEqual([])
  expect(afterOne).toMatchObject({ pid: first.pid, port: first.port, url: PAGE })
  expect(debugging.state('browser')).toBeUndefined()
})

// Value: protects=a record of an earlier dw names no Chrome: the one in browser.json is the session's
//   fails_when=the missing field reads as a Chrome that was never found, and the cookie is refused
//   seam=the record's ideBrowser is set to null by hand; no_claim=a record of a still older dw
test('a page session attached before the update, whose Chrome is in browser.json alone, still takes its cookie', async () => {
  // Arrange
  const { debugging, chrome } = await shopIsDebugged()
  debugging.editSession('fe', { ideBrowser: null })
  // Act
  const byAddress = await debugging.debug('cookie', 'SID=value-l1', '--url', `${SHOP}/login`)
  const byName = await debugging.debug('cookie', 'SID=value-l2', '--url', PAGE, '--session', 'fe')
  // Assert
  expect([byAddress.status, byAddress.output]).toEqual([0, `debug cookie: SID set for ${SHOP}\n`])
  expect([byName.status, byName.output]).toEqual([0, 'debug cookie: SID set for http://localhost:3457\n'])
  const sent = chrome.heard().flatMap(([, given]) => given?.['value'] ?? [])
  expect(sent).toEqual(['value-l1', 'value-l2'])
})

// Value: protects=a cookie for a page whose Chrome dw does not know reaches no browser; --session= is no missing --session; an
//   argument that is taken for an option is named without its value
//   fails_when=the credential goes to the one Chrome that dw knows, dw picks a browser by itself, or a transcript holds the value
//   seam=ps and lsof list the first session's Chrome alone, which the second attach looks for 10 s; its record then loses its
//   debugger session, as a killed attach leaves it; no_claim=why a real attach does not find its Chrome
test("a cookie for a session whose Chrome was not found reaches no other session's Chrome, and an empty --session= is refused", async () => {
  // Arrange
  const { debugging, first, said } = await twoPages({ secondChrome: false })
  const login = ['--url', `${SECOND_PAGE}login`]
  // Act
  const unfound = await debugging.debug('cookie', 'SID=value-b4', ...login)
  const emptySession = await debugging.debug('cookie', 'SID=value-b5', '--url', PAGE, '--session=')
  const dashName = await debugging.debug('cookie', '-SID=value-b6', '--url', PAGE)
  debugging.editSession('fe2', { sessionId: null })
  const unfinished = await debugging.debug('cookie', 'SID=value-b7', ...login)
  // Assert
  expect(said).toContain('debug attach: the Chrome the IDE opened for this session was not found')
  const noChrome =
    'dw: DEBUG_BROWSER the cookie is for session "fe2", and dw knows no Chrome of it (its attach did not find the one its IDE opened, or did not finish): dw debug end fe2, then dw debug attach it again\n'
  expect([unfound.status, unfound.stderr]).toEqual([1, noChrome])
  expect([unfinished.status, unfinished.stderr]).toEqual([1, noChrome])
  expect([emptySession.status, emptySession.stderr]).toEqual([
    1,
    'dw: dw debug cookie: --session needs a session name\n',
  ])
  expect([dashName.status, dashName.stderr]).toEqual([1, 'dw: dw debug cookie: no such option: -SID\n'])
  expect(first.heard()).toEqual([])
})
