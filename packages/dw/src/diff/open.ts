import type { Dw } from '../dw.ts'
import { die } from '../exit.ts'
import { isFile, plainOrAbsent, readText, replaceFile, works } from '../os/files.ts'
import { underLock } from '../os/lock.ts'
import { journal } from '../record/store.ts'
import { stopGate } from '../session/stop.ts'
import { readPullRequest, type PullRequest } from './github.ts'
import { matchesGlob } from './glob.ts'
import { readActions, type DiffAction } from './map.ts'
import { diffFile, diffLock, isPace, readDiff, type DiffRecord } from './store.ts'

const USAGE =
  'usage: dw diff open <pull request URL> --map <file.json> [--exclude "<glob>"]... [--pace <seconds>]'
const NOTHING = 'nothing changed'
/** How many excluded files are named. */
const MOST_NAMED = 20

/** What dw diff open was asked. */
interface OpenAsk {
  url: string
  map: string
  globs: string[]
  pace: string
}

/**
 * `dw diff open <pull request URL> --map <file.json> [--exclude "<glob>"]... [--pace <seconds>]`: reads the pull request,
 * checks the actions against its files and keeps both in the Record's diff.json. Shows no page.
 *
 * Nothing changes unless everything fits. The files already shown stay counted when the same pull request is opened again:
 * its actions corrected, or new commits.
 */
export async function openDiff(dw: Dw, args: string[]): Promise<number> {
  const ask = openAsk(args)
  const pr = pullRequestOf(ask.url)
  if (!isPace(ask.pace)) die(`dw diff open: --pace takes 0.5 to 30 seconds: ${NOTHING}`)
  if (!isFile(ask.map)) die(`no such file: ${ask.map}`)
  const target = diffFile(dw)
  if (!plainOrAbsent(target)) die(`dw diff open: ${target} is not a plain file: ${NOTHING}`)
  const map = readActions(readText(ask.map) ?? '')
  if ('problems' in map)
    die(`dw diff open: ${ask.map} cannot be used: ${NOTHING}\n${map.problems.join('\n')}`)
  const { actions } = map
  stopGate(dw)
  const read = await readPullRequest(dw, pr)
  const paths = read.files.map((file) => file.path)
  const excluded = paths.filter((file) => ask.globs.some((glob) => matchesGlob(file, glob)))
  if (!fits(dw, actions, paths, excluded)) return 1

  const url = `https://github.com/${pr.owner}/${pr.repo}/pull/${pr.number}`
  const diff = await underLock(dw, diffLock(dw), {}, (): DiffRecord => {
    const before = readDiff(target)
    // GitHub reads an owner and a repository in any letter case
    const isSame = before?.pr.url.toLowerCase() === url.toLowerCase()
    const files = read.files.filter((file) => !excluded.includes(file.path))
    const kept: DiffRecord = {
      version: 1,
      pr: { url, ...pr, title: read.title, head: read.head },
      pace: Number(ask.pace),
      files,
      excluded,
      steps: actions,
      shown: isSame ? before!.shown.filter((one) => files.some((file) => file.path === one)) : [],
    }
    if (!works(() => replaceFile(target, `${JSON.stringify(kept, null, 2)}\n`)))
      die(`dw diff open: ${target} could not be written: ${NOTHING}`)
    return kept
  })
  if (!diff) return 1
  journal(dw, `dw diff open: ${url} (${diff.files.length} files, ${actions.length} actions)`)
  dw.out(openedLines(diff))
  return 0
}

function openAsk(args: readonly string[]): OpenAsk {
  const ask: OpenAsk = { url: '', map: '', globs: [], pace: '2' }
  for (let at = 0; at < args.length; at++) {
    const [word = '', next = ''] = args.slice(at, at + 2)
    if (word === '--map') ask.map = next || die('--map needs a file')
    else if (word === '--exclude') ask.globs.push(next || die('--exclude needs a glob'))
    else if (word === '--pace') ask.pace = next || die('--pace needs seconds')
    else if (word.startsWith('-')) die(`dw diff open: unknown option ${word}`)
    else {
      if (ask.url !== '') die('dw diff open: one pull request at a time')
      ask.url = word
      continue
    }
    at++
  }
  if (ask.url === '' || ask.map === '') die(USAGE)
  return ask
}

/** The pull request that an address names. A tab of it (…/files) names the same one. */
function pullRequestOf(address: string): PullRequest {
  const [, owner, repo, number] =
    /^https:\/\/github\.com\/([A-Za-z0-9-]+)\/([A-Za-z0-9._-]+)\/pull\/([1-9][0-9]*)(?:[/?#][^]*)?$/.exec(
      address,
    ) ?? []
  if (owner === undefined || repo === undefined) {
    die(
      `dw diff open: not the address of a pull request (https://github.com/<owner>/<repo>/pull/<number>): ${NOTHING}`,
    )
  }
  return { owner, repo, number: Number(number) }
}

/**
 * Whether every file of the Diff that is not excluded is in an action, and the actions name no other one.
 *
 * Each of the three ways a file can be in the wrong place is said in full: the agent corrects them in one go.
 */
function fits(dw: Dw, actions: readonly DiffAction[], paths: string[], excluded: string[]): boolean {
  const mapped = [...new Set(actions.flatMap(({ files }) => files.map((file) => file.path)))].toSorted()
  const wrong: [string, string[]][] = [
    ['in the Diff, in no action', paths.filter((file) => !mapped.includes(file) && !excluded.includes(file))],
    ['in an action, not in the Diff', mapped.filter((file) => !paths.includes(file))],
    ['in an action, but excluded', mapped.filter((file) => excluded.includes(file))],
  ]
  const said = wrong.filter(([, files]) => files.length > 0)
  if (said.length === 0) return true
  dw.err(`dw diff open: the actions and the Diff do not fit: ${NOTHING}\n`)
  for (const [where, files] of said) dw.err(`${where}:\n${files.map((file) => `  ${file}\n`).join('')}`)
  return false
}

/** What dw diff open prints of what it kept. */
function openedLines({ pr, files, steps, excluded, shown }: DiffRecord): string {
  const lines = [
    `diff: ${pr.url} at ${pr.head.slice(0, 9)}: ${files.length} files in ${steps.length} actions, ${excluded.length} excluded, ${shown.length} shown so far`,
    // Named, not only counted: a glob can take more than it was meant for
    ...excluded.slice(0, MOST_NAMED).map((file) => `  excluded: ${file}`),
  ]
  if (excluded.length > MOST_NAMED) lines.push(`  … and ${excluded.length - MOST_NAMED} more`)
  // A line to show first that the diff does not hold is no reason to stop: the page begins at the first change
  const lost = steps.flatMap((step, at) =>
    step.files.flatMap((file) => {
      const patch = files.find((one) => one.path === file.path)?.patch ?? ''
      const isThere = file.at === undefined || patch.split('\n').some((line) => line.includes(file.at!))
      return isThere ? [] : [`  action ${at + 1}, ${file.path}: ${file.at}`]
    }),
  )
  if (lost.length > 0) lines.push('not in the diff (at), so the page begins at the first change:', ...lost)
  return `${lines.join('\n')}\n`
}
