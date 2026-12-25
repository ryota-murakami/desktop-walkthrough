import type { FileRead } from './cache.ts'
import { cloneOf, commitIn, isFiltered } from './clones.ts'
import { readFromGithub } from './github.ts'
import { judged, NOT_A_FILE, NOT_IN_COMMIT, SIZE_LIMIT, TOO_LARGE } from './judge.ts'
import type { CodeLink } from './links.ts'
import { git, gitWord, type Reading } from './reading.ts'

/**
 * Reads the file of a link: from a clone on this Mac that has its commit, else from GitHub.
 *
 * Called by `readCode` for each file it does not have. Gives the clone too when it has the commit, whether or not it has
 * the path: its checkouts are looked for (`rememberCheckouts`).
 */
export async function readFile(
  reading: Reading,
  link: CodeLink,
): Promise<{ read: FileRead; clone: string | undefined }> {
  const clone = await cloneOf(reading, link.owner, link.repo)
  const commit = clone === undefined ? '' : await commitIn(reading, clone, link.ref)
  if (clone === undefined || commit === '') {
    return { read: await readFromGithub(reading, link), clone: undefined }
  }
  const read = await readFromClone(reading, clone, commit, link.path)
  return { read: read ?? (await readFromGithub(reading, link)), clone }
}

/** Reads a file at a commit by its object; undefined when the clone cannot give it, and GitHub is asked. */
async function readFromClone(
  reading: Reading,
  clone: string,
  commit: string,
  path: string,
): Promise<FileRead | undefined> {
  const listed = await git(reading, clone, ['ls-tree', commit, '--', `:(literal)${path}`])
  if (listed.status !== 0) return undefined
  if (listed.stdout === '') {
    // A clone made with a filter may lack the folder of the path
    return (await isFiltered(reading, clone)) ? undefined : NOT_IN_COMMIT
  }
  const [mode = '', , object = ''] = listed.stdout.split(/[ \t\n]/)
  // A link is 120000, a submodule 160000, a folder 040000
  if (!['100644', '100755'].includes(mode)) return NOT_A_FILE
  const size = await gitWord(reading, clone, ['cat-file', '-s', object])
  if (!/^[0-9]+$/.test(size)) return undefined
  if (Number(size) > SIZE_LIMIT) return TOO_LARGE
  const blob = await git(reading, clone, ['cat-file', 'blob', object], 'latin1')
  return blob.status === 0 ? judged(Buffer.from(blob.stdout, 'latin1'), 'clone') : undefined
}
