import type { LiveDocument, QuickAnswer, Row } from '@dw/protocol'
import { useState } from 'react'

import { Markdown } from '../markdown/Markdown'
import { Gutter, themeColor } from '../terminal'
import './quick.css'

/**
 * The label of a Quick answer: its name and what it was made from, or, once the Session's own answer has begun, where
 * that answer is.
 *
 * @param entry - The Quick answer.
 * @returns
 * - `仮の答え（Claude の答えは下）` once the Session's own answer has begun
 * - `仮の答え（ページ 3 とメモから）`, `仮の答え（ページ 3 から）` or `仮の答え（メモから）` before that
 * @example
 * quickLabel({ page: 3, fromNote: false, hasReply: false }) // => '仮の答え（ページ 3 から）'
 * quickLabel({ page: 3, fromNote: true, hasReply: true })   // => '仮の答え（Claude の答えは下）'
 */
export function quickLabel(entry: Pick<QuickAnswer, 'page' | 'fromNote' | 'hasReply'>): string {
  if (entry.hasReply) return '仮の答え（Claude の答えは下）'
  if (entry.page !== undefined && entry.fromNote) return `仮の答え（ページ ${entry.page} とメモから）`
  if (entry.page !== undefined) return `仮の答え（ページ ${entry.page} から）`
  // The Bridge writes no Quick answer without a source: the bare name stands for one from an older Bridge
  return entry.fromNote ? '仮の答え（メモから）' : '仮の答え'
}

/**
 * A Quick answer, hung under the Prompt Row of its question with the result gutter `⎿` and no `⏺`: it is not
 * Claude's own reply. Its label is in the suggestion colour and its text is drawn as a reply's Markdown, dimmed once
 * the Session's own answer has begun.
 *
 * Why it exists: a question about what is on screen gets an answer within seconds from a small model, while the
 * Session's own answer takes a round trip over its whole context (issue 80). Drawn by {@link Transcript} for each
 * entry of the live document's `quick` list.
 *
 * @param props.entry - The Quick answer.
 */
export function QuickAnswerRow({ entry }: { entry: QuickAnswer }) {
  return (
    <div className="quick-answer">
      <Gutter>
        <div className="quick-label" style={{ color: themeColor('suggestion') }}>
          {quickLabel(entry)}
        </div>
        {/* Dimmed to the inactive grey once the Session's own answer has begun */}
        <div className={entry.hasReply ? 'quick-text dim-inactive' : 'quick-text'}>
          <Markdown source={entry.answer} />
        </div>
      </Gutter>
    </div>
  )
}

/**
 * Where each Quick answer stands among the Rows: right under the Prompt Row of its question, or at the end of the
 * Transcript while that Row is not known.
 *
 * @param rows - The Transcript's Rows, oldest first.
 * @param quick - The live document's Quick answers, oldest first.
 * @returns The Quick answers under each Prompt Row (by the Row's id), and those that stand at the end.
 * @example
 * placeQuickAnswers([{ kind: 'prompt', id: 'p1', … }], [{ id: '0', promptRowId: 'p1', … }]).under.get('p1') // => [the entry]
 */
export function placeQuickAnswers(
  rows: readonly Row[],
  quick: readonly QuickAnswer[],
): { under: ReadonlyMap<string, QuickAnswer[]>; atEnd: QuickAnswer[] } {
  const prompts = new Set(rows.filter((row) => row.kind === 'prompt').map((row) => row.id))
  const under = new Map<string, QuickAnswer[]>()
  const atEnd: QuickAnswer[] = []
  for (const entry of quick) {
    // A Row the Transcript no longer holds (dropped from its start) is as good as unknown
    if (entry.promptRowId === undefined || !prompts.has(entry.promptRowId)) {
      atEnd.push(entry)
      continue
    }
    under.set(entry.promptRowId, [...(under.get(entry.promptRowId) ?? []), entry])
  }
  return { under, atEnd }
}

/**
 * What VoiceOver hears of a Quick answer: its label first, then its text without Markdown's marks.
 *
 * @param entry - The Quick answer, as it first appeared.
 * @returns One line to announce.
 */
function announcement(entry: QuickAnswer): string {
  return `${quickLabel(entry)}。${entry.answer.replace(/`|\*\*/g, '')}`
}

/**
 * The polite live region that reads each new Quick answer once, label first.
 *
 * Why it exists: a region that appears with its text is not read by every screen reader, and a visible entry that
 * changes its label once the Session answers would be read again. This region is there from the page's start and
 * takes the words of each Quick answer once, as it first appeared. The Quick answers of the first live document the
 * page sees were on screen before it loaded: they are not read. Rendered once by {@link App}.
 *
 * @param props.live - The newest live document, undefined until the HUD has handed one over.
 */
export function QuickAnnouncer({ live }: { live: LiveDocument | undefined }) {
  const [heard, setHeard] = useState<{ ids: ReadonlySet<string>; text: string } | undefined>(undefined)
  const quick = live?.quick ?? []
  // Adjusted while drawing, from the live document it was drawn with: each entry is taken once
  if (live !== undefined && heard === undefined) {
    setHeard({ ids: new Set(quick.map((entry) => entry.id)), text: '' })
  } else if (heard !== undefined) {
    const fresh = quick.filter((entry) => !heard.ids.has(entry.id))
    const newest = fresh[fresh.length - 1]
    if (newest !== undefined) {
      setHeard({
        ids: new Set([...heard.ids, ...fresh.map((entry) => entry.id)]),
        text: announcement(newest),
      })
    }
  }
  return (
    <div className="visually-hidden" aria-live="polite">
      {heard?.text ?? ''}
    </div>
  )
}
