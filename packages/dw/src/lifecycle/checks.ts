import path from 'node:path'

import { debugDoctor } from '../debug/doctor.ts'
import { examine } from '../doctor/command.ts'
import type { Dw } from '../dw.ts'
import { contained } from '../exit.ts'
import { readWord, replaceFile, works } from '../os/files.ts'
import { underLock } from '../os/lock.ts'
import type { RunResult } from '../os/run.ts'
import { windows } from '../windows/command.ts'

/** What a check of dw go left; undefined when it did not finish within its limit. */
export type Checked = { status: number; output: string } | undefined

/** Lines that the agent is warned of. */
const WARNS = /^✗|^• permission/

const inLines = (lines: readonly string[]): string => lines.map((line) => `${line}\n`).join('')

/** The checks' limit in whole seconds: `DW_GO_CHECK_LIMIT` from 1 to 15, else 15. */
function limitOf(dw: Dw): number {
  const asked = dw.env['DW_GO_CHECK_LIMIT'] ?? ''
  return /^(?:[1-9]|1[0-5])$/.test(asked) ? Number(asked) : 15
}

/**
 * The doctor, the window list and the IDE, looked at behind dw go: they take seconds, and must hold up no first page.
 *
 * They run side by side within one limit. What each found goes into go-report, and what the agent has to be told into
 * go-notice, under a first line with the walkthrough's generation and the session that ran dw go: the next command of that
 * session says it (`goNotice`). A walkthrough that ended meanwhile gets neither: the generation is looked at under the
 * lock that a start and an end take.
 */
export async function checkBehind(dw: Dw, generation: string): Promise<void> {
  const limit = limitOf(dw)
  const [doctor, list, ide] = await Promise.all([
    within(dw, limit * 1000, (part) => examine(part, 'without the IDE')),
    within(dw, limit * 1000, (part) => windows(part, [])),
    within(dw, limit * 1000, async (part) => ((await debugDoctor(part)) ? 0 : 1)),
  ])
  const report = checksReport({ doctor, windows: list, ide }, limit)
  const { bridge, home } = dw.paths
  await underLock(dw, path.join(bridge, 'bridge.lock'), {}, () => {
    if (readWord(path.join(bridge, 'watch.gen')) !== generation) return
    const warnings = report.filter((line) => WARNS.test(line))
    // The report comes last: who sees it can take the warning at once
    if (warnings.length > 0) {
      const notice = inLines([`${generation} ${dw.session}`, ...warnings])
      if (!works(() => replaceFile(path.join(home, 'go-notice'), notice))) return
    }
    works(() => replaceFile(path.join(home, 'go-report'), inLines(report)))
  })
}

/** The lines of go-report. A check that did not finish is named with its limit (issue 171). */
export function checksReport(checks: Record<'doctor' | 'windows' | 'ide', Checked>, limit: number): string[] {
  const late = (check: string): string[] => [`✗ ${check} did not finish within ${limit} s`]
  const linesOf = ({ output }: NonNullable<Checked>): string[] => output.split('\n').slice(0, -1)
  const { doctor, windows: list, ide } = checks
  return [
    ...(list ? [`windows: ${linesOf(list).length}`] : late('the window list')),
    ...(ide
      ? linesOf(ide)
          .filter((line) => /PhpStorm|debugger|^✗/.test(line))
          .slice(0, 2)
      : late('the IDE check')),
    ...(doctor ? doctorLines(doctor.status, linesOf(doctor)) : late('dw doctor')),
  ]
}

/**
 * What the doctor has to say. One that failed without a ✗ line is said with its status and the reason that `dw` gave, never
 * with a ✓ line it had printed before it stopped.
 */
function doctorLines(status: number, lines: readonly string[]): string[] {
  const said = lines.filter((line) => WARNS.test(line)).slice(0, 4)
  if (status === 0 || lines.some((line) => line.startsWith('✗'))) return said
  const reason = lines.find((line) => line.startsWith('dw:'))?.replace(/\.$/, '')
  return [...said, `✗ dw doctor exited with status ${status}${reason === undefined ? '' : `: ${reason}`}`]
}

/**
 * Runs a check for LIMIT ms at most and gives what it printed on both streams, or undefined when it did not finish.
 *
 * Every program it starts has the time that is left: at the limit it is ended with everything it started, and the check
 * goes no further. Gives back once the last of them is gone.
 */
async function within(
  dw: Dw,
  limitMs: number,
  check: (part: Dw) => Promise<number> | number,
): Promise<Checked> {
  const end = dw.now() + limitMs
  const running = new Set<Promise<RunResult>>()
  const never = new Promise<never>(() => {})
  let output = ''
  const note = (text: string): void => void (output += text)
  const run: Dw['run'] = async (program, args, options) => {
    const left = end - dw.now()
    if (left <= 0) return never
    const own = options?.limitMs ?? Number.POSITIVE_INFINITY
    const started = dw.run(program, args, { ...options, limitMs: Math.min(own, left) })
    running.add(started)
    const result = await started
    running.delete(started)
    return dw.now() >= end || (result.ended === 'limit' && left <= own) ? never : result
  }
  const checked = async (): Promise<Checked> => {
    const part: Dw = { ...dw, run, out: note, err: note }
    try {
      return { status: await contained(() => check(part), note), output }
    } catch (error) {
      note(`dw: ${error instanceof Error ? error.message : String(error)}\n`)
      return { status: 1, output }
    }
  }
  let timer: NodeJS.Timeout | undefined
  const limit = new Promise<undefined>((resolve) => {
    timer = setTimeout(() => resolve(undefined), limitMs)
  })
  const result = await Promise.race([checked(), limit])
  clearTimeout(timer)
  if (result === undefined) await Promise.all(running)
  return result
}
