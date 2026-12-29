import { writeFileSync } from 'node:fs'
import path from 'node:path'

import { codeGeneration } from '../codeLinks/index.ts'
import type { Dw } from '../dw.ts'
import { readWord, works } from '../os/files.ts'
import { fieldsOf, readObject } from '../os/json.ts'
import { rulesLine } from '../rules/list.ts'
import { bridgeAnswers, bridgeWasLoaded } from '../session/bridge.ts'
import { effortSetting } from '../session/effort.ts'
import { waitForBridge } from '../session/notices.ts'
import { hudAlive } from '../session/state.ts'
import { keepToldSurfaces, surfacesText } from '../session/surfaces.ts'
import { lateSessionLine } from '../windows/desktopSession.ts'
import { focusedBrief } from '../windows/focus.ts'
import { leaveBehind } from './behind.ts'
import type { Started } from './start.ts'

/** How often dw start looks whether the Bridge answers, 0.1 s apart: the next tick of a Bridge that is there comes within them. */
const BRIDGE_LOOKS = 30

/**
 * What dw go says of the walkthrough it started, and the work it leaves behind (`workBehind`).
 *
 * Called under bridge.lock, which the checks behind it take before they write.
 */
export async function reportGo(dw: Dw, started: Started): Promise<void> {
  const { home } = dw.paths
  const { generation, record, restored, session } = started
  dw.out(`hud:      running (pid ${readWord(path.join(home, 'hud.pid'))})\n`)
  dw.out(`record:   ${record}\n`)
  if (!restored) dw.out('new:      no pages restored\n')
  dw.out(ownerLine(started))
  // The next command says it when the user presses a switch after this (`sayChangedSurfaces`)
  const surfaces = surfacesText(dw)
  dw.out(`surfaces: ${surfaces}\n`)
  keepToldSurfaces(dw, generation, surfaces)
  if (session.kind === 'late') dw.out(`${lateSessionLine(dw, session)}\n`)
  else if (session.id === '') dw.out('session:  agent-desktop did not start. Fix: run dw doctor.\n')
  dw.out(`${await rulesOfGo(dw, generation)}\n`)
  // The next command of this session says so when no report came 30 s after this (`goNotice`)
  const began = Math.floor(dw.now() / 1000)
  works(() => writeFileSync(path.join(home, 'go-checks'), `${generation} ${began} ${dw.session}\n`))
  const { pages, build } = restored ?? { pages: [], build: '' }
  leaveBehind(dw, { generation, pages, build, codeGeneration: codeGeneration(dw) })
}

/**
 * The line that says who hands the rules to the agent.
 *
 * A line of mod.log outlives its session's hooks: dw go goes by it without a wait, and the next command of the session
 * looks whether a Bridge answered (`goNotice`). The file keeps the last 50 loads of all sessions, so a long session's
 * Bridge may have no line there: it then gets 2 s, as it writes state.json at its next tick (issue 174).
 */
async function rulesOfGo(dw: Dw, generation: string): Promise<string> {
  if (bridgeAnswers(dw)) return rulesLine(dw, true, dw.session)
  if (bridgeWasLoaded(dw)) {
    works(() => writeFileSync(path.join(dw.paths.home, 'go-rules'), `${generation} ${dw.session}\n`))
    return 'rules:    bridge loaded: wait for the rules before acting, unless this conversation has them already'
  }
  const isConnected = dw.session !== '' && (await waitForBridge(dw, dw.session)) !== undefined
  return rulesLine(dw, isConnected, dw.session)
}

/** What dw start and dw resume say of the walkthrough. It waits up to 3 s for the Bridge. */
export async function reportStart(dw: Dw, started: Started): Promise<void> {
  const { bridge, home } = dw.paths
  const { record, session } = started
  for (let look = 0; look < BRIDGE_LOOKS && dw.session !== '' && !bridgeAnswers(dw); look++)
    await dw.sleep(100)
  const isConnected = bridgeAnswers(dw)
  dw.out(`state:    ${home}\n`)
  dw.out(`record:   ${record} (dw record <name> renames it)\n`)
  dw.out(`hud:      ${hudWords(dw, started)}\n`)
  if (session.kind === 'late') dw.out(`${lateSessionLine(dw, session)}\n`)
  else dw.out(`session:  ${session.id || 'none (agent-desktop session start failed)'}\n`)
  // Sessions of an earlier walkthrough would answer this one's dw debug wait
  const debug = Object.keys(fieldsOf(readObject(path.join(home, 'debug/sessions.json')))).toSorted()
  if (debug.length > 0) {
    dw.out(
      `debug:    ${debug.join(', ')} still attached from an earlier walkthrough: dw debug end ends them\n`,
    )
  }
  dw.out(ownerLine(started))
  if (isConnected) dw.out('bridge:   connected (mirror, message box and ⏹ are live)\n')
  else if (bridgeWasLoaded(dw)) {
    dw.out(
      `bridge:   loaded in this session but not answering yet: check ${bridge}/state.json in a few seconds\n`,
    )
  } else {
    dw.out(
      'bridge:   not loaded in this session: ask the user to run /reload-plugins (or restart the session). The status bar and its settings work without it; the mirror, the message box and stopping mid-command do not\n',
    )
  }
  dw.out(`${rulesLine(dw, isConnected, dw.session)}\n`)
  // Only a Bridge can change the effort
  if (isConnected) {
    dw.out(`effort:   ${effortSetting(dw)} during this walkthrough (dw effort low|medium|high|session)\n`)
  }
  await reportInputMethod(dw)
  dw.out(`focused:  ${await focusedBrief(dw)}\n`)
}

function hudWords(dw: Dw, { launch }: Started): string {
  const { home } = dw.paths
  const log = path.join(home, 'hud.log')
  if (launch.kind === 'up' && hudAlive(dw)) return `running (pid ${readWord(path.join(home, 'hud.pid'))})`
  if (launch.kind === 'silent')
    return `NOT started (pid ${launch.pid} wrote no heartbeat within 10 s): see ${log}`
  return `NOT running: see ${log}`
}

const ownerLine = ({ owner, chat }: Started): string =>
  `owner:    ${owner || 'unknown'} ${chat === '' ? '' : `chat window w-${chat} (never send input there)`}\n`

/** Says that an input method is on: keys that are sent one by one would go through it. */
export async function reportInputMethod(dw: Dw): Promise<void> {
  const args = ['read', 'com.apple.HIToolbox', 'AppleSelectedInputSources']
  const { stdout } = await dw.run('defaults', args, { stderr: 'ignore' })
  if (!stdout.includes('inputmethod')) return
  dw.out(
    'ime:      an input method is active: enter text by ref (type / set-value) or clipboard, never key by key\n',
  )
}
