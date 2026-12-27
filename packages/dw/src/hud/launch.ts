import { spawn } from 'node:child_process'
import { closeSync, copyFileSync, mkdirSync, openSync, utimesSync } from 'node:fs'
import path from 'node:path'

import { match } from 'ts-pattern'

import type { Dw } from '../dw.ts'
import {
  firstLine,
  isFile,
  isFolder,
  readBody,
  readWord,
  remove,
  replaceFile,
  sameBytes,
  touch,
  works,
} from '../os/files.ts'
import { holdLock } from '../os/lock.ts'
import { isAlive, waitGone } from '../os/process.ts'
import { pluginVersion } from '../pluginVersion.ts'
import { hudAlive } from '../session/state.ts'
import { timingMark } from '../session/timing.ts'
import { forgetHudApp, hudAppProgram } from './app.ts'
import { prepareAssets } from './assets.ts'
import { buildHud, hudProgram, isBuiltFrom, runningHudDigest } from './program.ts'

/** How a launch ended. */
export type Launch =
  /** The HUD is up: this launch's, or one another command had started meanwhile */
  | { kind: 'up' }
  /** The HUD ended at its start */
  | { kind: 'ended' }
  /** It gave no sign of life within 10 s and was ended */
  | { kind: 'silent'; pid: number }
  /** Its program could not be built, or another launch held the lock for 2 minutes */
  | { kind: 'notBuilt' }

/** How long a new HUD has for its first heartbeat. */
const HEARTBEAT_MS = 10_000

/**
 * Starts the HUD again when a walkthrough runs and its HUD is gone. False when its program could not be built: going on
 * would build it again at every command.
 *
 * A HUD that the user quit from its settings stays closed until dw go. Called by every command that shows something.
 */
export async function ensureHud(dw: Dw): Promise<boolean> {
  if (!isFile(path.join(dw.paths.bridge, 'owner'))) return true
  await syncMirrorPage(dw)
  if (hudAlive(dw)) return true
  if (isFile(path.join(dw.paths.home, 'hud-closed-by-user'))) {
    dw.err("dw: note: the user quit the HUD from its settings; it stays closed until 'dw go'\n")
    return true
  }
  return match(await launchHud(dw, 'join'))
    .with({ kind: 'up' }, () => {
      dw.err('dw: the HUD was not running: relaunched it\n')
      return true
    })
    .with({ kind: 'ended' }, { kind: 'silent' }, () => true)
    .with({ kind: 'notBuilt' }, () => false)
    .exhaustive()
}

/**
 * Copies the Mirror's page when this version's differs from the one the HUD loads; the running HUD then loads it anew.
 *
 * Only for a HUD of this version's sources: a page and a HUD are made for each other (issue 98), and hud.sources says
 * which HUD runs (issue 192). The look and the copy are made under build.lock, which a launch holds until its new HUD's
 * first heartbeat (issue 209); held, the next command looks again.
 */
async function syncMirrorPage(dw: Dw): Promise<void> {
  const built = path.join(dw.paths.plugin, 'packages/mirror/dist/index.html')
  const shown = path.join(dw.paths.home, 'mirror/index.html')
  if (!isFile(built) || !isFolder(path.dirname(shown)) || sameBytes(built, shown)) return
  const lock = await holdLock(dw, path.join(dw.paths.home, 'build.lock'), { wait: 0, quiet: true })
  if (!lock) return
  try {
    if (hudAlive(dw)) {
      const digest = runningHudDigest(dw)
      if (digest === '' || digest !== hudProgram(dw)?.digest) return
    }
    works(() => copyFileSync(built, shown))
  } finally {
    lock.release()
  }
}

/**
 * Starts the HUD, built first when this version's program is not there, and waits for its first heartbeat.
 *
 * It holds build.lock from its look at the program to that heartbeat: no other version launches a HUD, copies a page or
 * takes a program away in between (issue 209), so the page a HUD starts with is the one made for it.
 *
 * @param why - `join` for a command that found no HUD: one that came up meanwhile is taken as it is. `own` for a start,
 *   which has just quit the HUD before it: a HUD that came up meanwhile has another session's chat window, and goes.
 */
export async function launchHud(dw: Dw, why: 'join' | 'own'): Promise<Launch> {
  const { home, plugin } = dw.paths
  const state = (name: string): string => path.join(home, name)
  mkdirSync(state('bin'), { recursive: true })
  const lock = await holdLock(dw, state('build.lock'), { wait: 120 })
  if (!lock) return { kind: 'notBuilt' }
  try {
    if (hudAlive(dw)) {
      if (why === 'join') return { kind: 'up' }
      await quitHud(dw)
    }
    await prepareAssets(dw)
    const known = hudProgram(dw)
    const program = known && isBuiltFrom(known.file, known.digest) ? known : await buildHud(dw)
    if (!program) return { kind: 'notBuilt' }
    // In use today, for `tidyHudPrograms`
    works(() => utimesSync(path.dirname(program.file), new Date(), new Date()))
    // '' when a source changed while it was built: no newer page reaches a HUD whose sources no digest names
    const digest = firstLine(`${program.file}.sources`)
    works(() =>
      copyFileSync(path.join(plugin, 'packages/mirror/dist/index.html'), state('mirror/index.html')),
    )
    // The sign of life and the request of an earlier HUD
    works(() => remove(state('hud.alive'), state('place.json')))
    const inApp = await hudAppProgram(dw, program.file)
    let start = await startAndWait(dw, inApp, program.digest)
    if (inApp !== program.file && start.kind !== 'up') {
      // The app can be what is wrong, as after damage on the disk: the next launch makes it anew
      forgetHudApp(program.file)
      // A HUD that ended by itself with 0 found another one on its state folder
      if (start.kind === 'ended' && start.hasFailed) {
        start = await startAndWait(dw, program.file, program.digest)
        // Said only when the app was to blame
        if (start.kind === 'up') {
          dw.err(
            'dw: the HUD did not start in StatusHUD.app: it runs without its icon and buttons on notifications\n',
          )
        }
      }
    }
    if (start.kind !== 'up') return start
    nameHudSources(dw, start.pid, digest)
    timingMark(dw, 'dw.hud')
    return { kind: 'up' }
  } finally {
    lock.release()
  }
}

/** Starts a program of the HUD and waits for its first heartbeat, or for its end. */
async function startAndWait(
  dw: Dw,
  program: string,
  digest: string,
): Promise<
  { kind: 'up'; pid: number } | { kind: 'ended'; hasFailed: boolean } | { kind: 'silent'; pid: number }
> {
  let hud: ReturnType<typeof spawn>
  try {
    hud = startHud(dw, program, digest)
  } catch (error) {
    // A damaged program, or a hud.log that cannot be opened
    dw.err(`dw: the HUD could not be started: ${String(error)}\n`)
    return { kind: 'ended', hasFailed: true }
  }
  if (await hasHeartbeat(dw, hud)) return { kind: 'up', pid: hud.pid! }
  if (hud.pid === undefined || hud.exitCode !== null || hud.signalCode !== null) {
    return { kind: 'ended', hasFailed: hud.exitCode !== 0 }
  }
  // AppKit can hang before it writes hud.pid and open the HUD long after dw end. TERM can go unheard
  hud.kill('SIGKILL')
  return { kind: 'silent', pid: hud.pid }
}

/** Starts the program apart from this call: a process group of its own, which an end of a prepared step never reaches. */
function startHud(dw: Dw, program: string, digest: string): ReturnType<typeof spawn> {
  const { home, plugin } = dw.paths
  const log = openSync(path.join(home, 'hud.log'), 'w')
  const hud = spawn(program, [home], {
    detached: true,
    stdio: ['ignore', log, log],
    env: {
      ...(dw.env as NodeJS.ProcessEnv),
      AGENT_DESKTOP_BIN: dw.tools.AGENT_DESKTOP_BIN,
      DW_CLAUDE_WINDOW: readBody(path.join(home, 'chat_window')),
      // For its About window. Not in hud/Info.plist: every raise of the version would build the HUD again
      DW_HUD_VERSION: `${pluginVersion(plugin)} ${digest.slice(0, 12)}`,
      DW_OWNER_PID: readBody(path.join(home, 'owner.pid')),
    },
  })
  closeSync(log)
  // One that cannot be started has no pid: the wait for its heartbeat ends at once
  hud.on('error', () => {})
  hud.unref()
  return hud
}

/** Waits for the first heartbeat of this very HUD, written after hud.pid and layout.json. A HUD that ended is not waited for. */
async function hasHeartbeat(dw: Dw, hud: ReturnType<typeof spawn>): Promise<boolean> {
  const { home } = dw.paths
  const pid = String(hud.pid ?? '')
  const isUp = (): boolean => {
    const [, beatOf = ''] = /^.* (\S*)$/.exec(firstLine(path.join(home, 'hud.alive'))) ?? []
    return pid !== '' && beatOf === pid && readWord(path.join(home, 'hud.pid')) === pid && isAlive(pid)
  }
  const end = dw.now() + HEARTBEAT_MS
  while (true) {
    if (isUp()) return true
    if (hud.pid === undefined || hud.exitCode !== null || hud.signalCode !== null || dw.now() >= end)
      return false
    await dw.sleep(50)
  }
}

/**
 * Names the HUD that runs and the digest of its program in hud.sources, or takes the file away when there is no digest.
 *
 * Written once its first heartbeat is there: a second HUD that the first one turns away never writes over the line.
 */
function nameHudSources(dw: Dw, pid: number, digest: string): void {
  const file = path.join(dw.paths.home, 'hud.sources')
  if (digest !== '' && works(() => replaceFile(file, `${pid} ${digest}\n`))) return
  works(() => remove(file))
}

/**
 * Asks the HUD that runs to quit, and ends its process when it has not within the limit.
 *
 * Gone means that the process has ended: a HUD that quits takes hud.pid away first. So its pid is read before it is
 * asked. Called by a launch of a start's own, by dw start for the HUD of an earlier walkthrough, and by dw end.
 *
 * @param limitMs - How long the HUD has.
 */
export async function quitHud(dw: Dw, limitMs = 1500): Promise<void> {
  const { home } = dw.paths
  const quit = path.join(home, 'quit')
  const pid = readWord(path.join(home, 'hud.pid'))
  works(() => touch(quit))
  const gone = pid === '' || !isAlive(pid) || (await waitGone(dw, limitMs, Number(pid)))
  if (!gone) works(() => process.kill(Number(pid)))
  works(() => remove(quit))
}
