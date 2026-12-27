import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { build } from 'vite'
import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from 'vitest'

import { startStandInChrome } from '../../../fixtures/debug/stand-in-chrome.mjs'
import { startStandInIde, type StandIn } from '../../../fixtures/debug/stand-in-ide.mjs'
import { DebugState } from './state'
import { makeScratch, TOOLS_FILE, type Scratch } from './testing/standInFiles'

const plugin = fs.mkdtempSync(path.join(os.tmpdir(), 'dw-debug-demonstration-'))
const dw = path.join(plugin, 'scripts/dw')
let scratch: Scratch
let ide: StandIn
let state: DebugState
let bridge: string
let onTool: ((name: string) => void) | undefined
let renewing: NodeJS.Timeout | undefined

// Exercise the real dispatcher and bundles built from these sources, even when dist is being rebuilt.
beforeAll(async () => {
  fs.symlinkSync(path.resolve(import.meta.dirname, '../../../scripts'), path.join(plugin, 'scripts'))
  // scripts/dw runs dw debug out of the bundle of packages/dw
  await build({
    root: path.resolve(import.meta.dirname, '../../dw'),
    logLevel: 'silent',
    build: { outDir: path.join(plugin, 'packages/dw/dist'), emptyOutDir: true },
  })
  await build({
    configFile: false,
    logLevel: 'silent',
    build: {
      ssr: path.join(import.meta.dirname, 'cli.ts'),
      outDir: path.join(plugin, 'packages/debug/dist'),
      minify: false,
      rolldownOptions: { output: { entryFileNames: 'debug.mjs' } },
    },
  })
}, 60_000)

afterAll(() => fs.rmSync(plugin, { recursive: true, force: true }))

/** A live HUD shows one demonstration before the test starts dw or while the IDE answers. */
function demonstrate(id: string): void {
  const request = `${process.pid}/walkthrough/turn/0/act-${id}`
  fs.writeFileSync(path.join(bridge, 'demonstration'), request)
  fs.writeFileSync(path.join(bridge, 'demonstration-shown'), request)
  // dw act arranged the screen: the other commands may act
  fs.writeFileSync(path.join(bridge, 'demonstration-ready'), request)
}

beforeEach(async () => {
  scratch = makeScratch({ runConfigurations: ['X'] })
  state = new DebugState(path.join(scratch.dir, 'debug'))
  bridge = path.join(scratch.dir, 'bridge')
  fs.mkdirSync(bridge)
  fs.writeFileSync(path.join(scratch.dir, 'hud.pid'), String(process.pid))
  fs.writeFileSync(path.join(bridge, 'owner'), 'owner')
  fs.writeFileSync(path.join(bridge, 'watch.gen'), 'walkthrough')
  fs.writeFileSync(path.join(bridge, 'state.json'), '{"sessionId":"owner","turnId":"turn","busy":true}')
  onTool = undefined
  ide = await startStandInIde({
    sceneFile: scratch.sceneFile,
    requestsFile: scratch.requestsFile,
    toolsFile: TOOLS_FILE,
    onTool: (name) => onTool?.(name),
  })
  demonstrate('original')
  // As the HUD does: dw takes an acknowledgment of more than 2 s for one of a HUD that hangs, and a slow Mac needs longer
  // than that between a demonstration and the next dw
  renewing = setInterval(() => {
    const shown = path.join(bridge, 'demonstration-shown')
    if (fs.existsSync(shown)) fs.utimesSync(shown, new Date(), new Date())
  }, 250)
})

afterEach(async () => {
  clearInterval(renewing)
  await ide.close()
  scratch.remove()
})

/** Run dw debug with a scratch HUD, project, IDE and browser cache. */
function debug(...args: string[]): Promise<number | null> {
  return new Promise((resolve, reject) => {
    const child = spawn(dw, ['debug', ...args], {
      env: {
        DW_SKILL_DIR: plugin,
        PATH: process.env['PATH'],
        HOME: scratch.dir,
        DW_HOME: scratch.dir,
        // The temporary HOME has no installed Node. Resolve the check's tools from PATH.
        DW_TOOLS: path.join(plugin, 'scripts/test-tools'),
        CLAUDE_PID: String(process.pid),
        CLAUDE_CODE_SESSION_ID: 'owner',
        DW_DEBUG_MCP_URL: ide.url,
        DW_DEBUG_JETBRAINS_CACHES: path.join(scratch.dir, 'caches'),
      },
    })
    child.on('error', reject)
    child.on('close', resolve)
  })
}

// Value: protects=Stop between an IDE read and the launch of the Debug browser (#93)
//   fails_when=the IDE starts Chrome, dw loses the exit code or leaves its configuration and breakpoints
//   seam=the stand-in IDE presses Stop as it writes the run configuration
test('Stop while the IDE prepares the Debug browser prevents launch and removes the pending session', async () => {
  // Arrange
  fs.writeFileSync(path.join(scratch.dir, 'app.js'), 'once()\n')
  onTool = (tool) => {
    if (tool === 'create_new_file') fs.writeFileSync(path.join(bridge, 'stop'), 'on')
  }
  // A missed Stop must fail fast without looking for a real browser.
  scratch.arrange({ start: { state: 'failed_to_start' } })
  // Act
  const status = await debug(
    'attach',
    'fe',
    '--ide',
    'phpstorm',
    '--project',
    scratch.dir,
    '--config',
    '@chrome',
    '--url',
    'http://localhost:3000',
    '--break',
    'app.js:1',
  )
  // Assert
  expect(scratch.requests().map((request) => request['tool'])).toContain('create_new_file')
  expect(scratch.requests().map((request) => request['tool'])).not.toContain('xdebug_start_debugger_session')
  expect(status).toBe(130)
  expect(state.records()).toEqual({})
  expect(scratch.scene()['breakpoints']).toEqual([])
  expect(fs.existsSync(path.join(scratch.dir, '.idea/runConfigurations/dw_debug_page.xml'))).toBe(false)
})

/** Prepare an attached Debug browser so the IDE and Chrome can answer cleanup requests independently. */
function arrangeBrowserSession(): void {
  scratch.arrange({
    sessions: { first: { state: 'running', config: 'X' } },
    breakpoints: [{ id: 'bp', file: 'app.js', line: 1, owner: 'agent' }],
  })
  state.updateSession('fe', () => ({
    ide: 'phpstorm',
    backend: 'jetbrains',
    project: scratch.dir,
    endpoint: ide.url,
    sessionId: 'first',
    config: 'X',
    wroteConfig: null,
    wroteConfigDigest: null,
    ideBrowserProfile: 'JavascriptDebugType_dw_debug__http___localhost_3000',
    ideBrowser: null,
    pageUrl: 'http://localhost:3000',
    holdLimit: null,
    pause: null,
    breakpoints: [{ id: 'bp', file: 'app.js', line: 1 }],
  }))
}

// Value: protects=a browser session ends in the demonstration it began in even when another starts in the same turn (#93)
//   fails_when=dw takes a later demonstration of the same turn to end a browser session, or forgets it on interruption
//   no_claim=the IDE closing Chrome in response to STOP
test('a replacement demonstration during breakpoint removal leaves the Debug browser session available for retry', async () => {
  // Arrange
  arrangeBrowserSession()
  onTool = (tool) => {
    if (tool === 'xdebug_remove_breakpoints') demonstrate('next')
  }
  // Act
  const status = await debug('end', 'fe', '--forget')
  // Assert
  expect(scratch.requests().map((request) => request['tool'])).toContain('xdebug_remove_breakpoints')
  expect(scratch.requests().map((request) => request['tool'])).not.toContain('xdebug_control_session')
  expect(status).toBe(75)
  expect(state.storedSession('fe').sessionId).toBe('first')
  onTool = undefined
  expect(await debug('end', 'fe')).toBe(0)
  expect(state.records()).toEqual({})
})

// Value: protects=Stop after the IDE accepts STOP, before dw closes a leftover Debug browser (#93)
//   fails_when=dw sends Browser.close, loses the profile under --forget or repeats STOP on retry
//   seam=a child process owns the scratch profile and the stand-in Chrome answers its debugging port
test('Stop after the IDE ends a session keeps only the leftover Debug browser for retry', async () => {
  // Arrange
  arrangeBrowserSession()
  const profile = path.join(
    scratch.dir,
    'caches/PhpStorm2026.3/JavaScriptDebugger/chrome-profiles/1/JavascriptDebugType_dw_debug__http___localhost_3000',
  )
  fs.mkdirSync(profile, { recursive: true })
  const chrome = await startStandInChrome({
    sceneFile: scratch.sceneFile,
    requestsFile: scratch.requestsFile,
  })
  const owner = spawn(process.execPath, [
    '-e',
    // The signal 0 throws once the process of the tests is gone: nobody else would end it then
    `setInterval(() => process.kill(${process.pid}, 0), 1000)`,
    '--',
    `--user-data-dir=${profile}`,
  ])
  try {
    fs.symlinkSync(`host-${owner.pid}`, path.join(profile, 'SingletonLock'))
    fs.writeFileSync(path.join(profile, 'DevToolsActivePort'), String(chrome.port))
    onTool = (tool) => {
      if (tool === 'xdebug_control_session') fs.writeFileSync(path.join(bridge, 'stop'), 'on')
    }
    // Act
    const status = await debug('end', 'fe', '--forget')

    // Assert
    expect(status).toBe(130)
    expect(scratch.requests().map((request) => request['method'])).not.toContain('Browser.close')
    expect(state.storedSession('fe')).toMatchObject({
      sessionId: null,
      breakpoints: [],
      ideBrowserProfile: 'JavascriptDebugType_dw_debug__http___localhost_3000',
    })
    expect(owner.exitCode).toBeNull()
    expect(owner.signalCode).toBeNull()
  } finally {
    owner.kill()
    await chrome.close()
  }

  // The next demonstration cleans the stale profile without asking the IDE to stop again.
  fs.rmSync(path.join(bridge, 'stop'))
  demonstrate('next')
  expect(await debug('end', 'fe')).toBe(0)
  expect(scratch.requests().filter((request) => request['tool'] === 'xdebug_control_session')).toHaveLength(1)
  expect(state.records()).toEqual({})
}, 15_000)

// Value: protects=the same demonstration can still open an IDE session (#93)
//   fails_when=the recheck denies all requests
test('the original demonstration still starts an IDE session after the IDE lists its sessions', async () => {
  // Act
  const status = await debug('attach', 'be', '--ide', 'phpstorm', '--project', scratch.dir, '--config', 'X')
  // Assert
  expect(status).toBe(0)
  expect(state.storedSession('be').sessionId).toBe('sess-1')
  // Ending a session without a Debug browser must still release the program without a demonstration.
  fs.rmSync(path.join(bridge, 'demonstration'))
  expect(await debug('end', 'be')).toBe(0)
  expect(state.records()).toEqual({})
})
