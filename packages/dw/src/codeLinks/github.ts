import type { RunResult } from '../os/run.ts'
import type { FileRead } from './cache.ts'
import { judged, NOT_A_FILE, NOT_IN_COMMIT, TOO_LARGE, SIZE_LIMIT, unread } from './judge.ts'
import { githubLimit } from './limits.ts'
import { percentEncoded, type CodeLink } from './links.ts'
import { runFor, type Reading } from './reading.ts'

const NO_ANSWER = unread('GitHub did not answer')
const FAILED = unread('gh could not read it: check gh auth status and the network')

/**
 * Asks GitHub through gh, for `DW_CODE_WAIT` seconds at most, with its prompts off.
 *
 * Once a call hit the limit, this call of `dw` asks no more, also for its other pages. What gh says on its error output is
 * read here and never shown or kept: it can hold a token.
 */
async function ask(reading: Reading, endpoint: string): Promise<RunResult> {
  const { dw } = reading
  const result = await runFor(reading, dw.tools.GH_BIN, ['api', endpoint], {
    env: { GH_PROMPT_DISABLED: '1', GH_NO_UPDATE_NOTIFIER: '1', GH_HOST: 'github.com' },
    stderr: 'pipe',
    limitMs: githubLimit(dw),
  })
  if (result.ended) dw.call.githubStopped = true
  return result
}

const repositoryPath = ({ owner, repo }: CodeLink): string =>
  `repos/${percentEncoded(owner)}/${percentEncoded(repo)}`

/** Reads the file of a link from GitHub. Called where no clone on this Mac gives it. */
export async function readFromGithub(reading: Reading, link: CodeLink): Promise<FileRead> {
  const { dw } = reading
  if (dw.call.githubStopped) return NO_ANSWER
  const answer = await ask(
    reading,
    `${repositoryPath(link)}/contents/${percentEncoded(link.path)}?ref=${percentEncoded(link.ref)}`,
  )
  if (answer.ended) return NO_ANSWER
  // The path itself, as dw go and dw doctor name it: gh's login and the network have no part in it
  if (answer.status === 127) return unread(`missing ${dw.tools.GH_BIN} (GH_BIN in scripts/tools)`)
  if (answer.status === 126) return unread(`cannot run ${dw.tools.GH_BIN} (GH_BIN in scripts/tools)`)
  return answer.status === 0 ? fileIn(answer.stdout) : refused(reading, link, answer)
}

/** Why gh gave no file. */
async function refused(reading: Reading, link: CodeLink, { stdout, stderr }: RunResult): Promise<FileRead> {
  const said = `${stdout}\n${stderr}`
  // GitHub answers 403 with the code too_large for a file over 1 MiB
  if (said.includes('too_large') || (stderr.includes('HTTP 403') && /too large/i.test(said))) return TOO_LARGE
  if (!stderr.includes('HTTP 404')) return FAILED
  if (!said.includes('No commit found for the ref')) {
    const hasCommit = await isOnGithub(reading, link)
    if (reading.dw.call.githubStopped) return NO_ANSWER
    if (hasCommit) return NOT_IN_COMMIT
  }
  return unread(
    'GitHub answered 404: the path or the commit is not there, or the account gh uses cannot read the repository',
  )
}

/** Whether GitHub has the commit of a link: a 404 for its file then means that the path is not in it, as in a clone. */
async function isOnGithub(reading: Reading, link: CodeLink): Promise<boolean> {
  const key = `${link.owner}/${link.repo}@${link.ref}`
  const known = reading.commits.get(key)
  if (known !== undefined) return known
  const { status } = await ask(reading, `${repositoryPath(link)}/commits/${percentEncoded(link.ref)}`)
  reading.commits.set(key, status === 0)
  return status === 0
}

/** The file in an answer of GitHub's contents API: an object of type file. A folder is an array, a link another type. */
function fileIn(answer: string): FileRead {
  let given: unknown
  try {
    given = JSON.parse(answer)
  } catch {
    return FAILED
  }
  if (typeof given !== 'object' || given === null || !('type' in given) || given.type !== 'file') {
    return NOT_A_FILE
  }
  const { size, encoding, content } = given as Record<string, unknown>
  const isSized = typeof size === 'number' && Number.isInteger(size)
  if (isSized && size > SIZE_LIMIT) return TOO_LARGE
  if (isSized && size > 0 && encoding !== 'base64') return FAILED
  if (typeof content !== 'string') return FAILED
  const text = content.replace(/\s+/g, '')
  const bytes = Buffer.from(text, 'base64')
  // Buffer passes over what is no base64: the bytes have to give the same text, and to be as many as GitHub says
  if (bytes.toString('base64') !== text || (isSized && size >= 0 && bytes.length !== size)) return FAILED
  return judged(bytes, 'gh')
}
