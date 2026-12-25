import { run } from '../../../../dw/src/os/run.ts'
import { print } from '../../gui/print.ts'

/** The cases of a run of scripts/plugin-check: a line for each, and how many failed. */
export class Cases {
  failures = 0

  /** Prints the sentence of a case that holds, or what was found instead. */
  say(holds: boolean, sentence: string, found: () => string): void {
    if (holds) print(`  ✓ ${sentence}`)
    else this.fail(found())
  }

  fail(found: string): void {
    print(`  ✗ ${found}`)
    this.failures++
  }
}

/** What a program left. */
export interface Outcome {
  code: number
  stdout: string
  stderr: string
  /** Both streams, the standard output first. */
  out: string
}

/**
 * Runs a program to its end, for as long as `seconds` at most: a script that never ends fails its case and does not hold
 * the check.
 */
export async function call(
  program: string,
  args: readonly string[],
  options: { cwd?: string; env: Record<string, string | undefined>; seconds: number },
): Promise<Outcome> {
  const { cwd, env, seconds } = options
  const { status, stdout, stderr } = await run(program, args, {
    ...(cwd === undefined ? {} : { cwd }),
    env,
    stderr: 'pipe',
    limitMs: seconds * 1000,
  })
  return { code: status, stdout, stderr, out: stdout + stderr }
}

/** The lines of a text, without the line break at its end. */
export const linesOf = (text: string): string[] => text.split('\n').filter((line) => line !== '')

/** The last lines of a text on one line, for what a failed case says. */
export const lastLines = (text: string, count: number): string => linesOf(text).slice(-count).join(' ')
