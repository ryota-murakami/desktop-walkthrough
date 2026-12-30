import { mkdirSync, rmSync } from 'node:fs'
import path from 'node:path'

import type { Dw } from '../dw.ts'
import { die } from '../exit.ts'
import { ensureLibraries } from '../explain/vendor.ts'
import { ensureHud } from '../hud/launch.ts'
import { linesToMark, type LinesToMark } from '../mark/prepare.ts'
import { markNarration } from '../narration/status.ts'
import { isFile } from '../os/files.ts'
import { readObject } from '../os/json.ts'
import { holdLock } from '../os/lock.ts'
import { gate } from '../session/gate.ts'
import { hiddenNote } from '../session/state.ts'
import { stopGate } from '../session/stop.ts'
import { refuseWhenOff } from '../session/surfaces.ts'
import { timingMark } from '../session/timing.ts'
import { everyNote, plainNote, removeKept } from './files.ts'
import { reportLinks, type ShownNote } from './links.ts'
import { noteAsk, noteOptionsRefusal, titleOf, type NoteAsk } from './options.ts'
import { showNote, type NoteContext } from './show.ts'
import { dialogIsForPage, clearUnkeptNote, noPlaceNote } from './shown.ts'

const USAGE =
  'usage: dw note "<markdown>"|<file.md>|- [--title "<title>"] [--local <GitHub-blob-URL> <file>] [--anchor X,Y,W,H | --code <file>[:<from>[-<to>]] --in <w-ID> [--match <text file>] | --no-anchor] [--width N] [--keep | --step "<name>" [--place "<File:line>"] [--planned <file>] [--first] [--replace <n>]] | dw note --clear [<id>]'

/**
 * `dw note "<markdown>"|<file.md>|- …`: a short explanation in a popup beside the thing it explains (selected code, a
 * button, a row).
 *
 * Why it exists: the bar holds a line, and the Explainer's page lies behind the app while the app is read. A Note puts a few
 * sentences where the reader is already looking. One without --keep gives way to the next one; one with --keep (an answer to
 * a question) stays until the reader closes it, five at most. With --step it is one step of the section's run, and with
 * --code the lines are marked in the IDE first.
 *
 * It takes no keyboard and is shown also while the user types. With --code keys go to the IDE, which waits for the user as
 * every action on another app does. Called by the agent, by dw debug show for a Pause, and by a Dialog's prepared step.
 */
export async function note(dw: Dw, args: string[], context: NoteContext = {}): Promise<number> {
  const ask = noteAsk(dw, args)
  if (ask.clear !== undefined) return clearNotes(dw, ask.clear)
  if (ask.source === '') die(USAGE)
  stopGate(dw)
  refuseWhenOff(dw, 'dw note', 'banner')
  // A file now stays a file: removed while this dw waits for the Notes' lock (another dw note holds it, or 次へ started this
  // prepared Note just after its check), it shows no Note instead of its path (issue 172)
  const wasFile = ask.source !== '-' && isFile(ask.source)
  const template = path.join(dw.paths.plugin, 'explainer/note.html')
  if (!isFile(template)) die(`note template missing: ${template}`)
  const refusal = noteOptionsRefusal(ask)
  if (refusal !== undefined) die(refusal)
  const lines = await linesOf(dw, ask)
  if (lines) await gate(dw)
  else stopGate(dw)
  if (!(await ensureHud(dw))) return 3
  markNarration(dw)
  await ensureLibraries(dw)
  mkdirSync(dw.paths.explain, { recursive: true })
  // Looked at before this Note is the newest: beside the page, or a Dialog that is open for one, the page is what is lit
  const isPlaceless =
    ask.anchor === '' && !lines && !ask.noAnchor && !dialogIsForPage(dw) && !dialogShowsPage(dw)
  // Around the whole command, up to the frame the HUD reports: of two dw note at once neither sends its keys into the file
  // the other opened, nor waits in vain for a frame while the other's Note is shown
  const lock = await holdLock(dw, noteLock(dw))
  if (!lock) return 1
  let shown: ShownNote | number
  try {
    shown = await showNote(dw, ask, wasFile, lines)
  } finally {
    lock.release()
  }
  if (typeof shown === 'number') return shown
  hiddenNote(dw, 'the note')
  if (isPlaceless) noPlaceNote(dw, 'this Note', '--anchor X,Y,W,H or --code')
  timingMark(dw, 'dw.note', ask.keep ? 'keep' : ask.step === '' ? 'plain' : 'step')
  dw.out(
    `note: shown (${titleOf(ask) || 'untitled'}) at ${shown.frame} (bottom-left origin) id=${shown.id}\n`,
  )
  await reportLinks(dw, ask, shown, context)
  return 0
}

const noteLock = (dw: Dw): string => path.join(dw.paths.explain, '.note-lock')

/** Whether the Dialog that is open is one for the Explainer's page. */
const dialogShowsPage = (dw: Dw): boolean =>
  readObject(path.join(dw.paths.home, 'ask.json'))?.['page'] === true

/** The lines that --code names, looked at before anything is done; undefined without --code. */
async function linesOf(dw: Dw, ask: NoteAsk): Promise<LinesToMark | undefined> {
  if (ask.code === '') {
    if (ask.in !== '' || ask.match !== '') die('--in and --match go with --code <file>[:<from>[-<to>]]')
    return undefined
  }
  if (ask.anchor !== '')
    die("--code gives the Note its anchor (the marked lines' rectangle): leave out --anchor")
  return linesToMark(dw, { target: ask.code, window: ask.in, match: ask.match })
}

/**
 * `dw note --clear [<id>]`: removes every Note, or the one with that id, kept or not.
 *
 * An id that is no Note fails and removes nothing: the agent named another Note than the one it meant. Under the Notes'
 * lock, so that a dw note which waits for its frame is not left waiting for a Note that was removed meanwhile.
 */
async function clearNotes(dw: Dw, id: string): Promise<number> {
  mkdirSync(dw.paths.explain, { recursive: true })
  const lock = await holdLock(dw, noteLock(dw))
  if (!lock) return 1
  try {
    if (id === '') {
      clearUnkeptNote(dw)
      // The HUD can write the frame of a Note into the folder at this moment
      const again = { maxRetries: 20, retryDelay: 5 }
      rmSync(path.join(dw.paths.explain, 'kept'), { recursive: true, force: true, ...again })
      dw.out('note: cleared\n')
      return 0
    }
    if (!removeKept(dw, id)) {
      if (everyNote(dw).find(({ file }) => file === plainNote(dw).json)?.id !== id) {
        dw.err(
          `dw: there is no Note with id ${id} (dw note prints the id of each Note it shows): nothing was removed\n`,
        )
        return 1
      }
      clearUnkeptNote(dw)
    }
    dw.out(`note: cleared ${id}\n`)
    return 0
  } finally {
    lock.release()
  }
}
