import path from 'node:path'

import type { Dw } from '../dw.ts'
import { firstLine, isFile, readJson } from '../os/files.ts'
import { fieldsOf } from '../os/json.ts'
import { indexFile, panelPage, readPanel } from './panel.ts'

/**
 * The page the reader has before them (`top`), or the one under every stacked page (`base`), as the HUD wrote it into
 * explain/on-screen (`7 4`); undefined when no HUD said it.
 *
 * Called by dw explain, which waits for a page only where the reader sees it, and by the two briefs below.
 */
export function pageOnScreen(dw: Dw, which: 'top' | 'base'): number | undefined {
  const [top = '', ...rest] = firstLine(path.join(dw.paths.explain, 'on-screen')).trim().split(/ +/)
  const page = which === 'top' ? top : rest.join(' ')
  return /^[1-9][0-9]{0,8}$/.test(page) ? Number(page) : undefined
}

/** What the HUD keeps in progress.json: the blocks the reader marked as read, the Notes and the achievements. */
function readProgress(dw: Dw): Record<string, unknown> {
  return fieldsOf(readJson(path.join(dw.paths.explain, 'progress.json')))
}

/** How much of one page is marked as read. */
function marksOf(entry: unknown): { read: number; total: number; cleared: boolean } {
  const { read, total, cleared } = fieldsOf(entry)
  return {
    read: Array.isArray(read) ? read.length : 0,
    total: typeof total === 'number' ? total : 0,
    cleared: Boolean(cleared),
  }
}

/** `dw explain --progress`: one line for each page the reader marked, then the Notes understood and the achievements. */
export function printProgress(dw: Dw): void {
  if (!isFile(path.join(dw.paths.explain, 'progress.json'))) {
    dw.out('reading: nothing marked yet\n')
    return
  }
  const panel = readPanel(dw)
  const titles = new Map((panel?.entries ?? []).map(panelPage).map((page) => [page?.number, page?.title]))
  const current = pageOnScreen(dw, 'top') ?? panel?.current ?? 0
  const { pages, notes, achievements, points } = readProgress(dw)
  for (const [key, entry] of Object.entries(fieldsOf(pages)).toSorted(([a], [b]) => Number(a) - Number(b))) {
    const { read, total, cleared } = marksOf(entry)
    const here = Number(key) === current ? ' (on screen)' : ''
    dw.out(
      `page ${key}${here} [${titles.get(Number(key)) ?? ''}]: ${read}/${total} blocks marked as read${cleared ? ', cleared' : ''}\n`,
    )
  }
  dw.out(`notes understood: ${Number(notes ?? 0)}\n`)
  const count = Array.isArray(achievements) ? achievements.length : 0
  dw.out(`achievements: ${count} (${Number(points ?? 0)} G)\n`)
}

/**
 * One line for the agent when the user has finished a hand-over: how much of the page on screen they marked as read; ''
 * when there is nothing to say.
 *
 * The page under every stacked one counts: a Stacked page answers a question on the way, and the Dialog was about the page
 * under it. Called after 次へ on a Next dialog.
 */
export function readingBrief(dw: Dw): string {
  if (!isFile(path.join(dw.paths.explain, 'progress.json')) || !isFile(indexFile(dw))) return ''
  const current = pageOnScreen(dw, 'base') ?? readPanel(dw)?.current ?? 0
  const { read, total } = marksOf(fieldsOf(readProgress(dw)['pages'])[String(current)])
  if (total <= 0) return ''
  return `📖 page ${current}: ${read}/${total} blocks marked as read (dw explain --progress shows every page)`
}
