import { match } from 'ts-pattern'

import type { TimingLine } from '../session/timing.ts'

/** The waits that issue 80 sets a limit for, and the two of a Side question (issue 320). */
export type Wait = 'hud' | 'first-page' | 'next-prepared' | 'next' | 'question' | 'side' | 'side-lookup'

/** What the time of a wait went into. Every millisecond is in exactly one of dw, webkit, tools, model and answering. */
interface Spent {
  /** A tool call of the agent ran */
  busy: number
  /** A dw command between its dw.in and its dw.out */
  dw: number
  /** A page between its hud.page and its dw.page */
  webkit: number
  /** A tool call was open, and none of the two above */
  tools: number
  model: number
  /** The user took it over a question in the chat: in no other figure, as nobody kept them waiting (issue 261) */
  answering: number
}

/** One wait that was measured, in ms. */
export interface Measurement extends Omit<Spent, 'busy'> {
  wait: Wait
  total: number
  commands: number
  outside: number
}

const NOTHING: Spent = { busy: 0, dw: 0, webkit: 0, tools: 0, model: 0, answering: 0 }
/** dw start is over when one of these comes, also when the HUD never came up */
const AFTER_START = new Set([
  'dw.hud',
  'dw.page',
  'dw.note',
  'dw.annotate',
  'tool.start',
  'tool.end',
  'turn.start',
  'turn.end',
])

/** The start of a wait: when, and what had been spent by then. */
interface Mark extends Spent {
  at: number
}

/**
 * Measures the waits in the lines of a log.
 *
 * - hud, first-page: from the prompt that ran /desktop-walkthrough (without one: from dw go) to the bar's first drawing,
 *   and to the first explanation after it: a page, a Note or an Annotation.
 * - next-prepared, next: from 次へ to the next one of these; prepared when no tool call began in between.
 * - question: from a message that left the Mirror to the first text of the reply, to the answer's kept Note, or to its
 *   Annotation.
 * - side: from the Return of a Side question to the first character of its answer, or to the line that says what is looked
 *   up. side-lookup: from the same Return to the first character of an answer that needed a lookup.
 *
 * A page counts when a dw explain put it in front (dw.page), a Note when it arrived on screen (note.shown). A log
 * without the HUD's own lines is measured to dw's (dw.hud, dw.note). An Annotation is always measured to dw's
 * (dw.annotate). Called by dw timing, for a table and for --tsv.
 */
export function measure(lines: readonly TimingLine[]): Measurement[] {
  const found: Measurement[] = []
  const hudWrites = lines.some(({ event }) => event === 'hud.shown' || event === 'note.shown')
  const answering = answerTimes(lines)
  const spent: Spent = { ...NOTHING }
  let last: number | undefined
  const open = { tools: 0, dw: 0, webkit: 0, answering: false }
  let start: Mark | undefined
  let press: (Mark & { began: boolean }) | undefined
  let asked: Mark | undefined
  let side: (Mark & { isLookedUp: boolean }) | undefined
  let hudDone = false
  let pageDone = false
  // dw start ran outside a tool call: its time counts as a command until it is over
  let ownStart = false

  const from = (at: number): Mark => ({ at, ...spent })
  const emit = (wait: Wait, at: number, mark: Mark): void => {
    const part = (key: keyof Spent): number => spent[key] - mark[key]
    const total = at - mark.at - part('answering')
    found.push({
      wait,
      total,
      commands: part('busy'),
      outside: total - part('busy'),
      dw: part('dw'),
      webkit: part('webkit'),
      tools: part('tools'),
      model: part('model'),
      answering: part('answering'),
    })
  }
  const onScreen = (at: number): void => {
    if (start && !pageDone) {
      emit('first-page', at, start)
      pageDone = true
    }
    if (press) emit(press.began ? 'next' : 'next-prepared', at, press)
    press = undefined
  }

  lines.forEach((line, index) => {
    const { at, detail } = line
    // The time up to this line belongs to the stage that was open before it, a clock set backwards included
    if (last !== undefined) {
      const time = at - last
      if (open.answering) spent.answering += time
      else {
        if (open.tools > 0) spent.busy += time
        spent[open.webkit > 0 ? 'webkit' : open.dw > 0 ? 'dw' : open.tools > 0 ? 'tools' : 'model'] += time
      }
    }
    last = at
    open.answering = answering.get(index) ?? open.answering
    if (ownStart && AFTER_START.has(line.event)) {
      open.tools = Math.max(0, open.tools - 1)
      ownStart = false
    }
    // dw noticed it a poll later than the HUD showed it: used only when the HUD wrote no line of its own
    const event = hudWrites
      ? line.event
      : line.event.replace('dw.hud', 'hud.shown').replace('dw.note', 'note.shown')
    switch (event) {
      case 'tool.start':
        open.tools++
        if (press) press.began = true
        break
      case 'tool.end':
        open.tools = Math.max(0, open.tools - 1)
        break
      // A tool call whose end was never written must not count on into the next turn
      case 'turn.end':
        open.tools = 0
        break
      case 'dw.in':
        open.dw++
        break
      case 'dw.out':
        open.dw = Math.max(0, open.dw - 1)
        break
      case 'hud.page':
        open.webkit++
        break
      case 'prompt':
        if (detail !== 'skill') break
        start = from(at)
        hudDone = false
        pageDone = false
        break
      case 'dw.start':
        if (!start || hudDone) {
          start = from(at)
          hudDone = false
          pageDone = false
        }
        if (open.tools === 0) {
          open.tools = 1
          ownStart = true
        }
        break
      case 'hud.shown':
        if (start && !hudDone) {
          emit('hud', at, start)
          hudDone = true
        }
        break
      case 'dw.page':
        open.webkit = Math.max(0, open.webkit - 1)
        if (detail.startsWith('front')) onScreen(at)
        break
      case 'note.shown':
        // A kept Note is an answer: it ends a question and nothing else
        if (detail !== 'keep') onScreen(at)
        else if (asked) {
          emit('question', at, asked)
          asked = undefined
        }
        break
      // Written once a call, at its first words: they explain, and after a question they are the answer
      case 'dw.annotate':
        onScreen(at)
        if (asked) emit('question', at, asked)
        asked = undefined
        break
      case 'card.press':
        press = detail === 'ok read' ? { ...from(at), began: false } : undefined
        break
      case 'mirror.sent':
        asked = from(at)
        break
      case 'side.sent':
        side = { ...from(at), isLookedUp: false }
        break
      case 'side.look':
        if (side && !side.isLookedUp) emit('side', at, side)
        if (side) side.isLookedUp = true
        break
      case 'side.text':
        if (side) emit(side.isLookedUp ? 'side-lookup' : 'side', at, side)
        side = undefined
        break
      case 'reply.first':
        if (asked) emit('question', at, asked)
        asked = undefined
        break
    }
  })
  return found
}

/** At which lines the user's time over a question in the chat begins and ends. A question without its answer has none. */
function answerTimes(lines: readonly TimingLine[]): Map<number, boolean> {
  const turns = new Map<number, boolean>()
  let asked: number | undefined
  lines.forEach(({ event }, index) => {
    if (event === 'question.asked') asked = index
    else if (event === 'question.answered' && asked !== undefined) {
      turns.set(asked, true)
      turns.set(index, false)
      asked = undefined
    }
    // A turn ends with its question
    else if (event === 'turn.end') asked = undefined
  })
  return turns
}

/** The limit of a wait in ms, and its words. The limits are issue 80's, set against ChatGPT at high effort. */
export function rowOf(wait: Wait): { limit: number; words: string } {
  return match(wait)
    .with('hud', () => ({ limit: 5000, words: '/desktop-walkthrough → the HUD on screen' }))
    .with('first-page', () => ({ limit: 20_000, words: '/desktop-walkthrough → the first explanation' }))
    .with('next-prepared', () => ({ limit: 3000, words: '次へ → the next Note or page, prepared' }))
    .with('next', () => ({ limit: 10_000, words: '次へ → the next Note or page, not prepared' }))
    .with('question', () => ({ limit: 5000, words: 'a Mirror question → the first line of the answer' }))
    .with('side', () => ({ limit: 1500, words: 'a Side question → the first character of the answer' }))
    .with('side-lookup', () => ({ limit: 10_000, words: 'a Side question → an answer with a lookup' }))
    .exhaustive()
}
