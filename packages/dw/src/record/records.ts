import { readdirSync } from 'node:fs'
import path from 'node:path'

import type { Dw } from '../dw.ts'
import { isFolder } from '../os/files.ts'
import { recordPages } from './store.ts'

/** `dw records`: every recorded walkthrough, how many pages it holds and its folder. Called by the agent for a resume. */
export function records(dw: Dw): number {
  const folder = dw.paths.records
  if (!isFolder(folder)) {
    dw.out(`no recorded walkthroughs yet: ${folder}\n`)
    return 0
  }
  for (const name of readdirSync(folder).toSorted()) {
    const record = path.join(folder, name)
    if (name.startsWith('.') || !isFolder(record)) continue
    dw.out(`${name}\t${recordPages(dw, record).length} pages\t${record}\n`)
  }
  return 0
}
