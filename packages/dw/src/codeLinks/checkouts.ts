import { realpathSync } from 'node:fs'

import { isFolder, works } from '../os/files.ts'
import { rememberedKeys, rememberRows } from './cache.ts'
import { cloneOf, isRemoteOf } from './clones.ts'
import { hasControlCharacter, isCommit, type CodeLink } from './links.ts'
import { git, type Checkout, type Reading } from './reading.ts'

/**
 * Writes the rows of worktrees.tsv for a link at a full commit: which checkouts of its clone have the commit, so that the
 * HUD opens the file of the worktree a pull request is checked out in, and not the clone's, which may be on another
 * branch (issue 216).
 *
 * The rows, best first, as the HUD takes the first that counts and has the file:
 *
 * - for each commit that is checked out somewhere: the checkout `dw` runs in, then the others as git lists them, the
 *   clone's main working tree first;
 * - for the link's commit when no checkout is at it: the clone alone when its branch holds the commit (a link to the code
 *   before a change is no reason to open a task's worktree), else the worktrees whose branch holds it: the one `dw` runs
 *   in, then the one with the fewest commits past it.
 *
 * git lists the checkouts once for a clone, and is asked for the branches once for a commit, never under the code lock. A
 * clone that git cannot list changes nothing. A tag or a branch moves: a link to one asks for nothing. Called by
 * `readCode` after it read a file from a clone, and by `rememberKeptCheckouts`.
 */
export async function rememberCheckouts(reading: Reading, clone: string, link: CodeLink): Promise<void> {
  if (!isCommit(link.ref)) return
  const commit = link.ref.toLowerCase()
  const repository = `${link.owner}/${link.repo}`
  if (reading.asked.has(`${repository}@${commit}`)) return
  reading.asked.add(`${repository}@${commit}`)
  if (!reading.checkouts.has(repository)) {
    reading.checkouts.set(repository, await listCheckouts(reading, clone))
  }
  const checkouts = reading.checkouts.get(repository)
  if (!checkouts) return
  const row = (at: string, { folder, head }: Checkout): string => `${repository}@${at}\t${folder}\t${head}`
  const rows: string[] = []
  for (const at of new Set(checkouts.map((one) => one.commit))) {
    const here = checkouts.filter((one) => one.commit === at)
    rows.push(...here.toSorted((one, other) => hereFirst(one, other)).map((one) => row(at, one)))
  }
  if (!checkouts.some((one) => one.commit === commit)) {
    rows.push(...(await holdersOf(reading, clone, commit, checkouts)).map((one) => row(commit, one)))
  }
  await rememberRows(reading, repository, rows, checkouts)
}

/**
 * Looks for the checkouts of the links whose code was kept already, for which git was asked nothing. Two kinds want it:
 *
 * - a link of the repository that the marked lines are in: its code may have come from GitHub or from another clone, and
 *   the file the HUD opens is the one in the clone the reader has open;
 * - a link whose commit has no row though a clone is remembered: a listing drops a row while its folder has another branch
 *   checked out, a worktree can be made later, and another link of this reading can have been the first to find the clone.
 *
 * Called by `readCode` once its files are read. Nothing is asked past the deadline.
 */
export async function rememberKeptCheckouts(reading: Reading, links: readonly CodeLink[]): Promise<void> {
  const { deadline, dw, markedUrl } = reading
  const clones = rememberedKeys(dw, 'clones.tsv')
  const rows = rememberedKeys(dw, 'worktrees.tsv')
  // One question for each commit, however many of its files are linked
  const commits = new Map(links.map((link) => [`${link.owner}/${link.repo}@${link.ref}`, link]))
  for (const link of commits.values()) {
    if (!isCommit(link.ref)) continue
    const repository = `${link.owner}/${link.repo}`
    const isLost = clones.has(repository) && !rows.has(`${repository}@${link.ref.toLowerCase()}`)
    const isMarked = (): Promise<boolean> => isRemoteOf(reading, markedUrl, link.owner, link.repo)
    if (!isLost && !(markedUrl !== '' && (await isMarked()))) continue
    if (dw.now() >= deadline) return
    const clone = await cloneOf(reading, link.owner, link.repo)
    if (clone !== undefined) await rememberCheckouts(reading, clone, link)
  }
}

/**
 * The checkouts of a clone, as git lists them; undefined when git cannot.
 *
 * A folder that cannot be opened is no checkout, whatever git still records of it: a worktree whose folder is gone (git
 * never calls a locked one prunable), a bare repository, one on a branch with no commit yet, and one whose name holds a
 * tab or a line break, as it cannot be a row (issue 217).
 */
async function listCheckouts(reading: Reading, clone: string): Promise<Checkout[] | undefined> {
  const { status, stdout } = await git(reading, clone, ['worktree', 'list', '--porcelain', '-z'])
  if (status !== 0 || stdout === '') return undefined
  const here = `${process.cwd()}/`
  const listed = stdout.split('\0\0').flatMap((record) => {
    const checkout = checkoutOf(record.split('\0'))
    return checkout ? [{ ...checkout, real: realFolder(checkout.folder) }] : []
  })
  // A worktree can lie inside the clone: the deepest folder dw runs in is the one
  const [own] = listed
    .filter(({ real }) => here.startsWith(`${real}/`))
    .toSorted((one, other) => other.real.length - one.real.length)
  return listed.map(({ folder, head, commit, real }) => ({
    folder,
    head,
    commit,
    isHere: real === own?.real,
    isClone: real === realFolder(clone),
  }))
}

/** One record of the listing: `worktree <folder>`, `HEAD <commit>`, then branch, detached, bare, locked or prunable. */
function checkoutOf(lines: readonly string[]): { folder: string; head: string; commit: string } | undefined {
  const field = (name: string): string | undefined =>
    lines.find((line) => line.startsWith(`${name} `))?.slice(name.length + 1)
  const folder = field('worktree')
  const commit = field('HEAD')
  if (lines.some((line) => /^prunable(?: |$)/.test(line))) return undefined
  if (folder === undefined || hasControlCharacter(folder) || !isFolder(folder)) return undefined
  if (commit === undefined || !/^[0-9a-f]{40}$/.test(commit) || /^0+$/.test(commit)) return undefined
  return { folder, commit, head: field('branch') ?? commit }
}

function realFolder(folder: string): string {
  let real = folder
  works(() => (real = realpathSync(folder)))
  return real
}

const hereFirst = (one: Checkout, other: Checkout): number => Number(other.isHere) - Number(one.isHere)

/** The checkouts whose branch holds a commit that none of them is at, best first (`rememberCheckouts`). */
async function holdersOf(
  reading: Reading,
  clone: string,
  commit: string,
  checkouts: readonly Checkout[],
): Promise<Checkout[]> {
  const form = `%(ahead-behind:${commit}) %(refname)`
  const args = ['for-each-ref', `--contains=${commit}`, `--format=${form}`, 'refs/heads']
  const { status, stdout } = await git(reading, clone, args)
  // The commits that each branch has past the commit
  const past = new Map<string, number>()
  for (const line of status === 0 ? stdout.split('\n') : []) {
    const [, ahead, branch] = /^(\d+) \d+ (.+)$/.exec(line) ?? []
    if (branch !== undefined) past.set(branch, Number(ahead))
  }
  const holders = checkouts.filter(({ head }) => past.has(head))
  const clones = holders.filter(({ isClone }) => isClone)
  if (clones.length > 0) return clones
  return holders.toSorted(
    (one, other) => hereFirst(one, other) || past.get(one.head)! - past.get(other.head)!,
  )
}
