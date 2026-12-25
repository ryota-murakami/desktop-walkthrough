import path from 'node:path'

import type { Dw } from '../dw.ts'
import { Exit } from '../exit.ts'
import { readObject, objectOf } from '../os/json.ts'
import { recordDir } from '../record/store.ts'
import type { ActionFile, DiffAction } from './map.ts'

/** A file of the pull request. */
export interface DiffFile {
  path: string
  /** GitHub's word: `added`, `modified`, `removed`, `renamed` */
  status: string
  /** Its path before it was renamed */
  previous: string | null
  additions: number
  deletions: number
  /** Null for a file without a text diff, such as a picture */
  patch: string | null
}

/** The Diff Walkthrough of a Record, as its diff.json holds it. */
export interface DiffRecord {
  version: 1
  pr: {
    url: string
    owner: string
    repo: string
    number: number
    title: string | null
    /** The commit its files are of */
    head: string
  }
  /** Seconds a file has before the next one comes out */
  pace: number
  files: DiffFile[]
  /** The paths that a glob of --exclude took out */
  excluded: string[]
  steps: DiffAction[]
  /** The paths of the files the user has seen */
  shown: string[]
}

/** The path of the running walkthrough's diff.json. Ends the command when none is being recorded. */
export function diffFile(dw: Dw): string {
  const record = recordDir(dw)
  if (record === undefined) {
    throw new Exit(1, 'dw diff: no walkthrough is being recorded: start one with dw go <name>')
  }
  return path.join(record, 'diff.json')
}

/** The lock that guards the count of files shown. */
export const diffLock = (dw: Dw): string => path.join(dw.paths.home, '.diff-lock')

/** Reads a diff.json; undefined when it is none that dw wrote. */
export function readDiff(file: string): DiffRecord | undefined {
  const value = readObject(file)
  const pr = objectOf(value?.['pr'])
  if (!value || !pr) return undefined
  const { files, excluded, steps, shown, pace } = value
  const { url, owner, repo, number, title, head } = pr
  if (typeof url !== 'string' || typeof owner !== 'string' || typeof repo !== 'string') return undefined
  if (typeof number !== 'number' || typeof head !== 'string' || typeof pace !== 'number') return undefined
  const read = {
    files: listOf(files, diffFileOf),
    excluded: listOf(excluded, stringOf),
    steps: listOf(steps, actionOf),
    shown: listOf(shown, stringOf),
  }
  if (!read.files || !read.excluded || !read.steps || !read.shown) return undefined
  return {
    version: 1,
    pr: { url, owner, repo, number, title: typeof title === 'string' ? title : null, head },
    pace,
    files: read.files,
    excluded: read.excluded,
    steps: read.steps,
    shown: read.shown,
  }
}

/** A list whose every entry READ knows; undefined otherwise. Called for diff.json and for GitHub's answers. */
export function listOf<Entry>(
  value: unknown,
  read: (entry: unknown) => Entry | undefined,
): Entry[] | undefined {
  if (!Array.isArray(value)) return undefined
  const entries = value.map(read)
  return entries.every((entry) => entry !== undefined) ? entries : undefined
}

const stringOf = (value: unknown): string | undefined => (typeof value === 'string' ? value : undefined)

function diffFileOf(value: unknown): DiffFile | undefined {
  const { path: name, status, previous, additions, deletions, patch } = objectOf(value) ?? {}
  if (typeof name !== 'string' || typeof status !== 'string') return undefined
  return {
    path: name,
    status,
    previous: stringOf(previous) ?? null,
    additions: typeof additions === 'number' ? additions : 0,
    deletions: typeof deletions === 'number' ? deletions : 0,
    patch: stringOf(patch) ?? null,
  }
}

function actionOf(value: unknown): DiffAction | undefined {
  const { title, spec, files } = objectOf(value) ?? {}
  const read = listOf(files, actionFileOf)
  return typeof title === 'string' && typeof spec === 'string' && read
    ? { title, spec, files: read }
    : undefined
}

function actionFileOf(value: unknown): ActionFile | undefined {
  const { path: name, role, at } = objectOf(value) ?? {}
  if (typeof name !== 'string' || typeof role !== 'string') return undefined
  return { path: name, role, ...(typeof at === 'string' ? { at } : {}) }
}

/** `20/54 files`: how many of the pull request's files were shown. */
export function shownCount({ shown, files }: DiffRecord): string {
  return `${shown.length}/${files.length} files`
}

/** Whether a text is a pace a page can take: 0.5 to 30 seconds. */
export function isPace(text: string): boolean {
  return /^[0-9]+(?:\.[0-9]+)?$/.test(text) && Number(text) >= 0.5 && Number(text) <= 30
}
