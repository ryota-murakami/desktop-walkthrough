import { spawn, type ChildProcess } from 'node:child_process'
import { constants, existsSync, openSync, readFileSync, rmSync, writeSync } from 'node:fs'
import { setTimeout as sleep } from 'node:timers/promises'

import { errorCode, isFolder } from '../../../dw/src/os/files.ts'
import { isAlive } from '../../../dw/src/os/process.ts'
import { statusOf } from '../../../dw/src/os/run.ts'
import { pathIn, writeWhole, type Call } from './call.ts'
import { descendants, signalEach } from './launchd.ts'

/**
 * A command that does not end within this time after TERM is killed. A program that runs others may take 5 s to end its
 * own, and launchd kills this job after 15 (ExitTimeOut).
 */
const KILL_AFTER_MS = 8000

/**
 * The job that launchd starts in the screen session: runs the command of the caller and leaves its status in the folder.
 *
 * The caller ends it with `launchctl bootout`, for which launchd sends TERM to this process alone. A caller that was
 * killed is seen within a second, and takes the command with it.
 */
export async function runJob(folder: string): Promise<number> {
  const call = JSON.parse(readFileSync(pathIn(folder, 'call'), 'utf8')) as Call
  // Opened for reading too, an opening that never waits: the caller may be gone already
  const out = openSync(pathIn(folder, 'out'), constants.O_RDWR)
  const err = existsSync(pathIn(folder, 'err')) ? openSync(pathIn(folder, 'err'), constants.O_RDWR) : out
  const command = new Command(call, out, err)
  process.on('SIGTERM', () => command.stop())
  writeWhole(pathIn(folder, 'pid'), String(process.pid))
  let alone = false
  const look = setInterval(() => {
    if (command.stoppedAt === undefined && !isAlive(call.caller)) {
      alone = true
      command.stop()
    }
    if (command.stoppedAt !== undefined && Date.now() - command.stoppedAt >= KILL_AFTER_MS) command.kill()
  }, 1000)
  const status = await command.run()
  clearInterval(look)
  alone ||= !isAlive(call.caller)
  if (command.stoppedAt !== undefined) await command.endFamily()
  if (alone) letGo(folder, call)
  else writeWhole(pathIn(folder, 'status'), String(status))
  return 0
}

/** Nobody is left to clean up: takes the folder away and has launchd let the job go. */
function letGo(folder: string, { service, env }: Call): void {
  rmSync(folder, { recursive: true, force: true })
  // launchd lets a job go only from outside: by a process of a session of its own, once this one has ended
  spawn('/bin/sh', ['-c', 'sleep 0.3; exec launchctl bootout "$1"', 'sh', service], {
    detached: true,
    stdio: 'ignore',
    env: { ...process.env, ...(env['PATH'] === undefined ? {} : { PATH: env['PATH'] }) },
  }).unref()
}

/** The command, and what it started. */
class Command {
  /** When it was told to end. */
  stoppedAt: number | undefined
  readonly #call: Call
  readonly #out: number
  readonly #err: number
  #child: ChildProcess | undefined
  #family: number[] = []

  constructor(call: Call, out: number, err: number) {
    this.#call = call
    this.#out = out
    this.#err = err
  }

  /** Runs it to its end and gives its status: 127 when it is not there, 126 when it cannot run. */
  run(): Promise<number> {
    const { command, cwd, env } = this.#call
    const [program = '', ...args] = command
    // Asked to end before there was a command to end
    if (this.stoppedAt !== undefined) return Promise.resolve(statusOf(null, 'SIGTERM'))
    if (!isFolder(cwd)) {
      this.#complain(`${cwd}: No such file or directory`)
      return Promise.resolve(126)
    }
    return new Promise((resolve) => {
      const child = spawn(program, args, {
        cwd,
        env: { ...process.env, ...env },
        stdio: ['ignore', this.#out, this.#err],
      })
      this.#child = child
      child.on('error', (error) => {
        const missing = errorCode(error) === 'ENOENT'
        this.#complain(`${program}: ${missing ? 'No such file or directory' : error.message}`)
        resolve(missing ? 127 : 126)
      })
      child.on('exit', (code, signal) => resolve(statusOf(code, signal)))
    })
  }

  #complain(what: string): void {
    writeSync(this.#err, `in-aqua: ${what}\n`)
  }

  /** Tells it to end. What it started is looked up first: a process whose parent has ended is found below nobody. */
  stop(): void {
    if (this.stoppedAt !== undefined) return
    this.stoppedAt = Date.now()
    const pid = this.#child?.pid
    if (pid !== undefined) this.#family = descendants(pid)
    this.#child?.kill('SIGTERM')
  }

  kill(): void {
    this.#child?.kill('SIGKILL')
  }

  /**
   * Ends what the command left. launchd ends what is left of the job's process group. What the command started in groups
   * of their own has to go here, and what that started meanwhile.
   */
  async endFamily(): Promise<void> {
    for (const signal of ['SIGTERM', 'SIGKILL'] as const) {
      this.#family = [...this.#family, ...descendants(...this.#family)].filter(isAlive)
      if (this.#family.length === 0) return
      signalEach(this.#family, signal)
      await sleep(300)
    }
  }
}
