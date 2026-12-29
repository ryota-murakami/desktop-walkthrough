import { copyFileSync, readdirSync } from 'node:fs'
import path from 'node:path'

import type { Dw } from '../dw.ts'
import { filterMarkdown, type Audience } from '../explain/filter.ts'
import { pageHoldsBuild, readPanel } from '../explain/panel.ts'
import { showPage, type ShownPage } from '../explain/show.ts'
import { isFile, readText, replaceFile, works } from '../os/files.ts'
import { underLock } from '../os/lock.ts'
import { surfaceOn } from '../session/surfaces.ts'

/**
 * Shows page.md of FOLDER as a page.
 *
 * @param place - `behind` the app's window, in `front` of it, or the page to put it in the place of while that still holds
 *   its build.
 */
export function explainPause(
  dw: Dw,
  folder: string,
  title: string,
  place: 'front' | 'behind' | ShownPage,
): Promise<ShownPage> {
  const where =
    typeof place === 'string'
      ? { back: place === 'behind' }
      : { page: place.number, expectedBuild: place.build }
  return showPage(dw, { source: path.join(folder, 'page.md'), title, byDw: true, ...where })
}

/**
 * Makes page.md of FOLDER one that both readers may see. False when it cannot be shown.
 *
 * The page of a Pause holds a form for each reader when a mask changes it: as it is for the user at the HUD, masked for a
 * Handout (packages/debug, forTwoReaders; issue 113). It is shown only when dw's own filter gives each reader exactly their
 * form back. A code fence or a marker line in the meaning or in the paused file can change what the markers mean, and then
 * the page is the Handout's form alone. FOLDER holds page.md and, when the forms differ, page.hud.md and page.handout.md.
 */
export function dividePage(dw: Dw, folder: string): boolean {
  const at = (name: string): string => path.join(folder, name)
  // Both readers get the same page
  if (!isFile(at('page.handout.md')) && !isFile(at('page.hud.md'))) return true
  const readers: Audience[] = ['hud', 'handout']
  const forms = readers.map((reader) => [reader, readText(at(`page.${reader}.md`))] as const)
  const page = readText(at('page.md')) ?? ''
  if (forms.every(([reader, form]) => formOf(page, reader) === form)) return true
  // One form alone is no pair: the page is the Handout's when that one is there
  if (!works(() => copyFileSync(at('page.handout.md'), at('page.md')))) return false
  // Not said for a page that dw explain refuses (a meaning whose own marker has no partner): the refusal names that marker
  const shown = readText(at('page.md')) ?? ''
  if (readers.every((reader) => !filterMarkdown(shown, reader).failed)) {
    dw.err(
      'debug show: the page shows the values masked, as a Handout reads them: its text does not divide for the two readers (a code fence or an audience marker in the meaning or in the paused file)\n',
    )
  }
  return true
}

/** What one reader gets of the page, without the empty lines that the other's block and the markers leave around it. */
function formOf(page: string, reader: Audience): string | undefined {
  const { text, failed } = filterMarkdown(page, reader)
  if (failed) return undefined
  const body = text.replace(/^\n+/, '').replace(/\n+$/, '')
  return body === '' ? '' : `${body}\n`
}

/**
 * Asks the HUD to close the Explainer, but only while it shows this build of this Pause. False, with the reason said, when
 * it could not be asked.
 *
 * Why: the IDE and the browser are what the user looks at, and the page is one press away. The lock keeps the index as it
 * is meanwhile, and the HUD also looks at what the reader has chosen since (issues 116, 159). Called once the HUD has
 * acknowledged the page.
 */
export async function hidePause(dw: Dw, { number, build }: ShownPage): Promise<boolean> {
  const { explain } = dw.paths
  const asked = await underLock(dw, path.join(explain, '.dw-lock'), {}, () => {
    // Another page, or a newer build of this one, is in front: it stays
    if (readPanel(dw)?.current !== number || !pageHoldsBuild(dw, number, build)) return true
    // In one rename, so that the HUD never reads a part of the line
    const request = `hide-pause ${number} ${build}\n`
    if (works(() => replaceFile(path.join(explain, 'visibility-request'), request))) return true
    dw.err('debug show: skipped hiding the Explainer because the request could not be written\n')
    return false
  })
  if (asked !== undefined) return asked
  dw.err('debug show: skipped hiding the Explainer because the page lock was unavailable\n')
  return false
}

/**
 * Asks the HUD to put the page of this Pause in front again. False while another page is the panel's, or when it could not
 * be asked: the Pause is not what the user would see.
 *
 * Called when the user switched the banner off after the page went behind the Explainer button (issue 354).
 */
export async function raisePause(dw: Dw, number: number): Promise<boolean> {
  const { explain } = dw.paths
  const asked = await underLock(
    dw,
    path.join(explain, '.dw-lock'),
    {},
    () =>
      surfaceOn(dw, 'explainer') &&
      readPanel(dw)?.current === number &&
      works(() => replaceFile(path.join(explain, 'visibility-request'), 'show')),
  )
  return asked ?? false
}

/** Whether a page of the Explainer holds the picture. */
export function pagesHold(dw: Dw, picture: string): boolean {
  const folder = path.join(dw.paths.explain, 'pages')
  let names: string[] = []
  works(() => (names = readdirSync(folder)))
  return names.some((name) => readText(path.join(folder, name))?.includes(picture) ?? false)
}
