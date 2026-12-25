import { spawnSync } from 'node:child_process'
import { existsSync, lstatSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'

import { expect, test } from 'vitest'

import { eventually, type Outcome, type Running } from '../testing/scratch.ts'
import { CONFIG_FILE, DebugWalkthrough, NO_IDE, PAGE, PAGE_CONFIG, PROFILE, runs } from './testing.ts'

const CLEANED_UP = 'debug end: fe cleaned up (it had no debugger session to stop)\n'

/** The process of packages/debug that an attach runs in, as its record names it. */
const attachPid = (debugging: DebugWalkthrough): number => Number(debugging.sessions()['fe']?.['attachPid'])

/** Starts an attach of the session `fe` and gives it once the IDE has taken its start, which it holds. */
async function attachAtDialog(debugging: DebugWalkthrough, ...args: string[]): Promise<Running> {
  const attaching = debugging.start(['attach', 'fe', ...args])
  await eventually(() => debugging.ide.tools().includes('xdebug_start_debugger_session'), 15_000)
  return attaching
}

/** An attach to a page that was killed while the IDE held its start: its dialog was not answered yet. */
async function killedAttach(): Promise<DebugWalkthrough> {
  const debugging = await DebugWalkthrough.start({ holdTools: { xdebug_start_debugger_session: 60_000 } })
  const attaching = await attachAtDialog(debugging, ...debugging.page(), '--break', 'a.ts:3')
  process.kill(attachPid(debugging), 'SIGKILL')
  await attaching.done
  return debugging
}

/** The IDE runs that configuration by now, in a debugger session that dw knows nothing of. */
const runsInIde = ({ ide }: DebugWalkthrough): void =>
  ide.changeSession('sess-late', { state: 'running', position: null, config: PAGE_CONFIG })

const stopsSent = ({ ide }: DebugWalkthrough): number => ide.calls('xdebug_control_session').length

// Value: protects=an attach that was killed leaves a record without a debugger session, which dw debug end cleans up after: the
//   breakpoints and the run configuration file go, and nothing is stopped. When the IDE runs the configuration by then, end
//   keeps the record and the file and says to stop it there; --forget drops the record and removes nothing that is used
//   fails_when=the breakpoints and the file stay with no record of them, or end stops a session that it does not know
//   seam=the IDE holds the start for 60 s and drops it once its client is gone
//   no_claim=what PhpStorm does with a start whose client is gone
test('dw debug attach killed while the IDE holds its start leaves a record that dw debug end cleans up after, without a STOP', async () => {
  // Arrange
  const [plain, running, forgotten] = [await killedAttach(), await killedAttach(), await killedAttach()]
  const left = plain.sessions()['fe']
  const ownThen = [plain.ide.ownBreakpoints(), plain.configFile() !== undefined]
  // Act
  const listed = await plain.debug('status')
  const refused = await plain.debug('break', 'fe', 'a.ts:4')
  const ended = await plain.debug('end', 'fe')
  runsInIde(running)
  const whileItRuns = await running.debug('end', 'fe')
  const keptThen = [Object.keys(running.sessions()), running.configFile() !== undefined]
  running.ide.change({ sessions: {} })
  const onceStopped = await running.debug('end', 'fe')
  runsInIde(forgotten)
  const forgetting = await forgotten.debug('end', 'fe', '--forget')
  // Assert
  expect(left).toMatchObject({
    sessionId: null,
    wroteConfig: path.join(plain.project, CONFIG_FILE),
    ideBrowserProfile: PROFILE,
  })
  expect(ownThen).toEqual([['a.ts:3'], true])
  expect([listed.status, listed.output]).toEqual([
    0,
    `fe without a debugger session phpstorm "${PAGE_CONFIG}" breakpoints 1 (its attach did not finish, or its end left something behind: dw debug end fe removes it)\n`,
  ])
  expect([refused.status, refused.stderr]).toEqual([
    1,
    'dw: DEBUG_STATE "fe" has no debugger session (its attach did not finish, or dw debug end stopped it and left something to clean up): run dw debug end fe\n',
  ])
  expect([ended.status, ended.output]).toEqual([0, CLEANED_UP])
  expect([plain.sessions(), plain.configFile(), plain.ide.ownBreakpoints(), stopsSent(plain)]).toEqual([
    {},
    undefined,
    [],
    0,
  ])
  const unknown = `dw: DEBUG_STATE fe: "${PAGE_CONFIG}" runs in the IDE, and dw knows no debugger session of it: stop it there`
  expect(whileItRuns.status).toBe(1)
  expect(whileItRuns.stderr).toContain(`${unknown}, then run dw debug end fe again\n`)
  expect(keptThen).toEqual([['fe'], true])
  expect([onceStopped.status, running.sessions(), running.configFile(), stopsSent(running)]).toEqual([
    0,
    {},
    undefined,
    0,
  ])
  expect(forgetting.status).toBe(1)
  expect(forgetting.stderr).toContain(`${unknown} (its record is dropped, and nothing it uses is removed)\n`)
  expect(forgetting.stderr).not.toContain('may still be in the IDE')
  expect([forgotten.sessions(), forgotten.configFile() !== undefined]).toEqual([{}, true])
})

// Value: protects=dw debug end leaves the record of an attach that still runs, at the IDE's dialog, and that attach then records
//   its session with its breakpoints
//   fails_when=end takes it for a killed one: its breakpoints and its file go, and it never pauses, or it writes into the record
//   that another attach took under the name meanwhile
//   no_claim=a record whose pid another program has by now: end waits for that one too
test('dw debug end leaves the record, the breakpoints and the file of an attach that still runs, and that attach records its session', async () => {
  // Arrange
  const debugging = await DebugWalkthrough.start({})
  const letItStart = debugging.ide.hold('xdebug_start_debugger_session')
  debugging.openChrome({ pid: debugging.chrome, port: 41234, profile: debugging.profile() })
  const attaching = await attachAtDialog(debugging, ...debugging.page(), '--break', 'a.ts:3')
  const pid = attachPid(debugging)
  // Act
  const beside = await debugging.debug('end', 'fe')
  const kept = [debugging.sessions()['fe'], debugging.configFile() !== undefined]
  const forgetting = await debugging.debug('end', 'fe', '--forget')
  const keptThen = attachPid(debugging)
  letItStart()
  const attached = await attaching.done
  const recorded = debugging.sessions()['fe']
  const after = await debugging.debug('end', 'fe')
  // Assert
  expect([beside.status, beside.stderr]).toEqual([
    1,
    `dw: DEBUG_STATE fe: its dw debug attach still runs (pid ${pid}), at the IDE's dialog or on its way there: wait for it, or stop that command, then run dw debug end fe again\n`,
  ])
  expect(kept).toMatchObject([{ sessionId: null, attachPid: pid, breakpoints: [{ line: 3 }] }, true])
  expect([forgetting.status, keptThen]).toEqual([1, pid])
  expect(attached.status).toBe(0)
  expect(recorded).toMatchObject({ sessionId: 'sess-1', breakpoints: [{ line: 3 }] })
  expect(recorded?.['attachPid'] ?? null).toBeNull()
  expect([after.status, debugging.sessions()]).toEqual([0, {}])
})

// Value: protects=issue 59: a record names its attach by pid and start: a process with that pid and another start is not the
//   attach. A record without a start, from an earlier dw, keeps the rule of the pid, and is left
//   fails_when=dw debug end waits for a program that is not dw's for as long as that runs
//   seam=the record of a killed attach is given the pid of this process; no_claim=a pid that macOS gave out again
test('dw debug end cleans up the record of a killed attach whose pid another program has by now', async () => {
  // Arrange
  const [another, earlier] = [await killedAttach(), await killedAttach()]
  const recordedStart = another.sessions()['fe']?.['attachStartedAt']
  another.editSession('fe', { attachPid: process.pid, attachStartedAt: 1 })
  earlier.editSession('fe', { attachPid: process.pid, attachStartedAt: undefined })
  // Act
  const anotherStart = await another.debug('end', 'fe')
  const withoutStart = await earlier.debug('end', 'fe')
  // Assert
  expect(recordedStart).toEqual(expect.any(Number))
  expect([anotherStart.status, anotherStart.output]).toEqual([0, CLEANED_UP])
  expect([another.sessions(), another.configFile()]).toEqual([{}, undefined])
  expect(withoutStart.status).toBe(1)
  expect(withoutStart.stderr).toContain(
    `dw: DEBUG_STATE fe: its dw debug attach still runs (pid ${process.pid}), at the IDE's dialog or on its way there`,
  )
})

// Value: protects=issue 59: the breakpoints of each request are recorded as soon as the IDE answered it
//   fails_when=they are recorded once all are set: the fifty of the first request stay in the IDE, and nothing names them
//   seam=the IDE takes the request that holds line 51 and never answers
//   no_claim=a kill while one request is under way: its answer is not read
test('dw debug end takes back the breakpoints of an attach that was killed while it set them', async () => {
  // Arrange
  const debugging = await DebugWalkthrough.start({ runConfigurations: ['X'], hangsSetBreakpointsAt: 51 })
  const lines = Array.from({ length: 60 }, (_, at) => `// line ${at + 1}\n`)
  debugging.scratch.writeAt(path.join(debugging.project, 'long.ts'), lines.join(''))
  const points = Array.from({ length: 51 }, (_, at) => ['--break', `long.ts:${at + 1}`]).flat()
  const attaching = debugging.start(['attach', 'fe', ...debugging.config('X'), ...points])
  const recorded = (): number => debugging.sessions()['fe']?.breakpoints.length ?? 0
  await eventually(() => recorded() === 50, 15_000)
  const inIde = debugging.ide.ownBreakpoints().length
  process.kill(attachPid(debugging), 'SIGKILL')
  await attaching.done
  debugging.ide.change((scene) => ({ ...scene, hangsSetBreakpointsAt: undefined }))
  // Act
  const { status } = await debugging.debug('end', 'fe')
  // Assert
  expect(inIde).toBe(50)
  expect([status, debugging.ide.ownBreakpoints(), debugging.sessions()]).toEqual([0, [], {}])
})

/** Another process holds the lock of dw debug's state from the moment the IDE is asked for TOOL. */
function holdStateAt(debugging: DebugWalkthrough, tool: string): void {
  const name = `debug/state.lock/${process.pid}.0.0a`
  debugging.ide.onTool = (called) => {
    if (called === tool && !existsSync(debugging.scratch.at(name))) debugging.scratch.write(name, '')
  }
}

const letStateGo = ({ scratch, ide }: DebugWalkthrough): void => {
  ide.onTool = undefined
  spawnSync('/bin/rm', ['-rf', scratch.at('debug/state.lock')])
}

// Value: protects=issue 59: what was changed in the IDE does not stay when its record cannot be written: a break takes its
//   breakpoints back, and an attach stops its session
//   fails_when=breakpoints stay that no record names, or a session runs that no dw debug command can end
//   seam=the state's lock is held by this process; no_claim=a full disk: the same failure of the same write
test('a dw debug break or attach whose record cannot be written takes back what it changed in the IDE', async () => {
  // Arrange
  const breaking = await DebugWalkthrough.attached()
  holdStateAt(breaking, 'xdebug_set_breakpoints')
  const attaching = await DebugWalkthrough.start()
  holdStateAt(attaching, 'xdebug_start_debugger_session')
  // Act
  const [broke, attached] = await Promise.all([
    breaking.debug('break', 's', 'a.ts:3'),
    attaching.debug('attach', 'fe', ...attaching.config('X'), '--break', 'a.ts:3'),
  ])
  letStateGo(attaching)
  const ended = await attaching.debug('end', 'fe')
  // Assert
  const held = `state.lock is held by pid ${process.pid} and was not let go within 5 s`
  for (const { status, stderr } of [broke, attached]) {
    expect(status).toBe(1)
    expect(stderr).toContain(held)
  }
  expect([breaking.ide.ownBreakpoints(), breaking.sessions()['s']?.breakpoints]).toEqual([[], []])
  const states = Object.values(attaching.ide.scene.sessions ?? {}).map(({ state }) => state)
  expect([states, attaching.ide.ownBreakpoints()]).toEqual([['stopped'], []])
  expect([ended.status, attaching.sessions()]).toEqual([0, {}])
})

/** macOS keeps the run configuration file: it can be neither changed nor deleted. */
const lockConfig = ({ project }: DebugWalkthrough, flag: 'uchg' | 'nouchg'): void =>
  void spawnSync('/usr/bin/chflags', [flag, path.join(project, CONFIG_FILE)])

/** A page session whose run configuration file cannot be deleted. */
async function pageWithLockedConfig(...more: string[]): Promise<DebugWalkthrough> {
  const debugging = await DebugWalkthrough.start({})
  await debugging.attachPage('fe', ...more)
  lockConfig(debugging, 'uchg')
  debugging.ide.forget()
  return debugging
}

// Value: protects=dw debug end keeps the record of what it could not remove, and the next end removes that alone; --forget drops
//   the record and names the file
//   fails_when=the record goes with the file still in the project, and a second end finds nothing to try again
//   seam=chflags uchg; no_claim=a Chrome that does not quit (below)
test('dw debug end keeps what it could not remove in the record, and a second end removes that alone', async () => {
  // Arrange
  const debugging = await pageWithLockedConfig('--break', 'a.ts:3')
  const forgetful = await pageWithLockedConfig()
  // Act
  const first = await debugging.debug('end', 'fe')
  const kept = debugging.sessions()['fe']
  const toolsOfFirst = debugging.ide.tools()
  lockConfig(debugging, 'nouchg')
  debugging.ide.forget()
  const second = await debugging.debug('end', 'fe')
  const forgotten = await forgetful.debug('end', 'fe', '--forget')
  // Assert
  expect(first.status).toBe(1)
  expect(first.stderr).toContain(
    `dw: DEBUG_STATE fe: its debugger session is over, but ${CONFIG_FILE} could not be removed, and its record keeps them: run dw debug end fe again\n`,
  )
  expect(kept).toMatchObject({
    sessionId: null,
    breakpoints: [],
    wroteConfig: path.join(debugging.project, CONFIG_FILE),
    ideBrowserProfile: null,
  })
  expect(toolsOfFirst.filter((tool) => tool === 'xdebug_control_session')).toHaveLength(1)
  expect(debugging.ide.ownBreakpoints()).toEqual([])
  expect([second.status, second.output]).toEqual([0, CLEANED_UP])
  expect([debugging.configFile(), debugging.sessions()]).toEqual([undefined, {}])
  expect(debugging.ide.tools()).not.toContain('xdebug_control_session')
  expect(debugging.ide.tools()).not.toContain('xdebug_remove_breakpoints')
  expect(forgotten.status).toBe(1)
  expect(forgotten.stderr).toContain(
    `dw: DEBUG_CONFIG fe: ${path.join(forgetful.project, CONFIG_FILE)} could not be deleted: delete it by hand\n`,
  )
  expect(forgetful.sessions()).toEqual({})
})

// Value: protects=a record whose debugger session is over needs no IDE any more
//   fails_when=the second end asks the IDE first and fails on its silence; seam=the record's IDE is at a port where nothing listens
test('dw debug end removes what an earlier end left behind also when the IDE is gone', async () => {
  // Arrange
  const debugging = await pageWithLockedConfig()
  const first = await debugging.debug('end', 'fe')
  const kept = debugging.sessions()['fe']
  lockConfig(debugging, 'nouchg')
  debugging.editSession('fe', { endpoint: 'http://127.0.0.1:1/mcp' })
  // Act
  const { status, output } = await debugging.debug('end', 'fe')
  // Assert
  expect([first.status, kept?.sessionId]).toEqual([1, null])
  expect([status, output]).toEqual([0, CLEANED_UP])
  expect([debugging.configFile(), debugging.sessions()]).toEqual([undefined, {}])
})

const isLocked = (profile: string): boolean =>
  lstatSync(path.join(profile, 'SingletonLock'), { throwIfNoEntry: false }) !== undefined

// Value: protects=the record keeps the profile of an IDE's Chrome that does not quit, and the next end cleans it up
//   fails_when=the record goes while the Chrome runs on the profile: the next attach of that page stops at the IDE's "Another
//   Browser Process Is Already Running", and no dw debug end is left to try again
//   seam=a process that ignores TERM holds the profile's lock; no_claim=that a real Chrome ignores a quit
test("dw debug end keeps the profile of an IDE's Chrome that does not quit in the record, and a second end cleans it up", async () => {
  // Arrange
  const debugging = await DebugWalkthrough.start({})
  await debugging.attachPage()
  debugging.editSession('fe', { ideBrowser: null })
  const profile = debugging.phpStormProfile()
  const stubborn = debugging.chromeOn(profile, { ignoresTerm: true })
  // Act
  const first = await debugging.debug('end', 'fe')
  const kept = debugging.sessions()['fe']
  stubborn.kill('SIGKILL')
  await eventually(() => !runs(stubborn))
  debugging.ide.forget()
  const second = await debugging.debug('end', 'fe')
  // Assert
  expect(first.status).toBe(1)
  expect(first.stderr).toContain(
    `dw: DEBUG_BROWSER fe: the Chrome the IDE opened for an earlier debug session (pid ${stubborn.pid}) does not quit: quit it by hand, then run this command again\n`,
  )
  expect(first.stderr).toContain(
    'dw: DEBUG_STATE fe: its debugger session is over, but the Chrome the IDE opened could not be removed, and its record keeps them: run dw debug end fe again\n',
  )
  expect(kept).toMatchObject({
    sessionId: null,
    breakpoints: [],
    ideBrowserProfile: PROFILE,
    wroteConfig: null,
  })
  expect([second.status, second.output]).toEqual([0, CLEANED_UP])
  expect([debugging.sessions(), isLocked(profile), stopsSent(debugging)]).toEqual([{}, false, 0])
})

// Value: protects=issue 59: the Debug browser of a session that is over is none any more, also while its record stays for a file
//   fails_when=dw debug status goes on listing the closed Chrome, and dw debug show would picture its window
test('dw debug end forgets the Debug browser of a session whose record stays only for a file it could not delete', async () => {
  // Arrange
  const debugging = await pageWithLockedConfig()
  const named = debugging.state('browser')?.['pid']
  // Act
  const first = await debugging.debug('end', 'fe')
  const after = [debugging.state('browser'), debugging.sessions()['fe']?.['ideBrowser']]
  lockConfig(debugging, 'nouchg')
  const second = await debugging.debug('end', 'fe')
  // Assert
  expect(named).toBe(debugging.chrome)
  expect([first.status, ...after]).toEqual([1, undefined, null])
  expect(second.status).toBe(0)
})

/** A page session whose Chrome lies on its profile in PhpStorm's caches: dw has not found it among the processes. */
async function pageWithChrome(): Promise<{
  debugging: DebugWalkthrough
  chrome: ReturnType<DebugWalkthrough['chromeOn']>
}> {
  const debugging = await DebugWalkthrough.start({})
  await debugging.attachPage()
  debugging.editSession('fe', { ideBrowser: null })
  return { debugging, chrome: debugging.chromeOn(debugging.phpStormProfile()) }
}

// Value: protects=issue 59: whether the configuration still runs is not known when the IDE cannot be asked: its Chrome may be the
//   one the user debugs in
//   fails_when=--forget closes it under the user; no_claim=an IDE that answers: that Chrome is closed then
test('dw debug end --forget leaves the Chrome of a session whose IDE could not be asked, and says so', async () => {
  // Arrange
  const { debugging, chrome } = await pageWithChrome()
  debugging.editSession('fe', { endpoint: NO_IDE })
  // Act
  const { output } = await debugging.debug('end', 'fe', '--forget')
  // Assert
  expect(runs(chrome)).toBe(true)
  expect(output).toContain(
    `debug end: fe: the Chrome the IDE opened for it is left as it is (the IDE could not be asked whether "${PAGE_CONFIG}" still runs): close it there when it is not in use\n`,
  )
  expect(debugging.sessions()).toEqual({})
})

// Value: protects=issue 59: an IDE that is slow is not one that is gone: only then is the Chrome of a leftover record closed
//   fails_when=the Chrome of a configuration that the user started again by hand is closed under them
//   seam=the IDE takes the first request and never answers (dw waits 3 s here), then the record's IDE is at a port where
//   nothing listens; no_claim=how slow a real IDE gets
test('dw debug end leaves the Chrome of a leftover record while its IDE is there and does not answer, and cleans up once the IDE is gone', async () => {
  // Arrange
  const { debugging, chrome } = await pageWithChrome()
  debugging.editSession('fe', { sessionId: null, breakpoints: [], pause: null, wroteConfig: null })
  debugging.ide.change({ hangs: ['initialize'] })
  // Act
  const ending = debugging.start(['end', 'fe'], { env: { DW_DEBUG_END_BUDGET: '3' } })
  const slow = await ending.done
  const whileSlow = [runs(chrome), debugging.sessions()['fe']?.['ideBrowserProfile']]
  debugging.editSession('fe', { endpoint: NO_IDE })
  const gone = await debugging.debug('end', 'fe')
  // Assert
  expect([slow.status, ...whileSlow]).toEqual([1, true, PROFILE])
  expect([gone.status, runs(chrome), debugging.sessions()]).toEqual([0, false, {}])
})

/** Ends a page session whose address the user changed in the run configuration since the attach. */
async function endAfterAddressChange(
  over: Record<string, unknown> = {},
): Promise<{ debugging: DebugWalkthrough; digest: unknown; outcome: Outcome }> {
  const debugging = await DebugWalkthrough.start({})
  await debugging.attachPage()
  const digest = debugging.sessions()['fe']?.['wroteConfigDigest']
  const file = path.join(debugging.project, CONFIG_FILE)
  writeFileSync(file, readFileSync(file, 'utf8').replace(`uri="${PAGE}"`, `uri="${PAGE}by-hand"`))
  debugging.editSession('fe', over)
  return { debugging, digest, outcome: await debugging.debug('end', 'fe') }
}

// Value: protects=issue 59: dw debug end deletes the page's run configuration file only while its text is the one the attach went
//   with; a record without a digest, from an earlier dw, keeps the rule of the file's shape
//   fails_when=the file goes with the address that the user typed into it, or an earlier dw's file stays for good
//   no_claim=an edit made in PhpStorm's own editor (the same file on disk)
test('dw debug end keeps a run configuration file whose address was changed by hand, and deletes the file of a record without a digest', async () => {
  // Act
  const withDigest = await endAfterAddressChange()
  const without = await endAfterAddressChange({ wroteConfigDigest: undefined })
  // Assert
  expect(withDigest.digest).toMatch(/^[0-9a-f]{64}$/)
  expect(withDigest.outcome.status).toBe(0)
  expect(withDigest.outcome.output).toContain(
    `debug end: fe: ${CONFIG_FILE} stays (it was changed in the IDE since dw wrote it)\n`,
  )
  expect(withDigest.debugging.configFile()).toContain(`uri="${PAGE}by-hand"`)
  expect(withDigest.debugging.sessions()).toEqual({})
  expect([without.outcome.status, without.debugging.configFile(), without.debugging.sessions()]).toEqual([
    0,
    undefined,
    {},
  ])
})
