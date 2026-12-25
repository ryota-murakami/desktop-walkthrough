/** What the checks read out of scripts/dw while its commands are in bash. The file goes with them (issue 310). */
import { type Line, linesOf, readIn } from '../lib/files.ts'
import type { DwSource, HandoutContract, StatusLines } from './dwSources.ts'

const FILE = 'scripts/dw'

/** Words that begin with HANDOUT_ and are variables, not codes. */
const VARIABLES = new Set([
  'HANDOUT_HUD_WORDS',
  'HANDOUT_BIN',
  'HANDOUT_DIST',
  'HANDOUT_HEAD',
  'HANDOUT_PAGE_LIMIT_MS',
  'HANDOUT_RUN_LIMIT_MS',
  'HANDOUT_SWIFTC_FLAGS',
])

export const dwInBash: DwSource = { name: FILE, linesOfCode, handoutCodes, handoutContract, statusLines }

function linesOfCode(root: string): Line[] {
  return linesOf(readIn(root, FILE) ?? '').flatMap((text, at) =>
    /^\s*#/.test(text) ? [] : [{ file: FILE, number: at + 1, text }],
  )
}

function handoutCodes(root: string): string[] {
  const words = (readIn(root, FILE) ?? '').match(/(?<![A-Z_])HANDOUT_[A-Z][A-Z0-9_]*/g) ?? []
  return words.filter((word) => !VARIABLES.has(word))
}

function handoutContract(root: string): HandoutContract {
  const text = readIn(root, FILE) ?? ''
  const contract: HandoutContract = {}
  const page = /^HANDOUT_PAGE_LIMIT_MS=(\d+)$/m.exec(text)?.[1]
  const run = /^HANDOUT_RUN_LIMIT_MS=(\d+)$/m.exec(text)?.[1]
  const head = /^HANDOUT_HEAD='([^']*)'$/m.exec(text)?.[1]
  if (page !== undefined) contract.pageLimitMs = Number(page)
  if (run !== undefined) contract.runLimitMs = Number(run)
  if (head !== undefined) contract.head = head
  return contract
}

/** Only `write_status`, which replaces the whole file, names status.txt. Every caller names its template. */
function statusLines(root: string): StatusLines {
  const text = readIn(root, FILE) ?? ''
  const publisher = /^write_status\(\) \{\n[\s\S]+?^\}/m.exec(text)?.[0] ?? ''
  const calls = linesOf(text).filter((line) => /^\s*write_status\s/.test(line))
  const writers = linesOfCode(root).filter((line) => line.text.includes('/status.txt'))
  if (publisher === '' && calls.length === 0 && writers.length === 0) return { templates: [], problems: [] }
  const atomic = ['path="$DW_HOME/status.txt"', `printf '%s\\n' "$2" > "$tmp"`, 'mv -f "$tmp" "$path"']
  const templates = calls.map((call) => /^\s*write_status\s+(\w+)\s+"/.exec(call)?.[1])
  return {
    templates: templates.filter((template) => template !== undefined),
    problems: [
      ...(writers.length === 1 && atomic.every((part) => publisher.includes(part))
        ? []
        : ['scripts/dw: write Status bar lines through the atomic write_status publisher']),
      ...(templates.includes(undefined)
        ? ['scripts/dw: name a Navigation row for each write_status call']
        : []),
    ],
  }
}
