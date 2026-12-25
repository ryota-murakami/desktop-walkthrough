/** A name that a text writes as plain inline code. */
export interface PlainName {
  /** As the text writes it, without the backticks */
  written: string
  /**
   * - `call`: a name before `()`: `rows()`, `$writer->write()`, `XlsxWriter::write()`
   * - `member`: a name after `::` without them: `OrderStatus::Paid`
   * - `type`: a name of two words or more in PascalCase, with its namespace or without, and the one before `::class`
   * - `file`: a file's name or path with an extension, and the lines after it: `XlsxWriter.php:6-8`
   */
  kind: 'call' | 'member' | 'type' | 'file'
  name: string
  /** The types it is qualified with, the nearest last */
  types: string[]
  /** The lines of a file, as `#L6-L8`, or '' */
  lines: string
}

const ID = '[A-Za-z_][A-Za-z0-9_]*'
/** Between a type or a variable and its member */
const BETWEEN = String.raw`(?:::|\?->|->|\?\.|\.|#)`
/** A namespace of PHP */
const SPACE = String.raw`\\?(?:${ID}\\)*`
/** One part of a file's path */
const PART = String.raw`[^\s/:#${'`'}<>"|*?\\(),;]+`

const CALL = new RegExp(String.raw`^((?:${SPACE}\$?${ID}(?:\(\))?${BETWEEN})*)#?(${ID})\(\)$`)
const CLASS = new RegExp(String.raw`^${SPACE}([A-Z]\w*)::class$`)
const PASCAL = new RegExp(String.raw`^${SPACE}((?=\w*[a-z])[A-Z]\w*[A-Z]\w*)$`)
const MEMBER = new RegExp(String.raw`^${SPACE}([A-Z]\w*)::\$?(${ID})$`)
const FILE = new RegExp(
  String.raw`^(?:\./)?((?:${PART}/)*${PART}\.[A-Za-z][A-Za-z0-9]*)` +
    String.raw`(?::(\d{1,9})(?:[-–](\d{1,9}))?|#L(\d{1,9})(?:-L?(\d{1,9}))?)?$`,
)

/**
 * The names a text writes as plain inline code and not as the text of a link (issue 203), each once and in the order of
 * the text.
 *
 * No other inline code is a name: a flag, a value, a variable, a command. A code block and an HTML comment are left out.
 * Whether a repository declares the name is the question of `plainNamesReport`, which calls this.
 */
export function plainNames(markdown: string): PlainName[] {
  const text = withoutLinks(withoutCodeBlocks(markdown))
  const names = new Map<string, PlainName | undefined>()
  // A run of backticks, and the next run as long, in one paragraph
  for (const [, , inside = ''] of text.matchAll(/(?<!`)(`+)(?!`)((?:(?!\n[ \t]*\n).)+?)(?<!`)\1(?!`)/gs)) {
    const written = inside.trim()
    if (!names.has(written)) names.set(written, nameOf(written))
  }
  return [...names.values()].filter((name) => name !== undefined)
}

function nameOf(written: string): PlainName | undefined {
  const call = CALL.exec(written)
  if (call) {
    const before = call[1]!
      .split(new RegExp(BETWEEN))
      .map((one) => one.replace(/\(\)$/, '').replace(/^.*\\/, ''))
    // A type starts with a capital; a variable or a namespace before it is none
    const types = before.filter((one) => /^[A-Z]/.test(one) && one !== 'Self')
    return { written, kind: 'call', name: call[2]!, types, lines: '' }
  }
  const type = CLASS.exec(written) ?? PASCAL.exec(written)
  if (type) return { written, kind: 'type', name: type[1]!, types: [], lines: '' }
  const member = MEMBER.exec(written)
  if (member) return { written, kind: 'member', name: member[2]!, types: [member[1]!], lines: '' }
  const file = FILE.exec(written)
  if (!file) return undefined
  const [first, last] = [file[2] ?? file[4], file[3] ?? file[5]]
  const lines = first === undefined ? '' : `#L${first}${last === undefined ? '' : `-L${last}`}`
  return { written, kind: 'file', name: file[1]!, types: [], lines }
}

/** The text with an empty line for each line of a code block: ``` or ~~~, also in a quote or on a list item's line. */
function withoutCodeBlocks(markdown: string): string {
  let fence = ''
  const kept = markdown.split(/\r?\n/).map((line) => {
    if (fence !== '') {
      // Closed by a run of the same mark, as long or longer
      if (/^[\s>]*(`{3,}|~{3,})\s*$/.exec(line)?.[1]?.startsWith(fence)) fence = ''
      return ''
    }
    const [, mark, info = ''] = /^(?:\s*(?:>|(?:[-*+]|\d+[.)])\s))*\s*(`{3,}|~{3,})(.*)$/s.exec(line) ?? []
    // "```x```" is code inside a line of text
    if (mark === undefined || (mark.startsWith('`') && info.includes('`'))) return line
    fence = mark
    return ''
  })
  return kept.join('\n')
}

/** The text without its comments and links, in Markdown and in HTML. */
function withoutLinks(text: string): string {
  const span = '`[^`\\n]*`'
  // The text of a link may hold inline code and one more pair of [ ], its address one more pair of ( )
  const label = String.raw`\[(?:[^\[\]${'`'}]|${span}|\[(?:[^\[\]${'`'}]|${span})*\])*\]`
  const address = String.raw`\((?:[^()\s]|\([^()\s]*\))*(?:\s+"[^"]*")?\s*\)`
  return text
    .replace(/<!--.*?-->/gs, ' ')
    .replace(/<a\s[^>]*>.*?<\/a>/gis, ' ')
    .replace(new RegExp(String.raw`${label}(?:${address}|\[[^\[\]]*\])`, 'g'), ' ')
}
