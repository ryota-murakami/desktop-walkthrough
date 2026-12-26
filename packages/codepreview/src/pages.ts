import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

// `import.meta.dirname`, not `new URL('…', import.meta.url)`: under the jsdom environment vite rewrites
// that second form into an http://localhost URL, which is no path to read a file from
const SKILL_ROOT = resolve(import.meta.dirname, '../../..')

/** The Code preview's page, which these specs load as the HUD's web view does. */
export const CODE_PAGE = resolve(SKILL_ROOT, 'explainer/code.html')

/** The Note's page template, which `dw note` fills with a Note's data (and its run of steps). */
export const NOTE_PAGE = resolve(SKILL_ROOT, 'explainer/note.html')

/** The Explainer's page template: its code links script is the other thing these specs load. */
export const EXPLAINER_PAGE = resolve(SKILL_ROOT, 'explainer/page.html')

/** The Handout's own stylesheet: after page.html's CSS, with the page's rules for a reader who asked for more contrast. */
export const HANDOUT_CSS = resolve(SKILL_ROOT, 'packages/handout/src/controller/handout.css')

/** The one list of links that dw, the HUD and the page read the same way. */
export const LINKS_FIXTURE = resolve(SKILL_ROOT, 'fixtures/code-links/links.tsv')

/** The one list of pages whose ```values blocks the page and `dw` judge the same way. */
export const VALUES_PAGES_FIXTURE = resolve(SKILL_ROOT, 'fixtures/values-blocks/pages.json')

/** Where `dw` pins the libraries the pages load (its LIBRARIES table). */
export const DW_LIBRARIES = resolve(SKILL_ROOT, 'packages/dw/src/explain/vendor.ts')

/** Comment in code.html before the script of its rules. */
export const RULES_BEGIN = '<!-- code preview: rules begin -->'

/** Comment in code.html after that script. */
export const RULES_END = '<!-- code preview: rules end -->'

/** Comment in page.html before the script of its debugger values. */
export const VALUES_BEGIN = '<!-- hud: values begin -->'

/** Comment in page.html after that script. */
export const VALUES_END = '<!-- hud: values end -->'

/** Comment in page.html before the script of its Diff pages. */
export const DIFF_PAGE_BEGIN = '<!-- hud: diff page begin -->'

/** Comment in page.html after that script. */
export const DIFF_PAGE_END = '<!-- hud: diff page end -->'

/** Comment in page.html before the script of its code links. */
export const CODE_LINKS_BEGIN = '<!-- hud: code links begin -->'

/** Comment in page.html after that script. */
export const CODE_LINKS_END = '<!-- hud: code links end -->'

/** Comment in page.html before the script that writes a text out one character at a time. */
export const WRITING_BEGIN = '<!-- hud: writing begin -->'

/** Comment in page.html after that script. */
export const WRITING_END = '<!-- hud: writing end -->'

/** Comment in page.html before the script of the selection to explain. */
export const EXPLAIN_BEGIN = '<!-- hud: explain begin -->'

/** Comment in page.html after that script. */
export const EXPLAIN_END = '<!-- hud: explain end -->'

/**
 * The script of a page between two markers, the way packages/handout/hoverLinks.ts takes page.html's.
 *
 * Why it exists: the rules of code.html and the code links of page.html are classic scripts in pages
 * that only a web view runs; the specs take their text from between the markers and run it as it is.
 * Called by {@link loadRules} and {@link loadCodeLinks}.
 *
 * @param page - The text of the page.
 * @param begin - The comment that starts the script's section.
 * @param end - The comment that ends it.
 * @returns The script's code: what is between its `<script>` and `</script>`.
 * @throws When a marker is missing, or there is no script between the markers.
 */
export function scriptBetween(page: string, begin: string, end: string): string {
  const from = page.indexOf(begin)
  const to = page.indexOf(end)
  const script = /<script>\n([\s\S]*)<\/script>/.exec(page.slice(from, to))?.[1]
  if (from < 0 || to < from || script === undefined) {
    throw new Error(`the page holds no script between ${begin} and ${end}`)
  }
  return script
}

/**
 * Every inline script of a page, in order, as scripts/check's page_scripts takes them.
 *
 * @param page - The text of the page.
 * @returns The code of each `<script>` that has no attributes (a library has `src`).
 */
export function inlineScripts(page: string): string[] {
  return Array.from(page.matchAll(/<script>([\s\S]*?)<\/script>/g), (found) => found[1] ?? '')
}

/** The HTML inside `<body>` without its scripts. */
export function bodyWithoutScripts(page: string): string {
  const body = /<body>([\s\S]*)<\/body>/.exec(page)?.[1] ?? ''
  return body.replace(/<script[\s\S]*?<\/script>/g, '')
}

/** The text of the page's one `<style>` element. */
export function styleOf(page: string): string {
  const style = /<style>([\s\S]*?)<\/style>/.exec(page)?.[1]
  if (style === undefined) throw new Error('the page holds no style element')
  return style
}

/**
 * The declarations of one rule of a stylesheet, by its selector, as written.
 *
 * Why it exists: jsdom lays nothing out, so what the specs can hold the page to is the numbers in its
 * stylesheet. jsdom's own parser also folds `-webkit-user-select` into `user-select`, which would
 * hide the loss of one of them.
 *
 * @param css - The stylesheet's text.
 * @param selector - The rule's selector, exactly as written (`.num`, `#rows`).
 * @returns Each property of the rule with its value, e.g. `{ height: '20px' }`.
 * @throws When no rule has that selector.
 *
 * @example
 * declarationsOf('.row { display: block; height: 20px; }', '.row') // { display: 'block', height: '20px' }
 */
export function declarationsOf(css: string, selector: string): Record<string, string> {
  const escaped = selector.replace(/[.#[\]()*+?^$|\\]/g, '\\$&')
  const body = new RegExp(`(?:^|\\})\\s*${escaped}\\s*\\{([^}]*)\\}`).exec(
    css.replace(/\/\*[\s\S]*?\*\//g, ''),
  )?.[1]
  if (body === undefined) throw new Error(`the stylesheet has no rule for ${selector}`)
  const declarations: Record<string, string> = {}
  for (const declaration of body.split(';')) {
    const colon = declaration.indexOf(':')
    if (colon < 0) continue
    declarations[declaration.slice(0, colon).trim()] = declaration.slice(colon + 1).trim()
  }
  return declarations
}

/** The text of a file of the skill. */
export function readText(path: string): string {
  return readFileSync(path, 'utf8')
}
