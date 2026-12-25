/** What the checks read out of the sources of `dw`. */
import { filesUnder, isTest, type Line, lineAt, linesOf, readIn, textOf } from '../lib/files.ts'
import { codeLines } from './source.ts'

export const DW_FOLDER = 'packages/dw/src'
const LAUNCHER = 'scripts/dw'
/** The module of `writeStatus`, the one writer of status.txt. */
const PUBLISHER = `${DW_FOLDER}/narration/status.ts`

/** The values that `dw`, the renderer and the builder have to agree on; undefined for one that `dw` does not name. */
export interface HandoutValues {
  pageLimitMs?: number
  runLimitMs?: number
  /** The first bytes of every Handout. */
  head?: string
}

/** The lines `dw` writes on the Status bar. */
export interface StatusLines {
  /** The template each call names: its row in hud/NavigationRules.swift. */
  templates: string[]
  problems: string[]
}

/** The sources, without the tests and what only the tests use. */
function sources(root: string): { file: string; code: string }[] {
  return filesUnder(root, DW_FOLDER, (file) => file.endsWith('.ts') && !isTest(file))
    .filter((file) => !file.startsWith(`${DW_FOLDER}/testing/`))
    .map((file) => ({ file, code: codeLines(textOf(root, file)).join('\n') }))
}

/** The lines of `dw` outside comments: its launcher's, and those of the sources. */
export function dwLines(root: string): Line[] {
  const launcher = linesOf(readIn(root, LAUNCHER) ?? '').flatMap((text, at) =>
    /^\s*(?:#|$)/.test(text) ? [] : [{ file: LAUNCHER, number: at + 1, text }],
  )
  const lines = sources(root).flatMap(({ file, code }) =>
    linesOf(code).flatMap((text, at) => (text.trim() === '' ? [] : [{ file, number: at + 1, text }])),
  )
  return [...launcher, ...lines]
}

/** Every HANDOUT_ code `dw` raises. A code stands in a string; a constant of the same form (HANDOUT_HEAD) outside one. */
export function handoutCodesOfDw(root: string): string[] {
  return sources(root).flatMap(({ code }) =>
    (code.match(/'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"|`(?:[^`\\]|\\[\s\S])*`/g) ?? []).flatMap(
      (text) => text.replaceAll(/\$\{[^}]*\}/g, ' ').match(/(?<![A-Z_])HANDOUT_[A-Z][A-Z0-9_]*/g) ?? [],
    ),
  )
}

/** What `dw` itself holds of the Handout's contract. */
export function handoutValuesOfDw(root: string): HandoutValues {
  const values: HandoutValues = {}
  for (const { code } of sources(root)) {
    const page = /\bHANDOUT_PAGE_LIMIT_MS = ([\d_]+)/.exec(code)?.[1]
    const run = /\bHANDOUT_RUN_LIMIT_MS = ([\d_]+)/.exec(code)?.[1]
    const head = /\bHANDOUT_HEAD =\s*'([^']*)'/.exec(code)?.[1]
    if (page !== undefined) values.pageLimitMs = Number(page.replaceAll('_', ''))
    if (run !== undefined) values.runLimitMs = Number(run.replaceAll('_', ''))
    if (head !== undefined) values.head = head.replaceAll('\\n', '\n')
  }
  return values
}

/** Only `writeStatus`, which replaces the whole file, names status.txt. Every caller names its template. */
export function statusLinesOfDw(root: string): StatusLines {
  const all = sources(root)
  const publisher = all.find(({ file }) => file === PUBLISHER)?.code
  const templates: string[] = []
  const problems: string[] = []
  if (publisher !== undefined && !/export function writeStatus\([\s\S]*?replaceFile\(/.test(publisher)) {
    problems.push(`${PUBLISHER}: writeStatus must replace the whole file (replaceFile)`)
  }
  for (const { file, code } of all) {
    const place = (at: number): string => `${file}:${lineAt(code, at)}`
    if (file !== PUBLISHER) {
      for (const { index } of code.matchAll(/['"`/]status\.txt\b/g)) {
        problems.push(`${place(index)}: write Status bar lines through writeStatus`)
      }
    }
    for (const call of code.matchAll(/(?<!function )\bwriteStatus\(\s*[^,()]+,\s*(?:'(\w+)')?/g)) {
      if (call[1] !== undefined) templates.push(call[1])
      else problems.push(`${place(call.index)}: name a Navigation row for each writeStatus call`)
    }
  }
  return { templates, problems }
}
