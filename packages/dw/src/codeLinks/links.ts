/** A link to a file of a GitHub repository at a commit, a tag or a branch, as an Explainer page or a Note writes it. */
export interface CodeLink {
  /** `<owner>/<repo>@<ref>:<path>`: the file's name in explain/code/index.json, for `dw` and the HUD */
  key: string
  /** Lower case, as GitHub takes either */
  owner: string
  /** Lower case */
  repo: string
  /** A commit, a tag or a branch: one path segment */
  ref: string
  /** Percent-decoded */
  path: string
  /** Undefined when the link names no lines */
  lines: { first: number; last: number } | undefined
}

const GITHUB = 'https://github.com/'

/** What ends a link in a text. `\s` holds every Unicode space but U+0085 */
const ENDS_LINK = /[\s\u0085<>"`]/

/** `L<a>[C<n>][-L<b>[C<n>]]`. A number of more than 9 digits, or 0, names no line */
const LINES = /^L0*([1-9][0-9]{0,8})(?:C[0-9]+)?(?:-L0*([1-9][0-9]{0,8})(?:C[0-9]+)?)?$/

/**
 * The code links of a text, each once for a file and its lines, in the order of the text.
 *
 * A code link reads `https://github.com/<owner>/<repo>/blob/<ref>/<path>[?<query>][#L<a>[-L<b>]]`. The scan reads text and
 * not Markdown: a link inside code counts too. It never parses a URL, which would resolve `..` or refuse `[`.
 *
 * The HUD (hud/CodePreviewRules.swift) and the page (explainer/page.html) read the same form, and
 * fixtures/code-links/links.tsv holds it for the three. Called by `readCode` and `localPair`, and wherever `dw` asks
 * whether a text has a code link.
 */
export function codeLinks(markdown: string): CodeLink[] {
  const found = new Map<string, CodeLink>()
  let at = 0
  while (true) {
    const start = markdown.indexOf(GITHUB, at)
    if (start === -1) return [...found.values()]
    at = endOfLink(markdown, start)
    const link = codeLink(markdown.slice(start, at))
    if (!link) continue
    const place = `${link.key}\t${link.lines?.first}-${link.lines?.last}`
    if (!found.has(place)) found.set(place, link)
  }
}

/**
 * Where a link in a text ends: at a space, `<`, `>`, `"` or a backtick, or at the first `)` or `]` that closes no `(` or
 * `[` of the link itself. So `[url](url)` and a link alone in `[ ]` keep their lines. In `(…)` a `]` ends nothing.
 */
function endOfLink(text: string, start: number): number {
  const inParentheses = text[start - 1] === '('
  let round = 0
  let square = 0
  for (let at = start + GITHUB.length; at < text.length; at++) {
    const one = text[at]!
    if (one === '(') round++
    else if (one === '[') square++
    else if (one === ')') {
      if (round === 0) return at
      round--
    } else if (one === ']') {
      if (square === 0 && !inParentheses) return at
      if (square > 0) square--
    } else if (ENDS_LINK.test(one)) return at
  }
  return text.length
}

/** The parts of a link; undefined when it is no code link. */
function codeLink(written: string): CodeLink | undefined {
  // The mark that ends a sentence or emphasis is not the link's
  const url = written.replace(/[.,;:!?'*]+$/, '').replaceAll('&amp;', '&')
  const parts =
    /^https:\/\/github\.com\/([^/?#]+)\/([^/?#]+)\/blob\/([^/?#]+)\/([^?#]+)(?:\?[^#]*)?(?:#(.*))?$/
  const [, owner = '', repo = '', ref = '', rawPath = '', fragment = ''] = parts.exec(url) ?? []
  if (!/^[A-Za-z0-9][A-Za-z0-9-]*$/.test(owner)) return undefined
  if (!/^[A-Za-z0-9_.-]+$/.test(repo) || repo === '.' || repo === '..') return undefined
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(ref)) return undefined
  const path = decodedPath(rawPath)
  if (path === undefined) return undefined
  const [, from, to = from] = LINES.exec(fragment) ?? []
  const ends = from === undefined ? undefined : [Number(from), Number(to)].toSorted((a, b) => a - b)
  const [ownerName, repoName] = [owner.toLowerCase(), repo.toLowerCase()]
  return {
    key: `${ownerName}/${repoName}@${ref}:${path}`,
    owner: ownerName,
    repo: repoName,
    ref,
    path,
    lines: ends && { first: ends[0]!, last: ends[1]! },
  }
}

/** The path with its `%XX` read as UTF-8; undefined for one that is no path: its segments are judged once decoded. */
function decodedPath(written: string): string | undefined {
  let path: string
  try {
    path = decodeURIComponent(written)
  } catch {
    return undefined
  }
  if (hasControlCharacter(path)) return undefined
  return path.split('/').some((segment) => ['', '.', '..'].includes(segment)) ? undefined : path
}

/** Whether a text holds a character below the space, or DEL: such a text is no path, and no field of a table. */
export function hasControlCharacter(text: string): boolean {
  return [...text].some((one) => one < ' ' || one === '\u007f')
}

/** Whether a ref is a full commit. A tag or a branch can move, so what was read for one is read again. */
export function isCommit(ref: string): boolean {
  return /^[0-9A-Fa-f]{40}$/.test(ref)
}

/** Every byte but the letters, digits, `-._~` and the `/` between segments as `%XX`: a path in a URL. */
export function percentEncoded(text: string): string {
  return encodeURIComponent(text)
    .replace(/[!'()*]/g, (one) => `%${one.charCodeAt(0).toString(16).toUpperCase()}`)
    .replaceAll('%2F', '/')
}

/** The lines of a link as GitHub writes them: `#L3-L5`, `#L3`, or '' for none. */
export function linesLabel(lines: CodeLink['lines']): string {
  if (!lines) return ''
  return lines.first === lines.last ? `#L${lines.first}` : `#L${lines.first}-L${lines.last}`
}
