import path from 'node:path'

import { toolsAreThere } from '../doctor/tools.ts'
import type { Dw } from '../dw.ts'
import { ensureLibraries, librariesPresent } from '../explain/vendor.ts'
import { buildHud } from '../hud/program.ts'
import { isFile, isThere } from '../os/files.ts'
import { folderTaken, isRecordName } from '../record/names.ts'
import { workBehind, workOf } from './behind.ts'
import { resumeRecord } from './resume.ts'
import { startWalkthrough } from './start.ts'

/**
 * `dw go <record name> [--ask]`: starts a walkthrough, or takes up the one of that Record, and returns once the bar shows
 * its step. The one start the agent needs.
 *
 * Whatever can be refused is refused, and the HUD is built, before anything of a walkthrough that runs is touched. The
 * doctor, the window list and the IDE are looked at behind it (`workBehind`).
 */
export async function go(dw: Dw, args: string[]): Promise<number> {
  const work = workOf(args)
  if (work) return workBehind(dw, work)
  const [name = '', ...options] = args
  const asks = options.length === 1 && options[0] === '--ask'
  if ((options.length > 0 && !asks) || name.startsWith('--') || !isRecordName(name)) {
    dw.err(`usage: dw go <record name> [--ask] (one folder under ${dw.paths.records})\n`)
    return 2
  }
  const taken = folderTaken(dw, name, 'go')
  if (taken !== undefined) {
    dw.err(`${taken}\n`)
    return 1
  }
  const record = path.join(dw.paths.records, name)
  const isRecord = (): boolean => isFile(path.join(record, 'journal.md'))
  const wasRecord = isRecord()
  // The timing log counts what follows too: only the start can open it
  const plan = { command: 'go', name, asks, began: dw.now() } as const
  if (!toolsAreThere(dw) || !(await buildHud(dw))) return 3
  if (!librariesPresent(dw)) await ensureLibraries(dw)
  // A Record that went during the build, as a dw record named it anew, is no new name: the resume says that it is gone
  if (isRecord() || (wasRecord && !isThere(record))) return resumeRecord(dw, plan)
  const { status } = await startWalkthrough(dw, plan)
  return status
}
