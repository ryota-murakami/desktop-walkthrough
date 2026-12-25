import { spawn } from 'node:child_process'
import { constants, mkdirSync, openSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import path from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'

import { errorCode } from '../../../dw/src/os/files.ts'
import { statusOf } from '../../../dw/src/os/run.ts'
import { Ended } from '../gui/ending.ts'
import { complain, print } from '../gui/print.ts'

/** `open(2)` takes the file's advisory lock with this flag on macOS, the lock `flock(2)` takes. */
const O_EXLOCK = 0x20

/** A VM as `cua sb ls` lists it. */
interface Listed {
  name: string
  runtime: string
  state: string
}

/** How a call of cua is started. */
interface CuaOptions {
  /** Its standard input; none when left out. */
  input?: string
  /** `drop` its output, or put it into the file of a descriptor; this program's own when left out. */
  output?: 'drop' | number
  /** Out of the reach of a second Ctrl-C, for what cleans up after the first. */
  shielded?: boolean
  /** Gets the function that ends the call early. */
  onStart?: (end: () => void) => void
}

/** Ends scripts/qa-vm with a line that says why it could not be done. */
export function die(why: string, status = 1): never {
  complain(`qa-vm: ${why}`)
  throw new Ended(status)
}

/** The VM dw-ui-check, through cua. No other VM of this Mac is started, stopped or deleted. */
export class Vm {
  readonly name = 'dw-ui-check'
  readonly id = `local:${this.name}`
  readonly #home = path.join(process.env['HOME'] || homedir(), '.lume')

  /** The file cua keeps the VM's settings in: the VM reads its largest display from it, at its start alone. */
  get config(): string {
    return path.join(this.#home, this.name, 'config.json')
  }

  /**
   * One qa-vm at a time works in the VM: two checks on one screen spoil each other. Held until this program ends, and by
   * no program it starts: a daemon that cua starts would hold it for good. Called by every command but status.
   */
  async hold(): Promise<void> {
    const file = path.join(this.#home, `${this.name}.lock`)
    let said = false
    while (true) {
      try {
        mkdirSync(this.#home, { recursive: true })
        openSync(file, constants.O_RDWR | constants.O_CREAT | constants.O_NONBLOCK | O_EXLOCK, 0o666)
        return
      } catch (error) {
        if (errorCode(error) !== 'EAGAIN') die(`the lock ${file} cannot be opened`)
      }
      if (!said) complain('qa-vm: another run is on in the VM: waiting for its end')
      said = true
      await sleep(100)
    }
  }

  /**
   * The VMs of this Mac, and the state of ours: running, stopped, or '' when it is not there. A cua that does not answer
   * ends the run: no VM would be made, and none taken for stopped, on a guess.
   */
  async look(): Promise<{ state: string; others: Listed[] }> {
    const { status, output } = await this.read(['ls', '--local', '--json', '--no-size'])
    const all = status === 0 ? listed(output) : undefined
    if (!all) die("cua could not list this Mac's VMs (the reason is above)")
    return {
      state: all.find(({ name }) => name === this.name)?.state ?? '',
      others: all.filter(({ name }) => name !== this.name),
    }
  }

  /** Runs `cua sb` and gives its status, 127 when it cannot be started. What it says on standard error is shown. */
  run(args: readonly string[], options: CuaOptions = {}): Promise<number> {
    const { input, output, shielded = false, onStart } = options
    return new Promise((resolve) => {
      const child = spawn('cua', ['sb', ...args], {
        stdio: [
          input === undefined ? 'ignore' : 'pipe',
          output === 'drop' ? 'ignore' : (output ?? 'inherit'),
          'inherit',
        ],
        detached: shielded,
      })
      // One that ends before it has read its input is no error of this program
      child.stdin?.on('error', () => {})
      child.stdin?.end(input)
      child.on('error', () => resolve(127))
      child.on('exit', (code, signal) => resolve(statusOf(code, signal)))
      onStart?.(() => child.kill())
    })
  }

  /** Runs `cua sb` and gives its status and what it printed. */
  read(args: readonly string[], input?: string): Promise<{ status: number; output: string }> {
    return new Promise((resolve) => {
      const child = spawn('cua', ['sb', ...args], {
        stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'inherit'],
      })
      let output = ''
      child.stdin?.on('error', () => {})
      child.stdin?.end(input)
      child.stdout?.setEncoding('utf8').on('data', (text: string) => (output += text))
      child.on('error', () => resolve({ status: 127, output }))
      child.on('close', (code, signal) => resolve({ status: statusOf(code, signal), output }))
    })
  }

  /** Runs a part of guest.sh inside the VM, with the arguments after it. Its output comes as it is written. */
  guest(args: readonly string[], options: Omit<CuaOptions, 'input'> = {}): Promise<number> {
    return this.run(this.#guestCall(args), { ...options, input: guestScript() })
  }

  /** The home folder of the VM's user, or '' when the VM does not say. */
  async guestHome(): Promise<string> {
    const { status, output } = await this.read(this.#guestCall(['home']), guestScript())
    return status === 0 ? output.trim() : ''
  }

  #guestCall(args: readonly string[]): string[] {
    return ['exec', '-i', this.id, '--', '/bin/bash', '-s', '--', ...args]
  }

  /** `qa-vm status`: what the VM is, has and still holds. Changes and wakes nothing. */
  async status(): Promise<number> {
    const { state } = await this.look()
    const said = { running: 'running', '': 'is not there: scripts/qa-vm up makes it' }[state] ?? 'stopped'
    print(`VM:       ${this.name} ${said}`)
    return state === 'running' ? this.guest(['status']) : 0
  }

  /** `qa-vm down`: takes every copy away and stops the VM. One that is stopped already stays as it is. */
  async down(): Promise<number> {
    const { state } = await this.look()
    if (state !== 'running') {
      print(
        `${this.name} does not run. Copies that stayed in it stay: scripts/qa-vm up and then down takes them away`,
      )
      return 0
    }
    const emptied = (await this.guest(['empty'])) === 0
    if (!emptied || (await this.run(['suspend', this.id], { output: 'drop' })) !== 0) {
      die('the VM could not be cleaned and stopped (the reason is above)')
    }
    print(`${this.name} is empty and stopped`)
    return 0
  }

  /** `qa-vm rm`: deletes the VM, or says what goes when nobody said --yes. */
  async remove(yes: boolean): Promise<number> {
    const { state } = await this.look()
    if (state === '') {
      print(`there is no VM ${this.name}`)
      return 0
    }
    if (!yes) {
      complain(
        `qa-vm: this deletes the VM ${this.name} with everything in it: its tools, its copies, and a Claude Code sign-in when somebody made one (scripts/qa-vm status shows them). To do it: scripts/qa-vm rm --yes`,
      )
      return 2
    }
    await this.hold()
    if ((await this.run(['rm', this.id, '--force'])) !== 0) {
      die('the VM could not be deleted (the reason is above)')
    }
    return 0
  }
}

/** The script that every part of `guest` hands to the VM's bash. */
const guestScript = (): string => readFileSync(path.join(import.meta.dirname, 'guest.sh'), 'utf8')

/** The list that `cua sb ls --json` printed, or undefined for anything else. */
function listed(json: string): Listed[] | undefined {
  try {
    const all: unknown = JSON.parse(json)
    if (!Array.isArray(all)) return undefined
    return all.map((one: Record<string, unknown>) => ({
      name: String(one['name']),
      runtime: String(one['runtime']),
      state: String(one['state']),
    }))
  } catch {
    return undefined
  }
}
