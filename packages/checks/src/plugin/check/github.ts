import { spawnSync } from 'node:child_process'
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import path from 'node:path'

import { onPath } from '../../gui/check.ts'
import { ROOT } from '../../lib/root.ts'
import { versionOf } from '../versions.ts'
import { call, type Outcome } from './cases.ts'

export const MANIFEST = '.claude-plugin/plugin.json'

/** Merges a branch that adds the file $1 with the text $2 into GitHub's main, as a pull request does. In shell, as a git
 * that stands between two steps of a script runs it too (`gitDoingFirst`). */
const MERGE_FILE = `merge_file() {
  git -C "$other" fetch -q origin && git -C "$other" checkout -q -B main origin/main &&
    git -C "$other" checkout -q -b "add-$1" && printf '%s\\n' "$2" > "$other/$1" && git -C "$other" add "$1" &&
    git -C "$other" commit -qm "Add $1" && git -C "$other" checkout -q main &&
    git -C "$other" merge -q --no-ff -m "Merge pull request: $1" "add-$1" && git -C "$other" push -q origin main
}
`

/** Single quotes around a word for a shell. */
export const quoted = (word: string): string => `'${word.replaceAll("'", `'\\''`)}'`

/** Writes a program. */
export function writeProgram(file: string, text: string): void {
  mkdirSync(path.dirname(file), { recursive: true })
  writeFileSync(file, text)
  chmodSync(file, 0o755)
}

/** Runs git in a folder and gives what it printed; undefined when it failed. */
export function git(folder: string, ...args: string[]): string | undefined {
  const { status, stdout } = spawnSync('git', ['-C', folder, ...args], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
    maxBuffer: 64 * 1024 * 1024,
  })
  return status === 0 ? stdout.trimEnd() : undefined
}

/**
 * A GitHub of a case: a bare repository, and two clones of it: `work`, where the scripts run, and `other`, where merges are
 * made. `main` is where GitHub has it.
 */
export class StandInGitHub {
  readonly folder: string
  readonly github: string
  readonly work: string
  readonly other: string

  /** @param folder - A folder that holds a git repository in `other`, with its first commit. */
  constructor(folder: string) {
    this.folder = folder
    this.github = path.join(folder, 'github.git')
    this.work = path.join(folder, 'work')
    this.other = path.join(folder, 'other')
  }

  /**
   * One whose main holds the manifest at 0.21.1, one file the plugin runs, and the script under test with its sources.
   */
  static small(scratch: string, name: string): StandInGitHub {
    const made = new StandInGitHub(path.join(scratch, name))
    const { other } = made
    mkdirSync(path.join(other, '.claude-plugin'), { recursive: true })
    writeFileSync(
      path.join(other, MANIFEST),
      '{\n  "name": "desktop-walkthrough",\n  "version": "0.21.1",\n  "description": "a manifest with \\"version\\": \\"9.9.9\\" in its text"\n}\n',
    )
    writeFileSync(path.join(other, 'SKILL.md'), 'one\n')
    for (const source of [
      'package.json',
      'scripts/plugin-version',
      'packages/checks/src',
      'packages/dw/src',
    ]) {
      cpSync(path.join(ROOT, source), path.join(other, source), { recursive: true })
    }
    git(other, 'init', '-q', '-b', 'main')
    git(other, 'add', '-A')
    git(other, 'commit', '-qm', 'The plugin at 0.21.1')
    git(scratch, 'clone', '-q', '--bare', other, made.github)
    git(other, 'remote', 'add', 'origin', made.github)
    git(other, 'fetch', '-q')
    git(scratch, 'clone', '-q', made.github, made.work)
    return made
  }

  mergeFile(name: string, text: string): void {
    const env = { ...process.env, other: this.other }
    const shell = ['-c', `${MERGE_FILE}merge_file "$@"`, '_', name, text]
    const { status, stderr } = spawnSync('/bin/bash', shell, { env, encoding: 'utf8' })
    if (status !== 0) throw new Error(`the merge of ${name} did not work: ${stderr}`)
  }

  /** Merges a pull request that changes the manifest. */
  mergeManifest(
    name: string,
    change: Record<string, unknown>,
    lines: 'on one line' | 'as it is' = 'as it is',
  ): void {
    this.#merge(name, `Manifest: ${name}`, () => this.changeManifest(change, lines))
  }

  mergeVersion(version: string): void {
    this.mergeManifest(`version-${version}`, { version })
  }

  /** Merges a pull request that takes a file away. */
  mergeRemoval(branch: string, file: string): void {
    this.#merge(branch, `Remove ${file}`, () => rmSync(path.join(this.other, file)))
  }

  #merge(branch: string, message: string, change: () => void): void {
    const { other } = this
    git(other, 'fetch', '-q', 'origin')
    git(other, 'checkout', '-q', '-B', 'main', 'origin/main')
    git(other, 'checkout', '-q', '-b', branch)
    change()
    git(other, 'commit', '-qam', message)
    git(other, 'checkout', '-q', 'main')
    git(other, 'merge', '-q', '--no-ff', '-m', `Merge pull request: ${branch}`, branch)
    git(other, 'push', '-q', 'origin', 'main')
  }

  /** Writes the manifest of the clone `other` again, with some fields changed. */
  changeManifest(change: Record<string, unknown>, lines: 'on one line' | 'as it is' = 'as it is'): void {
    const file = path.join(this.other, MANIFEST)
    const manifest = JSON.parse(readFileSync(file, 'utf8')) as object
    const changed = JSON.stringify(
      { ...manifest, ...change },
      undefined,
      lines === 'as it is' ? 2 : undefined,
    )
    writeFileSync(file, `${changed}\n`)
  }

  get mainVersion(): string {
    return versionOf(this.mainFile(MANIFEST)) ?? ''
  }

  /** The text of a file of GitHub's main, '' when it is not there. */
  mainFile(name: string): string {
    return git(this.github, 'show', `main:${name}`) ?? ''
  }

  /** The commit a name of GitHub stands for. */
  commit(name = 'main'): string {
    return git(this.github, 'rev-parse', name) ?? ''
  }

  /** Runs the script under test in the clone `work`, as the workflow does. */
  pluginVersion(args: readonly string[] = [], env: Record<string, string> = {}): Promise<Outcome> {
    return call('scripts/plugin-version', args, {
      cwd: this.work,
      env: { ...process.env, ...env },
      seconds: 60,
    })
  }

  /**
   * A folder with a git that runs a shell command (it can call merge_file) right before its first call whose arguments are
   * like PATTERN, and passes every call on: something happens on GitHub between two steps of a script. `called` in the
   * folder is there once it happened.
   *
   * @param pattern - As a `case` of bash writes it: `push\ *`.
   */
  gitDoingFirst(name: string, pattern: string, command: string): { bin: string; happened: () => boolean } {
    const bin = path.join(this.folder, name)
    const called = path.join(bin, 'called')
    writeProgram(
      path.join(bin, 'git'),
      `#!/bin/bash
real=${quoted(onPath('git')!)} other=${quoted(this.other)} work=${quoted(this.work)} called=${quoted(called)}
# The calls of the command go past this file
git() { "$real" "$@"; }
${MERGE_FILE}
case "$*" in ${pattern}) if [ ! -e "$called" ]; then touch "$called"; { ${command}; } >&2; fi ;; esac
exec "$real" "$@"
`,
    )
    return { bin, happened: () => existsSync(called) }
  }
}

/** A git and a claude that wait 40 s, and do nothing, at the calls whose arguments hold $STALLED. Gives their folder. */
export function stalledPrograms(folder: string): string {
  for (const program of ['git', 'claude']) {
    const real = onPath(program)
    if (real === undefined) continue
    writeProgram(
      path.join(folder, program),
      `#!/bin/bash\ncase "$*" in *$STALLED*) exec sleep 40 ;; esac\nexec ${quoted(real)} "$@"\n`,
    )
  }
  return folder
}

/** A program under another name in another folder. */
export function link(program: string, place: string): void {
  mkdirSync(path.dirname(place), { recursive: true })
  symlinkSync(program, place)
}
