import { renameSync } from 'node:fs'
import path from 'node:path'

import type { Dw } from '../dw.ts'
import { Exit } from '../exit.ts'
import { firstLine, readText, remove, replaceFile, works } from '../os/files.ts'
import { settingOn } from './settings.ts'

/**
 * The surfaces that explain with text to read, and that the user switches on and off in the HUD's settings (issue 354).
 *
 * `usual` is the default of the registry (`SettingsStore.registry` in hud/Settings.swift): what counts until the user
 * chose, and when settings.json cannot be read.
 */
const SURFACES = {
  note: { setting: 'note.on', usual: false, name: 'Note' },
  explainer: { setting: 'explain.on', usual: true, name: 'Explainer' },
} as const

/** A surface with a switch: the Note or the Explainer. */
export type Surface = keyof typeof SURFACES

/** The status of a command whose surface the user has switched off. */
export const SURFACE_OFF = 78

const INSTEAD =
  'Fix: write it beside the thing with dw annotate, and go on. Do not ask the user to switch it on'
/** The one question about the Note that there is. */
const EXCEPT_FOR_CODE = ', unless code needs more words than that: then dw ask --note'

/** Whether the user lets a surface show. Read anew by every command: the user can press the switch at any moment. */
export function surfaceOn(dw: Dw, surface: Surface): boolean {
  const { setting, usual } = SURFACES[surface]
  // The grant first: the HUD ends it with one write, so a switch read after it is never the one of a grant that is over
  if (surface === 'note' && isGrantOver(dw)) return false
  return settingOn(dw, setting, usual)
}

/**
 * Whether the Note is on by the user's yes to `dw ask --note` in a walkthrough that has ended since.
 *
 * The HUD keeps that yes as the setting `note.granted`, with the name of the walkthrough in the file note-granted. A
 * start and an end take the file away (lifecycle/leftovers.ts), and the HUD then moves the switch back. Until it has, the
 * switch says too much.
 */
function isGrantOver(dw: Dw): boolean {
  if (!settingOn(dw, 'note.granted', false)) return false
  const granted = firstLine(path.join(dw.paths.home, 'note-granted'))
  return granted === '' || granted !== walkthroughNow(dw)
}

/** The name of the walkthrough that runs: each `dw go` writes a new one. */
const walkthroughNow = (dw: Dw): string => firstLine(path.join(dw.paths.bridge, 'watch.gen'))

/**
 * Ends the command before it showed or saved anything, when its surface is switched off.
 *
 * Called first by every command that shows a Note or a page, and by a step behind --then before its Dialog shows.
 *
 * @param command - What the agent typed, such as `dw note`.
 * @throws Exit 78 while the surface is off.
 */
export function refuseWhenOff(dw: Dw, command: string, surface: Surface): void {
  if (surfaceOn(dw, surface)) return
  throw new Exit(SURFACE_OFF, offLine(command, [surface], 'nothing was shown or saved'))
}

/**
 * Ends the command when a Pause has neither of its two surfaces: 78, as `refuseWhenOff`.
 *
 * @param noPage - The agent left the page out itself (--no-page): the Note alone counts.
 */
export function refuseWhenBothOff(dw: Dw, command: string, noPage: boolean): void {
  if (surfaceOn(dw, 'note') || (!noPage && surfaceOn(dw, 'explainer'))) return
  throw new Exit(
    SURFACE_OFF,
    offLine(command, noPage ? ['note'] : ['explainer', 'note'], 'nothing was shown or saved'),
  )
}

/**
 * The line for a surface that is off.
 *
 * @param saved - What became of the text: `nothing was shown or saved`, or where it is.
 * @example
 * offLine('dw note', ['note'], 'nothing was shown or saved')
 * // => "dw note: Note is OFF in the user's settings: nothing was shown or saved. Fix: write it beside …"
 */
export function offLine(command: string, surfaces: readonly Surface[], saved: string): string {
  const names = surfaces.map((surface) => SURFACES[surface].name).join(' and ')
  const verb = surfaces.length > 1 ? 'are' : 'is'
  return `${command}: ${names} ${verb} OFF in the user's settings: ${saved}. ${INSTEAD}${surfaces.includes('note') ? EXCEPT_FOR_CODE : ''}.`
}

/** The switches as `dw go` prints them: `Explainer ON, Note OFF`. */
export function surfacesText(dw: Dw): string {
  const inOrder: Surface[] = ['explainer', 'note']
  return inOrder
    .map((surface) => `${SURFACES[surface].name} ${surfaceOn(dw, surface) ? 'ON' : 'OFF'}`)
    .join(', ')
}

const toldFile = (dw: Dw): string => path.join(dw.paths.home, 'surfaces-told')

/**
 * Keeps what the agent has been told of the switches, for `sayChangedSurfaces`: the walkthrough and its session in the
 * first line, the switches in the second. Called when dw go has printed them.
 *
 * @param told - The very words it printed: a switch that moved since is news.
 */
export function keepToldSurfaces(dw: Dw, generation: string, told: string): void {
  works(() => replaceFile(toldFile(dw), `${generation} ${dw.session}\n${told}\n`))
}

/**
 * Keeps the switches as they are now as told: the command that calls it says them itself.
 *
 * Only over what this session was told in this walkthrough: another one may have begun while the command waited.
 */
export function tellSurfaces(dw: Dw): void {
  const walkthrough = walkthroughNow(dw)
  if (firstLine(toldFile(dw)) !== `${walkthrough} ${dw.session}`) return
  keepToldSurfaces(dw, walkthrough, surfacesText(dw))
}

/**
 * Says once that the user pressed a switch since the agent was last told: `settings: Note ON (the user switched it)`.
 *
 * The file is taken by rename and judged by what was taken, so of two commands at once only one says it. Another session
 * leaves it alone. Called by the dispatcher before every command of a walkthrough, in the words of `goNotice`.
 */
export function sayChangedSurfaces(dw: Dw): void {
  const file = toldFile(dw)
  const now = surfacesText(dw)
  const header = `${walkthroughNow(dw)} ${dw.session}`
  const isChanged = (text: string): boolean => {
    const [whose, told] = text.split('\n')
    return whose === header && told !== now
  }
  if (!isChanged(readText(file) ?? '')) return
  const claimed = path.join(dw.paths.home, `.surfaces-told.${process.pid}`)
  if (!works(() => renameSync(file, claimed))) return
  const taken = readText(claimed) ?? ''
  if (isChanged(taken)) {
    const before = taken.split('\n')[1]?.split(', ') ?? []
    const nameOf = (word: string): string => word.replace(/ (?:ON|OFF)$/, '')
    // A surface that an earlier version did not name, or named another way, was not switched by the user
    const changed = now
      .split(', ')
      .filter((word) => !before.includes(word) && before.some((told) => nameOf(told) === nameOf(word)))
    const press = `settings: ${changed.join(', ')} (the user switched ${changed.length > 1 ? 'them' : 'it'})`
    // They want more words now, not at the next section
    const isNoteNew = changed.includes(`${SURFACES.note.name} ON`)
    if (changed.length > 0)
      dw.err(`${press}${isNoteNew ? ': put a Note beside what you explain now, and go on with both' : ''}\n`)
  }
  // The walkthrough's again, also when another command had told it meanwhile
  works(() => replaceFile(file, `${header}\n${now}\n`))
  works(() => remove(claimed))
}
