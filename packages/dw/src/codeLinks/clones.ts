import { readdirSync } from 'node:fs'
import path from 'node:path'

import { isFolder, isThere, works } from '../os/files.ts'
import { rememberedClone, rememberPlace } from './cache.ts'
import { gitLimit } from './limits.ts'
import { isCommit } from './links.ts'
import { git, gitWord, runFor, type Reading } from './reading.ts'

/** `[<user>@]<host>` of a remote URL, its path, and whether the host may be a name of ~/.ssh/config. */
interface Remote {
  host: string
  path: string
  isSsh: boolean
}

/** The parts of a remote URL, in both forms git takes; undefined for one that cannot be GitHub's (a folder, `file:`). */
function remoteOf(url: string): Remote | undefined {
  const [, scheme, address] = /^([^:]*):\/\/(.*)$/.exec(url) ?? []
  if (scheme !== undefined && address !== undefined) {
    const kind = scheme.toLowerCase()
    const slash = address.indexOf('/')
    if (!['https', 'http', 'git', 'ssh'].includes(kind) || slash === -1) return undefined
    const host = address.slice(0, slash).replace(/^.*@/, '').replace(/:.*$/, '')
    return { host, path: address.slice(slash + 1), isSsh: kind === 'ssh' }
  }
  const colon = url.indexOf(':')
  if (colon === -1) return undefined
  const host = url.slice(0, colon).replace(/^.*@/, '')
  return { host, path: url.slice(colon + 1).replace(/^\//, ''), isSsh: true }
}

/**
 * Whether the remote URL of a clone is GitHub's and names exactly `<owner>/<repo>`: no other host, no longer path.
 *
 * Called for every folder that may be the clone, and for the repository a text without a link is held to.
 */
export async function isRemoteOf(
  reading: Reading,
  url: string,
  owner: string,
  repo: string,
): Promise<boolean> {
  const remote = remoteOf(url)
  if (!remote) return false
  const named = remote.path
    .toLowerCase()
    .replace(/\/+$/, '')
    .replace(/\.git$/, '')
    .replace(/\/+$/, '')
  if (named !== `${owner}/${repo}`.toLowerCase()) return false
  if (remote.host.toLowerCase() === 'github.com') return true
  return remote.isSsh && (await isGithubOverSsh(reading, remote.host))
}

/**
 * Whether an SSH host is GitHub, or a name for it in ~/.ssh/config. The name goes to ssh as it is written: its `Host`
 * patterns tell capitals apart.
 */
async function isGithubOverSsh(reading: Reading, host: string): Promise<boolean> {
  const { dw } = reading
  // One that begins with - would be an option of ssh
  if (host === '' || host.startsWith('-') || /\s/.test(host)) return false
  if (isGithub(host)) return true
  const config = dw.env['DW_SSH_CONFIG']
  const args = [...(config ? ['-F', config] : []), '-G', host]
  const { stdout } = await runFor(reading, dw.tools.SSH_BIN, args, {
    stderr: 'ignore',
    limitMs: gitLimit(dw),
  })
  return isGithub(/^hostname\s+(\S+)/im.exec(stdout)?.[1] ?? '')
}

const isGithub = (host: string): boolean => ['github.com', 'ssh.github.com'].includes(host.toLowerCase())

/** What the origin of the repository in a folder is, '' for none. */
export function originOf(reading: Reading, folder: string): Promise<string> {
  return gitWord(reading, folder, ['config', '--get', 'remote.origin.url'])
}

/**
 * The folders a clone may be in around a folder: the main working tree of the repository it is in, then each folder
 * beside that one that holds a .git, by name.
 *
 * A linked worktree leads to its main working tree, whose .git folder they share. Called once for a reading and folder.
 */
export async function candidates(reading: Reading, folder: string): Promise<string[]> {
  const shared = await gitWord(reading, folder, ['rev-parse', '--path-format=absolute', '--git-common-dir'])
  if (!path.isAbsolute(shared)) return []
  const main = path.dirname(shared)
  const beside = path.dirname(main)
  if (main === '/') return []
  if (beside === '/') return [main]
  let names: string[] = []
  works(() => (names = readdirSync(beside)))
  const others = names
    .filter((name) => !name.startsWith('.') && !name.includes('\n'))
    .map((name) => path.join(beside, name))
    .filter((one) => one !== main && isFolder(one) && isThere(path.join(one, '.git')))
  return [main, ...others.toSorted()]
}

/**
 * The clone of `<owner>/<repo>` on this Mac, looked for once in a reading; undefined when there is none.
 *
 * It is the first whose origin names the repository, of: the clone that holds the file a Note marks (the reader has that
 * file open, and `dw` may run far from it), the one remembered, then the folders around that file and around the current
 * folder. The one found is remembered.
 */
export async function cloneOf(reading: Reading, owner: string, repo: string): Promise<string | undefined> {
  const repository = `${owner}/${repo}`
  if (!reading.clones.has(repository)) reading.clones.set(repository, await findClone(reading, owner, repo))
  return reading.clones.get(repository)
}

async function findClone(reading: Reading, owner: string, repo: string): Promise<string | undefined> {
  const { dw, marked } = reading
  const repository = `${owner}/${repo}`
  const remembered = rememberedClone(dw, repository)
  reading.around ??= await candidates(reading, '.')
  const first = [marked[0], remembered].filter((one) => one !== undefined)
  for (const folder of new Set([...first, ...marked, ...reading.around])) {
    if (!(await isRemoteOf(reading, await originOf(reading, folder), owner, repo))) continue
    if (folder !== remembered) await rememberPlace(reading, 'clones.tsv', repository, folder)
    return folder
  }
  return undefined
}

/**
 * The commit a ref names in a clone, '' for one it does not have.
 *
 * A tag or a branch is origin's: a local branch with commits that were not pushed never stands for GitHub's.
 */
export async function commitIn(reading: Reading, clone: string, ref: string): Promise<string> {
  const names = isCommit(ref) ? [ref] : [`refs/remotes/origin/${ref}`, `refs/tags/${ref}`]
  for (const name of names) {
    const commit = await gitWord(reading, clone, ['rev-parse', '--verify', '--quiet', `${name}^{commit}`])
    if (commit !== '') return commit
  }
  return ''
}

/** Whether a clone was made with a filter: it holds a commit without all its files. git records the remote with the rest. */
export async function isFiltered(reading: Reading, clone: string): Promise<boolean> {
  const { stdout } = await git(reading, clone, [
    'config',
    '--get-regexp',
    String.raw`^(extensions\.partialclone|remote\..*\.promisor)$`,
  ])
  return stdout !== ''
}
