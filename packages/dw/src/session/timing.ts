import {
  chmodSync,
  closeSync,
  constants,
  fstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
  writeSync,
} from 'node:fs'
import path from 'node:path'

import type { Dw } from '../dw.ts'
import { folderTime } from '../os/clock.ts'
import { isFolder, isThere, readPlain, remove, works, writtenAt } from '../os/files.ts'
import { recordDir } from '../record/store.ts'

/*
 * The timing log of a walkthrough (issue 80): dw.tsv of dw, hud.tsv of the HUD and turn-<tag>-<n>.tsv of the Bridge, in
 * the folder `timing` that dw start makes and dw end moves into the Record. <tag> stands for one walkthrough of one
 * session: only the files that carry the tag in `walkthrough` are read, so an earlier walkthrough never gets into this
 * log, however late it writes.
 */

/** The events `dw` writes. */
export type DwEvent =
  'dw.start' | 'dw.hud' | 'dw.page' | 'dw.note' | 'dw.annotate' | 'dw.in' | 'dw.out' | 'hud.page'
/** The words `dw` may add to an event: a closed list, so no text of the user's gets into the log. */
export type DwDetail = '' | 'front' | 'front problem' | 'keep' | 'step' | 'plain'

/** One line of a timing log. */
export interface TimingLine {
  at: number
  event: string
  detail: string
}

const EVENTS = new Set(
  'dw.start dw.hud dw.page dw.note dw.annotate dw.in dw.out hud.page hud.shown note.shown card.press mirror.sent side.sent side.look side.text prompt turn.start turn.end tool.start tool.end question.asked question.answered reply.first'.split(
    ' ',
  ),
)
const DETAILS = new Set([
  '',
  'skill',
  'waiting',
  'other',
  'front',
  'keep',
  'step',
  'plain',
  'front problem',
  'ok read',
  'ok card',
  'no read',
  'no card',
])

/**
 * The tag of a walkthrough in the names of its files: eight hex digits (FNV-1a, 32 bits, of session and generation).
 *
 * `timingTag` in hooks/timing.ts computes the same. The log holds neither id.
 */
export function timingTag(session: string, generation: string): string {
  let hash = 0x811c9dc5
  for (const byte of Buffer.from(`${session}\n${generation}`, 'utf8')) {
    hash = Math.imul(hash ^ byte, 0x01000193) >>> 0
  }
  return hash.toString(16).padStart(8, '0')
}

/**
 * Writes one line of `dw`'s own. Never fails its caller and never waits: no link is followed, and a pipe put under the
 * name does not hold `dw` up. Without a log (outside a walkthrough) it does nothing.
 *
 * @param at - When it happened, in ms; now when left out.
 */
export function timingMark(dw: Dw, event: DwEvent, detail: DwDetail = '', at?: number): void {
  if (!isFolder(dw.paths.timing)) return
  const { O_WRONLY, O_APPEND, O_CREAT, O_NONBLOCK, O_NOFOLLOW } = constants
  works(() => {
    const flags = O_WRONLY | O_APPEND | O_CREAT | O_NONBLOCK | O_NOFOLLOW
    const file = openSync(path.join(dw.paths.timing, 'dw.tsv'), flags, 0o600)
    try {
      if (fstatSync(file).isFile()) writeSync(file, `${Math.round(at ?? dw.now())}\t${event}\t${detail}\n`)
    } finally {
      closeSync(file)
    }
  })
}

/** Writes `dw.in` as a command of a walkthrough begins. Called by the dispatcher, and by `timingBegin` for dw go. */
export function timingCommandBegin(dw: Dw, at?: number): void {
  if (!isFolder(dw.paths.timing)) return
  dw.call.timing = 'running'
  timingMark(dw, 'dw.in', '', at)
}

/** Writes `dw.out` for a command that is counted as running. Called at the end of the call, however it ends. */
export function timingCommandEnd(dw: Dw): void {
  if (dw.call.timing !== 'running') return
  dw.call.timing = 'off'
  timingMark(dw, 'dw.out')
}

/** A Dialog is on screen: `dw` does not run while the user reads. Called once the Dialog is there. */
export function timingUserAway(dw: Dw): void {
  if (dw.call.timing !== 'running') return
  dw.call.timing = 'user'
  timingMark(dw, 'dw.out')
}

/** The user answered, pressed Stop, or the time limit came: `dw` runs again until the command ends. */
export function timingUserBack(dw: Dw): void {
  if (dw.call.timing !== 'user') return
  dw.call.timing = 'running'
  timingMark(dw, 'dw.in')
}

/**
 * Writes that the page of a dw explain came on screen, at the moment the HUD left as the time of a mark.
 *
 * The HUD leaves `timing/pages/<build>.in` as it hands the build to the page's web view and `timing/pages/<build>` at its
 * first render. Both go here. Without a render mark there is no line: a page rewritten while the reader is on another
 * one renders nothing. Called once dw explain has ended its work.
 *
 * @param place - `back` for a page behind the app's window, which is not on screen.
 * @param report - The path of the HUD's report of this build: its name is the build's id.
 * @param status - What dw explain ends with; 1 is a page with a problem, which the user reads too.
 */
export async function timingPageShown(
  dw: Dw,
  place: 'front' | 'back' | undefined,
  report: string,
  status: number,
): Promise<void> {
  const build = path.basename(report, '.json')
  if (!/^[0-9A-Fa-f-]{1,64}$/.test(build)) return
  const pages = path.join(dw.paths.timing, 'pages')
  const rendered = path.join(pages, build)
  // A page that its Record could not keep ends dw explain before the page has drawn: its mark gets 2 s
  if (place === 'front' && status === 1 && isFolder(pages)) {
    for (let look = 0; look < 40 && !isThere(rendered); look++) await dw.sleep(50)
  }
  const at = writtenAt(rendered)
  const handed = writtenAt(`${rendered}.in`)
  works(() => remove(rendered, `${rendered}.in`))
  if (place !== 'front' || at === undefined) return
  if (handed !== undefined) timingMark(dw, 'hud.page', '', handed)
  timingMark(dw, 'dw.page', status === 1 ? 'front problem' : 'front', at)
}

/**
 * Starts the log of a walkthrough. Called by dw start under bridge.lock, once the session is named the owner: the folder
 * then appears to the new owner's Bridge alone.
 *
 * @param began - When dw go or dw start began, in ms.
 */
export function timingBegin(dw: Dw, began: number, session: string, generation: string): void {
  const { timing } = dw.paths
  if (isThere(path.join(timing, 'walkthrough')) || isThere(path.join(timing, 'dw.tsv'))) {
    dw.err(
      `dw: the timing log of the walkthrough before is still in ${timing}: this walkthrough keeps none\n`,
    )
    return
  }
  // What a late writer left under the name is no log
  works(() => rmSync(timing, { recursive: true, force: true }))
  if (!works(() => mkdirSync(timing, { recursive: true, mode: 0o700 }))) return
  works(() => chmodSync(timing, 0o700))
  works(() =>
    writeFileSync(path.join(timing, 'walkthrough'), timingTag(session, generation), { mode: 0o600 }),
  )
  timingMark(dw, 'dw.start', '', began)
  timingCommandBegin(dw, began)
}

/**
 * Moves the log into the Record it belongs to, or removes it when it belongs to none. False only when it is still there.
 *
 * A log of a Record is never thrown away: one that the Record cannot take is kept beside the state, and that is said.
 * Called by dw start and dw end under bridge.lock, before the Record's name is forgotten.
 */
export function timingArchive(dw: Dw): boolean {
  const { timing, home } = dw.paths
  if (!isFolder(timing)) return true
  // Marks that no dw explain came back for
  works(() => rmSync(path.join(timing, 'pages'), { recursive: true, force: true }))
  const record = recordDir(dw)
  const [first] = timingLines(timing)
  if (record === undefined || first === undefined) {
    works(() => rmSync(timing, { recursive: true, force: true }))
    return true
  }
  const name = folderTime(Math.floor(first.at / 1000) * 1000)
  let kept = path.join(record, 'timing', name)
  for (let n = 2; isThere(kept); n++) kept = path.join(record, 'timing', `${name}-${n}`)
  const move = (to: string): boolean =>
    works(() => {
      mkdirSync(path.dirname(to), { recursive: true })
      renameSync(timing, to)
    })
  if (move(kept)) return true
  for (const aside of [
    path.join(home, 'timing-unfiled', `${name}-${process.pid}`),
    `${timing}.unfiled-${name}-${process.pid}`,
  ]) {
    if (!move(aside)) continue
    dw.err(
      `dw: the timing log could not be moved into the record (${record}/timing): it is kept in ${aside}\n`,
    )
    return true
  }
  dw.err(
    `dw: the timing log could not be moved into the record (${record}/timing) nor aside: it stays in ${timing}\n`,
  )
  return false
}

/**
 * The lines of a log in the order they happened. Only a line with a time, an event and a detail of the closed lists
 * passes: whatever else got into a file is not printed.
 */
export function timingLines(folder: string): TimingLine[] {
  const text = (name: string): string => {
    const found = readPlain(path.join(folder, name))
    return found.kind === 'read' ? found.bytes.toString('utf8') : ''
  }
  const files = ['dw.tsv', 'hud.tsv']
  const [, tag] = /^([0-9a-f]{8})\s*$/.exec(text('walkthrough')) ?? []
  if (tag) files.push(...turnFiles(folder, tag))
  const lines: TimingLine[] = []
  for (const line of files.flatMap((name) => text(name).split('\n'))) {
    const [at = '', event = '', detail = '', ...more] = line.split('\t')
    const fields = line.split('\t').length
    if (fields !== 3 || more.length > 0 || !/^[0-9]{1,15}$/.test(at)) continue
    if (EVENTS.has(event) && DETAILS.has(detail)) lines.push({ at: Number(at), event, detail })
  }
  // Stable: lines of one millisecond stay in the order of their files and of their writing
  return lines.toSorted((one, other) => one.at - other.at)
}

/** The Bridge's files of one walkthrough. A turn goes on in <turn>-1.tsv, <turn>-2.tsv…, read in that order. */
function turnFiles(folder: string, tag: string): string[] {
  const order = (name: string): [string, number] => {
    const turn = name.slice(`turn-${tag}-`.length, -'.tsv'.length)
    const [, first, part] = /^([0-9]+-[0-9]+)(?:-([0-9]+))?$/.exec(turn) ?? []
    return first === undefined ? [turn, 0] : [first, Number(part ?? 0)]
  }
  // Another session's dw go can have moved the log into its Record since: there is then nothing to read here
  let names: string[] = []
  works(() => (names = readdirSync(folder)))
  return names
    .filter((name) => name.startsWith(`turn-${tag}-`) && name.endsWith('.tsv'))
    .toSorted()
    .toSorted((one, other) => {
      const [a, partA] = order(one)
      const [b, partB] = order(other)
      return a < b ? -1 : a > b ? 1 : partA - partB
    })
}
