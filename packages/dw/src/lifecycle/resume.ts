import path from 'node:path'

import type { Dw } from '../dw.ts'
import { die } from '../exit.ts'
import { isFile } from '../os/files.ts'
import { journalResumed, resumePoint } from '../record/resume.ts'
import { startWalkthrough, type StartPlan } from './start.ts'

/** `dw resume <record name>`: takes up a Record as `dw go` does, with the report of `dw start`. */
export async function resume(dw: Dw, args: string[]): Promise<number> {
  const [name = ''] = args
  if (name === '') die('usage: dw resume <record name> (dw records lists them)')
  return resumeRecord(dw, { command: 'start', name, began: dw.now() })
}

/**
 * Takes up a walkthrough: its Record goes on, and its pages return to the panel under their numbers, so that new pages
 * continue the count and the reader can page back to the earlier days.
 *
 * Called by dw resume, and by dw go for a name that has a Record.
 */
export async function resumeRecord(dw: Dw, plan: Omit<StartPlan, 'restore'>): Promise<number> {
  const record = path.join(dw.paths.records, plan.name)
  if (!isFile(path.join(record, 'journal.md'))) die(`no such record: ${record} (dw records lists them)`)
  const { status, restored } = await startWalkthrough(dw, { ...plan, restore: record })
  if (status !== 0 || !restored) return status
  const next = restored.last + 1
  journalResumed(dw, record, restored.pages.length, next)
  dw.out(
    `resumed:  ${restored.pages.length} page(s) back in the explainer (open or closed as the user left it); the next page is ${next}\n`,
  )
  // Given to the agent at once: else it had to read the README before the first page
  const point = plan.command === 'go' ? resumePoint(record) : ''
  if (point !== '') dw.out(`resume:   ${point}\n`)
  else dw.out(`          read ${record}/README.md for where it stopped and what to prepare\n`)
  return 0
}
