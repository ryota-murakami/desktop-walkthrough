import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { stripVTControlCharacters } from 'node:util'

import { linesOf } from '../lib/files.ts'
import { type Program, programs } from '../lib/programs.ts'
import type { ProgramStep, StaticStep, Step } from './step.ts'

/** What a step came to. */
type Result = { kind: 'passed' } | { kind: 'failed'; cases: string[] } | { kind: 'notChecked'; what: string }

/**
 * Runs the steps of scripts/check and gives its exit status: 0 for a pass, 1 for a failure, 3 when nothing failed and one
 * step could not look.
 *
 * The programs run side by side, each one's lines are printed whole when it ends (a `live` step's as they come), and the
 * last lines name every step that failed with its failed cases (issue 234).
 *
 * @param options.root - The tree to check: the folder the programs run in.
 * @param options.passed - The last line of a run that passed.
 * @param options.say - Prints one line; standard output when left out.
 */
export async function runSteps(
  steps: readonly Step[],
  options: { root: string; passed?: string; say?: (line: string) => void },
): Promise<number> {
  const { root, passed = 'all checks passed' } = options
  const say = options.say ?? ((line: string) => void process.stdout.write(`${line}\n`))
  const beside = programs({ say })
  // The steps that build a program of the GUI checks share one library of the HUD (scripts/hud-library)
  const scratch = mkdtempSync(path.join(tmpdir(), 'check-'))
  const cleanUp = (): void => rmSync(scratch, { recursive: true, force: true })
  process.once('exit', cleanUp)
  const env = { ...process.env, HUD_LIBRARY: process.env['HUD_LIBRARY'] || path.join(scratch, 'hud-library') }

  const runStep = async (step: Step): Promise<Result> => {
    switch (step.kind) {
      case 'leftOut':
        say(`== ${step.name}: skipped (${step.why})`)
        return step.notChecked === undefined
          ? { kind: 'passed' }
          : { kind: 'notChecked', what: step.notChecked }
      case 'static':
        return runStatic(step, root, say)
      case 'program': {
        const program: Program = { ...step, cwd: root, env: { ...env, ...step.env } }
        const isPrinted = (line: string): boolean => step.print?.test(line) ?? true
        const print = (lines: readonly string[]): void => lines.filter(isPrinted).forEach(say)
        if (step.live) {
          say(`== ${step.name}`)
          program.onLines = print
        }
        const { status, output } = await beside.run(program)
        const lines = linesOf(output)
        if (!step.live) {
          say(`== ${step.name}`)
          print(lines)
        }
        return resultOf(step, status, lines)
      }
      default:
        return step satisfies never
    }
  }
  const ended = new Map<string, Promise<Result>>()
  for (const step of steps) {
    const first = (step.kind === 'leftOut' ? [] : (step.after ?? [])).map((name) => ended.get(name))
    const result = Promise.all(first).then(() => runStep(step))
    ended.set(step.name, result)
  }
  const results = await Promise.all(
    [...ended].map(async ([name, result]) => ({ name, result: await result })),
  )
  await beside.close()
  process.off('exit', cleanUp)
  cleanUp()

  const failed = results.flatMap(({ name, result }) =>
    result.kind === 'failed' ? [`  - ${name}`, ...result.cases.map((one) => `      ${one}`)] : [],
  )
  if (failed.length > 0) {
    say('✗ failed:')
    failed.forEach(say)
    return 1
  }
  const notChecked = new Set(
    results.flatMap(({ result }) => (result.kind === 'notChecked' ? [result.what] : [])),
  )
  if (notChecked.size > 0) {
    say(`- not checked: ${[...notChecked].join(' and ')}. Every other check passed, and this is not a pass`)
    return 3
  }
  say(`✓ ${passed}`)
  return 0
}

function runStatic(step: StaticStep, root: string, say: (line: string) => void): Result {
  const lines: string[] = []
  const problems = (() => {
    try {
      return step.find(root, (line) => lines.push(line))
    } catch (error) {
      // A check that could not read what it is for found nothing out
      return [error instanceof Error ? error.message : String(error)]
    }
  })()
  ;[`== ${step.name}`, ...lines, ...problems].forEach(say)
  return problems.length === 0 ? { kind: 'passed' } : { kind: 'failed', cases: [] }
}

function resultOf({ couldNotLook }: ProgramStep, status: number, lines: readonly string[]): Result {
  if (status === 0) return { kind: 'passed' }
  if (couldNotLook?.statuses.includes(status)) {
    return { kind: 'notChecked', what: `${couldNotLook.program} (its last line says why)` }
  }
  return { kind: 'failed', cases: failedCases(lines) }
}

/** The lines that name a failed case: `✗ …` of a check, `FAIL …` of vitest, `Failed: …` of turbo. */
function failedCases(lines: readonly string[]): string[] {
  const cases = lines.flatMap((line) => {
    // turbo puts the task before each line: @dw/dw:test:
    const text = stripVTControlCharacters(line).replace(/^(?:@dw\/[\w-]+|\/\/):[\w:-]+: /, '')
    return /^\s*(?:✗ |FAIL +\S|Failed: +\S)/.test(text) ? [text.trim().slice(0, 200)] : []
  })
  return [...new Set(cases)]
}
