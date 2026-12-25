/** What a line declares, by its form. */
export type FormKind = 'block' | 'function' | 'member' | 'owner' | 'type'

// The parts of the forms, in the syntax of git grep -P. No part runs past the end of a line (\h for a space and never \s:
// git holds the pattern to the file and not to the line, and a list of a thousand lines such as "@name" is then one LEAD)
// or keeps a choice for each character of a long one ([^)\n], *+, {1,400}): git ends the whole search with an error where
// the pattern would need too much (JIT stack limit reached, match limit exceeded)

/** What may stand before a declaration */
const LEAD = String.raw`^\h*+(?:(?:export|default|declare|public|private|protected|internal|fileprivate|static|async|final|override|abstract|open|sealed|data|readonly|inline|virtual|unsafe|extern|partial|mutating|nonisolated|pub(?:\([^)\n]*+\))?|\@\w++(?:\([^)\n]*+\))?)\h++)*`
const TYPE = String.raw`(?:class|interface|trait|enum|struct|protocol|actor|object|record|type|typealias|namespace|module)`
const FUNCTION = String.raw`(?:function|func|fun|fn|def|sub)\b\h*(?:<[^>\n]*+>\h*)?(?:\([^)\n]*+\)\h*)?[*&]?\h*(?:\w++\.)?`
const VALUE = String.raw`(?:const|let|var|val)`
/** Parentheses with two more pairs in them, one in the other */
const ROUND = String.raw`\((?:[^()\n]++|\((?:[^()\n]++|\([^()\n]*+\))*+\))*+\)`
/** One that stays open at the end of the line, with a parameter after it: most others hold a value */
const UNCLOSED = String.raw`\(\h*(?=[{\[]|\.\.\.|\w+\??\h*[:,])(?:[^()\n]++|\((?:[^()\n]++|\([^()\n]*+\))*+\))*+`
/**
 * A call that is known to give a function. Any other call counts as a value, also one that takes a function: its line
 * cannot show what it gives, and a name left unsaid is better than a wrong link.
 */
const MAKER = String.raw`(?:(?:React|_|lodash)\.)?(?:useCallback|useEffectEvent|memo|forwardRef|observer|debounce|throttle|once|memoize|cache|createSelector|createAsyncThunk)(?:<[^\n]{0,200}>)?\((?!\h*\))`
const CLOSURE = String.raw`(?:async\h*)?(?:function\b|(?:<[^>\n]*+>\h*)?(?:${ROUND}\h*(?::[^=\n]*+)?=>|${UNCLOSED}$)|[\w\$]+\h*=>)`
/** `while (…) {` declares nothing */
const STATEMENT = String.raw`(?:if|for|foreach|while|switch|catch|try|synchronized|return|function|async)\b`
const ACCESS = String.raw`(?:public|private|protected|internal|static|final|abstract|virtual|override|synchronized)`

/** The pattern of a form for a name, itself a pattern, in the syntax of git grep -P. */
function form(kind: FormKind, name: string): string {
  return {
    // What a class or a component is
    type: String.raw`${LEAD}(?:enum\h+)?${TYPE}\h+${name}|${LEAD}${VALUE}\h+${name}\h*(?::.*?)?=`,
    // Adds methods to a type of another file
    owner: String.raw`${LEAD}(?:extension|impl(?:<[^>\n]*+>)?(?:\h+[\w:<>]{1,400}\h+for)?)\h+${name}`,
    // Also a constant or a property whose value is a function, and a constant with the name of a hook (useCart) that a
    // plain call makes: a test's jest.spyOn(…) is none
    function: [
      String.raw`${LEAD}${FUNCTION}${name}`,
      String.raw`${LEAD}${VALUE}\h+${name}\h*(?::.*?)?=\h*(?:${MAKER}|${CLOSURE})`,
      String.raw`${LEAD}${VALUE}\h+(?=use[A-Z])${name}\h*(?::.*?)?=\h*[\w\$]++(?:<[^>\n]*+>)?\(`,
      String.raw`${LEAD}${name}\h*=\h*(?:${MAKER}|${CLOSURE})`,
      String.raw`^\h*(?:${ACCESS}\h+)+[\w<>\[\],.?&*: ]{1,400}\h+[*&]?${name}\h*\(`,
    ].join('|'),
    // "name(…) {": a method where functions have no word of their own
    block: String.raw`${LEAD}(?:get\h+|set\h+|\*\h*|#)?(?!${STATEMENT})${name}\h*(?:<[^>\n]*+>)?${ROUND}\h*(?::[^{;\n]*+)?\{`,
    member: String.raw`${LEAD}(?:const|case|let|var|val)\h+(?:[\w?|\\]{1,400}\h+)?\$?${name}|${LEAD}(?:[\w?|\\]{1,400}\h+)?\$${name}`,
  }[kind]
}

const KINDS: readonly FormKind[] = ['block', 'function', 'member', 'owner', 'type']

/**
 * The one pattern git grep -P is asked for: a line that declares one of the names, in any form.
 *
 * Why one: what git gives is then the declarations. A use of a name like `id` is on a hundred thousand lines of a large
 * repository, and none of them comes back. Each name stands once in it, however many forms name it.
 */
export function declarationPattern(names: Iterable<string>): string {
  const forms = KINDS.map((kind) => form(kind, '(?&NAME)')).join('|')
  return `${forms}(?(DEFINE)(?<NAME>(?:${[...names].toSorted().join('|')})\\b))`
}

/** What a line declares a name as, one test for each form. */
export type Declares = Record<FormKind, RegExp>

/** The forms of a name as patterns of this program. Called once for a name: a match compiles nothing again. */
export function declares(name: string): Declares {
  // A letter that is not ASCII goes on with the name (rowsが空のとき)
  const whole = String.raw`${name}\b(?![^\x00-\x7F])`
  const pattern = (kind: FormKind): RegExp => new RegExp(forJavaScript(form(kind, whole)))
  return {
    block: pattern('block'),
    function: pattern('function'),
    member: pattern('member'),
    owner: pattern('owner'),
    type: pattern('type'),
  }
}

/**
 * A pattern of git grep -P in the syntax of JavaScript, which has no `\h` and no repeat that gives nothing back (`*+`,
 * `++`): `(?=(…))` with a reference to what it holds gives nothing back either.
 */
export function forJavaScript(pattern: string): string {
  let at = 0
  let kept = 0
  const next = (part: RegExp): string => {
    part.lastIndex = at
    const [found = ''] = part.exec(pattern) ?? []
    at += found.length
    return found
  }
  /** One group, class, escape or character */
  const atom = (): string => {
    const opened = next(/\((?:\?(?:[:=!]))?/y)
    if (opened !== '') {
      const inside = sequence()
      at++
      return `${opened}${inside})`
    }
    const one = next(/\[\^?(?:\\.|[^\]\\])*\]|\\.|[^]/y)
    return one === '\\h' ? '[ \\t]' : one
  }
  /** Atoms and their repeats up to the end of the group */
  const sequence = (): string => {
    let out = ''
    while (at < pattern.length && pattern[at] !== ')') {
      const repeated = atom() + next(/[*+?]|\{[0-9]+,?[0-9]*\}/y)
      const givesNothingBack = /[*+}]$/.test(repeated) && next(/\+/y) !== ''
      if (givesNothingBack) kept++
      out += givesNothingBack ? `(?=(?<k${kept}>${repeated}))\\k<k${kept}>` : repeated + next(/\?/y)
    }
    return out
  }
  return sequence()
}
