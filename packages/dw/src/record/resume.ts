import { appendFileSync } from 'node:fs'
import path from 'node:path'

import type { Dw } from '../dw.ts'
import { dayOf, hourMinute } from '../os/clock.ts'
import { readPlain, readText, writes } from '../os/files.ts'
import { journalTo, journalWritable } from './store.ts'

/** The most of a Resume section that dw go prints, in bytes. */
const LONGEST_POINT = 2000

/** The lines a journal has before anything was explained: its head, the starts and the blank ones. */
const NOT_BEGUN = /^(?:# 記録：.*|開始 .*|## 再開 .*|.*⏯ 再開：.*)?$/

/**
 * Whether something of the walkthrough was kept in the Record's journal yet.
 *
 * Called by dw go --ask: a Record that was begun has the user's answer already (issue 261).
 */
export function isBegun(record: string): boolean {
  const lines = (readText(path.join(record, 'journal.md')) ?? '').split('\n')
  return lines.some((line) => !NOT_BEGUN.test(line))
}

/** Writes into the Record's journal that its walkthrough goes on, and how many pages came back. */
export function journalResumed(dw: Dw, record: string, count: number, next: number): void {
  if (!journalWritable(dw, record)) return
  const file = path.join(record, 'journal.md')
  const now = dw.now()
  writes(file, dw.err, () => appendFileSync(file, `\n## 再開 ${dayOf(now)} ${hourMinute(now)}\n\n`))
  journalTo(dw, record, `⏯ 再開：Explainer のページ ${count} 枚を戻した（次のページは ${next}）`)
}

/**
 * Where the walkthrough stopped: the last `## Resume` section of the Record's README on one line, 2000 bytes at most, no
 * character cut; '' for none. A README that is a link is not followed.
 *
 * Why: dw go gives it to the agent, which else had to read the README before the first page. Another heading of level 1 or
 * 2 ends the section.
 */
export function resumePoint(record: string): string {
  const found = readPlain(path.join(record, 'README.md'))
  if (found.kind !== 'read') return ''
  let isInside = false
  let point = ''
  for (const line of found.bytes.toString('utf8').split('\n')) {
    // Blanks as Markdown has them: `#` before a full-width space begins no heading
    if (/^#{1,2}(?:[ \t\r]|$)/.test(line)) {
      isInside = /^##[ \t]+Resume[ \t\r]*$/.test(line)
      if (isInside) point = ''
      continue
    }
    const words = line.replace(/[\p{Cc} ]+/gu, ' ').replace(/^ | $/g, '')
    if (!isInside || words === '' || Buffer.byteLength(point) >= LONGEST_POINT) continue
    point += point === '' ? words : ` ${words}`
  }
  return withinBytes(point, LONGEST_POINT)
}

/** The start of a text that takes MOST bytes at most, with whole characters. */
function withinBytes(text: string, most: number): string {
  const bytes = Buffer.from(text, 'utf8')
  let end = Math.min(most, bytes.length)
  // A byte 10xxxxxx goes on with the character before it
  while (end < bytes.length && end > 0 && (bytes[end]! & 0xc0) === 0x80) end--
  return bytes.toString('utf8', 0, end)
}
