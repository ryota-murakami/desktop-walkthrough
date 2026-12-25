import { mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { randomInt } from 'node:crypto'
import path from 'node:path'

import { match } from 'ts-pattern'

import { clearCode } from '../codeLinks/index.ts'
import type { Dw } from '../dw.ts'
import { die, Exit } from '../exit.ts'
import { notesHaveCodeLinks } from '../note/clear.ts'
import { isFolder, plainOrAbsent, remove, replaceFile, works } from '../os/files.ts'
import { holdLock } from '../os/lock.ts'
import { clearRecord } from '../record/clear.ts'
import { savePending } from '../record/pending.ts'
import { panelRefusal } from '../session/panel.ts'
import { clearedFolder } from './cleared.ts'
import { EMPTY_INDEX, indexFile } from './panel.ts'

/**
 * `dw explain --clear`: removes every page of the Explainer. The Record keeps its pages in pages/cleared-<time>/, and the
 * panel's sources go to explain/cleared/, where `dw` deletes nothing.
 *
 * Under the explainer's lock, so no page is added meanwhile. The Record's pages are archived first: when that fails nothing
 * is removed, and the next page goes on counting after the last one. Dies, saying what stands where, when a step fails.
 *
 * @param began - The panel this command began on (`panelAtBegin`).
 */
export async function clearPanel(dw: Dw, began: string): Promise<void> {
  const { explain } = dw.paths
  mkdirSync(explain, { recursive: true })
  const lock = await holdLock(dw, path.join(explain, '.dw-lock'))
  if (!lock) throw new Exit(1)
  const staged = `${indexFile(dw)}.part.${process.pid}`
  try {
    // Before the mark is read: it is the walkthrough's that has the panel, too
    const refusal = panelRefusal(dw, began)
    if (refusal !== undefined) die(`explain --clear: nothing was removed: ${refusal}`)
    // Saved first and archived with the rest: the clear would move the source that its retry names
    if ((await savePending(dw)) === 'unsaved') {
      die('explain --clear: nothing was removed: record the page above first, then clear again')
    }
    // The empty index is ready before anything changes, in the Record too
    if (!works(() => writeFileSync(staged, EMPTY_INDEX))) {
      die(
        `explain --clear: nothing was removed: the panel's index could not be written in ${explain} (check its permissions): the panel and the record keep every page`,
      )
    }
    match(await clearRecord(dw))
      .with('cleared', () => {})
      .with('part', () =>
        die(
          'explain --clear: only part of the record was cleared (see above): the panel keeps every page; clear again once what stayed can go',
        ),
      )
      .with('nothing', () =>
        die('explain --clear: nothing was removed: the panel and the record keep every page'),
      )
      .exhaustive()
    emptyPanel(dw, staged)
    // The report that older HUDs write alone. Those in rendered/ belong to dw explain calls that still wait for them
    works(() => remove(path.join(explain, 'rendered.json')))
    // What was selected on the pages that are gone: the next page 4 is another one
    works(() => rmSync(path.join(explain, 'selections'), { recursive: true, force: true }))
    stampClear(dw)
    // A Note outlives the pages, and so does the code its links point at
    if (!notesHaveCodeLinks(dw)) await clearCode(dw)
  } finally {
    works(() => remove(staged))
    lock.release()
  }
  dw.out('explainer: every page removed\n')
}

/** Moves the pages aside and renames the empty index into place. The pages come back when the index cannot be replaced. */
export function emptyPanel(dw: Dw, staged: string): void {
  const { explain } = dw.paths
  const pages = path.join(explain, 'pages')
  const index = indexFile(dw)
  let kept: string | undefined
  if (isFolder(pages)) {
    const folder = clearedFolder(dw)
    const moved = works(() => {
      mkdirSync(path.dirname(folder), { recursive: true })
      renameSync(pages, folder)
    })
    if (!moved) {
      die(
        `explain --clear: the record was cleared, but the panel's pages could not be kept aside in ${explain}/cleared (check its permissions): the panel keeps them; clear again once that folder can be written`,
      )
    }
    kept = folder
  }
  if (!isFolder(index) && works(() => renameSync(staged, index))) return
  const back = kept === undefined || works(() => renameSync(kept, pages))
  if (!back) {
    die(
      `explain --clear: the record was cleared, but the panel's index (${index}) could not be replaced, and its pages are now in ${kept}: move that folder back to ${pages}, check the index's permissions, then clear again`,
    )
  }
  die(
    `explain --clear: the record was cleared, but the panel's index (${index}) could not be replaced (check its permissions): the panel keeps every page; clear again once it can be replaced`,
  )
}

/** Dates the clear: the HUD then closes pinned Code previews also when a new page 1 comes before its next look. */
function stampClear(dw: Dw): void {
  const file = path.join(dw.paths.explain, '.dw-cleared')
  if (!plainOrAbsent(file)) return
  const stamp = `${Math.floor(dw.now() / 1000)}-${process.pid}-${randomInt(32_768)}\n`
  works(() => replaceFile(file, stamp, 0o600))
}
