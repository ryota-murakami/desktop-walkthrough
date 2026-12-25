import { chmodSync, existsSync, globSync, lstatSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import path from 'node:path'

import { expect, test } from 'vitest'

import { CONFIG_FILE, DebugWalkthrough, PAGE, PAGE_CONFIG, PROFILE, runs } from './testing.ts'

/** A page of the same project on another origin. */
const OTHER_PAGE = 'http://localhost:4000/'

const isLink = (file: string): boolean =>
  lstatSync(file, { throwIfNoEntry: false })?.isSymbolicLink() ?? false

// Value: protects=issue 50: the run configuration is started in the IDE, in the project it was given, inside the MCP session
//   that was opened; the session is recorded and its state said
//   fails_when=another tool or property name is sent, projectPath is left out, a request after initialize lacks its
//   mcp-session-id, or the session is not recorded
//   seam=the stand-in IDE (its tools/list recorded from PhpStorm 2026.3.1)
//   no_claim=that PhpStorm starts the configuration without its "Confirm Command Execution" dialog
test('dw debug attach starts the run configuration in its project, inside one MCP session, and records the session', async () => {
  // Arrange
  const debugging = await DebugWalkthrough.start()
  // Act
  const { status, stdout } = await debugging.debug('attach', 's', ...debugging.config('X'))
  // Assert
  expect([status, stdout]).toEqual([0, 'debug attach: s running (phpstorm, X)\n'])
  const { project, ide } = debugging
  expect(ide.calls('xdebug_start_debugger_session')).toEqual([
    { configurationName: 'X', timeout: 60_000, projectPath: project },
  ])
  const [first, ...rest] = ide.requests().map(({ sessionHeader }) => sessionHeader)
  expect(first).toBeNull()
  expect(rest.every((header) => header?.startsWith('stand-in-'))).toBe(true)
  expect(debugging.sessions()['s']).toMatchObject({
    ide: 'phpstorm',
    backend: 'jetbrains',
    sessionId: 'sess-1',
    config: 'X',
    project,
  })
})

// Value: protects=the agent is told, before the start waits, that the IDE may ask a person to allow the run configuration
//   fails_when=the hint is dropped: an attach that stands still for a minute gives the agent nothing to tell the user
//   seam=the stand-in IDE; no_claim=the dialog itself
test('dw debug attach says that the IDE may ask to allow the run configuration', async () => {
  // Arrange
  const debugging = await DebugWalkthrough.start()
  // Act
  const { stderr } = await debugging.debug('attach', 's', ...debugging.config('X'))
  // Assert
  expect(stderr).toMatch(/^debug attach: the IDE may ask in a dialog \("Confirm Command Execution"\)/m)
})

// Value: protects=the breakpoints of --break are set before the session starts, as PhpStorm was seen not to pause at one that
//   was added to a page's code that was loaded already
//   fails_when=the session is started first, or a breakpoint is not recorded: dw debug end would leave it in the IDE
//   seam=the stand-in IDE; no_claim=that the IDE binds a breakpoint set this way
test("dw debug attach --break sets the breakpoint before it starts the session and records it as dw's own", async () => {
  // Arrange
  const debugging = await DebugWalkthrough.start()
  // Act
  const { status, stdout } = await debugging.debug(
    'attach',
    's',
    ...debugging.config('X'),
    '--break',
    'a.ts:3',
  )
  // Assert
  expect([status, stdout]).toEqual([0, 'debug attach: s running (phpstorm, X)\nbreak: a.ts:3 set\n'])
  expect(debugging.ide.tools().filter((tool) => /set_breakpoints|start_debugger/.test(tool))).toEqual([
    'xdebug_set_breakpoints',
    'xdebug_start_debugger_session',
  ])
  expect(debugging.sessions()['s']?.breakpoints).toMatchObject([
    { file: `${debugging.project}/a.ts`, line: 3 },
  ])
})

// Value: protects=a bad --break point starts no session; fails_when=a session runs without the breakpoint the agent asked for:
//   its first Pause would never come; seam=the stand-in IDE
test('dw debug attach with a --break past the end of its file starts no session', async () => {
  // Arrange
  const debugging = await DebugWalkthrough.start()
  // Act
  const { status, output } = await debugging.debug(
    'attach',
    's',
    ...debugging.config('X'),
    '--break',
    'a.ts:99',
  )
  // Assert
  expect(status).toBe(1)
  expect(output).toContain('dw: DEBUG_BREAKPOINT a.ts:99')
  expect(debugging.ide.calls('xdebug_start_debugger_session')).toEqual([])
  expect(debugging.sessions()).toEqual({})
})

// Value: protects=the files that a dead Chrome left in the configuration's profile go before the session starts: PhpStorm stops
//   at "Another Browser Process Is Already Running" over them, and answers nothing
//   fails_when=an old SingletonLock or DevToolsActivePort is still there when the IDE is asked to start
//   seam=the lock names a pid that no process has; no_claim=that a Chrome which still runs is closed (ideBrowser.spec.ts)
test("dw debug attach --config @chrome removes a dead Chrome's lock files from the configuration's profile before it starts", async () => {
  // Arrange
  const debugging = await DebugWalkthrough.start({})
  const profile = debugging.phpStormProfile()
  debugging.lockProfile(profile, 999_999)
  writeFileSync(path.join(profile, 'DevToolsActivePort'), '59582\n/devtools/browser/abc\n')
  let leftAtStart: boolean[] = []
  debugging.ide.onTool = (tool) => {
    if (tool !== 'xdebug_start_debugger_session') return
    leftAtStart = [
      isLink(path.join(profile, 'SingletonLock')),
      existsSync(path.join(profile, 'DevToolsActivePort')),
    ]
  }
  // Act
  await debugging.attachPage()
  // Assert
  expect(leftAtStart).toEqual([false, false])
  expect(debugging.ide.calls('xdebug_start_debugger_session')).toMatchObject([
    { configurationName: PAGE_CONFIG },
  ])
})

// Value: protects=issue 50: an IDE without a tool that dw debug needs is refused by that tool's name
//   fails_when=the attach goes on and fails later, without saying what is missing; seam=the stand-in IDE's tools/list
test('dw debug attach on an IDE without xdebug_set_breakpoints fails with DEBUG_IDE and names the tool', async () => {
  // Arrange
  const debugging = await DebugWalkthrough.start({
    runConfigurations: ['X'],
    withoutTools: ['xdebug_set_breakpoints'],
  })
  // Act
  const { status, output } = await debugging.debug('attach', 's', ...debugging.config('X'))
  // Assert
  expect(status).toBe(1)
  expect(output).toMatch(/^dw: DEBUG_IDE .*xdebug_set_breakpoints/)
})

const WITH_HEADER = { runConfigurations: ['X'], auth: { header: 'x-test', value: 'h-123' } }

// Value: protects=issue 50: an IDE that answers 401 is not reported as one that does not answer; seam=the stand-in IDE asks for
//   the header x-test; no_claim=the token that a real IDE's restricted listener asks for
test('dw debug attach refused by the IDE (401) fails with DEBUG_AUTH', async () => {
  // Arrange
  const debugging = await DebugWalkthrough.start(WITH_HEADER)
  // Act
  const { status, output } = await debugging.debug('attach', 's', ...debugging.config('X'))
  // Assert
  expect(status).toBe(1)
  expect(output).toMatch(/^dw: DEBUG_AUTH /)
})

// Value: protects=issue 50: the header of the private file reaches the IDE, and its value nothing else
//   fails_when=the header is not sent, or the credential is written anywhere; seam=as above
test('dw debug attach sends the headers of a 0600 file, and their value is in no output, journal or state file', async () => {
  // Arrange
  const debugging = await DebugWalkthrough.start(WITH_HEADER)
  const { scratch } = debugging
  scratch.env['DW_DEBUG_MCP_HEADERS_FILE'] = privateHeaders(debugging)
  // Act
  const { status, output } = await debugging.debug('attach', 's', ...debugging.config('X'))
  // Assert
  expect(status).toBe(0)
  expect(debugging.ide.requests().map(({ headers }) => headers['x-test'])).toEqual(
    debugging.ide.requests().map(() => 'h-123'),
  )
  expect(output).not.toContain('h-123')
  expect(filesWith('h-123', scratch.state, debugging.record)).toEqual([])
})

/** A headers file that only its owner reads. */
function privateHeaders({ scratch }: DebugWalkthrough): string {
  const file = scratch.writeAt(path.join(scratch.folder, 'headers.json'), '{"X-Test":"h-123"}')
  chmodSync(file, 0o600)
  return file
}

/** The files below the folders that hold a text. */
function filesWith(text: string, ...folders: string[]): string[] {
  return folders
    .flatMap((folder) => globSync(`${folder}/**/*`, { withFileTypes: true }))
    .filter((entry) => entry.isFile())
    .map((entry) => path.join(entry.parentPath, entry.name))
    .filter((file) => readFileSync(file, 'utf8').includes(text))
}

// Value: protects=the headers of the private file go only to the address that the environment names now
//   fails_when=after a change of DW_DEBUG_MCP_URL the new credential is sent to the old server
//   seam=s is recorded on the stand-in's address, and the environment names another one
test("the headers file is not sent to a session's other address", async () => {
  // Arrange
  const debugging = await DebugWalkthrough.attached()
  debugging.scratch.env['DW_DEBUG_MCP_HEADERS_FILE'] = privateHeaders(debugging)
  debugging.scratch.env['DW_DEBUG_MCP_URL'] = 'http://127.0.0.1:9/stream'
  // Act
  const { status } = await debugging.debug('status')
  // Assert
  expect(status).toBe(0)
  const sent = debugging.ide.requests().map(({ headers }) => headers['x-test'] ?? 'none')
  expect(new Set(sent)).toEqual(new Set(['none']))
})

// Value: protects=issue 50, as PhpStorm 2026.3.1 needs it: the IDE writes a JavaScript Debug run configuration for the page and
//   opens a Chrome of its own, which is found among the processes by its profile folder
//   fails_when=the attach-by-port type is written (it never paused a page), the file is written past the IDE, or a helper
//   process of Chrome or a path with a space breaks the look-up
//   seam=ps lists a helper of Chrome before the Chrome; no_claim=that the IDE opens that Chrome and pauses in it
test('dw debug attach --config @chrome has PhpStorm write and start a JavaScript Debug configuration, and records the Chrome the IDE opens', async () => {
  // Arrange
  const debugging = await DebugWalkthrough.start({})
  const { chrome, scratch, ide } = debugging
  const profile = debugging.profile()
  debugging.openChrome({ pid: chrome, port: 41234, profile })
  const helper = ` 6001 /Applications/Google Chrome.app/Contents/Frameworks/Helper --type=renderer --user-data-dir=${profile} --lang=en\n`
  scratch.write('processes', helper + scratch.read('processes')!)
  // Act
  const { status, stdout } = await debugging.debug('attach', 'fe', ...debugging.page(`${PAGE}cart`))
  // Assert
  expect(status).toBe(0)
  expect(stdout.trimEnd().split('\n').at(-1)).toBe(
    `debug browser: w-7 pid ${chrome} port 41234 (opened by the IDE)`,
  )
  expect(debugging.configFile()).toContain('type="JavascriptDebugType"')
  expect(debugging.configFile()).toContain(`uri="${PAGE}cart"`)
  expect(ide.calls('create_new_file')).toMatchObject([
    { pathInProject: '.idea/runConfigurations/dw_debug_page.xml' },
  ])
  expect(ide.calls('xdebug_start_debugger_session')).toMatchObject([{ configurationName: PAGE_CONFIG }])
  expect(debugging.state('browser')).toMatchObject({
    pid: chrome,
    port: 41234,
    url: `${PAGE}cart`,
    profile,
  })
})

// Value: protects=issue 50: an attach whose configuration the IDE never lists ends (it waits 10 s) and takes its file back
//   fails_when=it waits without end, starts a configuration the IDE does not know, or leaves its file in the project
//   seam=the stand-in IDE with readsProjectFiles false; no_claim=how long PhpStorm really takes
test('dw debug attach --config @chrome fails with DEBUG_CONFIG within 15 s when the IDE never lists the configuration', async () => {
  // Arrange
  const debugging = await DebugWalkthrough.start({ readsProjectFiles: false })
  const began = Date.now()
  // Act
  const { status, output } = await debugging.debug('attach', 'fe', ...debugging.page())
  // Assert
  expect(status).toBe(1)
  expect(output).toMatch(/^dw: DEBUG_CONFIG /m)
  expect(Date.now() - began).toBeLessThan(15_000)
  expect(debugging.configFile()).toBeUndefined()
  expect(debugging.ide.calls('xdebug_start_debugger_session')).toEqual([])
})

/** A page session `fe` that is attached already, and an IDE that has heard nothing since. */
async function pageIsDebugged(): Promise<DebugWalkthrough> {
  const debugging = await DebugWalkthrough.start({})
  await debugging.attachPage()
  debugging.ide.forget()
  return debugging
}

// Value: protects=the first session on a page's origin keeps its Chrome and its debugger session
//   fails_when=the second attach closes the first one's live Chrome as a leftover, or is handed the first one's session: its end
//   would then stop the first
test("dw debug attach refuses a second PhpStorm session on a page origin one of dw's sessions already debugs", async () => {
  // Arrange
  const debugging = await pageIsDebugged()
  const chrome = debugging.chromeOn(debugging.phpStormProfile())
  // Act
  const { status, stderr } = await debugging.debug('attach', 'fe2', ...debugging.page(`${PAGE}b`))
  // Assert
  expect([status, stderr]).toEqual([
    1,
    `dw: DEBUG_STATE session "fe" already runs "${PAGE_CONFIG}": use it, or dw debug end fe first\n`,
  ])
  expect(debugging.ide.calls('xdebug_start_debugger_session')).toEqual([])
  expect(runs(chrome)).toBe(true)
  expect(Object.keys(debugging.sessions())).toEqual(['fe'])
})

const ONE_PAGE =
  'dw: DEBUG_STATE session "fe" already debugs a page of this project, and dw keeps one page run configuration per project: dw debug end fe first\n'

// Value: protects=dw keeps one page run configuration file for a project, also for pages of two origins
//   fails_when=the second attach writes over the first session's file, whose record then names another page's configuration
//   no_claim=two page sessions in two projects: each has its own file
test("dw debug attach refuses a second page session in a project where one of dw's sessions debugs a page", async () => {
  // Arrange
  const debugging = await pageIsDebugged()
  // Act
  const { status, stderr } = await debugging.debug('attach', 'fe2', ...debugging.page(OTHER_PAGE))
  // Assert
  expect([status, stderr]).toEqual([1, ONE_PAGE])
  expect(debugging.ide.tools()).not.toContain('create_new_file')
  expect(debugging.ide.tools()).not.toContain('xdebug_start_debugger_session')
  expect(Object.keys(debugging.sessions())).toEqual(['fe'])
})

// Value: protects=the same through a link: it is one folder, with one run configuration file
//   fails_when=the two paths are compared as texts; no_claim=that an IDE opens one project under two paths
test("dw debug attach refuses a second page session also when a link names the project's folder", async () => {
  // Arrange
  const debugging = await pageIsDebugged()
  const link = path.join(debugging.scratch.folder, 'web-link')
  symlinkSync(debugging.project, link)
  // Act
  const { status, stderr } = await debugging.debug('attach', 'fe2', ...debugging.page(OTHER_PAGE, link))
  // Assert
  expect([status, stderr]).toEqual([1, ONE_PAGE])
  expect(debugging.ide.tools()).not.toContain('create_new_file')
  expect(Object.keys(debugging.sessions())).toEqual(['fe'])
})

// Value: protects=an attach that nobody allowed in the IDE leaves nothing behind
//   fails_when=the breakpoints of a session that never started stay in the IDE, and are later taken for the user's own
//   seam=the stand-in IDE answers the start with nothing and starts no session
test('dw debug attach nobody allowed leaves no session and takes back the breakpoints of its --break', async () => {
  // Arrange
  const debugging = await DebugWalkthrough.start({ runConfigurations: ['X'], startsNothing: true })
  // Act
  const { status, output } = await debugging.debug(
    'attach',
    's',
    ...debugging.config('X'),
    '--break',
    'a.ts:3',
  )
  // Assert
  expect(status).toBe(1)
  expect(output).toMatch(/^dw: DEBUG_CONFIG the IDE started no session for "X"/m)
  expect(debugging.ide.calls('xdebug_set_breakpoints')).toHaveLength(1)
  expect(debugging.ide.ownBreakpoints()).toEqual([])
  expect(debugging.sessions()).toEqual({})
})

// Value: protects=an attach whose session fails to start takes back what it set and says the IDE's own output; a break that the
//   IDE refuses in part keeps none of its breakpoints
//   fails_when=the breakpoints or the file of a session that never ran stay, or half of a refused break has no record
//   seam=the start answers failed_to_start, and no breakpoint can be set on line 4; no_claim=a real IDE's output
test('dw debug attach takes back its breakpoints and its file when the session fails to start, and a break refused in part keeps none', async () => {
  // Arrange
  const failing = await DebugWalkthrough.start({
    start: { state: 'failed_to_start', output: 'Cannot start the browser' },
  })
  const debugging = await DebugWalkthrough.attached()
  debugging.ide.change({ refuseBreakpointsAt: [4] })
  // Act
  const attached = await failing.debug('attach', 'fe', ...failing.page(), '--break', 'a.ts:3')
  const set = await debugging.debug('break', 's', 'a.ts:3', 'a.ts:4')
  // Assert
  expect(attached.status).toBe(1)
  expect(attached.output).toContain(`dw: DEBUG_CONFIG "${PAGE_CONFIG}" failed to start`)
  expect(attached.output).toContain('Cannot start the browser')
  expect([failing.ide.ownBreakpoints(), failing.configFile(), failing.sessions()]).toEqual([
    [],
    undefined,
    {},
  ])
  expect([set.status, set.stderr]).toEqual([
    1,
    'dw: DEBUG_BREAKPOINT the IDE set no breakpoint at a.ts:4 (is code on that line?): no breakpoint of this call was kept\n',
  ])
  expect([debugging.ide.ownBreakpoints(), debugging.sessions()['s']?.breakpoints]).toEqual([[], []])
})

// Value: protects=issue 55: the Chrome on the configuration's profile is the one the user debugs in when the configuration runs
//   in the IDE already: nothing is closed and nothing written
//   fails_when=the attach closes that Chrome as a leftover and only then learns that the configuration runs
//   seam=a process whose command line names the profile holds the profile's lock; no_claim=a real IDE's second start
test('dw debug attach refuses a page whose run configuration already runs in the IDE, before it closes or writes anything', async () => {
  // Arrange
  const debugging = await DebugWalkthrough.start({
    sessions: { 'sess-user': { state: 'running', position: null, config: PAGE_CONFIG } },
  })
  const profile = debugging.phpStormProfile()
  const usersChrome = debugging.chromeOn(profile)
  // Act
  const { status, stderr } = await debugging.debug('attach', 'fe', ...debugging.page())
  // Assert
  expect(status).toBe(1)
  expect(stderr).toContain(`dw: DEBUG_STATE "${PAGE_CONFIG}" runs in the IDE already: stop it there`)
  expect(debugging.ide.tools()).not.toContain('create_new_file')
  expect(debugging.ide.tools()).not.toContain('xdebug_start_debugger_session')
  expect([runs(usersChrome), isLink(path.join(profile, 'SingletonLock'))]).toEqual([true, true])
})

// Value: protects=issue 59: two addresses that differ only in signs get one Chrome profile from the IDE: the user's Chrome of the
//   one is no leftover of the other
//   fails_when=the attach on api-dev.test closes the Chrome of the running api.dev.test session
//   no_claim=that PhpStorm gives both one folder (the name is made as PhpStorm 2026.3.1 made it for localhost)
test('dw debug attach refuses a page whose Chrome profile a running configuration of another address uses', async () => {
  // Arrange
  const debugging = await DebugWalkthrough.start({
    sessions: { 'sess-user': { state: 'running', position: null, config: 'dw debug: http://api.dev.test' } },
  })
  const profile = debugging.phpStormProfile('JavascriptDebugType_dw_debug__http___api_dev_test')
  const otherChrome = debugging.chromeOn(profile)
  // Act
  const { status, stderr } = await debugging.debug('attach', 'fe', ...debugging.page('http://api-dev.test/'))
  // Assert
  expect(status).toBe(1)
  expect(stderr).toContain(
    'dw: DEBUG_STATE "dw debug: http://api.dev.test" runs in the IDE, and its Chrome is on the profile "dw debug: http://api-dev.test" would use (the IDE names both JavascriptDebugType_dw_debug__http___api_dev_test): stop it there, then run this command again\n',
  )
  expect(debugging.ide.tools()).not.toContain('create_new_file')
  expect(debugging.ide.tools()).not.toContain('xdebug_start_debugger_session')
  expect([runs(otherChrome), isLink(path.join(profile, 'SingletonLock'))]).toEqual([true, true])
  expect(debugging.sessions()).toEqual({})
})

// Value: protects=an attach that cannot be right is refused before the IDE hears of it
//   fails_when=a second attach under a used name writes over the first session's record, which can then never be ended, or one
//   with a bad project or without an address reaches the IDE
test('dw debug attach refuses a used name, a project that is no folder and a PhpStorm page without --url, before the IDE hears of it', async () => {
  // Arrange
  const debugging = await DebugWalkthrough.attached()
  // Act
  const usedName = await debugging.debug('attach', 's', ...debugging.config('X'))
  const noFolder = await debugging.debug(
    'attach',
    't',
    ...debugging.config('X', `${debugging.project}/nowhere`),
  )
  const noAddress = await debugging.debug('attach', 't', ...debugging.config('@chrome'))
  // Assert
  expect([usedName.status, noFolder.status, noAddress.status]).toEqual([1, 1, 1])
  expect(usedName.stderr).toContain('dw: DEBUG_STATE a session named "s" exists')
  expect(noFolder.stderr).toContain('--project is no folder')
  expect(noAddress.stderr).toContain('dw: DEBUG_BROWSER no address to debug: give --url')
  expect(debugging.ide.calls('xdebug_start_debugger_session')).toEqual([])
  expect(Object.entries(debugging.sessions()).map(([name, { sessionId }]) => [name, sessionId])).toEqual([
    ['s', 'sess-1'],
  ])
})

// Value: protects=one run configuration has one session
//   fails_when=the IDE hands the second attach the first one's debugger, and its end then ends the first one's
test('dw debug attach refuses a run configuration that a session already has, before the IDE hears of it', async () => {
  // Arrange
  const debugging = await DebugWalkthrough.attached()
  // Act
  const { status, stderr } = await debugging.debug('attach', 's2', ...debugging.config('X'))
  // Assert
  expect([status, stderr]).toEqual([
    1,
    'dw: DEBUG_STATE session "s" already runs "X": use it, or dw debug end s first\n',
  ])
  expect(debugging.ide.calls('xdebug_start_debugger_session')).toEqual([])
  expect(Object.keys(debugging.sessions())).toEqual(['s'])
})

// Value: protects=the name is taken in one locked step before the IDE is asked
//   fails_when=both attaches start a session, and the later record replaces the first, which dw can then never end
//   seam=the stand-in IDE holds each start 300 ms, so that both would be in their calls at once
test('dw debug attach twice under one name at once: one starts its session, the other is refused before the IDE hears of it', async () => {
  // Arrange
  const debugging = await DebugWalkthrough.start({
    runConfigurations: ['X'],
    holdTools: { xdebug_start_debugger_session: 300 },
  })
  const attach = ['attach', 's', ...debugging.config('X')]
  // Act
  const both = await Promise.all([debugging.debug(...attach), debugging.debug(...attach)])
  // Assert
  const [first, second] = both.toSorted((one, other) => one.status - other.status)
  expect([first?.status, second?.status]).toEqual([0, 1])
  expect(second?.stderr).toContain('dw: DEBUG_STATE a session named "s" exists')
  expect(debugging.ide.calls('xdebug_start_debugger_session')).toHaveLength(1)
  expect(debugging.sessions()).toMatchObject({ s: { sessionId: 'sess-1' } })
})

// Value: protects=issue 59: a Chrome on a folder with dw's profile name outside every IDE's caches is not the session's
//   fails_when=dw debug show pictures it, dw debug cookie writes the app's login into it, and dw debug end closes it
//   seam=the process list names a Chrome on such a folder. The attach looks for its own for 10 s
//   no_claim=moved caches of another IDE: nothing tells whose they are
test("dw debug attach takes no Chrome outside an IDE's caches for the session's, whatever its profile folder is named", async () => {
  // Arrange
  const debugging = await DebugWalkthrough.start({})
  const profile = path.join(debugging.scratch.folder, 'elsewhere', PROFILE)
  debugging.openChrome({ pid: debugging.chrome, port: 41234, profile })
  // Act
  const { status } = await debugging.debug('attach', 'fe', ...debugging.page())
  // Assert
  expect(status).toBe(0)
  expect(debugging.sessions()['fe']?.['ideBrowser']).toBeNull()
  expect(debugging.state('browser')).toBeUndefined()
})

/** An attach to a page that the IDE refuses to start. DURING changes something once the configuration file is there. */
async function refusedStart(
  scene: Record<string, unknown>,
  during: (configFile: string) => void,
): Promise<{ debugging: DebugWalkthrough; status: number; stderr: string }> {
  const debugging = await DebugWalkthrough.start(scene)
  debugging.ide.onTool = (tool) => {
    if (tool === 'xdebug_start_debugger_session') during(path.join(debugging.project, CONFIG_FILE))
  }
  const { status, stderr } = await debugging.debug('attach', 'fe', ...debugging.page())
  return { debugging, status, stderr }
}

// Value: protects=a run configuration file is deleted only while its text is exactly what dw wrote
//   fails_when=dw deletes the file with an address that the user typed into it while the start waited
//   no_claim=an edit made in PhpStorm's own editor (the same file on disk)
test("dw debug attach refused after the page's address was changed by hand keeps the run configuration file", async () => {
  // Arrange
  const changeAddress = (file: string): void =>
    writeFileSync(file, readFileSync(file, 'utf8').replace(`uri="${PAGE}"`, `uri="${PAGE}by-hand"`))
  // Act
  const failed = await refusedStart({ start: { state: 'failed_to_start', output: 'x' } }, changeAddress)
  const none = await refusedStart({ startsNothing: true }, changeAddress)
  // Assert
  expect([failed.status, none.status]).toEqual([1, 1])
  expect(failed.stderr).toContain(`dw: DEBUG_CONFIG "${PAGE_CONFIG}" failed to start`)
  expect(failed.stderr).toContain(
    'debug attach: .idea/runConfigurations/dw_debug_page.xml stays (it was changed since dw wrote it)\n',
  )
  expect(none.stderr).toContain(`dw: DEBUG_CONFIG the IDE started no session for "${PAGE_CONFIG}"`)
  for (const { debugging } of [failed, none]) {
    expect(debugging.configFile()).toContain(`uri="${PAGE}by-hand"`)
    expect(debugging.sessions()).toEqual({})
  }
})

// Value: protects=issue 59: a file that dw wrote and cannot delete is said as that, for somebody to delete it
//   fails_when=it is reported as changed by the user; seam=the file's folder is read-only meanwhile
test('dw debug attach that failed to start says a run configuration file it could not delete, and does not call it changed', async () => {
  // Arrange and Act
  const { debugging, status, stderr } = await refusedStart(
    { start: { state: 'failed_to_start', output: 'x' } },
    (file) => chmodSync(path.dirname(file), 0o555),
  )
  chmodSync(path.join(debugging.project, path.dirname(CONFIG_FILE)), 0o755)
  // Assert
  expect(status).toBe(1)
  expect(debugging.configFile()).toBeDefined()
  expect(stderr).toContain(
    'debug attach: .idea/runConfigurations/dw_debug_page.xml could not be deleted (it is as dw wrote it): delete it by hand\n',
  )
  expect(stderr).not.toContain('it was changed since dw wrote it')
})
