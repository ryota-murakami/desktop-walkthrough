import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import path from 'node:path'

import { firstLine, isProgram } from '../../../dw/src/os/files.ts'
import { isAlive } from '../../../dw/src/os/process.ts'
import { ROOT } from '../lib/root.ts'
import { onSignal } from '../lib/signals.ts'
import { becomeProgram } from './become.ts'
import { Ended } from './ending.ts'
import { buildHudProgram, type ProgramName } from './library.ts'
import { guiLockHolder, takeGuiLock, type GuiLock } from './lock.ts'
import { print, writeAll } from './print.ts'

/** The state folder of the walkthrough that may run on this Mac. No check writes there. */
export function liveState(): string {
  return (
    process.env['DW_HOME'] || path.join(process.env['HOME'] || homedir(), '.local/state/desktop-walkthrough')
  )
}

/** The live process that a state folder's hud.pid names, or undefined: no file, no number, or a HUD that is gone. */
export function liveHud(state: string): string | undefined {
  const pid = firstLine(path.join(state, 'hud.pid'))
  return /^[0-9]+$/.test(pid) && isAlive(pid) ? pid : undefined
}

/** The first process named StatusHUD, or undefined: the HUD of a walkthrough, of a bench, or one a killed check left. */
export function anyStatusHud(): string | undefined {
  const { stdout } = spawnSync('pgrep', ['-x', 'StatusHUD'], { encoding: 'utf8' })
  return stdout?.split('\n', 1)[0] || undefined
}

/** Whether this user is the one logged in at the screen: WebKit lays out no page for a process of anybody else. */
export function atTheScreen(): boolean {
  return statSync('/dev/console').uid === process.getuid?.()
}

/** The first program of that name in the folders of `PATH`, or undefined. */
export function onPath(name: string): string | undefined {
  return (process.env['PATH'] ?? '')
    .split(':')
    .map((folder) => path.join(folder || '.', name))
    .find(isProgram)
}

/**
 * One run of a GUI check: its time, its last two lines when it could not look or a setup step failed, and the steps that
 * every one of them goes through (S and N; docs/development/acting-ui.md, "Checks for the acting UI").
 */
export class GuiCheck {
  readonly name: string
  /** When the run began, in seconds: the check's last line counts from here, the build included. */
  started = now()

  constructor(name: string) {
    this.name = name
  }

  /** The last two lines of a run that could not look, and its exit status. */
  notChecked(why: string): never {
    print(`${this.name}: 0 passed in ${this.#seconds()}`)
    print(`${this.name}: not checked: ${why}`)
    throw new Ended(3)
  }

  /** The last two lines of a run that a guard or a setup step ended, and its exit status. */
  setupFailed(step: string): never {
    print(`  ✗ ${step}`)
    return this.failed()
  }

  /** The counts line of a run whose failure is said, and its exit status. */
  failed(): never {
    print(`${this.name}: 1 of 1 failed in ${this.#seconds()}`)
    throw new Ended(1)
  }

  #seconds(): string {
    return `${now() - this.started}.0 s`
  }

  /** S0: refuses while a walkthrough's own HUD runs, before anything is built or shown. */
  refuseLiveHud(before: string): void {
    const state = liveState()
    const pid = liveHud(state)
    if (pid !== undefined) {
      this.setupFailed(
        `S0 live-hud: a walkthrough HUD is running on ${state} (process ${pid}), expected no live HUD before ${before}`,
      )
    }
  }

  /** N2: an explainer page and the Mirror's are drawn only where WebKit lays out: for the user at the screen. */
  needTheScreen(): void {
    if (atTheScreen()) return
    this.notChecked(
      'N2, WebKit lays out no page for this process (it does only for the user logged in at the screen): run it in a logged-in macOS session. Nothing was checked',
    )
  }

  /**
   * N5: one GUI check at a time on this desktop (issue 205): waits for another to end before anything is built. The
   * check's time counts from the lock.
   */
  async lock(): Promise<GuiLock> {
    const lock = await takeGuiLock(this.name)
    if (!lock) this.notChecked(`N5, another GUI check runs on this desktop: ${await guiLockHolder()}`)
    this.started = now()
    return lock
  }

  /**
   * S0: without a `DW_HOME`, as in a run by hand, refuses while any StatusHUD process runs.
   *
   * Only after the lock: the HUD of a GUI check that holds the lock (dw-bench's) is one, and the lock waited for it.
   */
  refuseAnyHud(before: string): void {
    const pid = process.env['DW_HOME'] ? undefined : anyStatusHud()
    if (pid !== undefined) {
      this.setupFailed(
        `S0 live-hud: a StatusHUD process is running (process ${pid}), expected no live HUD before ${before}`,
      )
    }
  }

  /** S1: the compiler. */
  needSwiftc(): void {
    if (onPath('swiftc') !== undefined) return
    this.setupFailed(
      'S1 swiftc: not found, expected the Swift compiler; install the Xcode Command Line Tools: xcode-select --install',
    )
  }

  /** The scratch state folder: the HUD under test never sees the real one. */
  scratchFolder(): string {
    try {
      // The name mktemp gives: a job of CI looks for the logs there
      const scratch = mkdtempSync(path.join(tmpdir(), 'tmp.'))
      onSignal(() => rmSync(scratch, { recursive: true, force: true }))
      return scratch
    } catch {
      return this.setupFailed('S2 build: no scratch folder could be made, expected mktemp -d to give one')
    }
  }

  /**
   * S2: the HUD with dw's own flags, as a library, and the check's program against it (`buildHudProgram`). A build that
   * fails prints the compiler's errors, takes the scratch folder away and ends the run.
   *
   * @param programs - What to build, and where each goes.
   * @param what - What should have compiled, for the line that says it did not.
   */
  async build(
    scratch: string,
    programs: readonly { name: ProgramName; program: string }[],
    what = 'the HUD and the check',
  ): Promise<void> {
    let said = ''
    for (const one of programs) {
      if (await buildHudProgram({ ...one, say: (text) => (said += text) })) continue
      print(`  ✗ S2 build: swiftc failed, expected ${what} to compile; the compiler's errors follow`)
      writeAll(1, said)
      rmSync(scratch, { recursive: true, force: true })
      this.failed()
    }
  }

  /**
   * Becomes the check's program on its scratch folder.
   *
   * The folder is always the first argument: without one the HUD would fall back to the real state folder. A marker for
   * this run alone lies in it: the program refuses any folder that does not hold it, and uses it up. The owner and the
   * chat window of a live walkthrough are not handed on. It runs in the repository, wherever the check was called from: it
   * reads files of the tree by relative paths.
   *
   * @param run - The name of the variable that tells the program this run's marker.
   */
  become(
    lock: GuiLock,
    scratch: string,
    options: { run: string; flags: readonly string[]; log: string; env?: Record<string, string> },
  ): never {
    const marker = `${this.started}-${process.pid}-${Math.floor(Math.random() * 32768)}`
    writeFileSync(path.join(scratch, `.${this.name}`), `${marker}\n`)
    const { DW_CLAUDE_WINDOW: _window, DW_OWNER_PID: _owner, ...env } = process.env
    process.chdir(ROOT)
    becomeProgram(lock, path.join(scratch, this.name), [scratch, ...options.flags], {
      env: { ...env, HUD_CHECK_STARTED: String(this.started), [options.run]: marker, ...options.env },
      errors: path.join(scratch, options.log),
    })
  }
}

const now = (): number => Math.floor(Date.now() / 1000)
