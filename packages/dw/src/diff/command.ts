import type { Dw } from '../dw.ts'
import { die } from '../exit.ts'
import { isFile } from '../os/files.ts'
import { openDiff } from './open.ts'
import { showDiff } from './show.ts'
import { diffFile, readDiff, shownCount } from './store.ts'

const USAGE =
  'usage: dw diff open <pull request URL> --map <file.json> [--exclude "<glob>"]... [--pace <seconds>] | dw diff show <n> [--pace <seconds>] | dw diff progress'

/**
 * `dw diff open | show | progress`: a pull request's Diff beside the app that uses it (issue 228).
 *
 * Why it exists: a list of a pull request's files does not say which screen, which button and which callback uses each of
 * them. In a Diff Walkthrough the agent uses the app, and after each action dw diff show adds a Diff page to the Explainer:
 * the files that action uses, one after another, and how many of the pull request's files the user has seen. The agent
 * writes which file belongs to which action; dw checks that none is missing. Everything is kept in the Record's diff.json
 * and in the pages' Markdown, so a resume needs nothing more.
 */
export async function diff(dw: Dw, args: string[]): Promise<number> {
  const [verb, ...rest] = args
  if (verb === 'open') return openDiff(dw, rest)
  if (verb === 'show') return showDiff(dw, rest)
  if (verb === 'progress') return diffProgress(dw)
  die(USAGE)
}

/** `dw diff progress`: how many files were shown, which are left in which action, and the commit they come from. */
function diffProgress(dw: Dw): number {
  const file = diffFile(dw)
  if (!isFile(file)) die('dw diff progress: this walkthrough has no pull request yet: run dw diff open first')
  const kept = readDiff(file)
  if (!kept) die(`dw diff progress: ${file} cannot be read: run dw diff open again`)
  const { pr, excluded, steps, shown } = kept
  dw.out(`diff: ${shownCount(kept)}, ${excluded.length} excluded, ${pr.url} at ${pr.head.slice(0, 9)}\n`)
  for (const [at, step] of steps.entries()) {
    const left = step.files.map((one) => one.path).filter((one) => !shown.includes(one))
    if (left.length > 0) dw.out(`  action ${at + 1} ${step.title}: ${left.join(', ')}\n`)
  }
  return 0
}
