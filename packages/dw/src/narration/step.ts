import {
  appendFileSync,
  constants,
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  renameSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import path from 'node:path'

import { clearAnnotations } from '../annotate/request.ts'
import type { Dw } from '../dw.ts'
import { contained, die } from '../exit.ts'
import { isFile, isFolder, plainOrAbsent, remove, works, writes } from '../os/files.ts'
import { holdLock } from '../os/lock.ts'
import { journalWritable, recordDir } from '../record/store.ts'
import { stopGate } from '../session/stop.ts'
import { missingValue, say, valueMissing, withoutBlanks } from './say.ts'

/** A section of the walkthrough, as dw step was given it. */
interface Section {
  name: string
  /** The section's whole flow, '' for none */
  flow: string
}

/**
 * `dw step "<section>" [--flow "<flow>"]`: a new section, the prefix of the Status bar's lines and a heading in the
 * journal.
 *
 * `--flow` keeps the section's flow in flow.txt: the bar shows it once the sentence is two minutes old. A step without
 * it takes the file away, so a section never shows the flow of the one before. It ends the run of steps (dw note --step).
 * Called by the agent at each new section.
 */
export async function step(dw: Dw, args: string[]): Promise<number> {
  // Stop is honored before the section or the run of steps changes. A user who types can still read the bar
  stopGate(dw)
  const section = sectionOf(args)
  if (!section) {
    dw.err('dw: step --flow needs the section and the flow\n')
    return 1
  }
  const missing =
    emptyField(section.name, 'section') ??
    missingValue(section.name) ??
    (section.flow === '' ? undefined : (emptyField(section.flow, 'flow') ?? missingValue(section.flow)))
  if (missing) {
    dw.err(valueMissing(missing))
    return 1
  }
  const { bridge, explain } = dw.paths
  for (const folder of [bridge, explain]) {
    if (!works(() => mkdirSync(folder, { recursive: true })))
      die(`the section was not changed (${folder} could not be made)`)
  }
  // The lock of dw start and dw end: neither clears the flow or changes the owner between the two files
  const lifecycle = await holdLock(dw, path.join(bridge, 'bridge.lock'), { wait: 0 })
  if (!lifecycle) return 1
  // The run of steps stays paired with its section while a Note arrives
  const notes = await holdLock(dw, path.join(explain, '.note-lock'))
  if (!notes) {
    lifecycle.release()
    dw.err('dw: the section was not changed: another dw note or dw step is at work (run dw step again)\n')
    return 1
  }
  try {
    // A Stop may have come while a Note held the lock
    stopGate(dw)
    clearAnnotations(dw)
    return await writeSection(dw, section)
  } finally {
    notes.release()
    lifecycle.release()
  }
}

/** The section in the arguments; undefined when `--flow` stands where it cannot, as it would pass for a name. */
function sectionOf(args: string[]): Section | undefined {
  const [name = '', flag, flow = ''] = args
  if (
    args.length === 3 &&
    flag === '--flow' &&
    name !== '' &&
    name !== '--flow' &&
    flow !== '' &&
    flow !== '--flow'
  ) {
    return { name, flow }
  }
  return args.includes('--flow') ? undefined : { name: args.join(' '), flow: '' }
}

const emptyField = (text: string, field: string): string | undefined =>
  withoutBlanks(text) === '' ? `empty ${field}` : undefined

/**
 * Writes the name, the flow and the end of the run of steps together (issues 81, 131).
 *
 * Everything is staged first. What was there goes back when the line cannot be shown: on Stop (130) and when the HUD
 * could not be built (3) too, which keep their own status. Called by `step` under both locks.
 */
async function writeSection(dw: Dw, { name, flow }: Section): Promise<number> {
  const { home, explain } = dw.paths
  const stepFile = path.join(home, 'step')
  const flowFile = path.join(home, 'flow.txt')
  const unchanged = (why: string): number => {
    dw.err(`dw: the section was not changed (${why}\n`)
    return 1
  }
  if (!plainOrAbsent(flowFile)) return unchanged(`${flowFile} is not a plain file)`)
  let stage = ''
  if (!works(() => (stage = mkdtempSync(path.join(home, '.section.'))))) return 1
  const staged = (part: 'step' | 'previous' | 'new-flow' | 'flow'): string => path.join(stage, part)
  const drop = (): void => rmSync(stage, { recursive: true, force: true })
  const locked = `${stepFile} could not be written): the run of steps is as it was`

  const nameStaged =
    plainOrAbsent(stepFile) &&
    works(() => {
      writeFileSync(staged('step'), name)
      if (isFile(stepFile)) copyKept(stepFile, staged('previous'))
    })
  if (!nameStaged) {
    drop()
    return unchanged(locked)
  }
  // The new flow is ready before the old one goes: a dw say of its own may follow at once
  if (flow !== '' && !works(() => writeFileSync(staged('new-flow'), `【${name}】 ${flow}\n`))) {
    drop()
    return unchanged(`${flowFile} could not be written)`)
  }
  if (isFile(flowFile) && !works(() => renameSync(flowFile, staged('flow')))) {
    drop()
    return unchanged(`${flowFile} could not be removed)`)
  }
  const flowBack = (): boolean => !isFile(staged('flow')) || works(() => renameSync(staged('flow'), flowFile))
  if (!works(() => renameSync(staged('step'), stepFile))) {
    // The name itself can be locked. What cannot go back stays in the stage
    if (!flowBack()) return 1
    drop()
    return unchanged(locked)
  }

  const said = await contained(() => say(dw, [flow || name], { forSection: true }), dw.err)
  if (said !== 0) {
    const nameBack = works(() =>
      isFile(staged('previous')) ? renameSync(staged('previous'), stepFile) : remove(stepFile),
    )
    if (!nameBack || !flowBack()) return 1
    drop()
    return said === 3 || said === 130 ? said : 1
  }

  const run = path.join(explain, 'steps')
  if (isFolder(run) && !works(() => rmSync(run, { recursive: true }))) {
    drop()
    dw.err(
      `dw: the section is "${name}" now, but the run of steps before it could not be removed (${run}): remove that folder, or the next step is counted wrong\n`,
    )
    return 1
  }
  const record = recordDir(dw)
  if (record !== undefined && journalWritable(dw, record)) {
    const file = path.join(record, 'journal.md')
    writes(file, dw.err, () => appendFileSync(file, `\n## ${name}\n\n`))
  }
  if (flow !== '' && !works(() => renameSync(staged('new-flow'), flowFile))) {
    drop()
    dw.err(
      `dw: the section is "${name}" but ${flowFile} could not be written: after two minutes the bar will not keep it\n`,
    )
    return 1
  }
  drop()
  return 0
}

/** `cp -p`: the copy that goes back in place of the file has the file's own bits and time. */
function copyKept(from: string, to: string): void {
  copyFileSync(from, to, constants.COPYFILE_FICLONE)
  const { atime, mtime } = statSync(from)
  utimesSync(to, atime, mtime)
}
