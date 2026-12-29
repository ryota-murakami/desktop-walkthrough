import type { LiveDocument } from '@dw/protocol'

import { Dim, themeColor, type ThemeColorName } from '../terminal'

/** The pill each permission mode opens the hint line with; `default` has none. */
const PILL_OF_MODE: Readonly<Record<string, string>> = {
  plan: '⏸ plan mode on',
  acceptEdits: '⏵⏵ accept edits on',
  bypassPermissions: '⏵⏵ bypass permissions on',
  dontAsk: "⏵⏵ don't ask on",
  auto: '⏵⏵ auto mode on',
}

/** The permission-mode pills, as the terminal words them, with the colour each is drawn in. */
const MODE_PILLS: readonly (readonly [string, ThemeColorName])[] = [
  ['⏸ plan mode on', 'planMode'],
  ['⏵⏵ accept edits on', 'autoAccept'],
  ['⏵⏵ bypass permissions on', 'error'],
  ['⏵⏵ don’t ask on', 'error'],
  ["⏵⏵ don't ask on", 'error'],
  ['⏵⏵ auto mode on', 'warning'],
]

/**
 * Hint items that name a key of the terminal's own input: `? for shortcuts`, `esc to interrupt` (or
 * the chord bound in its place), `↓ to manage` and `↓ to view`, `ctrl+t to hide tasks`. They are never
 * drawn: the Mirror's Input box is the HUD's own, those keys do something else there or nothing, and
 * the hint row under the box is the one place that names its keys.
 */
const KEYS_OF_THE_TERMINALS_INPUT: readonly RegExp[] = [
  /^\? for shortcuts$/i,
  /^\S+ to interrupt$/i,
  /^↓ to (manage|view)$/i,
  /^\S+ to (hide|show) tasks$/i,
]

/** The note after the permission mode's pill: the chord that cycles the mode in the terminal. */
const CYCLE_NOTE = /\s*\(\S+ to cycle\)$/i

/**
 * Cut the terminal's hint line into the items it joins with ` · `, the permission mode's pill first,
 * without what the line says about the keys of the terminal's own input.
 *
 * @param hint - The hint as the terminal words it.
 * @param permissionMode - The Session's permission mode, when the Bridge has heard it.
 *
 * @example
 * ```ts
 * hintItems('⏵⏵ accept edits on (shift+tab to cycle) · 2 background tasks · esc to interrupt')
 * // ['⏵⏵ accept edits on', '2 background tasks']
 * ```
 */
export function hintItems(hint: string, permissionMode?: string): string[] {
  const items = hint
    .split(' · ')
    // The note may follow the pill in its item, or stand alone when the Bridge tells the mode apart
    .map((item) => item.replace(CYCLE_NOTE, ''))
    .filter((item) => item !== '' && !KEYS_OF_THE_TERMINALS_INPUT.some((key) => key.test(item.trim())))
  const pill = permissionMode === undefined ? undefined : PILL_OF_MODE[permissionMode]
  // The terminal's line does not name the mode: its pill is drawn before the line
  if (pill === undefined || items.some((item) => item.startsWith(pill))) return items
  return [pill, ...items]
}

/** One hint item: a known pill or the background-tasks count in its own colour, the rest dim. */
function HintItem({ item }: { item: string }) {
  const pill = MODE_PILLS.find(([text]) => item.startsWith(text))
  if (pill) {
    return (
      <>
        <span style={{ color: themeColor(pill[1]) }}>{pill[0]}</span>
        <Dim>{item.slice(pill[0].length)}</Dim>
      </>
    )
  }
  const tasks = /^\d+ background tasks?/.exec(item)
  if (tasks) {
    return (
      <>
        <span style={{ color: themeColor('background') }}>{tasks[0]}</span>
        <Dim>{item.slice(tasks[0].length)}</Dim>
      </>
    )
  }
  return <Dim>{item}</Dim>
}

/**
 * The footer of the page: the Session's state from the terminal's hint line at the left (the
 * permission mode, the background tasks) and its mode labels at the right.
 *
 * Why it exists: the terminal tells the user which permission mode is on in a row under its input;
 * the Mirror shows the same words, as the Bridge reports them. What that row says about the
 * terminal's own keys is left out ({@link hintItems}). Rendered by {@link LiveArea}. The user's own
 * status line is not in the data yet, so its place is left out.
 *
 * @param props.live - The newest live document, undefined until the HUD has handed one over.
 */
export function Footer({ live }: { live: LiveDocument | undefined }) {
  const items = hintItems(live?.hint ?? '', live?.permissionMode)
  const modes = live?.modes ?? []
  // Nothing to say: no empty row between the conversation and the HUD's Input box
  if (items.length === 0 && modes.length === 0) return null
  return (
    <div className="footer" data-ui-term="Footer">
      <div className="footer-hint">
        {items.map((item, index) => (
          <span key={item}>
            {index > 0 ? <Dim>{' · '}</Dim> : null}
            <HintItem item={item} />
          </span>
        ))}
      </div>
      {modes.length > 0 ? (
        <div className="footer-modes">
          <Dim>{modes.join(' & ')}</Dim>
        </div>
      ) : null}
    </div>
  )
}
