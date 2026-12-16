import type { QuickAnswer, Row } from '@dw/protocol'

import { Columns } from '../terminal'
import { QuickAnswerRow, placeQuickAnswers } from './QuickAnswerRow'
import { RowView } from './RowView'

/**
 * The Transcript: Rows one under the other, in a block that measures its own width in columns, with each Quick answer
 * right under the Prompt Row of its question.
 *
 * Why it exists: wrapping, tables and lists depend on how wide the page is, so the rows are drawn
 * inside a measuring block. Used by {@link App} for the Session's Rows and by the gallery, which draws
 * the same Rows at two widths.
 *
 * @param props.rows - The Rows, oldest first.
 * @param props.quick - The live document's Quick answers, oldest first: each under its question's Row, or at the end
 *   while that Row is not known.
 */
export function Transcript({ rows, quick = [] }: { rows: readonly Row[]; quick?: readonly QuickAnswer[] }) {
  const { under, atEnd } = placeQuickAnswers(rows, quick)
  // One flat list, so that a Row keeps its element (and its memo) whether a Quick answer hangs under it or not
  const drawn = rows.flatMap((row) => [
    <RowView key={row.id} row={row} />,
    ...(under.get(row.id) ?? []).map((entry) => <QuickAnswerRow key={`quick:${entry.id}`} entry={entry} />),
  ])
  return (
    <Columns className="transcript">
      {drawn}
      {atEnd.map((entry) => (
        <QuickAnswerRow key={`quick:${entry.id}`} entry={entry} />
      ))}
    </Columns>
  )
}
