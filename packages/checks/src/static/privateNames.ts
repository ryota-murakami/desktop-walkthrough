import { lstatSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import path from 'node:path'

import { linesOf } from '../lib/files.ts'
import { git, trackedFiles } from '../lib/git.ts'

/**
 * Finds a name of the owner's other projects: in a tracked file (in the work tree or the index), in a tracked path, and in
 * a commit since the base (its message or any line of its diff).
 *
 * Why: this repository is public (issue 204). The names stand one a line in a file outside it, `DW_PRIVATE_NAMES`, and each
 * is matched as written, letter case aside, outside ASCII too. No line this gives holds a name: it names a file and a line,
 * a commit by its hash, and a count of paths with the command that lists them.
 *
 * What it does not read: GitHub's issues and pull requests, commits already on the base (`DW_CHECK_BASE`, origin/main by
 * default), binary files and pictures.
 *
 * @param note - Told what was left out: no list, a list without a name, no commit in common with the base.
 */
export function privateNames(root: string, note: (line: string) => void): string[] {
  const list =
    process.env['DW_PRIVATE_NAMES'] ||
    path.join(process.env['HOME'] || homedir(), '.config/desktop-walkthrough/private-names.txt')
  const base = process.env['DW_CHECK_BASE'] || 'origin/main'
  // A link to a file that is gone is a list that cannot be read, not a list left out
  if (!lstatSync(list, { throwIfNoEntry: false })) {
    note(`skipped: no list of names to keep out at ${list} (one a line)`)
    return []
  }
  let bytes: Buffer
  try {
    bytes = readFileSync(list)
  } catch {
    return [`the list of names to keep out, ${list}, cannot be read`]
  }
  if (git(root, ['rev-parse', '--git-dir']).status !== 0) {
    return [`${root} is no git repository: nothing was read`]
  }
  let names: string[]
  try {
    names = linesOf(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
      .map((line) => line.trim())
      .filter((line) => line !== '' && !line.startsWith('#'))
  } catch {
    return [`the list of names to keep out, ${list}, holds a line that is not UTF-8: no name was looked for`]
  }
  if (names.length === 0) {
    note(`skipped: ${list} holds no name`)
    return []
  }
  const folded = names.map(fold)
  const holdsName = (text: string): boolean => {
    const line = fold(text)
    return folded.some((name) => line.includes(name))
  }

  const lines = filesWithName(root, names)
  if (typeof lines === 'string') return [lines]
  const paths = trackedFiles(root, [])
  if (typeof paths === 'string') return [`git ls-files could not list the files of ${root}`]
  // A file and a line, never the line. A path that holds a name is counted, not printed
  const found = lines.filter(({ file }) => !holdsName(file)).map(({ file, number }) => `${file}:${number}`)
  const problems = [...new Set(found)].toSorted()
  const named = paths.filter(holdsName).length
  if (named > 0) problems.push(pathsLine(named, path.resolve(root), list))

  const fork = git(root, ['merge-base', 'HEAD', base])
  if (fork.status !== 0) {
    note(`the commits were not read: no commit in common with ${base} (DW_CHECK_BASE), or no ${base}`)
  } else {
    // Every commit since the base: its message and every line of its diff (a merge's against its first parent), each path
    // as it is: quoted, a path outside ASCII would hold its name in octal escapes
    const log = git(root, [
      ...[
        '-c',
        'core.quotePath=false',
        'log',
        '--no-color',
        '--no-ext-diff',
        '-p',
        '--diff-merges=first-parent',
      ],
      ...['--format=%x01%h%n%B', `${fork.stdout.trim()}..HEAD`],
    ])
    if (log.status !== 0) return [`git log could not read the commits of ${root} since ${base}`]
    const commits = new Set<string>()
    let commit = ''
    for (const line of linesOf(log.stdout)) {
      if (line.startsWith('\x01')) commit = line.slice(1)
      else if (holdsName(line)) commits.add(`commit ${commit}`)
    }
    problems.push(...[...commits].toSorted())
  }
  if (problems.length === 0) return []
  return [...problems, `This repository is public: take out each name ${list} lists (examples use acme/shop)`]
}

/** A text with its letter case set aside, outside ASCII too, whatever the locale. */
function fold(text: string): string {
  // By way of the capitals: ß and SS, and the two small sigmas, come out as one
  return text.toUpperCase().toLowerCase()
}

/** The lines that hold a name, in the work tree and in the index (a staged change the work tree took back); or why not. */
function filesWithName(root: string, names: readonly string[]): { file: string; number: string }[] | string {
  const folder = mkdtempSync(path.join(tmpdir(), 'checks-names-'))
  try {
    const patterns = path.join(folder, 'names')
    writeFileSync(patterns, `${names.join('\n')}\n`, { mode: 0o600 })
    // A UTF-8 locale: git sets letter case aside in ASCII alone under C
    const grep = (...where: string[]): ReturnType<typeof git> =>
      git(root, ['grep', ...where, '--no-color', '-z', '-n', '-I', '-i', '-F', '-f', patterns], {
        LC_ALL: process.platform === 'darwin' ? 'en_US.UTF-8' : 'C.UTF-8',
      })
    const results = [grep(), grep('--cached')]
    if (results.some(({ status }) => status > 1)) return `git grep could not read the files of ${root}`
    // It names a file it cannot read on standard error, path and all, and reads on
    if (results.some(({ stderr }) => stderr !== '')) {
      return `git grep could not read every tracked file of ${root} (its errors are not printed: a path may hold a name)`
    }
    return results.flatMap(({ stdout }) =>
      linesOf(stdout).map((line) => {
        const [file = '', number = ''] = line.split('\0')
        return { file, number }
      }),
    )
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
}

/** How many paths hold a name, with a command that lists them in the owner's own shell, in any folder. */
function pathsLine(count: number, root: string, list: string): string {
  const names = `sed -e 's/^[[:space:]]*//' -e 's/[[:space:]]*$//' -e '/^$/d' -e '/^#/d' '${list}'`
  return `tracked paths that hold a name: ${count} (not printed, so this output holds no name; to list them: git -C '${root}' -c core.quotePath=false ls-files | grep -iF -f <(${names}))`
}
