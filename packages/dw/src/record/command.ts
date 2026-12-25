import { mkdirSync, renameSync } from 'node:fs'
import path from 'node:path'

import type { Dw } from '../dw.ts'
import { panelPage, indexFile, pageSource, readPanel, type Panel } from '../explain/panel.ts'
import { isFile, isSamePlace, isThere, works } from '../os/files.ts'
import { fieldsOf } from '../os/json.ts'
import { holdLock, type Lock } from '../os/lock.ts'
import { shellWord } from '../os/shell.ts'
import { panelAtBegin, panelRefusal } from '../session/panel.ts'
import { hasPage } from './entries.ts'
import { initRecord } from './init.ts'
import { folderTaken, isRecordName, printableName, sayKeptPages } from './names.ts'
import { savePage } from './page.ts'
import { panelTitle, readPending, savePending } from './pending.ts'
import { recordDir, setRecordDir } from './store.ts'

/**
 * `dw record [<name>]`: names the Record of the running walkthrough, or starts to record it; the pages already shown are
 * kept too. Without a name it says which Record it is.
 *
 * It holds bridge.lock and then the explainer's lock from before the Record is renamed to the last page saved, the order
 * dw go and dw end take them in: a start never records into a folder that is renamed meanwhile (issue 207), two dw record
 * take turns, and no page is shown again under another title in between. Called by the agent, also after dw end, for the
 * page that dw end names.
 */
export async function record(dw: Dw, args: string[]): Promise<number> {
  const [name = ''] = args
  if (name === '') {
    const folder = recordDir(dw)
    dw.out(folder === undefined ? 'not recording: dw record <name>\n' : `recording: ${folder}\n`)
    return 0
  }
  if (!isRecordName(name)) {
    dw.err(
      `dw record: a record name is one plain folder name (no slash, no leading dot, no control character): ${printableName(name)}\n`,
    )
    return 2
  }
  const began = panelAtBegin(dw)
  const locks = await holdBoth(dw)
  if (!locks) {
    dw.err(
      `dw record: the record was not named or started (see above): run dw record ${shellWord(name)} again\n`,
    )
    return 1
  }
  try {
    return await nameRecord(dw, name, began)
  } finally {
    for (const lock of locks.toReversed()) lock.release()
  }
}

/** Takes bridge.lock and then the explainer's lock; none is held when one is not had. */
async function holdBoth(dw: Dw): Promise<Lock[] | undefined> {
  const { bridge, explain } = dw.paths
  for (const folder of [bridge, explain]) mkdirSync(folder, { recursive: true })
  const lifecycle = await holdLock(dw, path.join(bridge, 'bridge.lock'))
  if (!lifecycle) return undefined
  const panel = await holdLock(dw, path.join(explain, '.dw-lock'))
  if (panel) return [lifecycle, panel]
  lifecycle.release()
  return undefined
}

async function nameRecord(dw: Dw, name: string, began: string): Promise<number> {
  let folder = path.join(dw.paths.records, name)
  const word = shellWord(name)
  // The wait for bridge.lock can last through another session's dw go: its Record is not the one to name
  const refusal = panelRefusal(dw, began)
  if (refusal !== undefined) {
    dw.err(`dw record: the record was not named or started: ${refusal}\n`)
    return 1
  }
  // The Record being recorded is named again, also in another spelling of its folder's name: Demo and demo are one folder
  // here. The answer is had before the page below is saved into that very folder (issue 210), and acted on after it
  const taken = isSamePlace(recordDir(dw) ?? '', folder) ? undefined : folderTaken(dw, name, 'record')
  const pending = readPending(dw)
  // The page of an ended dw explain goes into the Record it was shown for, before that one is renamed, and also when the
  // name is refused: after dw end, the next dw go would drop it
  const settled = await savePending(dw)
  if (settled === 'unsaved') {
    dw.err(
      `dw record: the record was not named or started: record the page above first, then run dw record ${word} again\n`,
    )
    return 1
  }
  if (taken !== undefined) {
    // What dw end asked this dw record for (issue 214). Naming the ended walkthrough's own Record stays refused
    if (settled === 'saved' && recordDir(dw) === undefined && isSamePlace(pending?.record ?? '', folder)) {
      dw.out(
        `dw record: page ${pending?.number} went into ${folder}, the Record of the walkthrough that ended (dw go ${word} takes it up)\n`,
      )
      return 0
    }
    dw.err(`${taken}\n`)
    sayKeptPages(dw, folder)
    return 1
  }
  const running = recordDir(dw)
  // The spelling it has stays: the retry that dw printed names that one (issue 210)
  if (running !== undefined && isSamePlace(running, folder)) folder = running
  mkdirSync(dw.paths.records, { recursive: true })
  // A folder named after the time of the start gets the chosen name
  if (running !== undefined && running !== folder && !isThere(folder)) {
    if (!works(() => renameSync(running, folder))) {
      dw.err(`dw record: ${running} could not be renamed (check its permissions): nothing changed\n`)
      return 1
    }
    // At once: whatever fails from here on, the walkthrough knows its Record by the new name
    setRecordDir(dw, folder)
  }
  initRecord(dw, folder)
  setRecordDir(dw, folder)
  return savePanel(dw, folder, word)
}

/** Saves the panel's pages that the Record lacks, and says which it could not. */
async function savePanel(dw: Dw, folder: string, word: string): Promise<number> {
  const panel = isFile(indexFile(dw)) ? readPanel(dw) : { current: 0, entries: [] }
  if (!panel) {
    dw.out(`recording: ${folder}\n`)
    dw.err(
      `dw record: the panel's index (${indexFile(dw)}) could not be read, so its pages were not saved in the record: show a page again (dw explain <file> --page N) or clear the panel, then run dw record ${word}\n`,
    )
    return 1
  }
  const { missing, lost, unnumbered } = await savePages(dw, folder, panel)
  dw.out(`recording: ${folder}\n`)
  if (missing.length > 0) {
    dw.err(
      `dw record: page(s) ${missing.join(' ')} of the panel could not be saved in the record yet (see above): run dw record ${word} again to save them\n`,
    )
  }
  if (lost.length > 0) {
    dw.err(
      `dw record: page(s) ${lost.join(' ')} of the panel have no source left in ${dw.paths.explain}/pages, so the record does not hold them: show each again (dw explain <file> --page N), then run dw record ${word}\n`,
    )
  }
  if (unnumbered > 0) {
    dw.err(
      `dw record: ${unnumbered} of the entries in the panel's index (${indexFile(dw)}) carry no page number (a whole number from 1): they were not saved\n`,
    )
  }
  sayKeptPages(dw, folder)
  return missing.length === 0 && lost.length === 0 && unnumbered === 0 ? 0 : 1
}

async function savePages(
  dw: Dw,
  folder: string,
  panel: Panel,
): Promise<{ missing: number[]; lost: number[]; unnumbered: number }> {
  const missing: number[] = []
  const lost: number[] = []
  let unnumbered = 0
  for (const entry of panel.entries) {
    // An index edited by hand can hold anything
    const number = panelPage(entry)?.number
    if (number === undefined) {
      unnumbered++
      continue
    }
    // A page of the Record is never replaced by the panel's copy
    if (hasPage(folder, number)) continue
    // Where dw explain writes page N: the index's own "file" is not followed
    const source = pageSource(dw, number)
    if (!isFile(source)) {
      lost.push(number)
      continue
    }
    const { title, given } = panelTitle(fieldsOf(entry)['title'], number, source)
    if (!(await savePage(dw, { number, title, source, given, record: folder, quiet: true }))) {
      missing.push(number)
    }
  }
  return { missing, lost, unnumbered }
}
