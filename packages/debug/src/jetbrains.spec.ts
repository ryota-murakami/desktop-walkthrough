import fs from 'node:fs'
import path from 'node:path'

import { afterEach, beforeEach, expect, test } from 'vitest'

import { startStandInIde, type StandIn } from '../../../fixtures/debug/stand-in-ide.mjs'
import { DebugError, LeftBreakpointsError } from './backend'
import { JetBrainsBackend, parseValueTree } from './jetbrains'
import { makeScratch, TOOLS_FILE, type Scratch } from './testing/standInFiles'
import { isRecord } from './utils/isRecord'
import { readRecords } from './utils/readRecords'

let scratch: Scratch
let ide: StandIn
let project: string

/** A backend for the scratch project, talking to the stand-in IDE; its waits between two looks return at once, and its clock moves by them alone. */
function backendFor(endpoint: string = ide.url): JetBrainsBackend {
  let clock = 0
  return new JetBrainsBackend({
    ide: 'phpstorm',
    project,
    endpoint,
    now: () => clock,
    sleep: (milliseconds) => {
      clock += milliseconds
      return Promise.resolve()
    },
  })
}

/** The arguments the stand-in received for each call of `tool`, in order. */
function callsOf(tool: string): unknown[] {
  return scratch
    .requests()
    .filter((request) => request['tool'] === tool)
    .map((request) => request['arguments'])
}

beforeEach(async () => {
  scratch = makeScratch({ runConfigurations: ['X'] })
  project = path.join(scratch.dir, 'web')
  fs.mkdirSync(project)
  ide = await startStandInIde({
    sceneFile: scratch.sceneFile,
    requestsFile: scratch.requestsFile,
    toolsFile: TOOLS_FILE,
  })
})

afterEach(async () => {
  await ide.close()
  scratch.remove()
})

// Value: protects=connect passes on an IDE that lists every tool dw debug calls, with every property it sends;
//   fails_when=a complete toolset is refused;
//   no_claim=that the hand-written tools/list (fixtures/debug/tools-list.json) is what PhpStorm lists: live check L1
test('connecting to an IDE with the Debugger MCP Toolset succeeds', async () => {
  // Arrange
  const backend = backendFor()

  // Act
  const connecting = backend.connect()

  // Assert
  await expect(connecting).resolves.toBeUndefined()
  expect(scratch.requests().map((request) => request['method'])).toEqual([
    'initialize',
    'notifications/initialized',
    'tools/list',
  ])
})

// Value: protects=an IDE without a tool dw debug needs is refused at connect, by the tool's name (WebStorm has no Debugger MCP Toolset);
//   fails_when=a server without a needed tool passes connect and fails later, in the middle of a Walkthrough;
//   no_claim=none beyond protects
test('connecting to an IDE without xdebug_set_breakpoints fails with DEBUG_IDE and names the tool', async () => {
  // Arrange
  scratch.arrange({ withoutTools: ['xdebug_set_breakpoints'] })
  const backend = backendFor()

  // Act
  const failure = await backend.connect().catch((error: unknown) => error)

  // Assert
  expect(failure).toBeInstanceOf(DebugError)
  expect(failure).toMatchObject({ code: 'DEBUG_IDE' })
  expect(String(failure)).toContain('has no tool xdebug_set_breakpoints')
})

// Value: protects=a toolset whose tool no longer takes a property dw debug sends is refused at connect, naming the tool and the property;
//   fails_when=a wrong property name would be sent to a newer toolset and silently ignored;
//   no_claim=a property that changed its meaning but kept its name
test('connecting to an IDE whose tool lacks a property dw sends fails with DEBUG_IDE and names both', async () => {
  // Arrange: the same toolset, its xdebug_get_frame_values without frameIndex
  const listed: unknown = JSON.parse(fs.readFileSync(TOOLS_FILE, 'utf8'))
  const tools = isRecord(listed) ? readRecords(listed, 'tools') : []
  for (const tool of tools) {
    const schema = tool['inputSchema']
    const properties = isRecord(schema) ? schema['properties'] : undefined
    if (tool['name'] === 'xdebug_get_frame_values' && isRecord(properties)) delete properties['frameIndex']
  }
  const olderToolsFile = path.join(scratch.dir, 'tools-list.json')
  fs.writeFileSync(olderToolsFile, JSON.stringify({ tools }))
  const older = await startStandInIde({
    sceneFile: scratch.sceneFile,
    requestsFile: scratch.requestsFile,
    toolsFile: olderToolsFile,
  })

  // Act
  const failure = await backendFor(older.url)
    .connect()
    .catch((error: unknown) => error)
  await older.close()

  // Assert
  expect(failure).toMatchObject({ code: 'DEBUG_IDE' })
  expect(String(failure)).toContain('lists no property "frameIndex" for its tool xdebug_get_frame_values')
})

// Value: protects=start calls xdebug_start_debugger_session with the configuration's name and the project's path, and reads the session's id and state;
//   fails_when=a wrong tool or property name is sent, or projectPath is left out (the IDE would pick whatever project is in front);
//   no_claim=that PhpStorm starts a "PHP Remote Debug" configuration this way (unknown U3): live check L5
test('starting a run configuration names it and the project, and returns the session', async () => {
  // Arrange
  const backend = backendFor()
  await backend.connect()

  // Act
  const started = await backend.start('X')

  // Assert
  expect(started).toEqual({ sessionId: 'sess-1', state: 'running', output: '' })
  expect(callsOf('xdebug_start_debugger_session')).toEqual([
    { configurationName: 'X', timeout: 60000, projectPath: project },
  ])
})

// Value: protects=a run configuration the IDE does not have ends the command with DEBUG_CONFIG;
//   fails_when=the IDE's refusal is reported as an unreachable IDE (DEBUG_IDE) or taken for a started session;
//   no_claim=the wording of PhpStorm's own refusal
test('starting a run configuration the IDE does not have fails with DEBUG_CONFIG', async () => {
  // Arrange
  const backend = backendFor()
  await backend.connect()

  // Act
  const failure = await backend.start('Nope').catch((error: unknown) => error)

  // Assert
  expect(failure).toMatchObject({ code: 'DEBUG_CONFIG' })
  expect(String(failure)).toContain("Run configuration 'Nope' not found")
})

// Value: protects=a session on a page writes a JavaScript Debug run configuration through the IDE's own create_new_file when the IDE lists none, named by the page's origin with the full address as its uri, then starts it by name and says which Chrome profile the IDE will use;
//   fails_when=the file is written past the IDE (PhpStorm 2026.3.1 did not list such a file within 10 s), the attach-by-port type is written (it never paused a page), or the session is started under another name;
//   no_claim=that the IDE opens its Chrome and pauses in it: live check L2 (passed by the coordinator on 2026-12-09)
test('a session on a page writes a JavaScript Debug configuration through the IDE and starts it', async () => {
  // Arrange
  const backend = backendFor()
  await backend.connect()

  // Act
  const started = await backend.startBrowserDebug({ url: 'http://localhost:3000/cart?step=2' }, project)

  // Assert
  const written = path.join(project, '.idea', 'runConfigurations', 'dw_debug_page.xml')
  expect(started).toEqual({
    sessionId: 'sess-1',
    state: 'running',
    output: '',
    config: 'dw debug: http://localhost:3000',
    wroteConfig: written,
    // The SHA-256 of the file's text below: dw debug end deletes the file only while it still has it
    wroteConfigDigest: 'c3436dcdef16d6e47708bcab59a3b2e8bc9a31a91b2d9ae5da2f6ccd87249880',
    configLeft: null,
    ideBrowserProfile: 'JavascriptDebugType_dw_debug__http___localhost_3000',
  })
  expect(fs.readFileSync(written, 'utf8')).toBe(
    [
      '<component name="ProjectRunConfigurationManager">',
      '  <configuration default="false" name="dw debug: http://localhost:3000" type="JavascriptDebugType" uri="http://localhost:3000/cart?step=2">',
      '    <method v="2" />',
      '  </configuration>',
      '</component>',
      '',
    ].join('\n'),
  )
  expect(callsOf('create_new_file')).toEqual([
    {
      pathInProject: '.idea/runConfigurations/dw_debug_page.xml',
      text: fs.readFileSync(written, 'utf8'),
      overwrite: true,
      projectPath: project,
    },
  ])
  expect(callsOf('xdebug_start_debugger_session')).toEqual([
    { configurationName: 'dw debug: http://localhost:3000', timeout: 60000, projectPath: project },
  ])
})

// Value: protects=a second session on the same page uses the configuration that is there; another address of the same origin rewrites it under the same name (the IDE keeps the Chrome profile, and a login, under that name);
//   fails_when=the file is written again for nothing, or a new address starts the old one;
//   no_claim=that the IDE picks up the rewritten uri at once: live check L2
test('the configuration of a page is used again, and rewritten for another address of the same origin', async () => {
  // Arrange
  const backend = backendFor()
  await backend.connect()
  await backend.startBrowserDebug({ url: 'http://localhost:3000/cart' }, project)

  // Act
  await backend.startBrowserDebug({ url: 'http://localhost:3000/cart' }, project)
  const other = await backend.startBrowserDebug({ url: 'http://localhost:3000/orders' }, project)

  // Assert
  expect(callsOf('create_new_file').map((call) => (isRecord(call) ? call['text'] : undefined))).toEqual([
    expect.stringContaining('uri="http://localhost:3000/cart"'),
    expect.stringContaining('uri="http://localhost:3000/orders"'),
  ])
  expect(other.config).toBe('dw debug: http://localhost:3000')
})

// Value: protects=an IDE that cannot write a file for dw (no create_new_file) is refused before anything is written, by the tool's name;
//   fails_when=the session goes on and waits for a configuration nobody wrote;
//   no_claim=none beyond protects
test('a session on a page with an IDE without create_new_file fails with DEBUG_IDE and names the tool', async () => {
  // Arrange
  scratch.arrange({ withoutTools: ['create_new_file'] })
  const backend = backendFor()
  await backend.connect()

  // Act
  const failure = await backend
    .startBrowserDebug({ url: 'http://localhost:3000/' }, project)
    .catch((error: unknown) => error)

  // Assert
  expect(failure).toMatchObject({ code: 'DEBUG_IDE' })
  expect(String(failure)).toContain('has no tool create_new_file')
  expect(fs.existsSync(path.join(project, '.idea'))).toBe(false)
})

// Value: protects=when the IDE never lists the configuration dw had it write, the session ends with DEBUG_CONFIG and the steps to create it by hand, and the file is gone again;
//   fails_when=a session is started under a name the IDE does not know, or the file is left in the project;
//   no_claim=how long PhpStorm really takes to list a new project file (2 s were seen on 2026-12-09)
test('a session on a page fails with DEBUG_CONFIG when the IDE never lists the written configuration', async () => {
  // Arrange
  scratch.arrange({ readsProjectFiles: false })
  const backend = backendFor()
  await backend.connect()

  // Act
  const failure = await backend
    .startBrowserDebug({ url: 'http://localhost:3000/' }, project)
    .catch((error: unknown) => error)

  // Assert
  expect(failure).toMatchObject({ code: 'DEBUG_CONFIG' })
  expect(String(failure)).toContain(
    "Run | Edit Configurations | + | JavaScript Debug, with the page's address as its URL",
  )
  expect(fs.existsSync(path.join(project, '.idea', 'runConfigurations', 'dw_debug_page.xml'))).toBe(false)
  expect(callsOf('xdebug_start_debugger_session')).toEqual([])
})

// Value: protects=the look for a run configuration dw had the IDE write lasts 10 s by the clock, however long each of the IDE's answers takes;
//   fails_when=the poll counts its sleeps: with answers of 400 ms it lasts 20 looks of 900 ms, about 18 s, before attach says the IDE does not list the configuration;
//   no_claim=how long PhpStorm takes to answer get_run_configurations (2 s to list a new file were seen on 2026-12-09)
test('the look for a written configuration ends after 10 s by the clock, also when the IDE answers slowly', async () => {
  // Arrange: each look costs its 500 ms of sleep and an answer of 400 ms
  scratch.arrange({ readsProjectFiles: false })
  let clock = 0
  const backend = new JetBrainsBackend({
    ide: 'phpstorm',
    project,
    endpoint: ide.url,
    now: () => clock,
    sleep: (milliseconds) => {
      clock += milliseconds + 400
      return Promise.resolve()
    },
  })
  await backend.connect()

  // Act
  const failure = await backend
    .startBrowserDebug({ url: 'http://localhost:3000/' }, project)
    .catch((error: unknown) => error)

  // Assert
  expect(failure).toMatchObject({ code: 'DEBUG_CONFIG' })
  expect(clock).toBe(10_800)
})

// Value: protects=removing the configuration deletes its file and has the IDE reload from disk (Synchronize), so the IDE forgets it; a file that only vanished stays listed, as in the real IDE;
//   fails_when=the file stays in the project, or the IDE goes on listing a configuration that is gone;
//   no_claim=that every IDE version has the action Synchronize (it is called only when the IDE has invoke_ide_action)
test('removing the configuration deletes its file and has the IDE reload from disk', async () => {
  // Arrange
  const backend = backendFor()
  await backend.connect()
  const started = await backend.startBrowserDebug({ url: 'http://localhost:3000/' }, project)
  const written = started.wroteConfig ?? ''

  // Act
  await backend.removeConfig(written, started.config)

  // Assert
  expect(fs.existsSync(written)).toBe(false)
  expect(callsOf('invoke_ide_action')).toEqual([{ actionId: 'Synchronize', projectPath: project }])
  expect(scratch.scene()['projectConfigurations']).toEqual([])
})

// Value: protects=a start the IDE answers with nothing (its "Confirm Command Execution" dialog was answered late) still finds the session it started, by the configuration's name;
//   fails_when=an empty answer is taken for a failed start although the session runs (the user allowed it and dw says it failed);
//   no_claim=how PhpStorm really answers after a late Allow (an empty body was seen once, on 2026-12-09)
test('a start that is answered with nothing still returns the session the IDE started', async () => {
  // Arrange
  scratch.arrange({ runConfigurations: ['X'], start: { state: 'running', silent: true } })
  const backend = backendFor()
  await backend.connect()

  // Act
  const started = await backend.start('X')

  // Assert
  expect(started).toEqual({ sessionId: 'sess-1', state: 'running' })
})

// Value: protects=a start nobody allowed in the IDE ends with DEBUG_CONFIG and names the dialog and the brave mode switch;
//   fails_when=the command reports an unreachable IDE, or a session that does not exist;
//   no_claim=the dialog's wording in other IDE versions
test('a start that is answered with nothing and started no session fails with DEBUG_CONFIG and names the dialog', async () => {
  // Arrange
  scratch.arrange({ runConfigurations: ['X'], startsNothing: true })
  const backend = backendFor()
  await backend.connect()

  // Act
  const failure = await backend.start('X').catch((error: unknown) => error)

  // Assert
  expect(failure).toMatchObject({ code: 'DEBUG_CONFIG' })
  expect(String(failure)).toContain('"Confirm Command Execution"')
  expect(String(failure)).toContain('brave mode')
})

// Value: protects=a page session nobody allowed in the IDE leaves no run configuration file of dw's in the user's project;
//   fails_when=the file dw wrote for a session that never started stays in .idea/runConfigurations (often tracked by git), with no session record that would ever remove it;
//   no_claim=that the real IDE stops listing the configuration at once (it reloads from disk on Synchronize)
test('a page session that started nothing leaves no configuration file in the project', async () => {
  // Arrange
  scratch.arrange({ runConfigurations: ['X'], startsNothing: true })
  const backend = backendFor()
  await backend.connect()

  // Act
  const failure: unknown = await backend
    .startBrowserDebug({ url: 'http://localhost:3000/cart' }, project)
    .catch((error: unknown) => error)

  // Assert
  expect(failure).toMatchObject({ code: 'DEBUG_CONFIG' })
  expect(String(failure)).toContain('"Confirm Command Execution"')
  expect(callsOf('create_new_file')).toHaveLength(1)
  expect(fs.existsSync(path.join(project, '.idea', 'runConfigurations', 'dw_debug_page.xml'))).toBe(false)
  expect(callsOf('invoke_ide_action')).toEqual([{ actionId: 'Synchronize', projectPath: project }])
})

// Value: protects=a start the IDE's server refuses outright is reported with the server's reason;
//   fails_when=a refusal is taken for a late answer: the user is told to press Allow at a dialog that never appeared, and the reason is lost;
//   no_claim=which refusals a real IDE sends (the stand-in refuses a tool it does not list)
test('a start the server refuses is reported as it is, not as a dialog nobody answered', async () => {
  // Arrange: the tool is there at connect and gone at the call
  const backend = backendFor()
  await backend.connect()
  scratch.arrange({ runConfigurations: ['X'], withoutTools: ['xdebug_start_debugger_session'] })

  // Act
  const failure: unknown = await backend.start('X').catch((error: unknown) => error)

  // Assert
  expect(failure).toMatchObject({ code: 'DEBUG_IDE' })
  expect(String(failure)).toContain('refused tools/call: Unknown tool: xdebug_start_debugger_session')
  expect(String(failure)).not.toContain('Confirm Command Execution')
  // Asked once, before the start (which sessions ran already), and not again after the refusal
  expect(callsOf('xdebug_get_debugger_status')).toHaveLength(1)
})

// Value: protects=a start that got no answer and started nothing does not take over a session of that configuration that ran before (the user's own run, another session of dw's);
//   fails_when=the session that was there is returned as the new one: dw debug end would later stop a session dw never started;
//   no_claim=whether a real IDE starts a second session of a configuration that runs already
test('a start that started nothing does not take over a session that ran before it', async () => {
  // Arrange
  scratch.arrange({
    runConfigurations: ['X'],
    startsNothing: true,
    sessions: { 'sess-user': { state: 'running', position: null, config: 'X' } },
  })
  const backend = backendFor()
  await backend.connect()

  // Act
  const failure: unknown = await backend.start('X').catch((error: unknown) => error)

  // Assert
  expect(failure).toMatchObject({ code: 'DEBUG_CONFIG' })
  expect(String(failure)).toContain('the IDE started no session for "X"')
})

// Value: protects=what the user added in the IDE to the configuration dw wrote stays: a new address of the page changes the address alone, and removeConfig leaves the file (it is theirs now);
//   fails_when=the next attach rewrites the file as dw first wrote it (the user's mapping is gone), or dw debug end deletes a configuration the user changed;
//   no_claim=what the IDE itself writes into the file when a configuration is edited (the test adds one line by hand)
test('a configuration the user changed keeps its additions, follows the address, and is not deleted', async () => {
  // Arrange: dw's configuration, with a mapping added in the IDE
  const backend = backendFor()
  await backend.connect()
  const first = await backend.startBrowserDebug({ url: 'http://localhost:3000/' }, project)
  const written = first.wroteConfig ?? ''
  const changed = fs
    .readFileSync(written, 'utf8')
    .replace(
      '    <method v="2" />',
      '    <mapping url="http://localhost:3000" local-file="$PROJECT_DIR$" />\n    <method v="2" />',
    )
  fs.writeFileSync(written, changed)

  // Act
  await backend.startBrowserDebug({ url: 'http://localhost:3000/cart' }, project)
  const afterAttach = fs.readFileSync(written, 'utf8')
  const removal = await backend.removeConfig(written, first.config)

  // Assert
  expect(afterAttach).toBe(
    changed.replace('uri="http://localhost:3000/"', 'uri="http://localhost:3000/cart"'),
  )
  expect(removal).toBe('kept')
  expect(fs.readFileSync(written, 'utf8')).toBe(afterAttach)
})

// Value: protects=a file at dw's path that is not dw's configuration (another name, changed in the IDE) is never overwritten: the attach fails with DEBUG_CONFIG and says to move it;
//   fails_when=attach overwrites it (overwrite: true) and dw debug end then deletes it;
//   no_claim=none beyond protects
test('a run configuration file that is not as dw wrote it is not overwritten', async () => {
  // Arrange
  const backend = backendFor()
  await backend.connect()
  const file = path.join(project, '.idea', 'runConfigurations', 'dw_debug_page.xml')
  const theirs = [
    '<component name="ProjectRunConfigurationManager">',
    '  <configuration default="false" name="dw debug: http://localhost:8080" type="JavascriptDebugType" uri="http://localhost:8080/">',
    '    <mapping url="http://localhost:8080" local-file="$PROJECT_DIR$/public" />',
    '    <method v="2" />',
    '  </configuration>',
    '</component>',
    '',
  ].join('\n')
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, theirs)

  // Act
  const failure: unknown = await backend
    .startBrowserDebug({ url: 'http://localhost:3000/' }, project)
    .catch((error: unknown) => error)

  // Assert
  expect(failure).toMatchObject({ code: 'DEBUG_CONFIG' })
  expect(String(failure)).toContain('dw does not overwrite it')
  expect(fs.readFileSync(file, 'utf8')).toBe(theirs)
  expect(callsOf('create_new_file')).toEqual([])
})

// Value: protects=more breakpoints than one tool call takes (50) are set and removed in calls of 50 at most, and all of them come back;
//   fails_when=the 51st breakpoint is sent in one call with the rest (the IDE refuses the call) or is dropped;
//   no_claim=that the real IDE refuses 51 items (its tool description says 1..50)
test('fifty-one breakpoints are set and removed in two calls', async () => {
  // Arrange
  const backend = backendFor()
  await backend.connect()
  const points = Array.from({ length: 51 }, (_unused, index) => ({ filePath: '/web/a.ts', line: index + 1 }))

  // Act
  const set = await backend.setBreakpoints(points)
  await backend.removeBreakpoints(set)

  // Assert
  expect(set.map((breakpoint) => breakpoint.position.line)).toEqual(points.map((point) => point.line))
  expect(
    callsOf('xdebug_set_breakpoints').map(
      (call) => readRecords(isRecord(call) ? call : {}, 'breakpoints').length,
    ),
  ).toEqual([50, 1])
  expect(
    callsOf('xdebug_remove_breakpoints').map(
      (call) => readRecords(isRecord(call) ? call : {}, 'breakpoints').length,
    ),
  ).toEqual([50, 1])
  expect(await backend.listBreakpoints()).toEqual([])
})

// Value: protects=a removal the IDE refuses item by item (success false) is a failure the caller hears of: DEBUG_BREAKPOINT with the ids;
//   fails_when=only `removed: false` is read, so a refused removal passes for done and dw forgets breakpoints that still pause the program;
//   no_claim=when a real IDE refuses a removal
test('a removal the IDE refuses is reported, not passed over', async () => {
  // Arrange
  const backend = backendFor()
  await backend.connect()
  const set = await backend.setBreakpoints([{ filePath: '/web/a.ts', line: 3 }])
  scratch.arrange({ ...scratch.scene(), refusesRemovals: true })

  // Act
  const failure: unknown = await backend.removeBreakpoints(set).catch((error: unknown) => error)

  // Assert
  expect(failure).toMatchObject({ code: 'DEBUG_BREAKPOINT' })
  expect(String(failure)).toContain(`did not remove 1 breakpoint(s) dw set (${set[0]?.id ?? ''})`)
})

// Value: protects=a start the IDE answers with a session that ran before it (the user's own run of that configuration) is refused: dw ends what it starts, so that session is not dw's;
//   fails_when=dw records the user's session as its own, and dw debug end stops it;
//   no_claim=that a real IDE answers a start of a running configuration with the running session (the stand-in is told to)
test('a start answered with a session that ran before is refused', async () => {
  // Arrange
  scratch.arrange({
    runConfigurations: ['X'],
    startReturnsRunning: true,
    sessions: { 'sess-user': { state: 'running', position: null, config: 'X' } },
  })
  const backend = backendFor()
  await backend.connect()

  // Act
  const failure: unknown = await backend.start('X').catch((error: unknown) => error)

  // Assert
  expect(failure).toMatchObject({ code: 'DEBUG_STATE' })
  expect(String(failure)).toContain('"X" runs in the IDE already (session sess-user)')
  expect(callsOf('xdebug_control_session')).toEqual([])
})

// Value: protects=the one run configuration file of a project goes only while it holds the configuration of the session that ends: by then it may hold another session's page;
//   fails_when=ending the session of one origin deletes the configuration a session of another origin still runs on;
//   no_claim=that two page sessions of one project pause side by side in a real IDE
test('removing the configuration leaves a file that holds another page by now', async () => {
  // Arrange: the file was written for one origin, then again for another
  const backend = backendFor()
  await backend.connect()
  const first = await backend.startBrowserDebug({ url: 'http://localhost:3000/' }, project)
  const second = await backend.startBrowserDebug({ url: 'http://localhost:5173/' }, project)
  const written = second.wroteConfig ?? ''

  // Act
  const removalOfTheFirst = await backend.removeConfig(written, first.config)
  const stillThere = fs.existsSync(written)
  const removalOfTheSecond = await backend.removeConfig(written, second.config)

  // Assert
  expect([removalOfTheFirst, stillThere, removalOfTheSecond, fs.existsSync(written)]).toEqual([
    'kept',
    true,
    'removed',
    false,
  ])
})

// Value: protects=a configuration the user changed in the IDE survives a start nobody allowed: only a file as dw wrote it is taken back;
//   fails_when=the failed attach deletes the user's changed configuration because this call had written its address;
//   no_claim=none beyond protects
test('a changed configuration stays when the start it was written for did not happen', async () => {
  // Arrange
  const backend = backendFor()
  await backend.connect()
  const first = await backend.startBrowserDebug({ url: 'http://localhost:3000/' }, project)
  const written = first.wroteConfig ?? ''
  fs.writeFileSync(
    written,
    fs
      .readFileSync(written, 'utf8')
      .replace('    <method v="2" />', '    <mapping url="x" />\n    <method v="2" />'),
  )
  scratch.arrange({ ...scratch.scene(), startsNothing: true, sessions: {} })

  // Act
  const failure: unknown = await backend
    .startBrowserDebug({ url: 'http://localhost:3000/cart' }, project)
    .catch((error: unknown) => error)

  // Assert
  expect(failure).toMatchObject({ code: 'DEBUG_CONFIG' })
  expect(fs.readFileSync(written, 'utf8')).toContain('<mapping url="x" />')
  expect(fs.readFileSync(written, 'utf8')).toContain('uri="http://localhost:3000/cart"')
})

// Value: protects=#59 rows 7 and 10: after a start that failed, a file that is still there is told apart: one that is exactly as dw wrote it could not be deleted (`undeletable`), one whose text changed while the start waited is the user's (`changed`); and at the end of a session the file is dw's to delete only while its text has the digest of what the start wrote: an address changed by hand since keeps it;
//   fails_when=a file dw wrote a moment ago and cannot delete is reported as changed by the user (nobody then deletes it), or dw debug end deletes the file with the address the user typed into it;
//   no_claim=what makes a real delete fail (the folder is made read-only here), and a record without a digest (it keeps the rule of the shape, the test above this group)
test('a run configuration file left after a failed start is undeletable or changed, and at the end only the text dw wrote is deleted', async () => {
  // Arrange: an IDE whose start fails after 300 ms, long enough to reach the file while the start waits
  scratch.arrange({ start: { state: 'failed_to_start' }, holdTools: { xdebug_start_debugger_session: 300 } })
  const backend = backendFor()
  await backend.connect()
  const file = path.join(project, '.idea', 'runConfigurations', 'dw_debug_page.xml')
  const config = 'dw debug: http://localhost:3000'
  /** Waits until the start wrote its file: the moment the test has the file to itself while the IDE holds the start. */
  const untilWritten = async (): Promise<void> => {
    const deadline = Date.now() + 5_000
    while (!fs.existsSync(file) && Date.now() < deadline)
      await new Promise((resolve) => setTimeout(resolve, 10))
    expect(fs.existsSync(file)).toBe(true)
  }

  // Act: a start that fails while the folder takes no delete
  const firstStart = backend.startBrowserDebug({ url: 'http://localhost:3000/' }, project)
  await untilWritten()
  fs.chmodSync(path.dirname(file), 0o555)
  const undeletable = await firstStart.finally(() => fs.chmodSync(path.dirname(file), 0o755))
  // The end of a session finds the file as dw wrote it
  const removedAtEnd = await backend.removeConfig(file, config, undeletable.wroteConfigDigest)
  // The same start again, with the file's address changed by hand while it waits
  const secondStart = backend.startBrowserDebug({ url: 'http://localhost:3000/' }, project)
  await untilWritten()
  fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('localhost:3000/', 'localhost:3000/by-hand'))
  const changed = await secondStart
  // The end of a session finds the address typed by hand
  const keptAtEnd = await backend.removeConfig(file, config, undeletable.wroteConfigDigest)

  // Assert
  expect([undeletable.state, undeletable.configLeft, undeletable.wroteConfig]).toEqual([
    'failed_to_start',
    'undeletable',
    file,
  ])
  expect([changed.state, changed.configLeft, changed.wroteConfig]).toEqual([
    'failed_to_start',
    'changed',
    file,
  ])
  expect([removedAtEnd, keptAtEnd, fs.existsSync(file)]).toEqual(['removed', 'kept', true])
})

// Value: protects=setting breakpoints returns the IDE's id for each point; listing reads every breakpoint that has a place, with a plain path; removing names each id with the owner `agent`, never an owner alone;
//   fails_when=an id is lost, a file:// URL of the IDE is kept as it is (dw would not recognise the user's breakpoint), the IDE's breakpoint without a place breaks the list, or a removal without an id removes every breakpoint of its owner;
//   no_claim=the ids PhpStorm gives (bp#1, bp#2 were seen; the stand-in's are bp-1, bp-2)
test('breakpoints are set with their ids, listed with plain paths, and removed by id', async () => {
  // Arrange: the user's own breakpoint, reported by the IDE as a URL, and the IDE's own one that has no place
  const source = path.join(project, 'a b.ts')
  const users = { id: 'user-1', file: `file://${encodeURI(source)}`, line: 3, owner: 'user' }
  const exceptions = { id: 'default-javascript-exception', type: 'javascript-exception', owner: 'user' }
  scratch.arrange({ breakpoints: [exceptions, users] })
  const backend = backendFor()
  await backend.connect()

  // Act
  const set = await backend.setBreakpoints([
    { filePath: source, line: 5 },
    { filePath: source, line: 8 },
  ])
  const listed = await backend.listBreakpoints()
  await backend.removeBreakpoints(set)

  // Assert
  expect(set).toEqual([
    { id: 'bp-1', position: { filePath: source, line: 5 } },
    { id: 'bp-2', position: { filePath: source, line: 8 } },
  ])
  expect(
    listed.map((breakpoint) => [breakpoint.id, breakpoint.position.filePath, breakpoint.position.line]),
  ).toEqual([
    ['user-1', source, 3],
    ['bp-1', source, 5],
    ['bp-2', source, 8],
  ])
  expect(callsOf('xdebug_remove_breakpoints')).toEqual([
    {
      breakpoints: [
        { breakpointId: 'bp-1', owner: 'agent' },
        { breakpointId: 'bp-2', owner: 'agent' },
      ],
      projectPath: project,
    },
  ])
  expect(scratch.scene()['breakpoints']).toEqual([exceptions, users])
})

// Value: protects=after an IDE restart (dw's breakpoints then read owner `user`) dw still removes its own: a breakpoint the IDE did not remove as the agent's is removed as the user's only while that id sits where dw set it;
//   fails_when=dw's breakpoints stay behind after a restart, or a breakpoint of the user's that got one of dw's old ids at another place is removed;
//   no_claim=how PhpStorm reuses ids across projects (dw keeps its ids per session, with their places)
test('after an IDE restart dw removes its own breakpoints and leaves an id that sits elsewhere', async () => {
  // Arrange: bp-1 is where dw set it; the id bp-2 now names a breakpoint of the user's on another line
  const source = path.join(project, 'a.ts')
  const elsewhere = { id: 'bp-2', file: source, line: 40, owner: 'user' }
  scratch.arrange({ breakpoints: [{ id: 'bp-1', file: source, line: 5, owner: 'user' }, elsewhere] })
  const backend = backendFor()
  await backend.connect()

  // Act
  await backend.removeBreakpoints([
    { id: 'bp-1', position: { filePath: source, line: 5 } },
    { id: 'bp-2', position: { filePath: source, line: 8 } },
  ])

  // Assert
  expect(callsOf('xdebug_remove_breakpoints')).toEqual([
    {
      breakpoints: [
        { breakpointId: 'bp-1', owner: 'agent' },
        { breakpointId: 'bp-2', owner: 'agent' },
      ],
      projectPath: project,
    },
    { breakpoints: [{ breakpointId: 'bp-1', owner: 'user' }], projectPath: project },
  ])
  expect(scratch.scene()['breakpoints']).toEqual([elsewhere])
})

// Value: protects=when a later batch of breakpoints fails and the IDE will not remove the earlier batch again, the failure names the breakpoints that may remain (LeftBreakpointsError);
//   fails_when=the failed take-back is passed over: fifty breakpoints stay in the IDE with no record of dw's, and the command says nothing of them;
//   no_claim=that PhpStorm fails a later batch, or refuses a removal, this way (the stand-in does)
test('a later batch that fails, with a take-back the IDE refuses, names the breakpoints that may remain', async () => {
  // Arrange
  scratch.arrange({ failsSetBreakpointsAt: 51, refusesRemovals: true })
  const backend = backendFor()
  await backend.connect()
  const points = Array.from({ length: 51 }, (_, index) => ({ filePath: '/web/a.ts', line: index + 1 }))

  // Act
  const failure: unknown = await backend.setBreakpoints(points).catch((error: unknown) => error)

  // Assert
  expect(failure).toBeInstanceOf(LeftBreakpointsError)
  expect(failure).toMatchObject({ code: 'DEBUG_BREAKPOINT' })
  expect((failure as LeftBreakpointsError).left.map((breakpoint) => breakpoint.position.line)).toEqual(
    points.slice(0, 50).map((point) => point.line),
  )
  expect(String(failure)).toContain('remove them in the IDE: /web/a.ts:1, /web/a.ts:2,')
})

// Value: protects=after an IDE restart dw still finds its own breakpoint when the IDE lists it under another spelling of the path (a link) and the file is gone: the spellings are compared through the folders that are still there;
//   fails_when=the two paths cannot be compared once the file is gone: dw debug end says ended and the breakpoint stays in the IDE;
//   no_claim=that PhpStorm lists a deleted file's breakpoint under the link-free path (it lists a path as it resolved it)
test('after an IDE restart dw removes its breakpoint in a deleted file that the IDE names through another spelling', async () => {
  // Arrange: dw set it through a link to the project; the IDE names the project's own path; the file is gone
  const link = path.join(scratch.dir, 'link')
  fs.symlinkSync(project, link)
  scratch.arrange({
    breakpoints: [{ id: 'bp-1', file: path.join(project, 'gone.ts'), line: 5, owner: 'user' }],
  })
  const backend = backendFor()
  await backend.connect()

  // Act
  await backend.removeBreakpoints([
    { id: 'bp-1', position: { filePath: path.join(link, 'gone.ts'), line: 5 } },
  ])

  // Assert
  expect(scratch.scene()['breakpoints']).toEqual([])
})

// Value: protects=a point the IDE set no breakpoint on is missing from the result, so the command can see it and take the others back;
//   fails_when=a refused point is reported as set;
//   no_claim=which lines PhpStorm refuses
test('a point the IDE refuses is left out of the breakpoints that were set', async () => {
  // Arrange
  scratch.arrange({ refuseBreakpointsAt: [7] })
  const backend = backendFor()
  await backend.connect()

  // Act
  const set = await backend.setBreakpoints([
    { filePath: '/web/a.ts', line: 7 },
    { filePath: '/web/a.ts', line: 9 },
  ])

  // Assert
  expect(set).toEqual([{ id: 'bp-1', position: { filePath: '/web/a.ts', line: 9 } }])
})

// Value: protects=status reads a session's state and where it is paused; a session the IDE no longer knows has ended;
//   fails_when=the position is dropped, a relative path of the IDE is not put under the project, or an unknown session is an error;
//   no_claim=whether PhpStorm's paths for a Turbopack page are source files or built chunks (unknown U2): live check L2
test('status says where a session is paused, and that an unknown session has ended', async () => {
  // Arrange: the IDE names the file relative to the project
  scratch.arrange({
    sessions: { 'sess-1': { state: 'paused', position: { filePath: 'src/a.ts', line: 3, column: 5 } } },
  })
  const backend = backendFor()
  await backend.connect()

  // Act
  const paused = await backend.status('sess-1')
  const gone = await backend.status('sess-9')

  // Assert
  expect(paused).toEqual({
    state: 'paused',
    position: { filePath: path.join(project, 'src/a.ts'), line: 3 },
  })
  expect(gone).toEqual({ state: 'stopped' })
  // The refusal for sess-9 is checked against the IDE's list of sessions
  expect(callsOf('xdebug_get_debugger_status')).toEqual([
    { sessionId: 'sess-1', projectPath: project },
    { sessionId: 'sess-9', projectPath: project },
    { projectPath: project },
  ])
})

// Value: protects=a status call the IDE refuses is not read as the session's end while the IDE still lists the session: the command fails with DEBUG_IDE and the record stays;
//   fails_when=a short-lived refusal of the IDE reports a live session as ended, and dw debug end drops the record of a program that still sits paused;
//   no_claim=the words PhpStorm uses for a session id it does not know (its list of sessions decides, not the text)
test('a status call the IDE refuses does not end a session the IDE still lists', async () => {
  // Arrange
  scratch.arrange({
    sessions: { 'sess-1': { state: 'paused', position: { filePath: 'src/a.ts', line: 3 } } },
    failsStatusOf: 'sess-1',
  })
  const backend = backendFor()
  await backend.connect()

  // Act
  const status = backend.status('sess-1')

  // Assert
  await expect(status).rejects.toMatchObject({
    code: 'DEBUG_IDE',
    message: 'xdebug_get_debugger_status: The IDE is busy, try again',
  })
})

// Value: protects=waiting returns the pause with its place once the session pauses, and `running` when it does not in time, however the IDE words a wait that ran out;
//   fails_when=a wait that ran out is taken for a pause or an error ends the command; WAIT_FOR_PAUSE or its timeout is not sent;
//   no_claim=how PhpStorm really answers a WAIT_FOR_PAUSE that runs out (both ways are read)
test('waiting for a pause returns the pause, and `running` when the wait runs out', async () => {
  // Arrange
  scratch.arrange({ sessions: { 'sess-1': { state: 'running', position: null } } })
  const backend = backendFor()
  await backend.connect()

  // Act: the wait runs out as a result, then as a tool error, then the session pauses
  const ranOut = await backend.waitForPause('sess-1', 100)
  scratch.arrange({ waitTimeoutIsError: true, sessions: { 'sess-1': { state: 'running', position: null } } })
  const ranOutAsError = await backend.waitForPause('sess-1', 100)
  scratch.arrange({
    sessions: { 'sess-1': { state: 'paused', position: { filePath: '/web/a.ts', line: 3 } } },
  })
  const paused = await backend.waitForPause('sess-1', 100)

  // Assert
  expect(ranOut).toEqual({ state: 'running' })
  expect(ranOutAsError).toEqual({ state: 'running' })
  expect(paused).toEqual({ state: 'paused', position: { filePath: '/web/a.ts', line: 3 } })
  expect(callsOf('xdebug_control_session')[0]).toEqual({
    sessionId: 'sess-1',
    action: 'WAIT_FOR_PAUSE',
    timeout: 100,
    projectPath: project,
  })
})

// Value: protects=a wait keeps its budget when the IDE stops answering: the request is given up once the wait's time and a margin of 2 s are over, and the wait says `running` (the next look finds out more);
//   fails_when=the request outlasts the wait by the old 15 s of grace: a 10 s slice of dw debug wait lasts about 25 s, and a stop pressed meanwhile is not read;
//   no_claim=how late PhpStorm answers a WAIT_FOR_PAUSE that ran out (it was never seen to be late)
test('a wait the IDE does not answer ends once its time and a margin are over, as still running', async () => {
  // Arrange
  scratch.arrange({
    hangs: ['xdebug_control_session'],
    sessions: { 'sess-1': { state: 'running', position: null } },
  })
  const backend = backendFor()
  await backend.connect()
  const startedAt = Date.now()

  // Act
  const waited = await backend.waitForPause('sess-1', 200)

  // Assert
  expect(waited).toEqual({ state: 'running' })
  expect(Date.now() - startedAt).toBeLessThan(4_000)
})

// Value: protects=a page session that started is returned whatever its run configuration file is by then: one that cannot be read any more (its permissions changed while the IDE waited at its dialog) does not fail the start;
//   fails_when=the start reads the file again for its report and fails on it: the attach then drops its record while the session runs in the IDE, and no dw debug command can end it;
//   no_claim=why a file would lose its read permission (the test takes it away while the stand-in IDE holds the start)
test('a page session that started is returned also when its run configuration file cannot be read by then', async () => {
  // Arrange
  scratch.arrange({ holdTools: { xdebug_start_debugger_session: 300 } })
  const backend = backendFor()
  await backend.connect()
  const file = path.join(project, '.idea', 'runConfigurations', 'dw_debug_page.xml')

  // Act: the file loses its read permission while the start waits
  const starting = backend.startBrowserDebug({ url: 'http://localhost:3000/' }, project)
  const deadline = Date.now() + 5_000
  while (!fs.existsSync(file) && Date.now() < deadline)
    await new Promise((resolve) => setTimeout(resolve, 10))
  fs.chmodSync(file, 0o000)
  const started: unknown = await starting
    .catch((error: unknown) => error)
    .finally(() => fs.chmodSync(file, 0o644))

  // Assert
  expect(started).toMatchObject({
    sessionId: 'sess-1',
    state: 'running',
    wroteConfig: file,
    configLeft: null,
  })
})

// Value: protects=#59 row 19: a look that follows another within one allotment of time gets what the first left of it, and the poll for a run configuration dw wrote gives each look what is left of its 10 s: (1) after a status look the IDE answered late with a refusal, the look at its list of sessions is given up after the rest of the time (1 s at least), not after the whole time again; (2) a look at the run configurations that hangs is given up within the poll's time, not after the IDE's own 30 s; (3) a Pause's stack is read within the time its caller gives;
//   fails_when=a wait of 10 s lasts twice its margin longer, a page attach waits 30 s on one hung look where it promised 10 s, or a Pause found at the end of a wait is read for 30 s more;
//   no_claim=the 2 s margin for the IDE's answer to a wait (it needs a real PhpStorm to measure), and that dw debug wait passes the time it has left (the case of scripts/dw-check)
test('a look that follows another gets the time the first left, and a hung look ends within its poll', async () => {
  // Arrange (1): the status look is answered after 1.5 s with a refusal, the look at the list hangs
  scratch.arrange({
    waitTimeoutIsError: true,
    failsStatusOf: 'sess-1',
    holdTools: { xdebug_get_debugger_status: 1_500 },
    hangsAfter: { xdebug_get_debugger_status: 1 },
    sessions: { 'sess-1': { state: 'running', position: null } },
  })
  const waiting = new JetBrainsBackend({ ide: 'phpstorm', project, endpoint: ide.url })
  await waiting.connect()

  // Act (1)
  const followingLook: unknown = await waiting.waitForPause('sess-1', 100).catch((error: unknown) => error)

  // Arrange (2): the first look at the run configurations is answered, each later one hangs; the clock
  // moves 8.9 s at every reading, so the poll's first look has 0.6 s of its 10 s left
  scratch.arrange({ hangsAfter: { xdebug_get_debugger_status: 1, get_run_configurations: 1 } })
  let clock = 0
  const polling = new JetBrainsBackend({
    ide: 'phpstorm',
    project,
    endpoint: ide.url,
    now: () => (clock += 8_900),
    sleep: () => Promise.resolve(),
  })
  await polling.connect()

  // Act (2), (3)
  const hungLook: unknown = await polling
    .startBrowserDebug({ url: 'http://localhost:3000/' }, project)
    .catch((error: unknown) => error)
  scratch.arrange({ hangs: ['xdebug_get_stack'] })
  const stackRead: unknown = await polling.stack('sess-1', 400).catch((error: unknown) => error)

  // Assert
  expect(String(followingLook)).toContain('gave no answer within 1 s')
  expect(String(hungLook)).toContain('gave no answer within 1 s')
  expect(String(stackRead)).toContain('gave no answer within 0 s')
  expect(fs.existsSync(path.join(project, '.idea', 'runConfigurations', 'dw_debug_page.xml'))).toBe(false)
}, 20_000)

// Value: protects=#59 row 20: a wait the IDE answers with nothing (a message with the request's id and neither result nor error, or an empty body) reads the session's status instead of guessing `running`: a session that paused or ended meanwhile is reported as such, and one that still runs is reported after a rest of 1 s, so the next slice does not ask again at once;
//   fails_when=an IDE that answers every wait with nothing is asked again without a pause, slice after slice, or a Pause that came with such an answer is read as `running`;
//   no_claim=that PhpStorm answers a wait with nothing (it was never seen to); the rest is counted on the backend's own clock, which the test moves
test('a wait answered with nothing reads the status, and rests before a session that still runs is asked again', async () => {
  // Arrange
  scratch.arrange({
    emptyAnswers: ['xdebug_control_session'],
    sessions: { 'sess-1': { state: 'running', position: null } },
  })
  let rested = 0
  const backend = new JetBrainsBackend({
    ide: 'phpstorm',
    project,
    endpoint: ide.url,
    sleep: (milliseconds) => {
      rested += milliseconds
      return Promise.resolve()
    },
  })
  await backend.connect()

  // Act
  const stillRunning = await backend.waitForPause('sess-1', 10_000)
  const restedWhileRunning = rested
  scratch.arrange({
    emptyAnswers: ['xdebug_control_session'],
    sessions: { 'sess-1': { state: 'paused', position: { filePath: path.join(project, 'a.ts'), line: 3 } } },
  })
  const paused = await backend.waitForPause('sess-1', 10_000)

  // Assert
  expect(stillRunning).toEqual({ state: 'running' })
  expect(restedWhileRunning).toBe(1_000)
  expect(paused).toMatchObject({ state: 'paused', position: { line: 3 } })
  expect(rested).toBe(1_000)
})

// Value: protects=#59 row 11: a start whose connection the IDE lets go of before it answers looks for the session it started, and returns it; when the IDE started none, the failure is the connection that went; and a message that has the request's id and neither result nor error is no answer to it;
//   fails_when=the attach fails with DEBUG_IDE while its session runs in the IDE with no record (nothing ends it, and the next attach is told the configuration runs already), or an answer with nothing in it is read as a session that failed to say its id;
//   no_claim=that PhpStorm lets go of a connection during a start (it was never seen to)
test('a start whose connection breaks finds the session the IDE started all the same', async () => {
  // Arrange
  scratch.arrange({ runConfigurations: ['X'], dropsAfter: ['xdebug_start_debugger_session'] })
  const backend = backendFor()
  await backend.connect()

  // Act
  const started = await backend.start('X')
  scratch.arrange({
    runConfigurations: ['X'],
    dropsAfter: ['xdebug_start_debugger_session'],
    startsNothing: true,
    sessions: {},
  })
  const nothingStarted: unknown = await backend.start('X').catch((error: unknown) => error)
  scratch.arrange({ runConfigurations: ['X'], emptyAnswers: ['xdebug_list_breakpoints'] })
  const emptyAnswer: unknown = await backend.listBreakpoints().catch((error: unknown) => error)

  // Assert
  expect(started).toMatchObject({ sessionId: 'sess-1', state: 'running' })
  expect(nothingStarted).toMatchObject({ code: 'DEBUG_IDE' })
  expect(String(nothingStarted)).toContain('closed the connection before it answered')
  expect(emptyAnswer).toMatchObject({ code: 'DEBUG_IDE' })
  expect(String(emptyAnswer)).toContain('gave no answer to tools/call')
})

// Value: protects=the stack and the values of a paused PHP frame are read from the toolset's answers as PhpStorm 2026.3.1 gave them: frames with plain paths, values from its text tree (`+ ` before a value with children, a type in braces, a value that is only its type), a nested value and an expression by their own tools;
//   fails_when=a frame's file stays a URL, the `+ ` mark becomes part of a name, a type is kept in the value, or frameIndex, path or expression is sent under another name;
//   no_claim=a leaf value of a PHP frame (none was seen live; `├─ $name = value {type}` is expected)
test('the stack and the values of a paused PHP frame are read', async () => {
  // Arrange: the answers of live check L5, the server's values cut short
  scratch.arrange({
    sessions: {
      'sess-1': { state: 'paused', position: { filePath: 'file:///web/app/public/index.php', line: 6 } },
    },
    frames: [
      {
        presentation: 'index.php:6, {main}()',
        index: 0,
        file: 'file:///web/app/public/index.php',
        line: 6,
        isCurrent: true,
      },
    ],
    frameValues: [
      '├─ + $_COOKIE = ["PHPSTORM"] {string[1]}',
      '├─ + $_ENV = ["php-fpm", "8.3.37", +48 more] {string[53]}',
      '├─ $count = 3 {int}',
      '└─ + $_SERVER =  {array[58]}',
    ].join('\n'),
    values: { $_COOKIE: '$_COOKIE = ["PHPSTORM"] {string[1]}' },
    evaluations: { PHP_VERSION: 'PHP_VERSION = "8.3.37"' },
  })
  const backend = backendFor()
  await backend.connect()

  // Act
  const frames = await backend.stack('sess-1')
  const values = await backend.frameValues('sess-1', 0)
  const nested = await backend.valueAt('sess-1', 0, ['$_COOKIE'])
  const evaluated = await backend.evaluate('sess-1', 0, 'PHP_VERSION')

  // Assert
  expect(frames).toEqual([{ label: 'index.php:6, {main}()', file: '/web/app/public/index.php', line: 6 }])
  expect(values).toEqual([
    { name: '$_COOKIE', value: '["PHPSTORM"]' },
    { name: '$_ENV', value: '["php-fpm", "8.3.37", +48 more]' },
    { name: '$count', value: '3' },
    { name: '$_SERVER', value: '{array[58]}' },
  ])
  expect(nested).toEqual({ name: '$_COOKIE', value: '["PHPSTORM"]' })
  expect(evaluated).toEqual({ name: 'PHP_VERSION', value: '"8.3.37"' })
  expect(callsOf('xdebug_get_frame_values')).toEqual([
    { sessionId: 'sess-1', frameIndex: 0, projectPath: project },
  ])
  expect(callsOf('xdebug_get_value_by_path')).toEqual([
    { sessionId: 'sess-1', frameIndex: 0, path: ['$_COOKIE'], projectPath: project },
  ])
  expect(callsOf('xdebug_evaluate_expression')).toEqual([
    { sessionId: 'sess-1', frameIndex: 0, expression: 'PHP_VERSION', projectPath: project },
  ])
})

// Value: protects=a paused JavaScript frame, for which PhpStorm lists no values at all, gives an empty list (dw then evaluates names), and an evaluated value is read as PhpStorm writes it: `<expression> = <value>`, an object behind a comment mark, an async frame without a place;
//   fails_when=the empty answer is an error, the expression is shown twice (`count + 1 = count + 1 = 1`), or the comment mark stays in the value;
//   no_claim=other JavaScript debuggers' wording
test('a paused JavaScript frame lists no values, and its evaluated values are read', async () => {
  // Arrange: the answers of live checks L2 and L4
  scratch.arrange({
    sessions: {
      'sess-1': { state: 'paused', position: { filePath: 'file:///web/app/CartButton.tsx', line: 10 } },
    },
    frames: [
      {
        presentation: 'count(), CartButton.tsx:10',
        index: 0,
        file: 'file:///web/app/CartButton.tsx',
        line: 10,
        isCurrent: false,
      },
      { presentation: 'Async call from await' },
    ],
    frameValues: '',
    evaluations: {
      'count + 1': 'count + 1 = 1',
      body: 'body =  // Object {total: 1200}',
      'a = b': 'a = b = 5',
    },
  })
  const backend = backendFor()
  await backend.connect()

  // Act
  const frames = await backend.stack('sess-1')
  const values = await backend.frameValues('sess-1', 0)
  const sum = await backend.evaluate('sess-1', 0, 'count + 1')
  const object = await backend.evaluate('sess-1', 0, 'body')
  const assignment = await backend.evaluate('sess-1', 0, 'a = b')
  const failure = await backend.evaluate('sess-1', 0, 'nope').catch((error: unknown) => error)

  // Assert
  expect(frames).toEqual([
    { label: 'count(), CartButton.tsx:10', file: '/web/app/CartButton.tsx', line: 10 },
    { label: 'Async call from await' },
  ])
  expect(values).toEqual([])
  expect(sum).toEqual({ name: 'count + 1', value: '1' })
  expect(object).toEqual({ name: 'body', value: 'Object {total: 1200}' })
  expect(assignment).toEqual({ name: 'a = b', value: '5' })
  expect(failure).toMatchObject({ code: 'DEBUG_IDE' })
})

// Value: protects=resume lets the session run on without waiting for its next pause (RESUME, timeout 0); stop ends it (STOP), and a session that has ended already is no failure;
//   fails_when=RESUME is sent with a waiting timeout (the command would hang until the next breakpoint), or ending an ended session fails;
//   no_claim=that PhpStorm's RESUME with timeout 0 returns at once: live check L4
test('resume sends RESUME with timeout 0, and stop sends STOP', async () => {
  // Arrange
  scratch.arrange({
    sessions: { 'sess-1': { state: 'paused', position: { filePath: '/web/a.ts', line: 3 } } },
  })
  const backend = backendFor()
  await backend.connect()

  // Act
  await backend.resume('sess-1')
  await backend.stop('sess-1')
  await backend.stop('sess-9')

  // Assert
  expect(callsOf('xdebug_control_session')).toEqual([
    { sessionId: 'sess-1', action: 'RESUME', timeout: 0, projectPath: project },
    { sessionId: 'sess-1', action: 'STOP', timeout: 5000, projectPath: project },
    { sessionId: 'sess-9', action: 'STOP', timeout: 5000, projectPath: project },
  ])
  expect(scratch.scene()['sessions']).toEqual({ 'sess-1': { state: 'stopped', position: null } })
})

// Value: protects=the value tree's top level is read whatever a value's text holds: an object's own braces are no type, a value that is only its type keeps it, a text over two lines stays one value;
//   fails_when=`{items: 2}` is cut off as a type, `$cart =  {array}` (no text before its type) is shown empty, or a line break in a text starts a new value;
//   no_claim=that PhpStorm prints these shapes: live check L3
test('the value tree is read when a value holds braces, only a type, or a line break', () => {
  // Arrange
  const tree = [
    '├─ $cart =  {array}',
    '├─ options = {items: 2}',
    '├─ note = "first',
    'second"',
    '└─ +$user = {App\\Models\\User}',
  ].join('\n')

  // Act
  const values = parseValueTree(tree)

  // Assert
  expect(values).toEqual([
    { name: '$cart', value: '{array}' },
    { name: 'options', value: '{items: 2}' },
    { name: 'note', value: '"first second"' },
    { name: '$user', value: '{App\\Models\\User}' },
  ])
})

// Value: protects=in a tree drawn with branches, a line without one is the rest of the value above it, whatever it looks like: a text that holds `pin = 1234` on its second line is one value, not a second one named `pin`;
//   fails_when=the second line of a secret's text becomes a value of its own under a harmless name, and is shown;
//   no_claim=how every debugger prints a text with line breaks (PHP's tree, as PhpStorm 2026.3.1 draws it)
test('a line without a branch is the rest of the value above it, even when it reads like a value', () => {
  // Act
  const values = parseValueTree(
    ['├─ credentials = "user = ann', 'pin = 1234"', '└─ count = 3 {number}'].join('\n'),
  )

  // Assert
  expect(values.map((value) => [value.name, value.value])).toEqual([
    ['credentials', '"user = ann pin = 1234"'],
    ['count', '3'],
  ])
})

// Value: protects=the backend says whether a configuration runs in the IDE right now, so attach can refuse before it closes anything;
//   fails_when=a running configuration reads as idle: attach closes the Chrome the user debugs in and only then learns of the session;
//   no_claim=none beyond protects
test('a configuration is running while the IDE lists a live session of it', async () => {
  // Arrange
  scratch.arrange({
    runConfigurations: ['X', 'Y'],
    sessions: {
      'sess-1': { state: 'paused', position: null, config: 'X' },
      'sess-2': { state: 'stopped', position: null, config: 'Y' },
    },
  })
  const backend = backendFor()
  await backend.connect()

  // Act
  const running = [await backend.isRunning('X'), await backend.isRunning('Y'), await backend.isRunning('Z')]

  // Assert
  expect(running).toEqual([true, false, false])
})
