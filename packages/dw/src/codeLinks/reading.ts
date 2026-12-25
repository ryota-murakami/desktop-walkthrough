import type { Dw } from '../dw.ts'
import type { LockOptions } from '../os/lock.ts'
import type { RunOptions, RunResult } from '../os/run.ts'
import { gitLimit } from './limits.ts'

/** What one `readCode` works with and learns: every question to git and GitHub is asked once in it. */
export interface Reading {
  readonly dw: Dw
  /** The generation of the cache it began on. Once the cache is cleared it keeps nothing */
  readonly generation: string
  /** No file is read after this moment, in ms since 1970 */
  readonly deadline: number
  /** Set while the names of a text are looked for: that search ends whole at this moment (`SearchEnded`) */
  readonly until?: number
  /** The folders around the file that a Note marks (`candidates`): the first is the clone that holds it */
  readonly marked: readonly string[]
  /** What the origin of that clone is, '' for none */
  readonly markedUrl: string
  /** The clone of each `<owner>/<repo>` asked for so far, undefined for one that has none on this Mac */
  readonly clones: Map<string, string | undefined>
  /** The folders around the current folder, once they were looked for */
  around: readonly string[] | undefined
  /** The checkouts of each `<owner>/<repo>`, undefined for a clone that git could not list */
  readonly checkouts: Map<string, readonly Checkout[] | undefined>
  /** `<owner>/<repo>@<commit>` whose rows of worktrees.tsv were looked for */
  readonly asked: Set<string>
  /** Whether GitHub has a commit, by `<owner>/<repo>@<ref>` */
  readonly commits: Map<string, boolean>
  /** The code lock could not be taken: no further file waits for it */
  lockMissed: boolean
}

/** A folder that has a commit of a clone checked out: its main working tree or a worktree. */
export interface Checkout {
  folder: string
  /** What it has checked out, as git names it: `refs/heads/<branch>`, or the commit when no branch is */
  head: string
  commit: string
  /** `dw` runs in it */
  isHere: boolean
  /** It is the clone itself */
  isClone: boolean
}

/** Ends the search for plain names, from however deep. The message says why, as the report has it. */
export class SearchEnded extends Error {
  override readonly name = 'SearchEnded'
}

/** Why a search ended at its limit */
export const TIME_OVER = 'the time for it was over'

/** Ends the search for plain names once its time is over. Called at each of its steps. */
export function checkTime({ dw, until }: Reading): void {
  if (until !== undefined && dw.now() >= until) throw new SearchEnded(TIME_OVER)
}

/** How the code lock is waited for: quietly, and in the search for plain names no longer than that search may take. */
export function lockOptions({ dw, until }: Pick<Reading, 'dw' | 'until'>): LockOptions {
  if (until === undefined) return { quiet: true }
  return { quiet: true, fixed: true, wait: Math.max(0, until - dw.now()) / 1000 }
}

/** Runs a program for LIMIT ms at most. In the search for plain names it ends with that search. */
export async function runFor(
  reading: Reading,
  program: string,
  args: readonly string[],
  options: RunOptions & { limitMs: number },
): Promise<RunResult> {
  const { dw, until = Infinity } = reading
  checkTime(reading)
  const left = until - dw.now()
  const result = await dw.run(program, args, { ...options, limitMs: Math.min(options.limitMs, left) })
  if (result.ended && left <= options.limitMs) throw new SearchEnded(TIME_OVER)
  return result
}

/**
 * Asks git in a folder, for `DW_CODE_GIT_WAIT` seconds at most. What it complains about is dropped.
 *
 * It never fetches: a clone made with a filter would bring a file it lacks from its remote, with no limit. A git before
 * 2.44 does not know `GIT_NO_LAZY_FETCH`; `GIT_ALLOW_PROTOCOL` stops that one.
 */
export function git(
  reading: Reading,
  folder: string,
  args: readonly string[],
  encoding: 'utf8' | 'latin1' = 'utf8',
): Promise<RunResult> {
  const { dw } = reading
  return runFor(reading, dw.tools.GIT_BIN, ['-C', folder, ...args], {
    env: { GIT_NO_LAZY_FETCH: '1', GIT_ALLOW_PROTOCOL: 'none' },
    stderr: 'ignore',
    limitMs: gitLimit(dw),
    encoding,
  })
}

/** What git answers, without the line breaks at its end; '' when it fails or has nothing to say. */
export async function gitWord(reading: Reading, folder: string, args: readonly string[]): Promise<string> {
  const { status, stdout } = await git(reading, folder, args)
  return status === 0 ? stdout.replace(/\n+$/, '') : ''
}
