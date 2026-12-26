import { missingValue } from '../narration/say.ts'

/** What one call can show. More than this nobody follows; a long explanation is a page of the Explainer. */
export const MOST_PARTS = 12
export const MOST_LINES = 4
/** Full-width characters of a line; a Latin letter or a digit takes half of one. */
export const LINE_COLUMNS = 28

/** One Annotation of a script: its target line, '' for words without a place, and its words. */
export interface ScriptPart {
  target: string
  lines: string[]
}

const NUMBER = String.raw`-?[0-9]+(?:\.[0-9]+)?`
const TARGETS = {
  block: /^@p[1-9][0-9]{0,3}\.b[1-9][0-9]{0,3}$/,
  name: /^@".+"(?:\[[1-9][0-9]*\])?$/,
  rectangle: new RegExp(`^@${NUMBER}(?:, ?${NUMBER}){3}$`),
  pixel: /^@x[0-9]+(?:\.[0-9]+)?, ?[0-9]+(?:\.[0-9]+)?$/,
}

/**
 * Reads a script of Annotations: lines that begin with `@` name a target, the lines under one are its words.
 *
 * The HUD reads the same text again (`AnnotationScript` in hud/AnnotationRules.swift). Called by dw annotate for its checks
 * and for the time the words take.
 *
 * @example
 * ```ts
 * scriptParts('@300,400,84,26\nこの列で\n並べ替えます') // [{ target: '@300,400,84,26', lines: ['この列で', '並べ替えます'] }]
 * ```
 */
export function scriptParts(text: string): ScriptPart[] {
  const parts: ScriptPart[] = []
  for (const line of text.split(/\r?\n/).map((one) => one.trim())) {
    if (line === '') continue
    if (line.startsWith('@')) parts.push({ target: line, lines: [] })
    else if (parts.length === 0) parts.push({ target: '', lines: [line] })
    else parts.at(-1)!.lines.push(line)
  }
  return parts
}

/** The width of a line in full-width characters. */
export function columnsOf(line: string): number {
  return [...line].reduce((width, letter) => width + (isNarrow(letter) ? 0.5 : 1), 0)
}

/** ASCII, and the half-width kana. */
function isNarrow(letter: string): boolean {
  const code = letter.codePointAt(0) ?? 0
  return code < 0x80 || (code >= 0xff61 && code <= 0xff9f)
}

/**
 * What of a script cannot be shown, one sentence each; empty when all of it can.
 *
 * Every mistake is named at once, so that a correction takes one round.
 *
 * @param hasShot - Whether `--shot` gave a picture that `@x…,…` counts in.
 */
export function scriptProblems(parts: readonly ScriptPart[], hasShot: boolean): string[] {
  if (parts.length === 0) return ['there are no words to show']
  const problems: string[] = []
  if (parts.length > MOST_PARTS) problems.push(`${parts.length} Annotations: ${MOST_PARTS} at most`)
  for (const [index, { target, lines }] of parts.entries()) {
    const where = `Annotation ${index + 1}${target === '' ? '' : ` (${target})`}`
    if (target !== '') problems.push(...targetProblems(target, hasShot).map((said) => `${where}: ${said}`))
    if (lines.length === 0) problems.push(`${where}: it has no words`)
    if (lines.length > MOST_LINES) problems.push(`${where}: ${lines.length} lines, ${MOST_LINES} at most`)
    for (const line of lines) {
      if (line.startsWith('>')) problems.push(`${where}: a line cannot begin with >: ${line}`)
      const width = columnsOf(line)
      if (width > LINE_COLUMNS)
        problems.push(
          `${where}: a line is ${width} full-width characters wide, ${LINE_COLUMNS} at most: ${line}`,
        )
    }
    for (const [at, line] of lines.entries()) {
      const missing = missingValue(line)
      // A second line may go on with a particle or a counter: は合計です
      if (missing && (at === 0 || missing.startsWith('empty')))
        problems.push(`${where}: a value is missing (${missing})`)
    }
  }
  return problems
}

function targetProblems(target: string, hasShot: boolean): string[] {
  if (/^@[em][0-9]+$/.test(target))
    return ['e and m numbers are for a Side question; name the element: @"<name>"']
  if (TARGETS.pixel.test(target)) return hasShot ? [] : ['a pixel needs --shot <png>']
  if (TARGETS.block.test(target) || TARGETS.name.test(target)) return []
  if (TARGETS.rectangle.test(target)) {
    const [, , width = 0, height = 0] = target.slice(1).split(',').map(Number)
    return width > 0 && height > 0 ? [] : ['its width and height have to be positive']
  }
  return ['a target is @"<name>", @X,Y,W,H, @p<page>.b<block> or, with --shot, @xX,Y']
}

/** Milliseconds from the first character of a part to that of the next one, as the HUD counts them. */
export function readingTime({ lines }: ScriptPart): number {
  const { length } = [...lines.join('')]
  return Math.max(800 + length * 100, (length / 73) * 1000 + 550)
}
