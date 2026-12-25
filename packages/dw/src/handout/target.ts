import { createHash } from 'node:crypto'
import {
  type BigIntStats,
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  openSync,
  readSync,
  realpathSync,
} from 'node:fs'
import path from 'node:path'

import type { Dw } from '../dw.ts'
import { isFile, isFolder, isLink, isThere, readPlain } from '../os/files.ts'
import { printable, stopExport } from './stop.ts'

/**
 * The first bytes of every Handout: HANDOUT_HEAD of packages/handout/src/contract.ts and `handoutHead` of
 * handout/main.swift. scripts/check keeps the copies in step.
 */
export const HANDOUT_HEAD =
  '<!doctype html>\n<html lang="ja">\n<head>\n<meta charset="utf-8">\n<meta name="dw-handout" content="1">'

/** The file an export writes. */
export interface Target {
  file: string
  /** Its path as `dw` prints it */
  shown: string
}

/**
 * The target of an export: `--out`, from the folder of the caller, else handout.html in the Record.
 *
 * That folder has the name the caller gave it (`PWD`): links stay in it, and the path that is said is one the caller knows.
 * A folder that is gone has its name still, and `refuseTarget` finds nothing there.
 */
export function targetOf(dw: Dw, record: string, out: string | undefined): Target {
  const asked = out ?? path.join(record, 'handout.html')
  if (asked.startsWith('/')) return { file: asked, shown: printable(asked) }
  const folder = dw.env['PWD'] ?? process.cwd()
  // A shell that began in a folder without a name: `/` would stand for it
  if (folder === '') {
    stopExport(
      dw,
      'HANDOUT_OUT_EXISTS',
      `the folder dw was called in is gone, so ${printable(asked)} names no file: give --out a path from /`,
    )
  }
  const file = `${folder}/${asked}`
  return { file, shown: printable(file) }
}

/**
 * Ends the export for a target that can hold no Handout: a folder, a link, a pipe, or a file in a folder that is not there.
 *
 * Called before the locks of the export, so that a wrong path fails at once and leaves no lock file, and again under them:
 * another program may have put something there meanwhile. The renderer looks once more as it writes.
 */
export function refuseTarget(dw: Dw, { file, shown }: Target): void {
  const refuse = (why: string): never => stopExport(dw, 'HANDOUT_OUT_EXISTS', why)
  if (isFolder(file)) refuse(`${shown} is a folder: name a file`)
  if (!isFolder(path.dirname(file))) {
    refuse(`the folder of ${shown} does not exist: create it, or choose another --out`)
  }
  // A link would be replaced by a file, not the file it points to
  if (isLink(file)) refuse(`${shown} is a symbolic link: name the file itself`)
  // A pipe, a device or a socket is never read: reading a pipe waits for a writer for good
  if (isThere(file) && !isFile(file)) {
    refuse(`${shown} is not a regular file: it was left as it is; choose another --out`)
  }
}

/**
 * Ends the export when the target holds a file that is no Handout: such a file is never replaced.
 *
 * A Handout is a file that begins as one. The text of its marker somewhere else, in a page or a form, makes none. The file
 * is opened once, no link followed and no pipe waited for, and what is open is judged.
 */
export function refuseForeignFile(dw: Dw, { file, shown }: Target): void {
  if (!isThere(file) || firstBytes(file, HANDOUT_HEAD.length) === HANDOUT_HEAD) return
  stopExport(
    dw,
    'HANDOUT_OUT_EXISTS',
    `${shown} holds a file that is not a Handout: it was left as it is; choose another --out`,
  )
}

function firstBytes(file: string, length: number): string | undefined {
  let opened: number
  try {
    opened = openSync(file, constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW)
  } catch {
    return undefined
  }
  try {
    if (!fstatSync(opened).isFile()) return undefined
    const bytes = Buffer.alloc(length)
    return bytes.toString('latin1', 0, readSync(opened, bytes, 0, length, 0))
  } catch {
    return undefined
  } finally {
    closeSync(opened)
  }
}

/**
 * The lock file of an export for a Record or a target: two exports that write one file wait for each other, whatever path
 * leads there (`/tmp` and `/private/tmp`, a link to its folder). A link at the end of the path is not followed.
 */
export function exportLock(dw: Dw, kind: 'record' | 'target', file: string): string {
  const key = createHash('sha256').update(physicalPath(file)).digest('hex')
  return path.join(dw.paths.home, 'locks', `handout-${kind}-${key}.lock`)
}

function physicalPath(file: string): string {
  try {
    if (isFolder(file) && !isLink(file)) return realpathSync(file)
    return path.join(realpathSync(path.dirname(file)), path.basename(file))
  } catch {
    // No such folder: the path as it was given
    return file
  }
}

/** The target as it was when the export began, for the renderer: every number is a text, as JSON has no 64-bit numbers. */
export type TargetSnapshot =
  | { existed: false }
  | {
      existed: true
      dev?: string
      ino?: string
      size?: string
      mtimeSec?: string
      mtimeNsec?: string
      /** The SHA-256 of its bytes; null when it could not be read whole */
      digest: string | null
    }

/** The largest Handout that is read for its digest: `digestLimitBytes` in handout/main.swift. */
const DIGEST_LIMIT_BYTES = 512n * 1024n * 1024n

/**
 * Notes what the target holds before the pages are built and rendered: the renderer then keeps an edit made during the
 * export beside the new Handout, and does not write over it.
 *
 * Without a digest (a file too large, or one that changed while it was read) the renderer keeps the earlier Handout too.
 */
export function snapshotOf(file: string): TargetSnapshot {
  if (!isThere(file)) return { existed: false }
  const before = entryOf(file)
  if (!before) return { existed: true, digest: null }
  return {
    existed: true,
    dev: String(before.dev),
    ino: String(before.ino),
    size: String(before.size),
    mtimeSec: String(before.mtimeNs / 1_000_000_000n),
    mtimeNsec: String(before.mtimeNs % 1_000_000_000n).padStart(9, '0'),
    digest: digestOf(file, before),
  }
}

/**
 * Whether the target is another file than when the export began: its Handout took that place, or another program's file did.
 * Called when a signal ends the export.
 */
export function isReplaced({ file }: Target, snapshot: TargetSnapshot): boolean {
  const now = entryOf(file)
  return now !== undefined && !(snapshot.existed && snapshot.ino === String(now.ino))
}

/** A save, and a file moved away and back, change the time of the entry (ctime): what was read is then not what is there. */
function digestOf(file: string, before: BigIntStats): string | null {
  if (before.size > DIGEST_LIMIT_BYTES) return null
  const found = readPlain(file)
  const after = entryOf(file)
  if (found.kind !== 'read' || !after || BigInt(found.bytes.length) !== before.size) return null
  const isSame = (['dev', 'ino', 'size', 'mtimeNs', 'ctimeNs'] as const).every(
    (field) => before[field] === after[field],
  )
  return isSame ? createHash('sha256').update(found.bytes).digest('hex') : null
}

function entryOf(file: string): BigIntStats | undefined {
  try {
    return lstatSync(file, { bigint: true, throwIfNoEntry: false })
  } catch {
    return undefined
  }
}
