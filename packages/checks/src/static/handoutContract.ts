import { filesIn, readIn } from '../lib/files.ts'
import { DW_SOURCES } from './dwSources.ts'

/** Words of the renderer and the builder that begin with HANDOUT_ and are no codes. */
const NAMES = new Set([
  'HANDOUT_DOM',
  'HANDOUT_HEAD',
  'HANDOUT_PROTOCOL_VERSION',
  'HANDOUT_CONTROLLER_SOURCE',
  'HANDOUT_CONTROLLER_SHA256',
])

/**
 * Finds what the sides of `dw handout` say in two ways: its stable codes (the enum of packages/handout/src/contract.ts, the
 * code-to-fix table of references/handout.md, every code `dw`, the renderer and the builder raise), the time limits, and
 * the first bytes of a Handout.
 */
export function handoutContract(root: string): string[] {
  const contract = readIn(root, 'packages/handout/src/contract.ts') ?? ''
  const constants = readIn(root, 'packages/handout/src/constants.ts') ?? ''
  const renderer = readIn(root, 'handout/main.swift') ?? ''
  const problems: string[] = []

  const codes = unique(
    /^export const handoutCodeSchema = z\.enum\(\[[\s\S]*?^\]/m.exec(contract)?.[0].match(/HANDOUT_[A-Z_]*/g),
  )
  const table = unique(readIn(root, 'references/handout.md')?.match(/(?<=^\| `)HANDOUT_[A-Z_]*(?=`)/gm))
  if (codes.join() !== table.join()) {
    problems.push(
      "references/handout.md's code table and contract.ts differ:",
      ...codes.filter((code) => !table.includes(code)).map((code) => `contract.ts alone: ${code}`),
      ...table.filter((code) => !codes.includes(code)).map((code) => `references/handout.md alone: ${code}`),
    )
  }
  const builder = filesIn(root, 'packages/handout/src/builder', '.ts')
  const raised = unique([
    ...[renderer, ...builder.map((file) => readIn(root, file) ?? '')]
      .flatMap((text) => text.match(/(?<![A-Z_])HANDOUT_[A-Z][A-Z0-9_]*/g) ?? [])
      .filter((word) => !NAMES.has(word)),
    ...DW_SOURCES.flatMap((source) => source.handoutCodes(root)),
  ]).filter((code) => !codes.includes(code))
  if (raised.length > 0) problems.push(`codes raised but not in contract.ts: ${raised.join(' ')}`)

  // The time limits (eng D3): dw sets them on every export, the contract names them
  const page = Number(
    /^export const PAGE_RENDER_LIMIT_MS = ([\d_]+)$/m.exec(constants)?.[1]?.replaceAll('_', ''),
  )
  const run = Number(/^export const RUN_LIMIT_MS = ([\d_]+)$/m.exec(constants)?.[1]?.replaceAll('_', ''))
  // The first bytes of a Handout, as each side writes or requires them: one string, byte for byte
  const head = unescaped(/^export const HANDOUT_HEAD =\s*'(.*)'$/m.exec(contract)?.[1])
  const headOfRenderer = unescaped(/^let handoutHead = "(.*)"$/m.exec(renderer)?.[1])
  if (Number.isNaN(page) || Number.isNaN(run)) problems.push('constants.ts names no time limits')
  if (head === undefined || head !== headOfRenderer) {
    problems.push(
      'the Handout head differs between contract.ts and main.swift:',
      ...heads(head, headOfRenderer),
    )
  }
  const held = DW_SOURCES.map((source) => ({ name: source.name, ...source.handoutContract(root) }))
  for (const { name, pageLimitMs, runLimitMs, head: headOfDw } of held) {
    if ((pageLimitMs ?? page) !== page || (runLimitMs ?? run) !== run) {
      problems.push(
        `the time limits differ between ${name} (page ${pageLimitMs}, run ${runLimitMs}) and constants.ts (page ${page}, run ${run})`,
      )
    }
    if ((headOfDw ?? head) !== head) {
      problems.push(`the Handout head differs between contract.ts and ${name}:`, ...heads(head, headOfDw))
    }
  }
  // While dw is in two languages, one of them may not have these yet
  if (!held.some((source) => source.pageLimitMs !== undefined && source.runLimitMs !== undefined)) {
    problems.push(`no source of dw names HANDOUT_PAGE_LIMIT_MS and HANDOUT_RUN_LIMIT_MS`)
  }
  if (!held.some((source) => source.head !== undefined)) problems.push('no source of dw names HANDOUT_HEAD')
  return problems
}

function unique(words: Iterable<string> | null | undefined): string[] {
  return [...new Set(words ?? [])].toSorted()
}

/** The text that a string of TypeScript or Swift stands for, as far as these heads need it. */
function unescaped(text: string | undefined): string | undefined {
  return text?.replaceAll(/\\(.)/g, (_all, letter: string) => (letter === 'n' ? '\n' : letter))
}

function heads(one: string | undefined, other: string | undefined): string[] {
  return [one, other].map((head) => `  ${JSON.stringify(head ?? 'none')}`)
}
