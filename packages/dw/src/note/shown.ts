import { readdirSync } from 'node:fs'
import path from 'node:path'

import { codeLinks } from '../codeLinks/index.ts'
import type { Dw } from '../dw.ts'
import { filterMarkdown } from '../explain/filter.ts'
import { isThere, readPlain, readText, readWord, remove, works, writtenAt } from '../os/files.ts'
import { objectOf, readObject } from '../os/json.ts'
import { everyNote, noteEntry, plainNote } from './files.ts'

/** Languages of a fenced block that holds no code to run: a diagram, values, a recorded log, a command's output. */
const NO_CODE = new Set(
  'mermaid values record text txt plain plaintext output console log'.split(' ').concat(''),
)

/**
 * What the agent showed last, which is what a reading card that opens now is about: the file of the newest Note on screen
 * (.json), or the Markdown of the newest page (.md); undefined for neither.
 *
 * It goes by what was shown last also when the user has gone back to an earlier page. Called once for a card, whose
 * buttons and light then never speak of two things, and by dw note.
 */
export function shownLast(dw: Dw): string | undefined {
  const plain = plainNote(dw).json
  const note = everyNote(dw)
    .filter(({ file, id }) => id !== '' && isOnScreen(file, id))
    .toSorted((one, other) => one.seq - other.seq)
    .at(-1)?.file
  const page = newestPage(dw)
  if (note === undefined || note === plain || page === undefined) return note ?? page
  // A Note that stays (an answer) can be older than the page the agent shows now. A new page closes any other Note
  return (writtenAt(note) ?? 0) > (writtenAt(page) ?? 0) ? note : page
}

/** The HUD writes the frame of a Note on screen, and takes that file away when the user closes the Note. */
function isOnScreen(file: string, id: string): boolean {
  return readObject(file.replace(/\.json$/, '-shown.json'))?.['id'] === id
}

/** The Markdown of the Explainer's newest page. */
function newestPage(dw: Dw): string | undefined {
  const folder = path.join(dw.paths.explain, 'pages')
  let names: string[] = []
  works(() => (names = readdirSync(folder)))
  const newest = names
    .filter((name) => /^[0-9]+\.md$/.test(name))
    .toSorted((one, other) => Number.parseInt(one, 10) - Number.parseInt(other, 10))
    .at(-1)
  return newest === undefined ? undefined : path.join(folder, newest)
}

/**
 * Whether the Markdown, as the HUD shows it, holds code that can run: a code link, or a fenced block that names a language.
 *
 * A page of dw diff show has a block of its own, which counts. Called for the reading card's Playground (issue 238) and for
 * what a Note's file says of its text.
 */
export function hasCode(markdownFile: string): boolean {
  const source = readText(markdownFile)
  if (source === undefined) return false
  let open = ''
  for (const raw of filterMarkdown(source, 'hud').text.split('\n')) {
    const line = raw.replace(/\r$/, '').replace(/^[ \t>]*(?:[-*+]|[0-9]+[.)])?[ \t>]*/, '')
    if (open !== '') {
      if (line.startsWith(open) && /^(?:`{3,}|~{3,})[ \t]*$/.test(line)) open = ''
      continue
    }
    const [, fence, info = ''] = /^(`{3,}|~{3,})(.*)$/.exec(line) ?? []
    if (fence !== undefined) {
      open = fence
      const language = info.toLowerCase().replace(/^[ \t]+/, '')
      if (!NO_CODE.has(language.replace(/[ \t{,].*$/, ''))) return true
    } else if (/https:\/\/github\.com\/[^/ \t]+\/[^/ \t]+\/blob\//.test(line)) return true
  }
  return false
}

/**
 * What a reading card about to open explains, when it is code: `src/Cart.php:7-13` as dw note --code marked it, `-` for
 * code dw cannot name; undefined when it is no code.
 *
 * Called by the reading card, which has a Playground button only then (issue 238).
 */
export function explainedCode(dw: Dw, shown = shownLast(dw)): string | undefined {
  if (shown === undefined) return undefined
  if (shown.endsWith('.json')) return noteEntry(shown)?.code || undefined
  return hasCode(shown) ? '-' : undefined
}

/**
 * Whether a reading card opened now is for the Explainer's page: the page is what the agent showed last, and the agent has
 * not turned to an app since (issue 243).
 *
 * explain/aside says that it has: there from dw explain --back or --hide, from the start of a demonstration and from a Note
 * with a place, also once the user has closed it; gone with a new page and dw explain --show. `Explainer.isAside` in the
 * HUD reads it too. Called by the reading card and by dw note.
 */
export function cardIsForPage(dw: Dw, shown = shownLast(dw)): boolean {
  if (!shown?.endsWith('.md')) return false
  // What was asked of the panel a moment ago goes first: the HUD has not read it yet
  const asked = readWord(path.join(dw.paths.explain, 'visibility-request'))
  if (asked === 'back' || asked.startsWith('hide')) return false
  return asked === 'show' || !isThere(path.join(dw.paths.explain, 'aside'))
}

/**
 * Whether the Note a card stands beside names what it explains, or says that this is nothing on the screen: the card then
 * has nothing to add. Called by the reading card.
 */
export function noteNamesPlace(dw: Dw, shown = shownLast(dw)): boolean {
  return shown !== undefined && shown.endsWith('.json') && noteEntry(shown)?.namesPlace === true
}

/**
 * Says that the screen stays bright around WHAT (`this Note`), and HOW to give the place.
 *
 * No refusal: a place the agent forgot went unseen in 13 of 156 cards. Silent with the user's switch off, when a place would
 * change nothing. Called by a card and by dw note.
 */
export function noPlaceNote(dw: Dw, what: string, how: string): void {
  const settings = readPlain(path.join(dw.paths.home, 'settings.json'))
  if (settings.kind === 'read' && dimmingIsOff(settings.bytes.toString('utf8'))) return
  dw.err(
    `note: nothing is dark around ${what}: it names no place on the screen. Give the place with ${how}. --no-anchor: the text is about nothing on the screen.\n`,
  )
}

function dimmingIsOff(settings: string): boolean {
  try {
    return objectOf(JSON.parse(settings))?.['explain.dimming'] === 0
  } catch {
    return false
  }
}

/**
 * Removes the Note shown without --keep, and leaves the kept ones.
 *
 * Called by a new Explainer page and by dw debug resume: both are about what that Note explained, and an answer the reader
 * keeps outlives them.
 */
export function clearUnkeptNote(dw: Dw): void {
  const { json, shown } = plainNote(dw)
  remove(json, shown)
}

/**
 * Whether a Note that is there has a code link, those of the earlier steps in its page too.
 *
 * Only the Note's data counts: the script it shares with the pages names GitHub itself. Called by dw explain --clear, which
 * leaves the code cache for such a link.
 */
export function notesHaveCodeLinks(dw: Dw): boolean {
  return everyNote(dw).some(({ file }) => {
    const page = readText(file.replace(/\.json$/, '.html')) ?? ''
    const data = /<script id="dw-data"[^\n]*\n([^\n]*)/.exec(page)?.[1] ?? ''
    return codeLinks(data).length > 0
  })
}
