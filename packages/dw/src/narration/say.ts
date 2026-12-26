import { appendFileSync, renameSync, writeFileSync } from 'node:fs'
import { randomInt } from 'node:crypto'
import path from 'node:path'

import type { Dw } from '../dw.ts'
import { die } from '../exit.ts'
import { ensureHud } from '../hud/launch.ts'
import { clockTime } from '../os/clock.ts'
import { readBody, readJson, remove, works, writes } from '../os/files.ts'
import { journal } from '../record/store.ts'
import { yieldToUser } from '../session/gate.ts'
import { bridgeWord } from '../session/state.ts'
import { stopGate } from '../session/stop.ts'
import { markNarration, writeStatus } from './status.ts'

const NEAR_USAGE =
  'usage: dw say --near X,Y,W,H "<one short sentence>" (screen points, positive width and height)'
/** What the bar shows of a line; a Caption has to fit whole. */
const LINE_CHARACTERS = 70
/** How often `dw say --near` looks for its Caption, 50 ms apart: 1.5 s, and 1 s more while the HUD writes its text out. */
const CAPTION_LOOKS = 30
const WRITING_LOOKS = 20

/** Words that count something: a line that begins with one has lost its number. */
const COUNTERS = [
  '行目',
  '列目',
  '番目',
  '件目',
  '個目',
  '回目',
  '枚目',
  '段目',
  'つ目',
  'ページ目',
  '文字目',
]
/** A particle and then a word: a line that begins so has lost the word before it. */
const LOOSE_PARTICLE =
  /^[にへとでのがはも][\u{4E00}-\u{9FFF}\u{30A1}-\u{30FA}A-Za-z0-9\u{FF10}-\u{FF19}\u{FF21}-\u{FF3A}\u{FF41}-\u{FF5A}「『（("“]/u

/** Where a Caption stands: the rectangle of its target in screen points. */
interface Anchor {
  text: string
  rect: number[]
}

/** How `say` is called by dw step, for the line of a section. */
export interface SayOptions {
  /** The section's own heading goes into the journal, so its line does not; `--near` is then a word like any other. */
  forSection?: boolean
}

/**
 * What is missing in a line that is no sentence the owner can read; undefined when the line may be shown (issue 127).
 *
 * Called by dw say and dw step on the words as they were given, before any file is written.
 */
export function missingValue(line: string): string | undefined {
  const bare = withoutBlanks(line)
  if (bare.includes('「」')) return 'empty 「」'
  if (bare.includes('『』')) return 'empty 『』'
  const start = line.replace(/^[ \t\n　]+/, '')
  const counter = COUNTERS.find((word) => start.startsWith(word))
  if (counter) return `starts with ${counter}`
  if (start.startsWith('を')) return 'starts with を'
  // は行 names a row of the kana table: its first character is part of the noun
  if (!start.startsWith('は行') && LOOSE_PARTICLE.test(start)) return 'starts with a particle'
  return undefined
}

/** A text without its blanks, the full-width one included. */
export function withoutBlanks(text: string): string {
  return text.replace(/[ \t\n\v\f\r　]/g, '')
}

/** What dw say and dw step answer to a line with a value missing. */
export function valueMissing(detail: string): string {
  return `dw: the line was not shown: a value is missing (${detail}). Say it again with the value in it\n`
}

/**
 * `dw say [--near X,Y,W,H] "<what and why>"`: the line on the Status bar, and with `--near` a Caption beside its target.
 *
 * A line takes no keyboard: Stop ends it, a user who types does not. Called by the agent before each action, and by
 * dw step for the section's line. Ends with 3 when the HUD could not be built.
 */
export async function say(dw: Dw, args: string[], options: SayOptions = {}): Promise<number> {
  stopGate(dw)
  let words = args
  let anchor: Anchor | undefined
  if (args[0] === '--near' && !options.forSection) {
    anchor = { text: args[1] ?? '', rect: rectangle(args) }
    words = args.slice(2)
    const line = words.join(' ')
    if (withoutBlanks(line) === '' || /[\n\r]/.test(line)) die(NEAR_USAGE)
  }
  const sentence = words.join(' ')
  const detail = missingValue(sentence)
  if (detail) {
    dw.err(valueMissing(detail))
    return 1
  }
  const length = [...sentence].length
  if (length > LINE_CHARACTERS) {
    if (anchor) die('dw say --near: shorten the Caption to at most 70 characters')
    dw.err(
      `dw say: this line has ${length} characters and the bar shows about 70. The user can open the whole line.\n`,
    )
  }
  if (!(await ensureHud(dw))) return 3
  markNarration(dw)
  const section = readBody(path.join(dw.paths.home, 'step'))
  const text = `${section === '' ? '' : `【${section}】 `}${sentence}`
  if (!writeStatus(dw, 'narration', text)) return 1
  const log = path.join(dw.paths.home, 'narration.log')
  writes(log, dw.err, () => appendFileSync(log, `${clockTime(dw.now())} ${text}\n`))
  if (!options.forSection) journal(dw, `▶ ${sentence}`)
  if (anchor) await showCaption(dw, anchor, sentence)
  else works(() => remove(path.join(dw.paths.bridge, 'caption.json')))
  return 0
}

/** Whether the HUD writes a Caption out one character at a time: `text.stream` in settings.json, off when it is absent. */
function writesTextOut(dw: Dw): boolean {
  const settings = readJson(path.join(dw.paths.home, 'settings.json'))
  return (
    typeof settings === 'object' &&
    settings !== null &&
    'text.stream' in settings &&
    settings['text.stream'] === 1
  )
}

function rectangle(args: string[]): number[] {
  const [, place = ''] = args
  const number = String.raw`-?[0-9]+(?:\.[0-9]+)?`
  const rect = place.split(',').map(Number)
  const [, , width = 0, height = 0] = rect
  if (
    args.length < 3 ||
    !new RegExp(`^${number}(?:,${number}){3}$`).test(place) ||
    width <= 0 ||
    height <= 0
  ) {
    die(NEAR_USAGE)
  }
  return rect
}

/**
 * Hands one whole Caption to the HUD and waits until this very one is shown, before dw say lets the caller click.
 *
 * A stale acknowledgment, even for the same text, never lets it through. The HUD looks every quarter second, and with the
 * setting 文を1文字ずつ表示 it takes up to a second more to write the sentence out.
 */
async function showCaption(dw: Dw, anchor: Anchor, text: string): Promise<void> {
  const file = path.join(dw.paths.bridge, 'caption.json')
  const id = `${process.pid}-${randomInt(32_768)}-${dw.now()}`
  const part = `${file}.${id}`
  const request = { id, demonstration: dw.call.demonstration, anchor: anchor.rect, text }
  const written = works(() => {
    writeFileSync(part, `${JSON.stringify(request)}\n`)
    renameSync(part, file)
  })
  if (!written) {
    works(() => remove(part))
    die('could not write the Caption')
  }
  const looks = CAPTION_LOOKS + (writesTextOut(dw) ? WRITING_LOOKS : 0)
  for (let look = 0; look < looks; look++) {
    yieldToUser(dw)
    if (bridgeWord(dw, 'caption-shown') === id) return
    await dw.sleep(50)
  }
  // Another command can have replaced this request while the HUD was busy
  const now = readJson(file)
  if (typeof now === 'object' && now !== null && 'id' in now && now.id === id) works(() => remove(file))
  die('the HUD could not show the Caption. Check X,Y,W,H in screen points and leave room beside the target')
}
