import path from 'node:path'

import { cloneOf, commitIn, isRemoteOf, originOf } from './clones.ts'
import { lookFor, type Found } from './declarations.ts'
import { namesLimit } from './limits.ts'
import { isCommit, type CodeLink } from './links.ts'
import type { PlainName } from './names.ts'
import { checkTime, gitWord, SearchEnded, type Reading } from './reading.ts'

/** Where the report stands and what the agent is told to do. */
export interface NamesAsked {
  /** `note` or `explainer: page 12` */
  where: string
  /** How the text is shown again: `text again`, `page again (--page 12)` */
  again: string
  /** The file whose lines a Note marks (dw note --code) */
  markedFile: string | undefined
}

/**
 * Says which names a text leaves as plain inline code though the repository it is about declares them (issue 203):
 *
 *     note: 2 names of acme/shop are plain inline code, not code links. Show the text again with each as a link:
 *       - [`OrderExport`](https://github.com/acme/shop/blob/<commit>/src/Export/OrderExport.php#L12)
 *       - `authorize()`: declared in 14 places
 *
 * SKILL.md asks for a code link at every mention, and a walkthrough showed a Note without one that `dw` had nothing to say
 * about. It is a report: a name it misses (a dependency's, a form it does not know) still wants its link.
 *
 * The agent waits for it at every Note and page: the whole search ends at `DW_CODE_NAMES_WAIT`, or with the time for code
 * reads when that comes first, whatever part of it is slow. A search that did not end, or that git failed, says so in one
 * line and shows nothing it had: half a report would read as a whole one. Called by `readCode` once the links are read.
 */
export async function plainNamesReport(
  reading: Reading,
  names: readonly PlainName[],
  links: readonly CodeLink[],
  asked: NamesAsked,
): Promise<string> {
  const { dw, deadline } = reading
  const until = Math.min(dw.now() + namesLimit(dw), deadline)
  try {
    return await search({ ...reading, until }, names, links, asked)
  } catch (error) {
    if (!(error instanceof SearchEnded)) throw error
    return `${asked.where}: names left as plain inline code were not looked for (${error.message}): look for them yourself\n`
  }
}

/**
 * Looks for the names at each commit the text links code of. A text without a code link is held to the repository of the
 * lines it marks, else to the one `dw` runs in, both at the commit that is checked out.
 *
 * Only a clone on this Mac is searched, and a name one commit declares is not looked for in the next: the search has no
 * time for more, and its report says which commits were not asked.
 */
async function search(
  reading: Reading,
  names: readonly PlainName[],
  links: readonly CodeLink[],
  asked: NamesAsked,
): Promise<string> {
  checkTime(reading)
  if (links.length === 0) return searchCheckedOut(reading, names, asked)
  const commits = new Map(links.map((link) => [`${link.owner}/${link.repo}@${link.ref}`, link]))
  const notAsked = new Set(commits.keys())
  let report = ''
  let left = names
  for (const [key, link] of commits) {
    if (left.length === 0) break
    const clone = await cloneOf(reading, link.owner, link.repo)
    const commit = clone === undefined ? '' : await commitIn(reading, clone, link.ref)
    if (clone === undefined || commit === '') continue
    notAsked.delete(key)
    const repository = `${link.owner}/${link.repo}`
    const linked = new Set(
      links.filter((one) => `${one.owner}/${one.repo}` === repository).map((one) => one.path),
    )
    const found = await lookFor(reading, left, { clone, repository, commit, linked })
    const others = [...notAsked].map((one) => shortCommit(commits.get(one)!))
    report += reportOf(found, repository, asked, others)
    left = found.left
  }
  return report
}

async function searchCheckedOut(
  reading: Reading,
  names: readonly PlainName[],
  asked: NamesAsked,
): Promise<string> {
  const folder = asked.markedFile === undefined ? '.' : path.dirname(asked.markedFile)
  const clone = await gitWord(reading, folder, ['rev-parse', '--show-toplevel'])
  if (clone === '') return ''
  const url = (await originOf(reading, clone)).replace(/\/$/, '')
  const [, owner = '', repo = ''] = /([^/:]+)\/([^/]+?)(?:\.git)?$/.exec(url) ?? []
  if (!(await isRemoteOf(reading, url, owner, repo))) return ''
  const commit = await gitWord(reading, clone, ['rev-parse', '--verify', '--quiet', 'HEAD^{commit}'])
  if (commit === '') return ''
  const repository = `${owner}/${repo}`.toLowerCase()
  const found = await lookFor(reading, names, { clone, repository, commit, linked: new Set() })
  return reportOf(found, repository, asked, [])
}

const shortCommit = ({ owner, repo, ref }: CodeLink): string =>
  `${owner}/${repo} at ${isCommit(ref) ? ref.slice(0, 7) : ref}`

/**
 * What the search at one commit has to say, '' for nothing.
 *
 * @param others - The linked commits that were not asked: one of them can declare a name too, and the text can mean it.
 */
function reportOf({ said }: Found, repository: string, asked: NamesAsked, others: readonly string[]): string {
  if (said.length === 0) return ''
  const [names, links, each] =
    said.length > 1
      ? [`${said.length} names of ${repository} are`, 'code links', 'each']
      : [`1 name of ${repository} is`, 'a code link', 'it']
  const missing =
    others.length === 0
      ? ''
      : ` (not looked for in ${others.join(', ')}, which the text links too: link the one you mean)`
  return [
    `${asked.where}: ${names} plain inline code, not ${links}. Show the ${asked.again} with ${each} as a link${missing}:\n`,
    ...said.map((one) => `  - ${one}\n`),
  ].join('')
}
