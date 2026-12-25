import { execFileSync } from 'node:child_process'
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { afterAll, beforeAll, onTestFinished } from 'vitest'

import type { Dw } from '../dw.ts'
import type { StandInHud } from '../testing/hud.ts'
import { Scratch } from '../testing/scratch.ts'
import { readCode, type ReadCode } from './index.ts'

/** A commit of acme/lib, a public repository without a clone on this Mac */
export const LIB_COMMIT = 'a'.repeat(40)
/** A commit of acme/shop that its clone does not have */
export const FAR_COMMIT = 'fedcba9876543210fedcba9876543210fedcba98'

const REAL_GIT = execFileSync('/usr/bin/which', ['git'], { encoding: 'utf8' }).trim()

/** The environment in which git reads no configuration of this Mac's user, and writes the same commit every time. */
const GIT_ENV = {
  PATH: process.env['PATH'],
  HOME: '/nonexistent',
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_TERMINAL_PROMPT: '0',
  GIT_AUTHOR_NAME: 'check',
  GIT_AUTHOR_EMAIL: 'check@example.invalid',
  GIT_COMMITTER_NAME: 'check',
  GIT_COMMITTER_EMAIL: 'check@example.invalid',
  GIT_AUTHOR_DATE: '2026-01-01T00:00:00+0000',
  GIT_COMMITTER_DATE: '2026-01-01T00:00:00+0000',
}

/** Runs the real git in a folder, for the arrangement of a test. Gives its output without the last line break. */
export function git(folder: string, ...args: string[]): string {
  const settings = ['-c', 'commit.gpgsign=false', '-c', 'init.defaultBranch=main']
  return execFileSync(REAL_GIT, ['-C', folder, ...settings, ...args], {
    env: GIT_ENV,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
  }).trimEnd()
}

/** Commits files of a repository and gives the commit. */
export function commit(folder: string, files: Record<string, string>, message = 'change'): string {
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(folder, name)), { recursive: true })
    writeFileSync(path.join(folder, name), text)
  }
  git(folder, 'add', '--', ...Object.keys(files))
  git(folder, 'commit', '-q', '-m', message)
  return git(folder, 'rev-parse', 'HEAD')
}

/**
 * The files the links of the tests point at. Their bytes matter: line endings, a missing last line break, bytes that are
 * not UTF-8, a NUL after 7,999 and after 8,000 bytes, a file of 1,048,576 and of 1,048,577 bytes.
 */
const FILES: Record<string, string | Buffer> = {
  'src/a.ts': 'line one\r\nline two ✓\r\n\tline three\r\nline four\r\nlast line without break',
  'src/b.ts': 'const s = `first\nsecond`;\n',
  'src/dir/inner.ts': 'export {}\n',
  'pages/[id].tsx': 'export default function Page() {}\n',
  'app/(shop)/page.tsx': 'export default 1\nexport const b = 2\n',
  'docs/設計.md': '# 設計\n',
  'docs/my file.md': 'spaced\n',
  'README.md': '# shop\n',
  'lib/Parser.php': '<?php\nclass Parser {}\n',
  'empty.txt': '',
  'bin.dat': 'a\0b\n',
  'nul-at-7999.dat': `${'a'.repeat(7999)}\0`,
  'nul-at-8000.dat': `${'a'.repeat(8000)}\0tail\n`,
  'latin1.txt': Buffer.from('caf\xe9\n', 'latin1'),
  'surrogate.txt': Buffer.from('\xed\xa0\x80\n', 'latin1'),
  'above-10ffff.txt': Buffer.from('\xf4\x90\x80\x80\n', 'latin1'),
  'emoji.txt': '😀 ok\n',
  'big.txt': 'x'.repeat(1_048_577),
  'exact.txt': `${'x'.repeat(1_048_575)}\n`,
  'linked.txt': 'text\n',
}

/** Repositories that the tests of a file read and never change. */
export interface CodeWorld {
  folder: string
  /** The files, as they are at every commit of these repositories */
  files: string
  /** A folder in no repository */
  empty: string
  /** The repository `dw` runs in: acme/app */
  app: string
  /** The clone of acme/shop beside it. Its origin has an SSH host alias (git@work:acme/shop.git) */
  shop: string
  /** The commit of the clone, and its first seven digits */
  commit: string
  short: string
  /** The link to a file at that commit, but for the file's path */
  base: string
}

/**
 * Makes the repositories once for a spec file. The remote URLs are configuration, nothing more: no test reaches the
 * network.
 *
 * Beside the clone lie `imposter`, which sorts first and has the same commit and an origin that only ends like acme/shop,
 * and `docs-only`, a folder that is no repository: neither may be taken for the clone.
 */
export function useCodeWorld(): CodeWorld {
  const world = {} as CodeWorld
  beforeAll(() => {
    const folder = realpathSync(mkdtempSync(path.join(tmpdir(), 'dw-code-')))
    const at = (name: string): string => path.join(folder, name)
    for (const [name, text] of Object.entries(FILES)) {
      mkdirSync(path.dirname(at(`files/${name}`)), { recursive: true })
      writeFileSync(at(`files/${name}`), text)
    }
    for (const name of ['empty', 'work/app', 'work/docs-only']) mkdirSync(at(name), { recursive: true })
    writeFileSync(at('work/docs-only/README'), 'not a clone\n')
    git(at('work/app'), 'init', '-q', '.')
    git(at('work/app'), 'remote', 'add', 'origin', 'git@github.com:acme/app.git')
    commit(at('work/app'), { README: 'app\n' })
    cpSync(at('files'), at('work/shop'), { recursive: true })
    git(at('work/shop'), 'init', '-q', '.')
    git(at('work/shop'), 'remote', 'add', 'origin', 'git@work:acme/shop.git')
    git(at('work/shop'), 'add', '-A')
    git(at('work/shop'), 'commit', '-q', '-m', 'shop')
    git(at('work/shop'), 'tag', 'v1.0')
    copy(at('work/shop'), at('work/imposter'))
    git(at('work/imposter'), 'remote', 'set-url', 'origin', 'https://github.com/notacme/shop.git')
    const head = git(at('work/shop'), 'rev-parse', 'HEAD')
    Object.assign(world, {
      folder,
      files: at('files'),
      empty: at('empty'),
      app: at('work/app'),
      shop: at('work/shop'),
      commit: head,
      short: head.slice(0, 7),
      base: `https://github.com/acme/shop/blob/${head}`,
    })
  })
  afterAll(() => rmSync(world.folder, { recursive: true, force: true }))
  return world
}

/** Copies a folder, a repository too. Gives the copy. */
export function copy(from: string, to: string): string {
  cpSync(from, to, { recursive: true, verbatimSymlinks: true })
  return to
}

/** A page with one bullet for each link, under a heading that is its title. */
export function linkPage(...links: string[]): string {
  return `# コードの頁\n\n${links.map((link) => `- [x](${link})\n`).join('')}`
}

/** Notes whether the code lock is held at this moment, as `free` or `held`. */
const LOOK_AT_LOCK = `perl -MFcntl=:flock -e '
  open(my $lock, ">>", $ARGV[0]) or exit;
  print flock($lock, LOCK_EX | LOCK_NB) ? "free\\n" : "held\\n"' "$DW_HOME/explain/.dw-code-lock" >> "$LOCK_LOG" 2>/dev/null`

/** An entry of explain/code/index.json. */
interface Entry {
  status: string
  file?: string
  lines?: number
  bytes?: number
  source?: string
  reason?: string
}

/**
 * The scratch folder of a test about code links. git is the real one behind a stand-in that keeps its calls. gh is a
 * stand-in that answers as GitHub's contents API would, from the folders that `onGithub` names. No call reaches the
 * network.
 */
export class CodeScratch extends Scratch {
  readonly #github = path.join(this.folder, 'github')
  #call: { dw: Dw; printed: () => string } | undefined

  constructor() {
    super()
    // The commands make it before they read
    mkdirSync(this.at('explain'))
    Object.assign(this.env, {
      // `work` and `Work-GH` are GitHub by ~/.ssh/config: ssh reads the file of this Mac's user unless it is given one
      DW_SSH_CONFIG: this.writeAt(
        path.join(this.folder, 'ssh_config'),
        'Host work\n  HostName github.com\n\nHost Work-GH\n  HostName github.com\n',
      ),
      // A busy Mac takes longer for the names than their usual limit
      DW_CODE_NAMES_WAIT: '60',
      GIT_CONFIG_GLOBAL: '/dev/null',
      GIT_CONFIG_NOSYSTEM: '1',
      LOCK_LOG: path.join(this.folder, 'locks'),
    })
    // The libraries of the pages would come from the network
    this.program('curl', 'exit 22')
    this.git()
    this.gh()
  }

  /**
   * Puts the stand-in for git in place.
   *
   * @param first - Bash that runs before the real git and may end the program itself. Its arguments are in "$@".
   */
  git(first = ''): void {
    this.program('git', `${LOOK_AT_LOCK}\n${first}\nexec '${REAL_GIT}' "$@"`)
  }

  /**
   * Puts the stand-in for gh in place.
   *
   * @param first - Bash that runs before the answer and may end the program itself.
   */
  gh(first = ''): void {
    this.program(
      'gh',
      `${LOOK_AT_LOCK}
echo "$GH_PROMPT_DISABLED" >> '${path.join(this.folder, 'gh-prompts')}'
${first}
decoded() { printf '%b' "\${1//%/\\\\x}"; }
if [[ "$2" =~ ^repos/([^/]+)/([^/]+)/commits/([^?]*)$ ]]; then
  if [ -d "${this.#github}/\${BASH_REMATCH[1]}/\${BASH_REMATCH[2]}/\${BASH_REMATCH[3]}" ]; then echo '{"sha":"0123456"}'; exit 0; fi
  echo 'gh: Not Found (HTTP 404)' >&2; exit 1
fi
[[ "$2" =~ ^repos/([^/]+)/([^/]+)/contents/(.*)\\?ref=(.*)$ ]] || exit 2
file="${this.#github}/\${BASH_REMATCH[1]}/\${BASH_REMATCH[2]}/\${BASH_REMATCH[4]}/$(decoded "\${BASH_REMATCH[3]}")"
case "$file" in */linked.txt) echo '{"type":"symlink","size":10}'; exit 0 ;; esac
if [ -d "$file" ]; then echo '[{"name":"inner.ts","type":"file","size":10}]'; exit 0; fi
[ -f "$file" ] || { echo 'gh: Not Found (HTTP 404)' >&2; exit 1; }
size=$(stat -L -f %z "$file")
# GitHub sends no content for a file over 1 MB
if [ "$size" -gt 1048576 ]; then echo "{\\"type\\":\\"file\\",\\"size\\":$size,\\"encoding\\":\\"none\\",\\"content\\":\\"\\"}"; exit 0; fi
printf '{"type":"file","size":%s,"encoding":"base64","content":"%s"}\\n' "$size" "$(base64 -b 60 -i "$file" | awk '{ printf "%s\\\\n", $0 }')"`,
    )
  }

  /** GitHub has the files of a folder as `<owner>/<repo>` at a ref. The function it gives takes them away. */
  onGithub(repository: string, ref: string, folder: string): () => void {
    const place = path.join(this.#github, repository, ref)
    mkdirSync(path.dirname(place), { recursive: true })
    symlinkSync(folder, place)
    return () => rmSync(place)
  }

  /** The object of a call that goes on over several reads, and all it printed. */
  get dwCall(): { dw: Dw; printed: () => string } {
    this.#call ??= this.call()
    return this.#call
  }

  /** Writes the text of a page or a Note, and gives its file. */
  text(text: string): string {
    return this.writeAt(path.join(this.folder, 'text.md'), text)
  }

  /** Calls `readCode` in a folder, for page 1 unless MORE says otherwise. Gives its report. */
  async code(cwd: string, text: string, more: Partial<ReadCode> = {}): Promise<string> {
    const before = process.cwd()
    process.chdir(cwd)
    try {
      return await readCode(this.dwCall.dw, { text: 1, file: this.text(text), ...more })
    } finally {
      process.chdir(before)
    }
  }

  /** The entries of explain/code/index.json. */
  index(): Record<string, Entry> {
    const text = this.read('explain/code/index.json')
    return text === undefined ? {} : (JSON.parse(text) as { files: Record<string, Entry> }).files
  }

  /** The bytes that are kept for a key of the index. */
  kept(key: string): Buffer | undefined {
    const file = this.at('explain/code/files', this.index()[key]?.file ?? 'none')
    return existsSync(file) ? readFileSync(file) : undefined
  }

  /** `<path>=<status>` for each path, after the `<owner>/<repo>@<ref>:` they share. */
  statuses(prefix: string, ...paths: string[]): string[] {
    const index = this.index()
    return paths.map((one) => `${one}=${index[`${prefix}${one}`]?.status}`)
  }

  /** The calls of git, without -C and its folder, that begin with these words. */
  gitCalls(words = ''): string[] {
    return this.calls('git')
      .map((args) => args.slice(2).join(' '))
      .filter((call) => call.startsWith(words))
  }

  /** What gh was asked for. */
  endpoints(): string[] {
    return this.calls('gh').map(([, endpoint = '']) => endpoint)
  }

  /** Every state the code lock had while git or gh ran. */
  locks(): string[] {
    const log = this.env['LOCK_LOG']!
    return existsSync(log) ? [...new Set(readFileSync(log, 'utf8').trimEnd().split('\n'))] : []
  }

  /** Forgets the calls of git and gh so far. */
  forgetCalls(): void {
    for (const name of ['git', 'gh']) rmSync(path.join(this.folder, `calls-${name}`), { force: true })
  }
}

/** A scratch folder for the test that calls it. */
export function makeCodeScratch(): CodeScratch {
  const scratch = new CodeScratch()
  onTestFinished(() => scratch.remove())
  return scratch
}

/** The permission bits of a path, as `ls` counts them: `600`. */
export function modeOf(file: string): string {
  return (statSync(file).mode & 0o777).toString(8)
}

/** Waits until a process is gone, 10 s at most, and says whether it is. */
export async function isGone(pid: number): Promise<boolean> {
  const end = Date.now() + 10_000
  while (Date.now() < end) {
    try {
      process.kill(pid, 0)
    } catch {
      return true
    }
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
  return false
}

/** What a dw said, without the lines on the libraries of the pages, which no test fetches. */
export function said(output: string): string {
  return output
    .split('\n')
    .filter((line) => !line.startsWith('dw: note: could not fetch '))
    .join('\n')
}

/** What the HUD reports of a page, and whether it reports at all. */
export interface PagesShown {
  errors: string[]
  confirms: boolean
}

/** Lets the stand-in for the HUD draw the pages of the Explainer: it reports each build it finds. */
export function showsPages(scratch: Scratch, hud: StandInHud): PagesShown {
  const shown: PagesShown = { errors: [], confirms: true }
  hud.also(() => {
    const index = scratch.read('explain/index.json')
    if (index === undefined || !shown.confirms) return
    for (const { n } of (JSON.parse(index) as { pages: { n: number }[] }).pages) {
      const page = scratch.read(`explain/pages/${String(n).padStart(3, '0')}.html`) ?? ''
      const [, buildId] = /"buildId": ?"([^"]+)"/.exec(page) ?? []
      if (buildId === undefined || scratch.read(`explain/rendered/${buildId}.json`) !== undefined) continue
      scratch.write(
        `explain/rendered/${buildId}.json`,
        JSON.stringify({ page: n, buildId, diagrams: 0, errors: shown.errors }),
      )
    }
  })
  return shown
}

/** Lets the stand-in for the HUD show the Notes: it reports the frame of each one it finds, while `confirms` is true. */
export function showsNotes(scratch: Scratch, hud: StandInHud): { confirms: boolean } {
  const shown = { confirms: true }
  hud.also(() => {
    if (!shown.confirms) return
    const kept = existsSync(scratch.at('explain/kept')) ? readdirSync(scratch.at('explain/kept')) : []
    const notes = kept
      .filter((name) => name.endsWith('.json') && !name.endsWith('-shown.json'))
      .map((name) => `explain/kept/${name}`)
    for (const note of ['explain/note.json', ...notes]) {
      const text = scratch.read(note)
      if (text === undefined) continue
      const { id } = JSON.parse(text) as { id: string }
      const place = note.replace(/\.json$/, '-shown.json')
      if (scratch.read(place)?.includes(id)) continue
      scratch.write(place, JSON.stringify({ id, frame: [10, 20, 460, 236] }))
    }
  })
  return shown
}
