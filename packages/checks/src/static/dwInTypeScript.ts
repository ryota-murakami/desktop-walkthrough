/** What the checks read out of packages/dw, whose commands are in TypeScript. */
import { filesUnder, isTest, type Line, lineAt, linesOf, readIn } from '../lib/files.ts'
import type { DwSource, HandoutContract, StatusLines } from './dwSources.ts'
import { codeLines } from './source.ts'

const FOLDER = 'packages/dw/src'
/** The module of `writeStatus`, the one writer of status.txt. */
const PUBLISHER = `${FOLDER}/narration/status.ts`

export const dwInTypeScript: DwSource = {
  name: FOLDER,
  linesOfCode,
  handoutCodes,
  handoutContract,
  statusLines,
}

/** The sources, without the tests and what only the tests use. */
function sources(root: string): { file: string; code: string }[] {
  return filesUnder(root, FOLDER, (file) => file.endsWith('.ts') && !isTest(file))
    .filter((file) => !file.startsWith(`${FOLDER}/testing/`))
    .map((file) => ({ file, code: codeLines(readIn(root, file) ?? '').join('\n') }))
}

function linesOfCode(root: string): Line[] {
  return sources(root).flatMap(({ file, code }) =>
    linesOf(code).flatMap((text, at) => (text.trim() === '' ? [] : [{ file, number: at + 1, text }])),
  )
}

/** A code stands in a string; a constant of the same form (HANDOUT_HEAD) stands outside one. */
function handoutCodes(root: string): string[] {
  return sources(root).flatMap(({ code }) =>
    (code.match(/'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"|`(?:[^`\\]|\\[\s\S])*`/g) ?? []).flatMap(
      (text) => text.replaceAll(/\$\{[^}]*\}/g, ' ').match(/(?<![A-Z_])HANDOUT_[A-Z][A-Z0-9_]*/g) ?? [],
    ),
  )
}

/** A constant of the contract has the name it has in bash. One that is imported from packages/handout needs no look. */
function handoutContract(root: string): HandoutContract {
  const contract: HandoutContract = {}
  for (const { code } of sources(root)) {
    const page = /\bHANDOUT_PAGE_LIMIT_MS = ([\d_]+)/.exec(code)?.[1]
    const run = /\bHANDOUT_RUN_LIMIT_MS = ([\d_]+)/.exec(code)?.[1]
    const head = /\bHANDOUT_HEAD =\s*'([^']*)'/.exec(code)?.[1]
    if (page !== undefined) contract.pageLimitMs = Number(page.replaceAll('_', ''))
    if (run !== undefined) contract.runLimitMs = Number(run.replaceAll('_', ''))
    if (head !== undefined) contract.head = head.replaceAll('\\n', '\n')
  }
  return contract
}

/** Only `writeStatus`, which replaces the whole file, names status.txt. Every caller names its template. */
function statusLines(root: string): StatusLines {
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
