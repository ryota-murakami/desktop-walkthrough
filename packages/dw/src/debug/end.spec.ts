import { appendFileSync, existsSync, lstatSync, readdirSync } from 'node:fs'
import path from 'node:path'

import { expect, test } from 'vitest'

import { isAlive } from '../os/process.ts'
import { SESSION, type Outcome } from '../testing/scratch.ts'
import { CONFIG_FILE, DebugIde, DebugWalkthrough, NO_IDE, PAGE, PROFILE, runningProcess } from './testing.ts'

/** What the IDE was told to do with its debugger sessions. */
const controls = ({ ide }: DebugWalkthrough): unknown[] =>
  ide.calls('xdebug_control_session').map(({ sessionId, action }) => [sessionId, action])

/** The place of the Note that dw debug layout leaves. */
const LAYOUT = '{"browser":[0,33,725,694],"ide":[725,33,1003,1084],"note":{"anchor":[0,735,1,1],"width":703}}'

// Value: protects=one name or none: with no name every session ends
//   fails_when=`dw debug end "$name"` with an empty variable ends every session, or `dw debug end fe be` ends one of the two
//   without a word
test('dw debug end refuses an empty name and a second name, and ends nothing', async () => {
  // Arrange
  const debugging = await DebugWalkthrough.attached()
  // Act
  const empty = await debugging.debug('end', '')
  const second = await debugging.debug('end', 's', 'other')
  // Assert
  expect([empty.status, second.status]).toEqual([1, 1])
  expect(empty.stderr).toContain('an empty session name')
  expect(second.stderr).toContain('one session name at a time')
  expect([controls(debugging), Object.keys(debugging.sessions())]).toEqual([[], ['s']])
})

// Value: protects=issue 50: exactly the breakpoints that dw set go, each session is stopped, the run configuration is deleted and
//   the state files go; the Debug browser closes with the IDE's session, and gets no signal
//   fails_when=a breakpoint of the user's is removed, a session is left paused, a file stays, or the process that browser.json
//   names is ended; no_claim=that the IDE forgets the configuration at once
test("dw debug end removes dw's own breakpoints, stops the session, deletes its run configuration, clears its state and signals no process from the shell", async () => {
  // Arrange: one breakpoint of dw's beside one of the user's
  const debugging = await DebugWalkthrough.start({})
  await debugging.attachPage()
  const file = `file://${debugging.project}/a.ts`
  debugging.ide.change({ breakpoints: [{ id: 'user-1', file, line: 3, owner: 'user' }] })
  await debugging.succeeds('break', 'fe', 'a.ts:3', 'a.ts:4')
  debugging.scratch.write('debug/layout.json', LAYOUT)
  debugging.scratch.write('debug/counter.json', '{"pauses":1}')
  debugging.scratch.write('debug/browser-window', 'w-7\n')
  debugging.scratch.write('debug/note-pause', 'fe 1-1-1\na.ts:3\n')
  const [own] = debugging.sessions()['fe']!.breakpoints
  debugging.ide.forget()
  // Act
  const { status } = await debugging.debug('end')
  // Assert
  expect(status).toBe(0)
  expect(debugging.ide.calls('xdebug_remove_breakpoints')).toMatchObject([
    { breakpoints: [{ breakpointId: own!.id, owner: 'agent' }] },
  ])
  expect(debugging.ide.scene.breakpoints?.map(({ id }) => id)).toEqual(['user-1'])
  expect(controls(debugging)).toEqual([['sess-1', 'STOP']])
  expect(debugging.configFile()).toBeUndefined()
  expect(readdirSync(debugging.scratch.at('debug'))).toEqual([])
  expect(isAlive(debugging.chrome)).toBe(true)
})

// Value: protects=the record of a session whose IDE does not answer stays: it is the only handle on a program that may still sit
//   paused. --forget drops it and names the breakpoints that dw could not take back
//   fails_when=dw forgets a session that it could not end, or a record can never be dropped once its IDE is gone for good
//   no_claim=what a real IDE keeps
test('dw debug end keeps the record of a session whose IDE is gone and fails; --forget drops it and names its breakpoints', async () => {
  // Arrange
  const debugging = await DebugWalkthrough.attached('--break', 'a.ts:3', '--break', 'a.ts:4')
  debugging.editSession('s', { endpoint: NO_IDE })
  // Act
  const plain = await debugging.debug('end')
  const kept = debugging.sessions()['s']
  const forgetting = await debugging.debug('end', 's', '--forget')
  // Assert
  expect(plain.status).toBe(1)
  expect(plain.stderr).toContain(
    'dw: DEBUG_STATE s: not ended, and its record is kept: run dw debug end s again',
  )
  expect([kept?.sessionId, kept?.breakpoints.length]).toEqual(['sess-1', 2])
  expect(forgetting.status).toBe(1)
  expect(forgetting.output).toContain(
    'dw: DEBUG_BREAKPOINT s: the breakpoints dw set may still be in the IDE, remove them there: a.ts:3, a.ts:4\n',
  )
  expect(forgetting.output).toContain('debug end: s forgotten (it was not ended)\n')
  expect(debugging.sessions()).toEqual({})
})

/** Puts a Debug browser on record, as dw debug attach does for the Chrome that the IDE opened. */
function recordBrowser({ scratch, chrome }: DebugWalkthrough): void {
  const browser = { pid: chrome, port: 9222, profile: `${scratch.folder}/${PROFILE}`, url: PAGE }
  scratch.write('debug/browser.json', JSON.stringify(browser))
}

// Value: protects=an end that failed keeps the records of the session and of the Debug browser, and ends no process; dw clear
//   then still clears the screen, and fails
//   fails_when=the browser's record goes from under a session that is still attached, or dw clear stops halfway or ends with 0
//   no_claim=real windows of the Terminal
test('dw debug end keeps the records while a session is not ended and signals no process from the shell, and dw clear still clears and exits 1', async () => {
  // Arrange
  const debugging = await DebugWalkthrough.attached()
  debugging.editSession('s', { endpoint: NO_IDE })
  recordBrowser(debugging)
  // Act
  const ended = await debugging.debug('end')
  const kept = [Object.keys(debugging.sessions()), debugging.state('browser')?.['port']]
  const cleared = await endWalkthrough(debugging, 'clear')
  // Assert
  expect([ended.status, ...kept]).toEqual([1, ['s'], 9222])
  expect(isAlive(debugging.chrome)).toBe(true)
  expect(cleared.status).toBe(1)
  expect(cleared.output).toMatch(/^cleared: walkthrough panels closed/m)
})

/**
 * Runs dw end or dw clear without the HUD of the test, whose process is the test's: dw ends a HUD that does not quit by its
 * pid. A Debug browser on record needs the user's yes: it is given on a HUD that is a process of its own.
 */
function endWalkthrough(
  { scratch, hud }: DebugWalkthrough,
  command: 'end' | 'clear' = 'end',
  env: Record<string, string> = {},
): Promise<Outcome> {
  hud.stop()
  if (existsSync(scratch.at('debug/browser.json'))) {
    const pid = runningProcess('/bin/sleep', ['600']).pid!
    scratch.write('hud.pid', String(pid))
    for (const name of ['demonstration', 'demonstration-shown', 'demonstration-ready'])
      scratch.write(`bridge/${name}`, `${pid}/generation-1/none/0/act-1`)
  }
  return scratch.start([command], { env }).done
}

// Value: protects=--forget drops the record of a session whose IDE is gone: the file that dw wrote goes, one that the user changed
//   stays, and breakpoints are named, as nobody can take them back
//   fails_when=the user's changed configuration is deleted without the IDE, or dw's breakpoints are forgotten without a word
//   no_claim=what the IDE still lists
test("dw debug end --forget drops a page session (its own file goes, a changed one stays) and a session with breakpoints of dw's (they are named)", async () => {
  // Arrange
  const forgetPage = async (added: string): Promise<{ outcome: Outcome; debugging: DebugWalkthrough }> => {
    const debugging = await DebugWalkthrough.start({})
    await debugging.attachPage()
    if (added !== '') appendFileSync(path.join(debugging.project, CONFIG_FILE), added)
    debugging.editSession('fe', { endpoint: NO_IDE })
    return { outcome: await debugging.debug('end', 'fe', '--forget'), debugging }
  }
  const withBreakpoint = await DebugWalkthrough.attached('--break', 'a.ts:3')
  withBreakpoint.editSession('s', { endpoint: NO_IDE })
  // Act
  const asWritten = await forgetPage('')
  const changed = await forgetPage('<!-- a mapping the user added -->\n')
  const named = await withBreakpoint.debug('end', 's', '--forget')
  // Assert
  expect([asWritten.outcome.status, asWritten.debugging.configFile()]).toEqual([1, undefined])
  expect(asWritten.debugging.sessions()).toEqual({})
  expect([changed.outcome.status, changed.debugging.configFile() !== undefined]).toEqual([1, true])
  expect(changed.outcome.output).toContain(
    'dw_debug_page.xml stays (it was changed in the IDE since dw wrote it)',
  )
  expect(named.status).toBe(1)
  expect(named.stderr).toContain(
    'dw: DEBUG_BREAKPOINT s: the breakpoints dw set may still be in the IDE, remove them there: a.ts:3\n',
  )
  expect(withBreakpoint.sessions()).toEqual({})
})

// Value: protects=dw debug end has one time budget for the whole command, and the sessions of several IDEs end at the same time
//   fails_when=each call waits its own 30 s, or the session after the hanging one gets no time at all
//   seam=the first IDE holds every removal and STOP; DW_DEBUG_END_BUDGET gives 3 s in place of 90
//   no_claim=which call a real IDE hangs on
test("dw debug end returns within its budget with an IDE that hangs after it connected, and ends another IDE's session meanwhile", async () => {
  // Arrange: s in the IDE that will hang, w in a second one that answers
  const debugging = await DebugWalkthrough.attached('--break', 'a.ts:3')
  const { scratch } = debugging
  const second = await DebugIde.start(path.join(scratch.folder, 'ide2'), { runConfigurations: ['Y'] })
  const webStorm = ['--ide', 'webstorm', '--project', debugging.project, '--config', 'Y']
  const attached = await debugging.start(['attach', 'w', ...webStorm], {
    env: { DW_DEBUG_MCP_URL: second.url },
  }).done
  debugging.ide.change({ hangs: ['xdebug_remove_breakpoints', 'xdebug_control_session'] })
  const began = Date.now()
  // Act
  const { status, output } = await debugging.start(['end'], { env: { DW_DEBUG_END_BUDGET: '3' } }).done
  const seconds = (Date.now() - began) / 1000
  // Assert
  expect(attached.status).toBe(0)
  expect(status).toBe(1)
  expect(seconds).toBeLessThan(15)
  expect(output).toContain('debug end: w ended\n')
  expect(output).toContain(
    'dw: DEBUG_IDE s: the 3 s dw debug end has for all its sessions ran out before the IDE answered\n',
  )
  expect(output).toContain('dw: DEBUG_STATE s: not ended, and its record is kept')
  expect(debugging.sessions()).toMatchObject({ s: { sessionId: 'sess-1', breakpoints: [{ line: 3 }] } })
  expect(Object.keys(debugging.sessions())).toEqual(['s'])
})

// Value: protects=a session on a page resumes with and without --keep-note, forgets its Pause after a Resume in the IDE, and ends
//   alone: its file and its Chrome's record go, the other session and the count of Pauses stay
//   fails_when=ending one session drops the other's record or resets the counter, or leaves a browser's record that points at a
//   Chrome which closed with its session; no_claim=that the IDE closes its Chrome
test('a page session resumes with and without --keep-note, forgets its Pause after a Resume in the IDE, and ends alone beside another session', async () => {
  // Arrange
  const debugging = await DebugWalkthrough.start()
  await debugging.succeeds('attach', 's', ...debugging.config('X'))
  await debugging.attachPage()
  const { scratch } = debugging
  const pausesAgain = async (): Promise<void> => {
    debugging.pauses('sess-2')
    await debugging.succeeds('wait', 'fe')
  }
  const pauseOnRecord = (): unknown => debugging.sessions()['fe']?.pause
  // Act
  await pausesAgain()
  scratch.write('explain/note.json', '{"id":"1"}')
  await debugging.succeeds('resume', 'fe', '--keep-note')
  const keeping = [debugging.noteIsThere(), pauseOnRecord(), debugging.sessions()['fe']?.['wroteConfig']]
  await pausesAgain()
  await debugging.succeeds('resume', 'fe')
  const plain = [debugging.noteIsThere(), pauseOnRecord()]
  await pausesAgain()
  debugging.runsOn('sess-2')
  const inIde = await debugging.debug('wait', 'fe', '--timeout', '0')
  const afterIde = pauseOnRecord()
  debugging.ide.forget()
  const ended = await debugging.debug('end', 'fe')
  // Assert
  expect(keeping).toEqual([true, null, path.join(debugging.project, CONFIG_FILE)])
  expect(plain).toEqual([false, null])
  expect([inIde.status, inIde.output, afterIde]).toEqual([75, 'running fe\n', null])
  expect([ended.status, controls(debugging)]).toEqual([0, [['sess-2', 'STOP']]])
  expect([debugging.configFile(), debugging.state('browser')]).toEqual([undefined, undefined])
  expect(Object.keys(debugging.sessions())).toEqual(['s'])
  expect(debugging.state('counter')).toEqual({ pauses: 3 })
})

// Value: protects=issue 50: no program is left paused when the walkthrough ends, and dw never quits a Chrome of the IDE's
//   fails_when=dw end leaves a session attached, or signals the IDE's Chrome; no_claim=that the IDE closes its Chrome at STOP
test('dw end ends the Debug sessions first, and never quits a Chrome the IDE opened', async () => {
  // Arrange: the process of the Debug browser is another one than that of the HUD
  const debugging = await DebugWalkthrough.attached()
  const chrome = debugging.chromeOn(debugging.profile('JavascriptDebugType_x'))
  const browser = {
    pid: chrome.pid,
    port: 41234,
    profile: debugging.profile('JavascriptDebugType_x'),
    url: '',
  }
  debugging.scratch.write('debug/browser.json', JSON.stringify(browser))
  let hadOwner = false
  debugging.ide.onTool = (tool) => {
    if (tool === 'xdebug_control_session') hadOwner = existsSync(debugging.scratch.at('bridge/owner'))
  }
  // Act
  const { status } = await endWalkthrough(debugging)
  // Assert
  expect([status, controls(debugging), hadOwner]).toEqual([0, [['sess-1', 'STOP']], true])
  expect([debugging.sessions(), debugging.state('browser')]).toEqual([{}, undefined])
  expect(isAlive(debugging.chrome)).toBe(true)
})

// Value: protects=the next walkthrough's first Pause is number 1, and its Note goes under its own layout
//   fails_when=the last session was ended by its name, dw end takes dw debug for unused, and the count goes on
test("dw end clears the count of Pauses and the Note's place that dw debug end <name> of the last session left", async () => {
  // Arrange
  const debugging = await DebugWalkthrough.paused()
  debugging.scratch.write('debug/layout.json', LAYOUT)
  await debugging.succeeds('end', 's')
  const byName = [debugging.sessions(), debugging.state('counter')]
  // Act
  const { status } = await endWalkthrough(debugging)
  // Assert
  expect(byName).toEqual([{}, { pauses: 1 }])
  expect([status, debugging.state('counter'), debugging.state('layout')]).toEqual([0, undefined, undefined])
})

// Value: protects=the walkthrough ends also when a Debug session could not be ended, which is said
//   fails_when=it stays open because an IDE is gone, or dw end ends with 0 and drops the record of a program that may be paused
test('dw end ends the walkthrough when a Debug session could not be ended, keeps its record and exits 1', async () => {
  // Arrange
  const debugging = await DebugWalkthrough.attached()
  debugging.editSession('s', { endpoint: NO_IDE })
  // Act
  const { status, output } = await endWalkthrough(debugging)
  // Assert
  expect(status).toBe(1)
  expect(output).toContain('the walkthrough ends all the same; run dw debug end again')
  expect(output).toMatch(/^ended: HUD closed/m)
  expect(debugging.scratch.read('record_dir')).toBeUndefined()
  expect(Object.keys(debugging.sessions())).toEqual(['s'])
})

// Value: protects=issue 55: dw end ends nothing when it cannot take the Bridge's lock, and does not hold it while the sessions end,
//   as the IDE's calls can take minutes
//   fails_when=the Debug sessions are stopped and the walkthrough goes on without them, or every other dw waits for the IDE
//   seam=the test looks at the lock as the IDE takes the STOP; no_claim=another dw that takes the lock while the sessions end
test('dw end fails before it ends a Debug session while another dw holds the bridge lock, and holds no lock while they end', async () => {
  // Arrange
  const debugging = await DebugWalkthrough.attached()
  const { scratch } = debugging
  const letGo = scratch.hold('bridge/bridge.lock')
  // Act
  const held = await endWalkthrough(debugging, 'end', { DW_LOCK_WAIT: '0' })
  const askedThen = controls(debugging)
  const isOpen = scratch.read('record_dir') !== undefined && scratch.read('bridge/owner') === SESSION
  letGo()
  let isHeldAtStop: boolean | undefined
  debugging.ide.onTool = (tool) => {
    if (tool === 'xdebug_control_session') isHeldAtStop = scratch.isHeld('bridge/bridge.lock')
  }
  const free = await endWalkthrough(debugging, 'end', { DW_LOCK_WAIT: '0' })
  // Assert
  expect([held.status, askedThen, isOpen]).toEqual([1, [], true])
  expect(held.output).toContain('is being changed by another dw: nothing changed')
  expect([free.status, isHeldAtStop, controls(debugging)]).toEqual([0, false, [['sess-1', 'STOP']]])
})

const has = (file: string): boolean => lstatSync(file, { throwIfNoEntry: false }) !== undefined

// Value: protects=issue 55: one page's address gives the same profile name under PhpStorm's and WebStorm's caches: an attach and an
//   end of one IDE's session touch no profile of another IDE, whose Chrome the user may debug in
//   fails_when=a Chrome on the other IDE's folder is taken for the session's (it is then sent the session's cookies and closed at
//   its end), or the end looks for the Chrome by its folder's name again
//   seam=ps lists a Chrome of IntelliJ IDEA's, then one of WebStorm's, then the session's among caches that were moved
//   no_claim=that a Chrome which runs is closed (ideBrowser.spec.ts)
test("a PhpStorm attach and its end leave a profile of the same name under WebStorm's caches alone, and the end cleans the profile recorded with the session", async () => {
  // Arrange
  const debugging = await DebugWalkthrough.start({})
  const profiles = 'JavaScriptDebugger/chrome-profiles'
  const webStorm = debugging.caches('WebStorm2026.3', profiles, '5e1f', PROFILE)
  const idea = debugging.caches('IntelliJIdea2026.3', profiles, '9a', PROFILE)
  const own = debugging.profile(PROFILE, 'team')
  debugging.openChrome({ pid: 999_998, port: 59583, profile: idea })
  debugging.openChrome({ pid: 999_999, port: 59582, profile: webStorm })
  debugging.openChrome({ pid: debugging.chrome, port: 41234, profile: own })
  debugging.lockProfile(webStorm, 999_999)
  const webStormIsWhole = (): boolean =>
    has(path.join(webStorm, 'SingletonLock')) && has(path.join(webStorm, 'DevToolsActivePort'))
  // Act
  const attached = await debugging.debug('attach', 'fe', ...debugging.page())
  const afterAttach = webStormIsWhole()
  const recorded = debugging.sessions()['fe']?.['ideBrowser']
  const ended = await debugging.debug('end', 'fe')
  // Assert
  expect([attached.status, afterAttach]).toEqual([0, true])
  expect(recorded).toMatchObject({ profile: own })
  expect([ended.status, webStormIsWhole()]).toEqual([0, true])
  expect(has(path.join(own, 'DevToolsActivePort'))).toBe(false)
})
