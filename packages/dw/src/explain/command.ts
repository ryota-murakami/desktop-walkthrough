import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'

import { match } from 'ts-pattern'

import { clearCode } from '../codeLinks/index.ts'
import type { Dw } from '../dw.ts'
import { die } from '../exit.ts'
import { works } from '../os/files.ts'
import { recordDir } from '../record/store.ts'
import { panelAtBegin } from '../session/panel.ts'
import { hiddenNote } from '../session/state.ts'
import { stopGate } from '../session/stop.ts'
import { refuseWhenOff } from '../session/surfaces.ts'
import { timingPageShown } from '../session/timing.ts'
import { explainRequest, pagePlace, type PageRequest, type Visibility } from './arguments.ts'
import { clearPanel } from './clear.ts'
import { printProgress } from './reading.ts'
import { rebuildPages } from './rebuild.ts'
import { checkBoundRecord, showPage } from './show.ts'

/**
 * `dw explain`: a page of the Explainer, or what is asked of the panel itself: in front, behind, closed, emptied, built
 * again, or what the reader marked.
 *
 * Called by the agent. The other commands that end in a page call `showPage`.
 */
export function explain(dw: Dw, args: string[]): Promise<number> {
  return match(explainRequest(dw, args))
    .with({ kind: 'page' }, ({ page }) => {
      stopGate(dw)
      refuseWhenOff(dw, 'dw explain', 'explainer')
      return showTimed(dw, page, pagePlace(args))
    })
    .with({ kind: 'visibility' }, ({ visibility, record }) => {
      if (visibility === 'show') refuseWhenOff(dw, 'dw explain --show', 'explainer')
      checkBoundRecord(record, recordDir(dw))
      movePanel(dw, visibility)
      return Promise.resolve(0)
    })
    .with({ kind: 'clear' }, async () => {
      await clearPanel(dw, panelAtBegin(dw))
      return 0
    })
    .with({ kind: 'clearCode' }, async () => {
      await clearCode(dw)
      dw.out('explainer: code cache removed\n')
      return 0
    })
    .with({ kind: 'progress' }, () => {
      printProgress(dw)
      return Promise.resolve(0)
    })
    .with({ kind: 'rebuild' }, () => rebuildPages(dw))
    .exhaustive()
}

/** Shows the page, and writes into the timing log when it came on screen. */
async function showTimed(dw: Dw, page: PageRequest, place: 'front' | 'back' | undefined): Promise<number> {
  checkBoundRecord(page.record, recordDir(dw))
  const expectedBuild = dw.env['DW_EXPLAIN_EXPECT_BUILD']
  const { status, build } = await showPage(dw, { ...page, ...(expectedBuild && { expectedBuild }) })
  await timingPageShown(dw, place, build, status)
  return status
}

/** Asks the HUD to put the Explainer in front, behind the app's window, or away. It looks for the file. */
function movePanel(dw: Dw, visibility: Visibility): void {
  const file = path.join(dw.paths.explain, 'visibility-request')
  const asked = works(() => {
    mkdirSync(dw.paths.explain, { recursive: true })
    writeFileSync(file, visibility)
  })
  if (!asked) die(`the Explainer was not asked to do so (${file} could not be written)`)
  if (visibility === 'show') hiddenNote(dw, 'the panel')
  dw.out(`explainer: ${visibility}\n`)
}
