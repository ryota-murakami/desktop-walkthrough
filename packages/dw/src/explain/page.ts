import { mkdirSync, readFileSync } from 'node:fs'
import path from 'node:path'

import type { Dw } from '../dw.ts'
import { readText, replaceFile, works } from '../os/files.ts'
import { filterMarkdown, type Audience, type PageProblem } from './filter.ts'
import { listedPage, listPage, pageHtml, readPanel } from './panel.ts'

/** A page of the Explainer to build. */
export interface PageBuild {
  number: number
  title: string
  section: string
  /** Its Markdown */
  source: string
  /** The page the panel shows afterwards */
  current: number
  /** Who reads it; the user in the HUD when left out */
  audience?: Audience
  /** The page names it when it reports to the HUD that it rendered. Left out, the page's data has none */
  buildId?: string
  /**
   * The page this one is stacked over, what the reader selected there and the name of that selection (4.2). Left out, it
   * keeps what its entry in the index has: a page corrected or built again stays stacked.
   */
  over?: { page: number; asked?: string; selection?: string }
}

/** How a build ended. The problems of the audience markers come with each. */
export type PageBuilt = { problems: PageProblem[] } & (
  | { kind: 'built' }
  /** A marker without its partner, or one written another way: nothing was written */
  | { kind: 'markers' }
  /** The panel does not list the page */
  | { kind: 'htmlNotWritten' }
  | { kind: 'indexNotWritten' }
)

/** The template of a page, which `dw` fills with the page's data. */
export const templateFile = (dw: Dw): string => path.join(dw.paths.plugin, 'explainer/page.html')

/**
 * Builds the HTML of a page from its Markdown for one audience and lists the page in the index.
 *
 * The order counts: the page is listed once its HTML is in place, each by one rename, so the panel never lists a page it
 * cannot load. Called by dw explain, its --rebuild and a resume, each under the explainer's lock, and by dw handout in a
 * folder of its own.
 */
export function buildPage(dw: Dw, page: PageBuild): PageBuilt {
  const { number, title, section, source, current, audience = 'hud', buildId = '' } = page
  const { text, problems, failed } = filterMarkdown(readText(source) ?? '', audience)
  if (failed) return { kind: 'markers', problems }
  const listed = listedPage(readPanel(dw), number)
  const stack = page.over
    ? {
        over: page.over.page,
        asked: page.over.asked || undefined,
        selection: page.over.selection || undefined,
      }
    : { over: listed?.over, asked: listed?.asked, selection: listed?.selection }
  const data = {
    n: number,
    title,
    step: section,
    markdown: text,
    asked: stack.asked,
    mode: audience === 'handout' ? 'handout' : undefined,
    buildId: buildId === '' ? undefined : buildId,
  }
  const written = works(() => {
    mkdirSync(path.join(dw.paths.explain, 'pages'), { recursive: true })
    replaceFile(pageHtml(dw, number), htmlOf(readFileSync(templateFile(dw), 'utf8'), data, audience))
  })
  if (!written) return { kind: 'htmlNotWritten', problems }
  const entry = { number, title, section, ...definedOf(stack) }
  if (!works(() => listPage(dw, entry, current))) return { kind: 'indexNotWritten', problems }
  return { kind: 'built', problems }
}

/**
 * The template with the page's data as JSON in its script element: `<` is escaped, so no text can end that element.
 *
 * A page of the HUD without a diagram leaves Mermaid out, which takes the longest to load (issue 80): kept for the word
 * itself, and for `<` and `&`, as raw HTML can name a language class too. A Handout checks every library.
 */
function htmlOf(template: string, data: Record<string, unknown>, audience: Audience): string {
  const json = JSON.stringify(data).replaceAll('<', String.raw`\u003c`)
  const diagram = /mermaid|\\u003c|&/.test(json)
  const lines: string[] = []
  for (const line of template.replace(/\n$/, '').split('\n')) {
    if (line.includes('<!--DW_DATA-->')) lines.push(json)
    else if (audience === 'hud' && !diagram && line.includes('<script src="../vendor/mermaid.js">')) continue
    else lines.push(line)
  }
  return `${lines.join('\n')}\n`
}

/** The fields that have a value: an index entry of a page of its own names no page under it. */
function definedOf(stack: {
  over: number | undefined
  asked: string | undefined
  selection: string | undefined
}): { over?: number; asked?: string; selection?: string } {
  const { over, asked, selection } = stack
  return {
    ...(over !== undefined && { over }),
    ...(asked !== undefined && { asked }),
    ...(selection !== undefined && { selection }),
  }
}
