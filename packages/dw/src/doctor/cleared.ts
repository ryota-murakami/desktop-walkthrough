import { lstatSync, readdirSync } from 'node:fs'
import path from 'node:path'

import type { Dw } from '../dw.ts'
import { isFolder, isLink, works } from '../os/files.ts'

/**
 * What dw explain --clear has kept aside and nothing removes: the panel's pages in explain/cleared, where a start also keeps
 * a page its Record could not take, and the Records' archives. No line when there is none.
 *
 * Why: `dw` deletes none of them itself, as a page the Record could not keep comes back from there, and each can hold drafts.
 * So they are said instead of growing unseen.
 */
export function clearedLines(dw: Dw): string[] {
  const lines: string[] = []
  const cleared = path.join(dw.paths.explain, 'cleared')
  const panel = foldersIn(cleared, 'pages-').length
  if (panel > 0) {
    const size = Math.ceil(blocksOf(cleared) / 2)
    lines.push(
      `• ${panel} folder(s) of cleared panel pages (${size} KB) in ${cleared}: kept for recovery by dw explain --clear (and by dw go for a page its Record could not take); delete them once no page is needed`,
    )
  }
  const { records } = dw.paths
  const archives = foldersIn(records, '').flatMap((record) =>
    foldersIn(path.join(record, 'pages'), 'cleared-'),
  ).length
  if (archives > 0) {
    lines.push(
      `• ${archives} archive(s) of cleared pages in the records under ${records} (pages/cleared-<time>/): kept by dw explain --clear; delete the ones no longer needed`,
    )
  }
  return lines
}

/** The names in a folder; none when it cannot be listed. */
function namesIn(folder: string): string[] {
  let names: string[] = []
  works(() => (names = readdirSync(folder)))
  return names
}

/** The folders in FOLDER whose name begins with BEGIN, links left out. */
function foldersIn(folder: string, begin: string): string[] {
  return namesIn(folder)
    .filter((name) => name.startsWith(begin))
    .map((name) => path.join(folder, name))
    .filter((place) => isFolder(place) && !isLink(place))
}

/** The blocks of 512 bytes that a folder and everything in it take on the disk. */
function blocksOf(place: string): number {
  const stat = lstatSync(place, { throwIfNoEntry: false })
  if (stat === undefined) return 0
  const inside = stat.isDirectory() ? namesIn(place).map((name) => blocksOf(path.join(place, name))) : []
  return inside.reduce((sum, blocks) => sum + blocks, stat.blocks)
}
