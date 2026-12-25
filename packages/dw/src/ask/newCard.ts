import type { Dw } from '../dw.ts'
import { die } from '../exit.ts'
import { plainNote } from '../note/files.ts'
import { cardIsForPage, explainedCode, noteNamesPlace, shownLast } from '../note/shown.ts'
import { runOnFile } from '../note/steps.ts'
import { readObject } from '../os/json.ts'
import type { CardArguments, CardKind } from './arguments.ts'
import type { NewCard } from './card.ts'

/** What a card has when its caller says nothing else. */
const DEFAULTS = {
  ask: { ok: '続ける', no: 'キャンセル', icon: '❓' },
  'wait-user': { ok: '完了しました', no: 'できない・中断', icon: '🙋' },
} as const

/** The feedback buttons that a reading card has of its own. */
const READING = '読んでいます'
const PLAYGROUND = 'Playground'

const ANCHOR = /^-?[0-9]+(?:\.[0-9]+)?(?:,-?[0-9]+(?:\.[0-9]+)?){3}$/

/** The place of --anchor; undefined without one. Ends the command for a text that is no place. */
function placeOf(kind: CardKind, anchor: string): number[] | undefined {
  if (anchor === '') return undefined
  const place = anchor.split(',').map(Number)
  const [, , width = 0, height = 0] = place
  if (!ANCHOR.test(anchor) || width <= 0 || height <= 0) {
    die(
      `dw ${kind}: --anchor takes X,Y,W,H: screen points from the top-left corner, with a width and a height above 0`,
    )
  }
  return place
}

/** Refuses options about the place of what the card explains that cannot go together. The open card keeps its own place. */
export function checkPlace(kind: CardKind, { anchor, noAnchor, read, again }: CardArguments): void {
  if (anchor !== '' && again) die(`dw ${kind}: --anchor goes with a new card, not with --wait`)
  placeOf(kind, anchor)
  if (!noAnchor) return
  if (!read || again) die(`dw ${kind}: --no-anchor goes with --read, on a new card`)
  if (anchor !== '') {
    die(
      `dw ${kind}: --no-anchor says that the text is about nothing on the screen: leave out --anchor, or leave out --no-anchor`,
    )
  }
}

/** Refuses options that only a reading card takes, and those that it does not take. */
export function checkReading(kind: CardKind, asked: CardArguments): void {
  const { read, playground, no, buttons, ofStep } = asked
  if (playground !== undefined && !read)
    die(`dw ${kind}: --playground and --no-playground go with --read, on a new card`)
  if (read) {
    if (kind !== 'wait-user') die(`dw ${kind} takes no --read`)
    if (no !== undefined) {
      die('--no does not go with --read: a reading card has one answer, 次へ. Ask a question with 質問')
    }
    if (buttons.includes(PLAYGROUND)) {
      die(
        `dw ${kind}: Playground is a button of the reading card itself: --playground puts it on, --no-playground leaves it out`,
      )
    }
  }
  if (ofStep && !read) die('--step goes with --read: dw wait-user --read --step ["<text>"]')
}

/** A card as the arguments and what the agent showed last make it. */
export interface DescribedCard {
  card: NewCard
  /** How the agent gives the place, when nothing on the screen will be lit for this card (issue 243) */
  missingPlace: string | undefined
}

/**
 * Describes the card that the arguments ask for.
 *
 * A reading card has 次へ alone, and Playground while the text explains code (issue 238). Without --anchor it is about the
 * page when the page is what the agent showed last, and else it goes by the place of the Note on screen: the HUD keeps that
 * lit and the rest dark (issues 236 and 243). Called by dw ask and dw wait-user once the options were checked.
 */
export function describeCard(dw: Dw, kind: CardKind, asked: CardArguments): DescribedCard {
  const { read, playground, noAnchor } = asked
  const { DW_ASK_OK, DW_ASK_NO, DW_ASK_ICON } = dw.env
  const usual = DEFAULTS[kind]
  const place = placeOf(kind, asked.anchor)
  const shown = read ? shownLast(dw) : undefined
  // `-` stands for code that dw cannot name
  const explained = read ? explainedCode(dw, shown) : undefined
  const code = playground === undefined ? explained : playground ? (explained ?? '-') : undefined
  const forPage = read && !place && !noAnchor && cardIsForPage(dw, shown)
  const isPlaceless = read && !place && !noAnchor && !forPage && !noteNamesPlace(dw, shown)
  const orPage = shown?.endsWith('.md') ? ', or run dw explain --show before a card for the page' : ''
  return {
    card: {
      kind,
      read,
      forPage,
      text: asked.ofStep ? stepText(dw, asked.text) : asked.text,
      ok: asked.ok ?? (read ? '次へ' : DW_ASK_OK || usual.ok),
      no: asked.no ?? (read ? '' : DW_ASK_NO || usual.no),
      icon: DW_ASK_ICON || usual.icon,
      buttons: [...(read ? [READING] : []), ...(code === undefined ? [] : [PLAYGROUND]), ...asked.buttons],
      anchor: place,
      code: code === undefined || code === '-' ? '' : code,
    },
    missingPlace: isPlaceless ? `--anchor X,Y,W,H${orPage}` : undefined,
  }
}

/**
 * The words of a card for the step on screen: `ステップ 3/5「RuleC」のメモを読んでください`, then TEXT.
 *
 * From the run that dw note --step wrote, so the agent never types a count (issue 81); the total only for a planned run that
 * still fits its plan. Ends the command when the Note on screen is no step of this section's run: an aside took its place,
 * or the user closed it, and the HUD then takes note-shown.json away.
 */
function stepText(dw: Dw, text: string): string {
  const { json, shown } = plainNote(dw)
  const note = readObject(json)
  const found = runOnFile(dw)
  const run = found.kind === 'run' ? found.run : undefined
  const step = run?.steps.find(({ n }) => n === note?.['step'])
  const isShown = (note?.['id'] ?? null) !== null && readObject(shown)?.['id'] === note?.['id']
  if (!run || !step || step.name === '' || !isShown) {
    die(
      'the Note on screen is no step of this section\'s run (an aside took its place, the user closed it, or the section is new): show the step first (dw note <file.md> --step "<name>"), or wait with dw wait-user --read "<what to read>"',
    )
  }
  const { planned, steps } = run
  const total = planned.length > 0 && planned.length >= steps.length ? `/${planned.length}` : ''
  return `ステップ ${step.n}${total}「${step.name}」のメモを読んでください${text === '' ? '' : ` ${text}`}`
}
