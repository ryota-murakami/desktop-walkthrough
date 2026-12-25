import { constants, copyFileSync, mkdirSync, renameSync, rmSync } from 'node:fs'
import path from 'node:path'

import { match } from 'ts-pattern'

import type { Dw } from '../dw.ts'
import { errorCode, isFile, isFolder, isThere, works } from '../os/files.ts'
import { holdLock } from '../os/lock.ts'
import { journalTo } from '../record/store.ts'
import {
  fileNow,
  keepPlaygroundFiles,
  listLock,
  playgroundDigest,
  playgroundFiles,
  unreadableList,
  type PlaygroundFile,
} from './list.ts'

/** What became of one noted file. */
type Fate =
  /** It is in the Record, or was gone already: the list forgets it */
  | { kind: 'away' }
  /** The user's now: never looked at again */
  | { kind: 'theirs'; why: string }
  /** Only this try failed */
  | { kind: 'later'; why: string }

/**
 * Moves the files dw made inside projects into the Record (playground/away): those that are not ready yet, and with ALL
 * those as the agent left them too (issue 238). False when one has to be tried again, or the list cannot be read.
 *
 * Why it exists: the walkthrough leaves the user's projects as they were. Nothing is deleted, so a wrong move loses nothing.
 * A file the user changed, git tracks, or something else in its place stays, and is named once. Called by dw playground
 * clear, and with ALL by dw end and by a dw go that takes over, before they let go of the Record.
 */
export async function putAway(dw: Dw, record: string, all = false): Promise<boolean> {
  if (!isFolder(path.join(record, 'playground'))) return true
  const lock = await holdLock(dw, listLock(record), { wait: 5 })
  if (!lock) return false
  try {
    const files = playgroundFiles(record)
    if (!files) {
      dw.err(`dw playground: ${unreadableList(record)}, so its files stay in the projects\n`)
      return false
    }
    const rest: PlaygroundFile[] = []
    let isDone = true
    for (const file of files) {
      if (file.state === 'left' || (file.state === 'ready' && !all)) {
        rest.push(file)
        continue
      }
      const fate = await putOneAway(dw, record, file)
      if (fate.kind === 'away') continue
      dw.out(`playground: left ${file.path} (${fate.why})\n`)
      if (fate.kind === 'later') isDone = false
      rest.push(fate.kind === 'later' ? file : { ...file, state: 'left' })
    }
    return keepPlaygroundFiles(record, rest) && isDone
  } finally {
    lock.release()
  }
}

async function putOneAway(dw: Dw, record: string, file: PlaygroundFile): Promise<Fate> {
  const now = await fileNow(dw, file)
  return match(now)
    .returnType<Fate>()
    .with('gone', () => ({ kind: 'away' }))
    .with('tracked', () => ({ kind: 'theirs', why: 'git tracks it now' }))
    .with('unknown', () => ({ kind: 'later', why: 'git could not say whether it tracks it' }))
    .with('other', () => ({ kind: 'theirs', why: 'it is no plain file any more' }))
    .with('ready', () => moveAway(dw, record, file))
    .with('changed', () =>
      // Nobody was shown a file that is not ready: what is in it is the agent's
      file.state === 'made' ? moveAway(dw, record, file) : { kind: 'theirs', why: 'it was changed since' },
    )
    .exhaustive()
}

function moveAway(dw: Dw, record: string, { path: from, digest, state }: PlaygroundFile): Fate {
  const folder = path.join(record, 'playground/away')
  const place = (n: number): string => path.join(folder, `${n}-${path.basename(from)}`)
  let n = 1
  while (isThere(place(n))) n++
  const to = place(n)
  const moved = works(() => {
    mkdirSync(folder, { recursive: true })
    moveFile(from, to)
  })
  if (!moved || !isFile(to) || isThere(from)) return { kind: 'later', why: 'it could not be moved' }
  // An edit saved between the look and the move came along: it goes back
  if (state === 'ready' && playgroundDigest(to) !== digest) {
    if (!isThere(from)) works(() => moveFile(to, from))
    return {
      kind: 'theirs',
      why: `it was changed since${isThere(to) ? `; its copy is ${to}` : ''}`,
    }
  }
  dw.out(`playground: moved ${from} to ${to}\n`)
  // The README's resume point may name the old place: whoever takes the Record up finds the new one here
  journalTo(
    dw,
    record,
    `🛝 Playground のファイルを記録へ移しました：${from} → playground/away/${path.basename(to)}`,
  )
  return { kind: 'away' }
}

/** Moves a file, also to another volume. Throws, with the file where it was, when it cannot. */
function moveFile(from: string, to: string): void {
  try {
    renameSync(from, to)
  } catch (error) {
    if (errorCode(error) !== 'EXDEV') throw error
    copyFileSync(from, to, constants.COPYFILE_EXCL)
    rmSync(from)
  }
}
