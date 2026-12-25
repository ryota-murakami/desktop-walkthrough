import { run, type RunResult } from '../../../dw/src/os/run.ts'
import { Ended } from '../gui/ending.ts'
import { complain } from '../gui/print.ts'

/**
 * The time a run of scripts/plugin-version or scripts/plugin-update has: `DW_PLUGIN_WAIT` seconds, 300 without it.
 *
 * Why: GitHub or Claude Code may not answer, and a run that waits for ever holds up whoever started it.
 */
export class TimeLimit {
  readonly seconds: number
  readonly #program: string
  readonly #end: number

  /**
   * Ends the program with 2 when the value is no number of seconds: `5m` would never end the wait.
   *
   * @param program - Its name in scripts/, for what is said.
   */
  constructor(program: string) {
    const asked = process.env['DW_PLUGIN_WAIT'] || '300'
    if (!/^[1-9][0-9]{0,4}$/.test(asked)) {
      complain(`${program}: DW_PLUGIN_WAIT takes a number of seconds, 1 to 99999: '${asked}'`)
      throw new Ended(2)
    }
    this.#program = program
    this.seconds = Number(asked)
    this.#end = Date.now() + this.seconds * 1000
  }

  /** What is left of it, in ms; 0 when it is over. */
  get left(): number {
    return Math.max(0, this.#end - Date.now())
  }

  /**
   * Runs a program in the time that is left, with everything it starts, and gives what it left; undefined when the time ran
   * out first. What it says on standard error is shown.
   */
  async run(program: string, args: readonly string[]): Promise<RunResult | undefined> {
    if (this.left === 0) return undefined
    const result = await run(program, args, { limitMs: this.left })
    return result.ended === undefined ? result : undefined
  }

  /** As `run`, for a step that the program cannot go on without: one that gets no answer ends it with 1. */
  async step(program: string, args: readonly string[], waiting = ''): Promise<RunResult> {
    const result = await this.run(program, args)
    if (result) return result
    complain(
      `${this.#program}: no answer within the ${this.seconds} s of this run: ${[program, ...args].join(' ')}${waiting && `\n${waiting}`}`,
    )
    throw new Ended(1)
  }
}
