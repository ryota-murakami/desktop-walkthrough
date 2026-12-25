import type { KeptFile } from './cache.ts'
import { isCommit, linesLabel, type CodeLink } from './links.ts'

/** What became of the file of a link: what the index says of it, or `budget` when the time for reads was over. */
export type LinkOutcome = KeptFile | 'budget'

/**
 * Says which links of a text show no preview, which ones point past the end of their file, and how many were not read;
 * '' when there is nothing to say:
 *
 *     explainer: page 12: 2 of 9 code links show no preview
 *       - src/board/Gone.tsx#L10-L20: the path is not in that commit (0123456)
 *     explainer: page 12: 1 code link points past the end of its file
 *       - src/board/Board.tsx#L600-L620: the file has 581 lines
 *
 * Control characters are left out: a path or a reason would steer the terminal. Called by `readCode`.
 *
 * @param where - `note` or `explainer: page 12`.
 */
export function linksReport(
  where: string,
  links: readonly CodeLink[],
  outcomes: ReadonlyMap<string, LinkOutcome>,
): string {
  const unshown: string[] = []
  const past: string[] = []
  let skipped = 0
  for (const { key, path, ref, lines } of links) {
    const outcome = outcomes.get(key)
    const label = `${path}${linesLabel(lines)}`
    if (outcome === 'budget') skipped++
    else if (outcome?.status === 'ok') {
      if (lines && lines.last > outcome.lines) {
        past.push(`${label}: the file has ${outcome.lines} line${outcome.lines === 1 ? '' : 's'}`)
      }
    } else {
      const commit = isCommit(ref) ? ` (${ref.slice(0, 7)})` : ''
      unshown.push(`${label}: ${outcome?.reason || 'it was not read'}${commit}`)
    }
  }
  const all = `${links.length} code link${links.length === 1 ? '' : 's'}`
  const ends = past.length === 1 ? ' points past the end of its file' : 's point past the end of their files'
  const report = [
    ...headed(
      `${where}: ${unshown.length} of ${all} ${unshown.length === 1 ? 'shows' : 'show'} no preview`,
      unshown,
    ),
    ...headed(`${where}: ${past.length} code link${ends}`, past),
    ...(skipped === 0
      ? []
      : [`${where}: ${skipped} code link${skipped === 1 ? '' : 's'} not read (time budget reached)`]),
  ]
  return report.map((line) => `${withoutControls(line)}\n`).join('')
}

/** A line and what it counts, one below the other; nothing when it counts nothing. */
function headed(line: string, items: readonly string[]): string[] {
  return items.length === 0 ? [] : [line, ...items.map((item) => `  - ${item}`)]
}

/** The text without C0 (a tab stays), DEL and C1 characters. */
function withoutControls(text: string): string {
  return [...text].filter((one) => one === '\t' || !/\p{Cc}/u.test(one)).join('')
}
