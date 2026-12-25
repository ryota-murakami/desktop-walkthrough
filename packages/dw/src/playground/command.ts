import { mkdirSync, readdirSync, realpathSync, writeFileSync } from 'node:fs'
import path from 'node:path'

import type { Dw } from '../dw.ts'
import { die } from '../exit.ts'
import { fileSize, isFile, isFolder, isLink, isThere, remove, works } from '../os/files.ts'
import { holdLock } from '../os/lock.ts'
import { journal, recordDir } from '../record/store.ts'
import { putAway } from './away.ts'
import {
  fileNow,
  keepPlaygroundFiles,
  listLock,
  playgroundDigest,
  playgroundFiles,
  trackedByGit,
  unreadableList,
} from './list.ts'

const USAGE = 'usage: dw playground new "<name>" | file <path> | ready | list | clear'

/**
 * `dw playground new "<name>" | file <path> | ready | list | clear`: where the agent puts what runs the code explained
 * (issue 238). See references/playground.md.
 */
export async function playground(dw: Dw, args: string[]): Promise<number> {
  const [verb = '', name = ''] = args
  const takesName = verb === 'new' || verb === 'file'
  if (!takesName && !['ready', 'list', 'clear'].includes(verb)) die(USAGE)
  if (args.length !== (takesName ? 2 : 1) || (takesName && name === '')) die(USAGE)
  const record = recordDir(dw)
  if (record === undefined) die('dw playground: no walkthrough runs. Fix: dw go first')
  if (verb === 'new') makeFolder(dw, record, name)
  else if (verb === 'file') await makeFile(dw, record, name)
  else if (verb === 'ready') await takeAsReady(dw, record)
  else if (verb === 'list') await list(dw, record)
  else if (!(await putAway(dw, record))) die('dw playground: not everything was put away')
  return 0
}

/** `new`: a folder of its own in the Record, also for a name that was used before. */
function makeFolder(dw: Dw, record: string, name: string): void {
  const all = path.join(record, 'playground')
  const slug =
    [
      ...name
        .replace(/[/:\p{Cc}]+/gu, '-')
        .replace(/\s+/g, '-')
        .replace(/^[-.]+|-+$/g, ''),
    ]
      .slice(0, 60)
      .join('') || 'playground'
  // mkdir says whether this call made it: two calls at once get two folders
  const makes = (n: number): boolean =>
    works(() => {
      mkdirSync(all, { recursive: true })
      if (readdirSync(all).some((entry) => entry.startsWith(`${n}-`))) throw new Error('taken')
      mkdirSync(path.join(all, `${n}-${slug}`))
    })
  let n = 1
  while (!makes(n)) if (++n > 999) die(`dw playground: no folder could be made in ${all}`)
  journal(dw, `🛝 Playground「${name}」 → playground/${n}-${slug}`)
  dw.out(`${path.join(all, `${n}-${slug}`)}\n`)
}

/**
 * `file`: one new, empty file inside a project, for a runner that finds tests only there. Never over anything that is
 * there, so that clearing up can never take a file of the user's.
 */
async function makeFile(dw: Dw, record: string, given: string): Promise<void> {
  const nothing = 'Nothing was written'
  const name = given.slice(given.lastIndexOf('/') + 1)
  if (['', '.', '..'].includes(name)) die(USAGE)
  let parent = ''
  works(() => (parent = realpathSync(path.dirname(given))))
  if (!isFolder(parent)) die(`dw playground: the folder of ${given} is not there. ${nothing}`)
  const file = path.join(parent, name)
  // Such a name would break the line that names the file
  if (/[\p{Cc}\\]/u.test(given + file)) {
    die(`dw playground: a path with a control character or a backslash cannot be kept. ${nothing}`)
  }
  const inside = await dw.run(dw.tools.GIT_BIN, ['-C', parent, 'rev-parse', '--is-inside-work-tree'], {
    stderr: 'ignore',
  })
  if (inside.stdout.trim() !== 'true') {
    die(`dw playground: ${file} is in no git checkout: use dw playground new. ${nothing}`)
  }
  if (isThere(file)) die(`dw playground: ${file} is there already. ${nothing}`)
  if ((await trackedByGit(dw, file)) !== 'no') {
    die(`dw playground: ${file} is a file git tracks (deleted now), or git could not say. ${nothing}`)
  }
  works(() => mkdirSync(path.join(record, 'playground'), { recursive: true }))
  const lock = await holdLock(dw, listLock(record))
  if (!lock) die(`dw playground: the Record's list is not free. ${nothing}`)
  try {
    // A dw go or dw end since has put this Record's files away already: one more would stay in the project
    if (recordDir(dw) !== record) die(`dw playground: the walkthrough changed meanwhile. ${nothing}`)
    const files = playgroundFiles(record)
    if (!files) die(`dw playground: ${unreadableList(record)}. ${nothing}`)
    // Made by this call or not at all
    if (!works(() => writeFileSync(file, '', { flag: 'wx' }))) {
      die(`dw playground: ${file} cannot be made. ${nothing}`)
    }
    const noted = { path: file, digest: playgroundDigest(file), state: 'made' as const }
    if (!keepPlaygroundFiles(record, [...files.filter((one) => one.path !== file), noted])) {
      if (fileSize(file) === 0) works(() => remove(file))
      die(`dw playground: ${file} could not be noted in the Record, so it was removed again`)
    }
  } finally {
    lock.release()
  }
  journal(dw, `🛝 Playground のファイルを作りました：${file}`)
  dw.out(`playground: made ${file} (empty). Write into it, run it, then dw playground ready\n`)
}

/** `ready`: takes the files as they are now for the agent's. Once only: what changes in one afterwards is the user's. */
async function takeAsReady(dw: Dw, record: string): Promise<void> {
  if (!isFolder(path.join(record, 'playground'))) {
    dw.out('playground: nothing was prepared\n')
    return
  }
  const lock = await holdLock(dw, listLock(record))
  if (!lock) die("dw playground: the Record's list is not free")
  try {
    const files = playgroundFiles(record)
    if (!files) die(`dw playground: ${unreadableList(record)}`)
    const taken = files.map((one) =>
      one.state === 'made' && isFile(one.path) && !isLink(one.path)
        ? { ...one, digest: playgroundDigest(one.path), state: 'ready' as const }
        : one,
    )
    if (!keepPlaygroundFiles(record, taken)) die("dw playground: the Record's list could not be written")
  } finally {
    lock.release()
  }
  await list(dw, record)
}

/** `list`: the folders in the Record, then each file inside a project and how it is now. */
async function list(dw: Dw, record: string): Promise<void> {
  const all = path.join(record, 'playground')
  let names: string[] = []
  works(() => (names = readdirSync(all)))
  for (const name of names.toSorted()) {
    const folder = path.join(all, name)
    if (name !== 'away' && isFolder(folder) && !isLink(folder)) dw.out(`${folder}\n`)
  }
  const files = playgroundFiles(record)
  if (!files) die(`dw playground: ${unreadableList(record)}`)
  for (const file of files) {
    dw.out(`${file.state === 'ready' ? await fileNow(dw, file) : file.state}\t${file.path}\n`)
  }
}
