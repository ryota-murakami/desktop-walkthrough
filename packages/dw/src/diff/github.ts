import type { Dw } from '../dw.ts'
import { die, Exit } from '../exit.ts'
import { objectOf } from '../os/json.ts'
import { listOf, type DiffFile } from './store.ts'

/** The seconds one read of GitHub may take: a page of 100 files with their diffs is up to a megabyte. */
const READ_S = 60

/** A pull request, as GitHub's address names it. */
export interface PullRequest {
  owner: string
  repo: string
  number: number
}

/** What dw diff open reads of a pull request. */
export interface PullRequestRead {
  title: string | null
  head: string
  files: DiffFile[]
}

const NOTHING = 'nothing changed'

/**
 * Reads a pull request and every file of its Diff, as the account that gh uses. Ends the command, with nothing changed, when
 * a part of it cannot be read whole.
 */
export async function readPullRequest(dw: Dw, pr: PullRequest): Promise<PullRequestRead> {
  const at = `repos/${pr.owner}/${pr.repo}/pulls/${pr.number}`
  const before = await readApi(dw, at)
  const pages = await readApi(dw, '--paginate', '--slurp', `${at}/files?per_page=100`)
  const head = commitOf(before, 'head')
  const count = objectOf(before)?.['changed_files']
  const files = listOf(Array.isArray(pages) ? pages.flat() : undefined, fileOf)
  if (head === undefined || typeof count !== 'number' || !files) {
    die(`dw diff open: GitHub's answer is not a pull request's: ${NOTHING}`)
  }
  // A push while the files were read: their diffs would be of another commit than the code links beside them
  const after = await readApi(dw, at)
  if (head !== commitOf(after, 'head') || commitOf(before, 'base') !== commitOf(after, 'base')) {
    die(`dw diff open: the pull request changed while it was read: run the command again: ${NOTHING}`)
  }
  // GitHub lists 3,000 files at most
  if (files.length !== count) {
    die(
      `dw diff open: GitHub listed ${files.length} of the ${count} changed files: run the command again (a pull request of more than 3,000 files cannot be shown): ${NOTHING}`,
    )
  }
  const title = objectOf(before)?.['title']
  return { title: typeof title === 'string' ? title : null, head, files }
}

const commitOf = (pr: unknown, side: 'head' | 'base'): string | undefined => {
  const sha = objectOf(objectOf(pr)?.[side])?.['sha']
  return typeof sha === 'string' ? sha : undefined
}

function fileOf(value: unknown): DiffFile | undefined {
  const file = objectOf(value)
  const { filename, status, previous_filename: previous, additions, deletions, patch } = file ?? {}
  if (typeof filename !== 'string' || typeof status !== 'string') return undefined
  if (typeof additions !== 'number' || typeof deletions !== 'number') return undefined
  return {
    path: filename,
    status,
    previous: typeof previous === 'string' ? previous : null,
    additions,
    deletions,
    patch: typeof patch === 'string' ? patch : null,
  }
}

const refuse = (why: string): never => {
  throw new Exit(1, `dw diff open: ${why}: ${NOTHING}`)
}

/** One GET of GitHub's API. Undefined for an answer that is no JSON; ends the command when gh fails. */
async function readApi(dw: Dw, ...args: string[]): Promise<unknown> {
  const gh = dw.tools.GH_BIN
  const { status, stdout, stderr, ended } = await dw.run(gh, ['api', ...args], {
    env: { GH_PROMPT_DISABLED: '1', GH_NO_UPDATE_NOTIFIER: '1', GH_HOST: 'github.com' },
    stderr: 'pipe',
    limitMs: READ_S * 1000,
  })
  if (ended) refuse(`GitHub did not answer within ${READ_S} s`)
  if (status === 126 || status === 127) refuse(`${gh} is missing or cannot run (GH_BIN in scripts/tools)`)
  if (status !== 0) {
    refuse(
      stderr.includes('HTTP 404')
        ? 'GitHub answered 404: there is no such pull request, or the account gh uses cannot read the repository (gh auth status)'
        : 'gh could not read the pull request: check gh auth status and the network',
    )
  }
  try {
    return JSON.parse(stdout)
  } catch {
    return undefined
  }
}
