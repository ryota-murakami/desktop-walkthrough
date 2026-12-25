import { createHash } from 'node:crypto'
import { readFileSync, realpathSync } from 'node:fs'
import path from 'node:path'

import { match } from 'ts-pattern'

import type { Dw } from '../dw.ts'
import { die } from '../exit.ts'
import { isFile, readText, works } from '../os/files.ts'
import { listWindows } from '../windows/list.ts'
import { ideOf, type Ide } from './ide.ts'
import { findPasted, linesOf, type LineRange } from './text.ts'

const USAGE =
  'usage: dw code <file>:<from>[-<to>] --in <w-ID> | dw code <file> --match <text file> --in <w-ID>'

/** What dw code and dw note --code are given. A value that was not given is ''. */
export interface LinesAsk {
  /** `<file>:<from>[-<to>]`, or `<file>` with `match` */
  target: string
  window: string
  /** A file that holds the pasted lines */
  match: string
}

/** Lines of a file, and the window of the IDE to mark them in, all looked at. */
export interface LinesToMark extends LineRange {
  /** Absolute */
  file: string
  /** `w-21` */
  window: string
  pid: number
  ide: Ide
  /** The lines as an editor holds them */
  text: string
  /** Of the file as it was: dw code never changes it */
  digest: string
}

/** The SHA-256 of a file's bytes, '' when it cannot be read. */
export function digestOf(file: string): string {
  let digest = ''
  works(() => (digest = createHash('sha256').update(readFileSync(file)).digest('hex')))
  return digest
}

/**
 * Checks what dw code was asked for before anything is done: the file, the lines inside it, and a window of a JetBrains IDE.
 *
 * Ends the command with what is wrong. Called by dw code and dw note --code.
 */
export async function linesToMark(
  dw: Dw,
  { target, window: id, match: paste }: LinesAsk,
): Promise<LinesToMark> {
  if (target === '') die(USAGE)
  if (!id.startsWith('w-')) {
    die(
      'dw code needs --in <w-ID>: the window of the JetBrains IDE to mark the lines in (dw windows lists them)',
    )
  }
  const [, before = '', range = ''] = /^([^]*):([^:]*)$/.exec(target) ?? []
  const [, first, last = first] = /^([0-9]{1,7})(?:-([0-9]{1,7}))?$/.exec(range) ?? []
  const given = paste === '' ? before : target
  if (paste === '' && first === undefined) {
    die(
      `dw code takes <file>:<from>[-<to>] (like app/Foo.php:53-59), or <file> --match <text file>: not "${target}"`,
    )
  }
  if (!isFile(given)) die(`no such file: ${given} (a path from the current folder, or an absolute one)`)
  const file = path.join(realpathSync(path.dirname(given)), path.basename(given))
  const text = readText(file)
  const lines = text === undefined ? [] : linesOf(text)
  const { from, to } =
    paste === '' ? { from: Number(first), to: Number(last) } : pastedLines(file, text, paste)
  if (from < 1 || from > to || to > lines.length) {
    die(`lines ${from}-${to} are not in ${file}, which has ${lines.length} line(s)`)
  }
  const window = (await listWindows(dw, { short: true, of: id }))?.find((one) => one.id === id)
  if (!window) die(`there is no window ${id} (dw windows lists them; ids change when an app starts again)`)
  const ide = window.pid === undefined ? undefined : await ideOf(dw, window.pid)
  if (window.pid === undefined || !ide) {
    die(
      `${id} is a window of ${window.app || 'another app'}, not of a JetBrains IDE: dw code marks lines in a JetBrains IDE (PhpStorm, WebStorm)`,
    )
  }
  const wanted = lines.slice(from - 1, to).join('\n')
  return { file, from, to, window: id, pid: window.pid, ide, text: wanted, digest: digestOf(file) }
}

/** The one place of a file that a pasted text is. */
function pastedLines(file: string, text: string | undefined, paste: string): LineRange {
  if (!isFile(paste)) die(`no such file: ${paste} (--match takes a file that holds the pasted lines)`)
  const pasted = readText(paste)
  if (text === undefined || pasted === undefined) die(`${file} or ${paste} could not be read`)
  return match(findPasted(text, pasted))
    .with({ kind: 'empty' }, () => die(`the text in ${paste} is empty: nothing to find in ${file}`))
    .with({ kind: 'tooShort' }, () =>
      die(
        `one pasted line of fewer than 8 characters matches too much: paste more of ${file}, or give the lines as <file>:<from>-<to>`,
      ),
    )
    .with({ kind: 'places' }, ({ places }) => {
      const [place] = places
      if (!place) die(`the text in ${paste} is not in ${file}: nothing was marked`)
      if (places.length > 1) {
        const all = places.map(({ from, to }) => `L${from}-${to}`).join(', ')
        die(
          `the text in ${paste} is in ${file} more than once (${all}): give the lines as <file>:<from>-<to>`,
        )
      }
      return place
    })
    .exhaustive()
}
