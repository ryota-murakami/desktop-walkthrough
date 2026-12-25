import path from 'node:path'

import type { Dw } from '../dw.ts'
import { objectOf, readObject, textIn } from '../os/json.ts'

/*
 * The files in the state folder's debug/ that dw itself reads. packages/debug writes sessions.json, browser.json and
 * layout.json and keeps them in step with the IDE; dw writes browser-window and note-pause.
 */

/** A file of dw debug's state. */
export const debugFile = (
  dw: Dw,
  name: 'sessions.json' | 'browser.json' | 'layout.json' | 'browser-window' | 'note-pause',
): string => path.join(dw.paths.home, 'debug', name)

/** What dw needs of one Debug session on file. A text that is not on file is ''. */
export interface SessionRecord {
  /** `phpstorm` or `webstorm` */
  ide: string
  project: string
  /** The page it debugs */
  pageUrl: string
  /** The last folder of the profile of the Chrome that its IDE opens for the page; '' for a session without a page */
  browserProfile: string
  /** It has a debugger session. An attach that did not finish has none, nor has an end that left something behind */
  isWatched: boolean
}

/** Every Debug session on file by its name, in the order they were attached. */
export function sessionRecords(dw: Dw): ReadonlyMap<string, SessionRecord> {
  const records = new Map<string, SessionRecord>()
  for (const [name, value] of Object.entries(readObject(debugFile(dw, 'sessions.json')) ?? {})) {
    const session = objectOf(value)
    if (!session) continue
    records.set(name, {
      ide: textIn(session['ide']),
      project: textIn(session['project']),
      pageUrl: textIn(session['pageUrl']),
      browserProfile: textIn(session['ideBrowserProfile']),
      isWatched: (session['sessionId'] ?? null) !== null,
    })
  }
  return records
}
