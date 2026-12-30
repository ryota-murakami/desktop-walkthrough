import path from 'node:path'

import { columnsOf } from '../annotate/script.ts'
import type { Dw } from '../dw.ts'
import { die, Exit } from '../exit.ts'
import { plainNote } from '../note/files.ts'
import { dialogIsForPage, shownLast } from '../note/shown.ts'
import { runOnFile } from '../note/steps.ts'
import { readObject } from '../os/json.ts'
import { refuseWhenOff } from '../session/surfaces.ts'
import type { DialogArguments, DialogKind } from './arguments.ts'
import type { NewDialog } from './dialog.ts'

/** What a Dialog has when its caller says nothing else. */
const DEFAULTS = {
  ask: { ok: '続ける', no: 'キャンセル', icon: '❓' },
  'wait-user': { ok: '完了しました', no: 'できない・中断', icon: '🙋' },
} as const

/** The question of dw ask --note. */
const NOTE_QUESTION: NewDialog = {
  kind: 'ask',
  next: false,
  forPage: false,
  text: 'コードの横に Note も出しますか',
  ok: '出す',
  no: '出さない',
  icon: '❓',
  buttons: [],
  anchor: undefined,
  grantsNote: true,
}

/** The feedback button of a Next dialog beside a page or a Note. */
const READING = '読んでいます'

const ANCHOR = /^-?[0-9]+(?:\.[0-9]+)?(?:,-?[0-9]+(?:\.[0-9]+)?){3}$/

/** The place of --anchor; undefined without one. Ends the command for a text that is no place. */
function placeOf(kind: DialogKind, anchor: string): number[] | undefined {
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

/** Refuses options about the place of what the Dialog is about that cannot go together. The open Dialog keeps its own place. */
export function checkPlace(kind: DialogKind, { anchor, noAnchor, next, again }: DialogArguments): void {
  if (anchor !== '' && again) die(`dw ${kind}: --anchor goes with a new Dialog, not with --wait`)
  placeOf(kind, anchor)
  if (!noAnchor) return
  if (!next || again) die(`dw ${kind}: --no-anchor goes with --next, on a new Dialog`)
  if (anchor !== '') {
    die(
      `dw ${kind}: --no-anchor says that 次へ is about nothing on the screen: leave out --anchor, or leave out --no-anchor`,
    )
  }
}

/** Refuses options that only a Next dialog takes, and those that it does not take. */
export function checkNext(kind: DialogKind, asked: DialogArguments): void {
  const { next, no, ofStep, text, again } = asked
  if (next) {
    if (kind !== 'wait-user') die(`dw ${kind} takes no --next`)
    if (no !== undefined) {
      die('--no does not go with --next: a Next dialog has one answer, 次へ. The user asks in the Mirror')
    }
    if (text !== '' && !again) {
      throw new Exit(
        2,
        "dw wait-user --next takes no text: its words are dw's own. Fix: leave the text out, and write it beside the thing with dw annotate.",
      )
    }
  }
  if (ofStep && !next) die('--step goes with --next: dw wait-user --next --step')
}

/** Refuses anything beside --note: the question and its answers are dw's own, as they move a switch of the user's. */
export function checkNoteQuestion(kind: DialogKind, asked: DialogArguments): void {
  const { text, ok, no, buttons, anchor, stepWords } = asked
  if (kind !== 'ask') die(`dw ${kind} takes no --note`)
  if (text === '' && ok === undefined && no === undefined && buttons.length === 0 && !anchor && !stepWords)
    return
  throw new Exit(
    2,
    "dw ask --note takes nothing beside it: its words are dw's own. Fix: dw ask --note [--until-answered]",
  )
}

/** Every sign that breaks a line, and every other control character. */
const BREAKS = String.raw`[\p{Cc}\p{Zl}\p{Zp}]`

/** Most of a question, in full-width characters (a Latin letter or a digit is half of one): what two lines hold. */
const TEXT_COLUMNS = 60

/**
 * Keeps text to read out of a Dialog: it asks one short thing (issue 354). Ends the command with 2 before it opens.
 *
 * What it explains goes where the user can switch it off, and what they agree to stands in the Dialog whole.
 */
export function checkText(kind: DialogKind, text: string): void {
  const columns = columnsOf(text)
  const why = new RegExp(BREAKS, 'u').test(text)
    ? 'a question has one line'
    : columns > TEXT_COLUMNS
      ? `this text is ${columns} full-width characters wide, and a Dialog takes ${TEXT_COLUMNS}`
      : undefined
  if (why === undefined) return
  throw new Exit(
    2,
    `dw ${kind}: ${why}. Fix: ask one short thing here, and write what it is about beside it with dw annotate first.`,
  )
}

/**
 * Describes the Dialog that the arguments ask for.
 *
 * A Next dialog has one answer, 次へ, and words of dw's own. Without --anchor it is for the page when the page is what the
 * agent showed last, and else it goes by the place of the Note on screen: the HUD keeps that lit and the rest dark (issues
 * 236 and 243). Called by dw ask and dw wait-user once the options were checked.
 */
export function describeDialog(dw: Dw, kind: DialogKind, asked: DialogArguments): NewDialog {
  if (asked.note) return NOTE_QUESTION
  const { next, noAnchor } = asked
  const { DW_ASK_OK, DW_ASK_NO, DW_ASK_ICON } = dw.env
  const usual = DEFAULTS[kind]
  const place = placeOf(kind, asked.anchor)
  const shown = next ? shownLast(dw) : undefined
  const forPage = next && !place && !noAnchor && dialogIsForPage(dw, shown)
  return {
    kind,
    next,
    forPage,
    text: next ? nextText(dw, asked.ofStep, forPage ? shown : undefined) : asked.text,
    ok: asked.ok ?? (next ? '次へ' : DW_ASK_OK || usual.ok),
    no: asked.no ?? (next ? '' : DW_ASK_NO || usual.no),
    icon: DW_ASK_ICON || usual.icon,
    // Only where there is something to read: beside words that the agent wrote on the screen there is none
    buttons: [...(forPage || shown?.endsWith('.json') ? [READING] : []), ...asked.buttons],
    anchor: place,
  }
}

/**
 * The words of a Next dialog: what the user has before them, never what they should read about it.
 *
 * @param page - The Markdown of the Explainer's page that it is for.
 * @returns `Stepper 3/5「RuleC」` with --step, `Explainer のページ 3 を読み終えたら` for a page, else `続けますか`.
 */
function nextText(dw: Dw, ofStep: boolean, page: string | undefined): string {
  if (ofStep) return stepText(dw)
  return page === undefined
    ? '続けますか'
    : `Explainer のページ ${Number.parseInt(path.basename(page), 10)} を読み終えたら`
}

/**
 * The step on screen, as the Stepper counts it: `Stepper 3/5「RuleC」`.
 *
 * From the run that dw note --step wrote, so the agent never types a count (issue 81); the total only for a planned run that
 * still fits its plan. Ends the command when the Note on screen is no step of this section's run: an aside took its place,
 * or the user closed it, and the HUD then takes note-shown.json away.
 */
function stepText(dw: Dw): string {
  // The files of a Note stay while the Note is switched off, and the user sees none
  refuseWhenOff(dw, 'dw wait-user --next --step', 'note')
  const { json, shown } = plainNote(dw)
  const note = readObject(json)
  const found = runOnFile(dw)
  const run = found.kind === 'run' ? found.run : undefined
  const step = run?.steps.find(({ n }) => n === note?.['step'])
  const isShown = (note?.['id'] ?? null) !== null && readObject(shown)?.['id'] === note?.['id']
  if (!run || !step || step.name === '' || !isShown) {
    die(
      'the Note on screen is no step of this section\'s run (an aside took its place, the user closed it, or the section is new): show the step first (dw note <file.md> --step "<name>"), or wait with dw wait-user --next',
    )
  }
  const { planned, steps } = run
  const total = planned.length > 0 && planned.length >= steps.length ? `/${planned.length}` : ''
  const count = `Stepper ${step.n}${total}`
  const name = step.name.replace(new RegExp(BREAKS, 'gu'), ' ')
  return `${count}「${cutTo(name, TEXT_COLUMNS - columnsOf(`${count}「」`))}」`
}

/** A step's name as far as COLUMNS full-width characters go, with … for the rest: its Stepper has it whole. */
function cutTo(name: string, columns: number): string {
  if (columnsOf(name) <= columns) return name
  let kept = ''
  for (const sign of name) {
    if (columnsOf(`${kept}${sign}…`) > columns) break
    kept += sign
  }
  return `${kept}…`
}
