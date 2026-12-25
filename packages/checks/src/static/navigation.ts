import { filesUnder, readIn } from '../lib/files.ts'
import { DW_SOURCES } from './dwSources.ts'

/** The lines `dw` writes on the Status bar: one that no command writes any more is a row that says nothing. */
const TEMPLATES = ['starting', 'narration', 'chatQuestion']

/** The surface each page of explainer/ is; the Explainer when it is not here. */
const PAGES: Record<string, string> = { 'explainer/note.html': 'note', 'explainer/code.html': 'preview' }

/**
 * Finds a state that hud/NavigationRules.swift has no row for: a line `dw` writes on the Status bar, a state of an Answer
 * (the schema of packages/protocol), a data-state of a page.
 *
 * Why: the rows say what the user can do next on each surface, and the Swift compiler sees none of these states. What it
 * does not see either: the states the pages show with `hidden` and classes (the acting check's Navigation phase reads the
 * pages).
 */
export function navigationSources(root: string): string[] {
  const rules = readIn(root, 'hud/NavigationRules.swift') ?? ''
  const row = (surface: string, id: string): string[] => {
    const rows = rules.split(`case .${surface}:`)[1]?.split('case .')[0] ?? ''
    return rows.includes(`.init("${id}"`) ? [] : [`${surface} Navigation row missing for ${id}`]
  }
  const written = DW_SOURCES.map((source) => source.statusLines(root))
  const templates = new Set(written.flatMap((lines) => lines.templates))
  const problems = [
    ...written.flatMap((lines) => lines.problems),
    ...[...templates].flatMap((template) => row('bar', template)),
    ...TEMPLATES.filter((template) => !templates.has(template)).map(
      (template) => `Missing status template ${template}`,
    ),
  ]
  // The Answers area draws data-state={current.state}: its values are the schema's
  const states = /state:\s*z\.enum\(\[([^\]]+)\]\)/.exec(
    readIn(root, 'packages/protocol/src/index.ts') ?? '',
  )?.[1]
  if (states === undefined) problems.push('Missing Answer states')
  for (const [, id] of (states ?? '').matchAll(/'(\w+)'/g)) {
    problems.push(...row('mirror', id === 'empty' ? 'emptyAnswer' : id!))
  }
  const pages = (folder: string): string[] =>
    filesUnder(root, folder, (file) => /\.(?:html|tsx?|jsx?)$/.test(file) && !file.includes('.spec.'))
  for (const file of [...pages('explainer'), ...pages('packages/mirror/src')]) {
    const surface = file.startsWith('explainer/') ? (PAGES[file] ?? 'explainer') : 'mirror'
    for (const [, id] of (readIn(root, file) ?? '').matchAll(
      /(?:data-state|dataset\.state)\s*=\s*["']([^"']+)["']/g,
    )) {
      problems.push(...row(surface, id!))
    }
  }
  return problems
}
