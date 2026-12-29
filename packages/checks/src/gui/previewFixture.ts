import { spawnSync } from 'node:child_process'
import {
  chmodSync,
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { homedir } from 'node:os'
import path from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'

import { readJson, readText, works } from '../../../dw/src/os/files.ts'
import { ROOT } from '../lib/root.ts'
import { run } from '../lib/run.ts'

// The state folder of scripts/hud-preview-check and scripts/hud-preview-pointer-check, as a walkthrough leaves it.
//
// The pages, the page of a Note and what dw keeps for a Note's links come out of dw's own commands: a copy of that code
// here would show a page that no walkthrough shows.

/** A page of the Explainer in the fixture. */
export interface FixturePage {
  number: number
  title: string
  /** Its Markdown, from the root of the repository. */
  markdown: string
}

/** The libraries that a page with links and a preview need. */
const NEEDED = ['marked.js', 'highlight.js', 'highlight.css']

const COMMIT = '0123456789abcdef0123456789abcdef01234567'

/** What a call of dw left. */
interface DwResult {
  status: number
  output: string
}

/** Runs `scripts/dw` on a state folder of the check: nothing of whoever runs it is read, and no HUD is started. */
async function dw(state: string, args: readonly string[], cwd = ROOT): Promise<DwResult> {
  const { status, stdout, stderr } = await run(path.join(ROOT, 'scripts/dw'), args, {
    cwd,
    env: dwEnvironment(state),
    stderr: 'pipe',
  })
  return { status, output: stdout + stderr }
}

function dwEnvironment(state: string): Record<string, string | undefined> {
  const { CLAUDE_CODE_SESSION_ID: _session, ...env } = process.env
  return { ...env, DW_HOME: state, DW_CONFIG: path.join(state, 'config') }
}

/**
 * Builds the pages with `dw explain` into the scratch folder's Explainer, page 1 in front, and puts the page that a
 * preview draws a file in beside them. Gives the libraries that are not there as dw pins them (N3), or `undefined` when
 * a page could not be built (S5).
 */
export async function buildPages(
  scratch: string,
  pages: readonly FixturePage[],
): Promise<string[] | undefined> {
  const explain = path.join(scratch, 'explain')
  const file = (page: FixturePage, ending: string): string =>
    `pages/${String(page.number).padStart(3, '0')}.${ending}`
  mkdirSync(path.join(explain, 'pages'), { recursive: true })
  mkdirSync(path.join(explain, 'vendor'))
  // The libraries that draw a page: the user's copy when there is one, else dw fetches them. dw checks each digest
  const kept = path.join(process.env['HOME'] || homedir(), '.local/state/desktop-walkthrough/explain/vendor')
  if (existsSync(kept)) works(() => cpSync(kept, path.join(explain, 'vendor'), { recursive: true }))
  for (const page of pages) {
    copyFileSync(path.join(ROOT, page.markdown), path.join(explain, file(page, 'md')))
  }
  const index = {
    current: 1,
    pages: pages
      .toSorted((one, other) => one.number - other.number)
      .map((page) => ({
        n: page.number,
        title: page.title,
        step: 'preview check',
        file: file(page, 'html'),
      })),
  }
  writeFileSync(path.join(explain, 'index.json'), JSON.stringify(index))
  // The code behind the links is the fixture's own: dw reads none
  writeFileSync(path.join(scratch, 'settings.json'), '{"explain.codePreview": 0}\n')
  // A page that nobody has before them is rewritten without a wait for the panel. This one makes dw look at the libraries
  writeFileSync(path.join(explain, 'on-screen'), '9 9\n')
  const first = pages.find((page) => page.number === 1)!
  const libraries = ['explain', first.markdown, '--page', '1', '--title', first.title]
  const checked = await dw(scratch, libraries)
  const built = await dw(scratch, ['explain', '--rebuild'])
  // The HUD starts beside what a walkthrough's end leaves, not beside the traces of these two commands
  const traces = ['settings.json', 'narration.log', 'activity-narration', 'explain/on-screen']
  const sources = pages.map((page) => `explain/${file(page, 'md')}`)
  for (const name of [...traces, ...sources]) rmSync(path.join(scratch, name), { force: true })
  copyFileSync(path.join(ROOT, 'explainer/code.html'), path.join(explain, 'code.html'))
  const rebuilt = built.output.includes(`explainer: ${pages.length} page(s) rebuilt`)
  if (checked.status !== 0 || built.status !== 0 || !rebuilt) return undefined
  return NEEDED.filter((name) => !existsSync(path.join(explain, 'vendor', name)))
}

/**
 * Shows a Note with `dw note`, in a state folder of its own beside the check's, and leaves what a Note needs in the
 * check's: explain/note-template.html, the page of `dw note` with its place for the data open (the check fills it once
 * for each Note), and the code cache with what the links of this Note point at. False when `dw note` did not get there.
 *
 * No HUD runs, so this says for it that the Note is on the screen.
 *
 * @param markdown - The Note's text, or the file that holds it.
 * @param cwd - Where the agent stands: dw looks for clones from there.
 */
export async function showNote(scratch: string, markdown: string, cwd?: string): Promise<boolean> {
  const state = path.join(scratch, 'note-state')
  const explain = path.join(state, 'explain')
  mkdirSync(explain, { recursive: true })
  for (const name of ['vendor', 'code']) {
    const folder = path.join(scratch, 'explain', name)
    if (existsSync(folder)) cpSync(folder, path.join(explain, name), { recursive: true })
  }
  // The banner is off as installed
  writeFileSync(path.join(state, 'settings.json'), '{"note.on": 1}\n')
  const shown = dw(state, ['note', markdown], cwd)
  const call = { over: false }
  void shown.finally(() => (call.over = true))
  while (!call.over) {
    const note = readJson(path.join(explain, 'note.json'))
    if (typeof note === 'object' && note !== null && 'id' in note) {
      const report = { id: note.id, frame: [0, 0, 460, 200] }
      writeFileSync(path.join(explain, 'note-shown.json'), JSON.stringify(report))
      break
    }
    await sleep(10)
  }
  const { status } = await shown
  const page = readText(path.join(explain, 'note.html')) ?? ''
  const data = /(<script id="dw-data"[^>]*>\n)[^\n]*(?=\n<\/script>)/
  if (status !== 0 || !data.test(page)) return false
  const template = page.replace(data, '$1<!--DW_DATA-->')
  writeFileSync(path.join(scratch, 'explain/note-template.html'), template)
  if (existsSync(path.join(explain, 'code'))) {
    rmSync(path.join(scratch, 'explain/code'), { recursive: true, force: true })
    renameSync(path.join(explain, 'code'), path.join(scratch, 'explain/code'))
  }
  rmSync(state, { recursive: true, force: true })
  return true
}

/** One file of the code cache: its text, or why there is none. */
type CachedCode =
  | { path: string; file: string; text: string | Buffer; source: 'clone' | 'gh'; lines: number }
  | { path: string; status: string; reason: string }
  /** Says ok for a file the HUD cannot read, as an index does that outlives its files */
  | {
      path: string
      file: string
      kept: string | Buffer | undefined
      source: 'clone' | 'gh'
      lines: number
      bytes: number
    }

/** Board.tsx: 581 rows, some longer than a preview is wide. */
function board(): string {
  const rows = ['// src/board/Board.tsx: 581 rows for the code preview check']
  for (let n = 2; n <= 581; n++) {
    if (n % 7 === 0) {
      rows.push(
        `  // row ${n}: a comment long enough to need a scroll to the right, so that a preview shows how a long row reads when it is cut at its edge`,
      )
    } else if (n % 5 === 0) rows.push(`const label${n} = \`card \${${n}} of \${total}\``)
    else rows.push(`export const row${n} = (card: Card): string => card.title.slice(0, ${n})`)
  }
  return `${rows.join('\n')}\n`
}

const rows = (count: number, row: (n: number) => string): string =>
  Array.from({ length: count }, (_, at) => `${row(at + 1)}\n`).join('')

const card = (): string =>
  rows(40, (n) => `export function card${n}(title: string) { return <li>{title}</li> }`)

function checkout(): string {
  return rows(150, (n) => {
    if (n === 112) {
      return '  if (cart.items.length > limit) throw new Error("too many items in checkout cart to process in one batch — split order first");'
    }
    if (n === 113) return '  const remaining = limit - cart.items.length;'
    return `export const checkoutRow${n} = ${n};`
  })
}

/** 1 MiB in rows of 1 KiB, so that a page that did draw it would draw rows. */
const mebibyte = (): string => rows(1024, () => 'x'.repeat(1023))

/** The two files that the links of page 1 show, for both checks. */
const SHOWN: readonly CachedCode[] = [
  { path: 'src/board/Board.tsx', file: '0001.txt', text: board(), source: 'clone', lines: 581 },
  { path: 'src/board/Card.tsx', file: '0002.txt', text: card(), source: 'gh', lines: 40 },
]

/** Every answer that dw can have for a link, for scripts/hud-preview-check. */
const EVERY_ANSWER: readonly CachedCode[] = [
  ...SHOWN,
  { path: 'src/cart/checkout.ts', file: '0008.txt', text: checkout(), source: 'clone', lines: 150 },
  { path: 'src/status/missing.ts', status: 'missing', reason: 'the path is not in that commit' },
  { path: 'src/status/not-a-file.ts', status: 'not-a-file', reason: 'the path is a folder' },
  { path: 'src/status/too-large.ts', status: 'too-large', reason: 'the file has 1048577 bytes' },
  { path: 'src/status/empty.ts', status: 'empty', reason: 'the file has no bytes' },
  { path: 'src/status/binary.ts', status: 'binary', reason: 'the file holds a NUL byte' },
  { path: 'src/status/not-utf8.ts', status: 'not-utf8', reason: 'the file is not UTF-8' },
  {
    path: 'src/status/unread.ts',
    status: 'unread',
    reason: 'no clone has the commit and gh gave no answer',
  },
  // Its file is never written
  {
    path: 'src/status/ok-file-gone.ts',
    file: '0004.txt',
    kept: undefined,
    source: 'clone',
    lines: 3,
    bytes: 96,
  },
  { path: 'src/status/ok-file-empty.ts', file: '0005.txt', kept: '', source: 'clone', lines: 3, bytes: 96 },
  // One byte over the limit of 1 MiB
  {
    path: 'src/status/ok-file-over-limit.ts',
    file: '0006.txt',
    kept: `${mebibyte()}x`,
    source: 'gh',
    lines: 1025,
    bytes: 1048577,
  },
  // Latin-1, not UTF-8
  {
    path: 'src/status/ok-file-not-utf8.ts',
    file: '0007.txt',
    kept: Buffer.from('export const caf\u00e9 = 1\n', 'latin1'),
    source: 'clone',
    lines: 1,
    bytes: 22,
  },
  {
    path: 'src/status/ok-file-exact-limit.ts',
    file: '0009.txt',
    kept: mebibyte(),
    source: 'clone',
    lines: 1024,
    bytes: 1048576,
  },
]

/**
 * Writes the code that the pages' links point at, as dw explain keeps it: the index and the files it names.
 *
 * @param which - `shown` for the two files of page 1, `every answer` for all that dw can say of a link.
 */
export function writeCode(scratch: string, which: 'shown' | 'every answer'): void {
  const code = path.join(scratch, 'explain/code')
  const files: Record<string, object> = {}
  mkdirSync(path.join(code, 'files'), { recursive: true })
  for (const entry of which === 'shown' ? SHOWN : EVERY_ANSWER) {
    const key = `acme/shop@${COMMIT}:${entry.path}`
    if ('status' in entry) {
      files[key] = { status: entry.status, reason: entry.reason }
      continue
    }
    const { file, lines, source } = entry
    const text = 'text' in entry ? entry.text : entry.kept
    if (text !== undefined) writeFileSync(path.join(code, 'files', file), text)
    const bytes = 'text' in entry ? Buffer.byteLength(entry.text) : entry.bytes
    files[key] = { status: 'ok', file, lines, bytes, source }
  }
  writeFileSync(path.join(code, 'index.json'), `${JSON.stringify({ v: 1, files }, undefined, 2)}\n`)
  // As dw makes them: nobody else reads the user's code
  for (const folder of [code, path.join(code, 'files')]) chmodSync(folder, 0o700)
  for (const name of readdirSync(path.join(code, 'files'))) chmodSync(path.join(code, 'files', name), 0o600)
  chmodSync(path.join(code, 'index.json'), 0o600)
}

/** Writes a source file of a checkout. */
function write(folder: string, name: string, ...lines: string[]): void {
  writeFileSync(path.join(folder, 'src', name), `${lines.join('\n')}\n`)
}

/**
 * What dw itself keeps for the links of a Note into a scratch clone of acme/tree with a linked worktree (W74): the rows of
 * worktrees.tsv and clones.tsv and the code (files/0010.txt and 0011.txt, the first free numbers: a case that writes a
 * file of its own takes one far from them), and the HUD reads them in this run. The links are at the first commit of the
 * branch task (tree-commit); the worktree tree-task is a commit past it (tree-head), and the clone is on main. git runs
 * with no configuration of the user's. Gives what went wrong, or undefined.
 */
export async function keepTree(scratch: string): Promise<string | undefined> {
  const clone = path.join(scratch, 'repos/tree')
  const task = path.join(scratch, 'repos/tree-task')
  const head = (name: string): string => {
    const commit = git('-C', task, 'rev-parse', 'HEAD')
    writeFileSync(path.join(scratch, name), commit)
    return commit.trim()
  }
  try {
    mkdirSync(path.join(clone, 'src'), { recursive: true })
    git('init', '-q', clone)
    git('-C', clone, 'remote', 'add', 'origin', 'https://github.com/acme/tree.git')
    write(clone, 'shared.ts', 'shared 1', 'shared 2', 'shared 3')
    git('-C', clone, 'add', 'src')
    git('-C', clone, 'commit', '-q', '-m', 'main')
    git('-C', clone, 'worktree', 'add', '-q', task, '-b', 'task')
    write(task, 'New.ts', 'new 1', 'new 2', 'new 3')
    write(task, 'shared.ts', 'shared 1', 'shared two', 'shared 3')
    git('-C', task, 'add', 'src')
    git('-C', task, 'commit', '-q', '-m', 'first')
    const linked = head('tree-commit')
    write(task, 'New.ts', '// top 1', '// top 2', 'new 1', 'new 2', 'new 3')
    write(task, 'shared.ts', 'shared 1', 'shared two', 'shared three')
    git('-C', task, 'add', 'src')
    git('-C', task, 'commit', '-q', '-m', 'second')
    head('tree-head')
    const blob = `https://github.com/acme/tree/blob/${linked}/src`
    const note = path.join(scratch, 'tree-note.md')
    writeFileSync(note, `${blob}/New.ts#L2-L3\n${blob}/shared.ts\n`)
    if (!(await showNote(scratch, note, clone))) return 'dw note did not show the Note with the links'
    return keptOfTree(scratch) === 2 ? undefined : 'the index does not hold both'
  } catch (error) {
    return error instanceof Error ? error.message : String(error)
  }
}

/** How many files of acme/tree the code cache has. */
function keptOfTree(scratch: string): number {
  const index = JSON.parse(readFileSync(path.join(scratch, 'explain/code/index.json'), 'utf8')) as {
    files?: Record<string, { status?: string }>
  }
  return Object.entries(index.files ?? {}).filter(
    ([key, entry]) => key.startsWith('acme/tree@') && entry.status === 'ok',
  ).length
}

/** Runs git with no configuration of the user's, and gives what it printed. Throws with git's complaint. */
function git(...args: string[]): string {
  const settings = [
    'user.name=check',
    'user.email=check@example.invalid',
    'commit.gpgsign=false',
    'init.defaultBranch=main',
  ].flatMap((setting) => ['-c', setting])
  const { status, stdout, stderr, error } = spawnSync('git', [...settings, ...args], {
    encoding: 'utf8',
    env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' },
  })
  if (status !== 0) throw new Error(error?.message ?? stderr.trim())
  return stdout
}
