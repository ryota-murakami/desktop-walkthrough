import { spawnSync } from 'node:child_process'
import { constants, fstatSync, mkdtempSync, openSync, readSync, rmSync, writeFileSync } from 'node:fs'
import { constants as system, tmpdir } from 'node:os'
import path from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'

import { errorCode } from '../../../dw/src/os/files.ts'
import { isAlive } from '../../../dw/src/os/process.ts'
import { liveHud, liveState } from '../gui/check.ts'
import { complain } from '../gui/print.ts'
import { ROOT } from '../lib/root.ts'
import { pathIn, readNumber, writeWhole, type Call } from './call.ts'
import { DOMAIN, launchctl } from './launchd.ts'

/** The signals that end a run early. Its status is then 128 and the signal's number. */
export const ENDING_SIGNALS = ['SIGHUP', 'SIGINT', 'SIGTERM'] as const
export type EndingSignal = (typeof ENDING_SIGNALS)[number]

/** The variables that the command gets of this shell's environment. */
const HANDED_ON = /^(?:HOME|PATH|LANG|TMPDIR|HUD_LIBRARY|DW_.*)$/s

/** How long an output whose reader stands still is waited for once the run is to end. */
const DEAF_AFTER_MS = 2000

/** A pipe the command writes into, and the stream of this process that its bytes go to. */
interface Output {
  pipe: number
  to: NodeJS.WriteStream
}

/**
 * One command in the screen session, seen from the shell that asked for it: the job in launchd, the pipes of its
 * outputs, and why the run ends before the command does.
 */
export class AquaRun {
  readonly #folder = mkdtempSync(path.join(tmpdir(), 'in-aqua.'))
  readonly #service = `${DOMAIN}/desktop-walkthrough.in-aqua.${process.pid}.${Math.floor(Date.now() / 1000)}`
  readonly #began = Date.now()
  readonly #outputs: Output[] = []
  /** The job is in launchd's list, or may be. */
  #loaded = false
  #signalled: EndingSignal | undefined
  /** What this run ends with before the command came to its end, since when, and what there is to say of it at the end */
  #ending: { status: number; since: number; remark: string | undefined } | undefined
  /** Nobody takes the output any more: the rest of it is read and dropped, so that the command can end. */
  #deaf = false
  #looked = 0

  /**
   * Runs the command in the screen session and gives its status, or the one this run ends with. Whichever way it ends,
   * the job and its folder go.
   *
   * @param ignored - The signals that the caller of this program has it ignore, as nohup does.
   */
  async run(command: string[], ignored: ReadonlySet<string>): Promise<number> {
    for (const signal of ENDING_SIGNALS) {
      // A second Ctrl-C changes nothing, and leaves the clean-up alone
      process.on(signal, () => {
        if (!ignored.has(signal)) this.#signalled ??= signal
      })
    }
    // Its reader may go away at any moment: the write says so (`#handOn`)
    for (const stream of [process.stdout, process.stderr]) stream.on('error', () => {})
    try {
      this.#makePipes()
      this.#writeCall(command)
      this.#loaded = true
      if (!this.#signalled && !launchctl('bootstrap', DOMAIN, path.join(this.#folder, 'job.plist'))) {
        complain(`in-aqua: launchd did not take the job (launchctl bootstrap ${DOMAIN})`)
        return 2
      }
      return await this.#follow()
    } finally {
      await this.#cleanUp()
    }
  }

  /** One pipe for both outputs when the caller sends both to one place (2>&1): their lines keep their order. */
  #makePipes(): void {
    const [out, err] = [1, 2].map((stream) => {
      const { dev, ino } = fstatSync(stream)
      return `${dev}:${ino}`
    })
    const wanted = [['out', process.stdout] as const, ['err', process.stderr] as const]
    for (const [name, to] of out === err ? wanted.slice(0, 1) : wanted) {
      const file = pathIn(this.#folder, name)
      spawnSync('/usr/bin/mkfifo', ['-m', '600', file])
      this.#outputs.push({ pipe: openSync(file, constants.O_RDWR | constants.O_NONBLOCK), to })
    }
  }

  #writeCall(command: string[]): void {
    const env = Object.fromEntries(
      Object.entries(process.env).flatMap(([name, value]) =>
        HANDED_ON.test(name) && value !== undefined ? [[name, value]] : [],
      ),
    )
    const call: Call = { cwd: process.cwd(), caller: process.pid, service: this.#service, env, command }
    writeWhole(pathIn(this.#folder, 'call'), JSON.stringify(call))
    const job = [process.execPath, path.join(ROOT, 'packages/checks/src/in-aqua.ts'), '--job', this.#folder]
    writeFileSync(path.join(this.#folder, 'job.plist'), propertyList(path.basename(this.#service), job))
  }

  /** Hands on what the command prints until it is over or this run is to end. Gives the status of the run. */
  async #follow(): Promise<number> {
    let status: number | undefined
    let job: number | undefined
    while (true) {
      // What the command wrote before its status, or before the job went, is in the pipes by the time that is seen: they
      // are emptied once more
      const over = this.#ending ? !this.#loaded : status !== undefined
      const moved = await this.#pump()
      if (over) {
        if (moved) continue
        break
      }
      const second = this.#lookAround()
      if (this.#ending) {
        // `#cleanUp` asks launchd again when this takes too long
        if (!moved) this.#loaded = this.#jobIsThere()
        if (Date.now() - this.#ending.since > 12_000) break
      } else {
        status = readNumber(pathIn(this.#folder, 'status'))
        if (status === undefined && second) {
          job ??= readNumber(pathIn(this.#folder, 'pid'))
          if (job !== undefined && !isAlive(job)) {
            status = readNumber(pathIn(this.#folder, 'status'))
            if (status === undefined) {
              complain('in-aqua: the job ended without a status')
              status = 1
            }
          } else if (job === undefined && Date.now() - this.#began > 30_000) {
            complain('in-aqua: launchd did not start the job within 30 s')
            return 2
          }
        }
      }
      if (!moved) await sleep(10)
    }
    const { remark } = this.#ending ?? {}
    if (this.#ending && remark !== undefined) {
      // Only now, as standard error may be the pipe whose reader stands still
      this.#deaf = false
      this.#ending.since = Date.now()
      await this.#handOn(process.stderr, Buffer.from(remark))
    }
    return this.#ending?.status ?? status ?? 1
  }

  /** Hands on what the pipes hold. True when there was something. */
  async #pump(): Promise<boolean> {
    let moved = false
    for (const { pipe, to } of this.#outputs) {
      const bytes = readNow(pipe)
      if (!bytes) continue
      moved = true
      await this.#handOn(to, bytes)
    }
    return moved
  }

  /** Writes bytes to a stream whose reader may stand still: no write holds up a signal or a walkthrough's start. */
  async #handOn(to: NodeJS.WriteStream, bytes: Buffer): Promise<void> {
    if (this.#deaf) return
    const written = once(to, bytes)
    while (!written.over) {
      await sleep(this.#ending ? 50 : 1)
      if (written.over) break
      this.#lookAround()
      if (this.#ending && Date.now() - this.#ending.since > DEAF_AFTER_MS) {
        this.#deaf = true
        return
      }
    }
    if (!written.error) return
    this.#deaf = true
    // As SIGPIPE would end the command
    if (errorCode(written.error) === 'EPIPE') this.#endEarly(128 + system.signals.SIGPIPE)
    else this.#endEarly(1, `in-aqua: the output cannot be written: ${written.error.message}\n`)
  }

  #endEarly(status: number, remark?: string): void {
    if (this.#ending) return
    this.#ending = { status, since: Date.now(), remark }
    launchctl('bootout', this.#service)
  }

  /** Asked before every wait: a signal, and once a second a walkthrough. True once a second. */
  #lookAround(): boolean {
    if (this.#signalled) this.#endEarly(128 + system.signals[this.#signalled])
    const second = Math.floor(Date.now() / 1000)
    if (second === this.#looked) return false
    this.#looked = second
    if (!this.#ending && walkthroughRuns()) {
      this.#endEarly(7, 'in-aqua: a walkthrough began: the command was ended\n')
    }
    return true
  }

  #jobIsThere(): boolean {
    return launchctl('print', this.#service)
  }

  /** The job and its folder go however this run ends. */
  async #cleanUp(): Promise<void> {
    // bootout may fail right after the start, and return before the job is gone, which then still writes into the folder
    for (let look = 0; look < 120 && this.#loaded; look++) {
      if (look % 40 === 0) launchctl('bootout', this.#service)
      this.#loaded = this.#jobIsThere()
      if (this.#loaded) await sleep(50)
    }
    if (this.#loaded) {
      complain(`in-aqua: the job is still there. End it by hand: launchctl bootout ${this.#service}`)
    }
    rmSync(this.#folder, { recursive: true, force: true })
  }
}

/** The user's walkthrough comes first: its HUD (hud.pid, as dw reads it) ends what runs here. */
export function walkthroughRuns(): boolean {
  return liveHud(liveState()) !== undefined
}

/** What a pipe holds now, or undefined for nothing. */
function readNow(pipe: number): Buffer | undefined {
  const bytes = Buffer.allocUnsafe(65536)
  try {
    const length = readSync(pipe, bytes)
    return length > 0 ? bytes.subarray(0, length) : undefined
  } catch (error) {
    if (errorCode(error) === 'EAGAIN') return undefined
    throw error
  }
}

/** Writes bytes to a stream. `over` once they are taken, or refused with `error`. */
function once(to: NodeJS.WriteStream, bytes: Buffer): { over: boolean; error?: Error } {
  const written: { over: boolean; error?: Error } = { over: false }
  to.write(bytes, (error) => {
    if (error) written.error = error
    written.over = true
  })
  return written
}

const xml = (text: string): string =>
  text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')

function propertyList(label: string, program: readonly string[]): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>${label}</string>
  <key>LimitLoadToSessionType</key><string>Aqua</string>
  <key>RunAtLoad</key><true/>
  <key>ProcessType</key><string>Interactive</string>
  <key>ExitTimeOut</key><integer>15</integer>
  <key>ProgramArguments</key><array>
    ${program.map((word) => `<string>${xml(word)}</string>`).join('')}
  </array>
</dict></plist>
`
}
