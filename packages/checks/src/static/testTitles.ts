/** A `/` behind one of these signs or words begins a regular expression, and is no division. */
const BEFORE_REGEXP =
  /(?:^|[(,=:[!&|?{};+\-*%~^<>]|\b(?:return|typeof|case|in|of|delete|void|throw|new|else|do|await))\s*$/

/**
 * TypeScript with what stands in its strings and comments blanked out, each character at its place. The quotes stay.
 *
 * Why: a test that stands in a comment, or in the text a test writes into a file, does not run.
 */
export function withoutTexts(code: string): string {
  let bare = ''
  const blank = (end: number): void => {
    bare += code.slice(bare.length, end).replaceAll(/[^\n]/g, ' ')
  }
  const keep = (end: number): void => {
    bare += code.slice(bare.length, end)
  }
  /** Reads code up to CLOSE (the `}` of a `${…}`) or the end; gives the place behind it */
  const readCode = (close: boolean): void => {
    let depth = 0
    while (bare.length < code.length) {
      const at = bare.length
      const sign = code[at]!
      const next = code.slice(at, at + 2)
      if (next === '//' || next === '/*') {
        const end = next === '//' ? code.indexOf('\n', at) : code.indexOf('*/', at + 2) + 2
        blank(end < at + 2 ? code.length : end)
      } else if (sign === '`') {
        readTemplate()
      } else if (sign === "'" || sign === '"' || (sign === '/' && BEFORE_REGEXP.test(bare.slice(-20)))) {
        const text =
          sign === '/'
            ? /\/(?:[^/\\[\n]|\\.|\[(?:[^\]\\\n]|\\.)*\])+\//y
            : /(['"])(?:(?!\1)[^\\\n]|\\[\s\S])*\1/y
        text.lastIndex = at
        const found = text.exec(code)?.[0].length ?? 1
        // An apostrophe in the text of a page (JSX) opens no string: nothing closes it on its line
        keep(at + 1)
        blank(at + Math.max(1, found - 1))
        keep(at + found)
      } else {
        keep(at + 1)
        if (sign === '{') depth++
        if (sign === '}' && close && depth-- === 0) return
      }
    }
  }
  const readTemplate = (): void => {
    keep(bare.length + 1)
    while (bare.length < code.length) {
      const at = bare.length
      if (code[at] === '\\') blank(at + 2)
      else if (code.startsWith('${', at)) {
        keep(at + 2)
        readCode(true)
      } else if (code[at] === '`') {
        keep(at + 1)
        return
      } else blank(at + 1)
    }
  }
  readCode(false)
  return bare
}

/**
 * The titles of the tests that run in a file of TypeScript, each as a pattern of the title the test runner prints.
 *
 * Read are `it(`, `test(`, their `.only` and their `.each(…)(`; `.skip` and `.todo` run nothing. In a title, `%s`, `%i`,
 * `%d`, `%j` and the like and `$name` of an `.each`, and `${…}` of a template, stand for any text, as a variable in a pass
 * line of scripts/dw-check does. A title that is nothing else would hold everything, so it holds nothing.
 */
export function testTitles(code: string): RegExp[] {
  const bare = withoutTexts(code)
  const titles: RegExp[] = []
  for (const call of bare.matchAll(/(?<![\w$.])(?:it|test)(?:\.only)?(\.each)?(?=[\s(<`])/g)) {
    const each = call[1] !== undefined
    let at = call.index + call[0].length
    // The table of an .each: a type, then a list in brackets or a template
    if (each) at = behindTable(bare, at)
    const opened = /\s*\(\s*(?=(['"`]))/y
    opened.lastIndex = at
    const quote = opened.exec(bare)?.[1]
    if (quote === undefined) continue
    const from = opened.lastIndex + 1
    const title = code.slice(from, endOfText(code, from, quote))
    const pattern = titlePattern(title, { each, template: quote === '`' })
    if (pattern) titles.push(pattern)
  }
  return titles
}

/** The place behind `<…>`, `(…)` and a template, as far as they follow. */
function behindTable(bare: string, start: number): number {
  let at = start
  while (/\s/.test(bare[at] ?? '')) at++
  if (bare[at] === '<') at = behindBrackets(bare, at, '<', '>')
  if (bare[at] === '`') return bare.indexOf('`', at + 1) + 1
  return bare[at] === '(' ? behindBrackets(bare, at, '(', ')') : at
}

function behindBrackets(bare: string, start: number, open: string, close: string): number {
  let depth = 0
  for (let at = start; at < bare.length; at++) {
    if (bare[at] === open) depth++
    // The > of an arrow closes no type
    if (bare[at] === close && !(close === '>' && bare[at - 1] === '=')) depth--
    if (depth === 0) return at + 1
  }
  return bare.length
}

function endOfText(code: string, from: number, quote: string): number {
  let at = from
  while (at < code.length && code[at] !== quote) at += code[at] === '\\' ? 2 : 1
  return at
}

function titlePattern(
  title: string,
  { each, template }: { each: boolean; template: boolean },
): RegExp | undefined {
  const parts = [
    String.raw`\\[\s\S]`,
    ...(template ? [String.raw`\$\{[^}]*\}`] : []),
    ...(each ? ['%[sdifjoOc#$%]', String.raw`\$(?:#|[A-Za-z_]\w*(?:\.\w+)*)`] : []),
  ]
  let literal = ''
  const pattern = title.split(new RegExp(`(${parts.join('|')})`)).map((part, at) => {
    const variable = at % 2 === 1 && !part.startsWith('\\') && part !== '%%'
    if (variable) return '.+'
    const text = at % 2 === 1 ? part.slice(1) : part
    literal += text
    return text.replaceAll(/[.*+?^${}()|[\]\\/-]/g, String.raw`\$&`)
  })
  return /\p{L}{2}/u.test(literal) ? new RegExp(`^${pattern.join('')}$`, 's') : undefined
}
