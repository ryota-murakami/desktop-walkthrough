import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync } from 'node:fs'
import path from 'node:path'

import { match } from 'ts-pattern'

import type { Dw } from '../dw.ts'
import { isFile, isLink, isThere, readJson, replaceFile, works } from '../os/files.ts'
import { objectOf } from '../os/json.ts'

/** A file that dw made inside a project of the user's. */
export interface PlaygroundFile {
  path: string
  /** The SHA-256 of its text when it was made, and when it was taken for ready */
  digest: string
  /** made: the agent still writes into it; ready: shown to the user with this digest; left: the user's now */
  state: 'made' | 'ready' | 'left'
}

const listFile = (record: string): string => path.join(record, 'playground/files.json')

/** The lock file of a Record's list. */
export const listLock = (record: string): string => path.join(record, 'playground/.dw-lock')

/** What is said of a list that cannot be read. */
export const unreadableList = (record: string): string => `${listFile(record)} cannot be read`

/**
 * The files dw made inside projects for this Record, none when there is no list yet; undefined when it cannot be read.
 *
 * A new list over one that cannot be read would forget files that stand in the user's projects.
 */
export function playgroundFiles(record: string): PlaygroundFile[] | undefined {
  const file = listFile(record)
  if (!isThere(file)) return []
  const value = readJson(file)
  if (!Array.isArray(value)) return undefined
  const files = value.map(fileOf)
  return files.every((one) => one !== undefined) ? files : undefined
}

function fileOf(value: unknown): PlaygroundFile | undefined {
  const { path: file, digest, state } = objectOf(value) ?? {}
  if (typeof file !== 'string' || typeof digest !== 'string') return undefined
  return state === 'made' || state === 'ready' || state === 'left' ? { path: file, digest, state } : undefined
}

/** Writes the list. False, with the one before it still there, when it cannot. */
export function keepPlaygroundFiles(record: string, files: readonly PlaygroundFile[]): boolean {
  return works(() => {
    mkdirSync(path.join(record, 'playground'), { recursive: true })
    replaceFile(listFile(record), `${JSON.stringify(files)}\n`)
  })
}

/** The SHA-256 of a file's text, '' when it cannot be read. */
export function playgroundDigest(file: string): string {
  let digest = ''
  works(() => (digest = createHash('sha256').update(readFileSync(file)).digest('hex')))
  return digest
}

/** Whether git tracks a path, also one that is deleted and not staged; `unknown` when git could not say. */
export async function trackedByGit(dw: Dw, file: string): Promise<'yes' | 'no' | 'unknown'> {
  const { status, stdout } = await dw.run(
    dw.tools.GIT_BIN,
    ['-C', path.dirname(file), 'ls-files', '--', path.basename(file)],
    { env: { GIT_LITERAL_PATHSPECS: '1' }, stderr: 'ignore' },
  )
  if (status !== 0) return 'unknown'
  return stdout.trim() === '' ? 'no' : 'yes'
}

/** How a noted file is now. */
export type FileNow =
  /** As the agent left it */
  | 'ready'
  | 'changed'
  | 'tracked'
  /** Git could not say whether it tracks it */
  | 'unknown'
  /** No plain file has its name */
  | 'other'
  | 'gone'

/** Looks at a noted file against the digest it was noted with. */
export async function fileNow(dw: Dw, { path: file, digest }: PlaygroundFile): Promise<FileNow> {
  if (!isThere(file)) return 'gone'
  if (isLink(file) || !isFile(file)) return 'other'
  return match(await trackedByGit(dw, file))
    .with('yes', () => 'tracked' as const)
    .with('unknown', () => 'unknown' as const)
    .with('no', () => (playgroundDigest(file) === digest ? ('ready' as const) : ('changed' as const)))
    .exhaustive()
}
