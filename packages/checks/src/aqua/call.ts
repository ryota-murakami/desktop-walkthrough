import { readFileSync, renameSync, writeFileSync } from 'node:fs'
import path from 'node:path'

/**
 * What the caller hands to its job through the file `call` of their folder. The two meet in five files there: `call`, the
 * pipes `out` and `err` (one alone when both outputs go to one place), `pid` (the job runs) and `status` (it is over).
 */
export interface Call {
  /** The folder the command starts in. */
  cwd: string
  /** The caller's pid: the command never outlives it. */
  caller: number
  /** The job's name in launchd. */
  service: string
  /** The variables of the command's environment that the caller hands on. */
  env: Record<string, string>
  command: string[]
}

export const pathIn = (folder: string, name: 'call' | 'out' | 'err' | 'pid' | 'status'): string =>
  path.join(folder, name)

/** Writes a file beside its place and moves it into it, so that whoever sees it sees all of it. */
export function writeWhole(file: string, text: string): void {
  writeFileSync(`${file}.new`, text)
  renameSync(`${file}.new`, file)
}

/** The whole number that a file holds, or undefined when it is not there. */
export function readNumber(file: string): number | undefined {
  try {
    return Number(readFileSync(file, 'utf8'))
  } catch {
    return undefined
  }
}
