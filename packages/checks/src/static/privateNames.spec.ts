import { chmodSync, mkdirSync, symlinkSync } from 'node:fs'
import path from 'node:path'

import { beforeEach, expect, test, vi } from 'vitest'

import { gitIn, program, repository, runIn, stepOfCheck, tree, write } from '../testing/tree.ts'
import { privateNames } from './privateNames.ts'

beforeEach(() => void vi.unstubAllEnvs())

/** What the step says over a tree with a list of names, line by line, notes and problems. */
function look(root: string, list: string, base = 'origin/main'): string[] {
  vi.stubEnv('DW_PRIVATE_NAMES', list)
  vi.stubEnv('DW_CHECK_BASE', base)
  const said: string[] = []
  const problems = privateNames(root, (line) => said.push(line))
  return [...said, ...problems]
}

/** The line for the tracked paths that hold a name. */
function pathsLine(root: string, list: string): string {
  return `tracked paths that hold a name: 1 (not printed, so this output holds no name; to list them: git -C '${root}' -c core.quotePath=false ls-files | grep -iF -f <(sed -e 's/^[[:space:]]*//' -e 's/[[:space:]]*$//' -e '/^$/d' -e '/^#/d' '${list}'))`
}

/** What the command of that line lists, run as the owner would run it: in bash, under a UTF-8 locale, from another folder. */
function listed(lines: readonly string[]): string {
  const line = lines.find((one) => one.startsWith('tracked paths that hold a name: ')) ?? ''
  const command = line.slice(line.indexOf('; to list them: ') + '; to list them: '.length, -1)
  return runIn('/', '/bin/bash', ['-c', command], { LC_ALL: UTF8 }).stdout
}

const UTF8 = process.platform === 'darwin' ? 'en_US.UTF-8' : 'C.UTF-8'

/**
 * A repository whose base commit is clean. Then a file with the name in another letter case and one with "abc" (the a.c of
 * the list is no pattern); a commit that adds a file with the name and one that takes it out; an empty commit whose message
 * names it; a folder whose name holds it, with a file that holds it too; a staged file the work tree changed back, and a
 * change not staged yet.
 */
function repositoryWithName(): { root: string; base: string; list: string } {
  const root = repository({ 'a.txt': 'clean\n' })
  gitIn(root, 'commit', '-q', '-m', 'base')
  const base = gitIn(root, 'rev-parse', 'HEAD')
  write(root, { 'hit.txt': 'x\nThe Acme-Secret line\n', 'dots.txt': 'abc\n' })
  gitIn(root, 'add', '-A')
  gitIn(root, 'commit', '-q', '-m', 'add two files')
  write(root, { 'added.txt': 'acme-secret\n' })
  gitIn(root, 'add', 'added.txt')
  gitIn(root, 'commit', '-q', '-m', 'add a file')
  gitIn(root, 'rm', '-q', 'added.txt')
  gitIn(root, 'commit', '-q', '-m', 'take the file out')
  gitIn(root, 'commit', '-q', '--allow-empty', '-m', 'a message that names acme-secret')
  write(root, { 'dir-Acme-Secret/f.txt': 'acme-secret\n' })
  gitIn(root, 'add', '-A')
  gitIn(root, 'commit', '-q', '-m', 'a folder')
  write(root, { 'staged.txt': 'staged Acme-SECRET\n' })
  gitIn(root, 'add', 'staged.txt')
  write(root, { 'staged.txt': 'clean now\n', 'a.txt': 'ACME-SECRET, not staged\n' })
  const lists = tree({ 'names.txt': ['  acme-secret  ', 'a.c', '# a comment: no name', ''] })
  return { root, base, list: path.join(lists, 'names.txt') }
}

const commitsSince = (root: string, base: string): string[] =>
  gitIn(root, 'log', '--format=commit %h', `${base}..HEAD`).split('\n').toSorted()

// Value: protects=issue 204: this repository is public: no listed name reaches a tracked file, the index, a commit since the
//   base or a tracked path; the step names a file and a line, a commit by its hash, and a count of paths with a command that
//   lists them, never the name
//   fails_when=a name passes in one of these, a dot of a name works as a pattern, a line or a path that holds a name is
//   printed, a list it cannot read, no repository or a git command that fails passes, or no list fails
//   seam=a git first on PATH that fails one command
//   no_claim=the owner's own list, and GitHub's issues and pull requests
test('scripts/check names each file, staged file and commit since the base that holds a listed name (in any letter case, as written), counts the paths that hold one, prints no name, says it skipped without a list and read no commit without a base, and fails on a list it cannot read, a tree that is no git repository and a git command that fails', () => {
  // Arrange
  const { root, base, list } = repositoryWithName()
  const commits = commitsSince(root, base)
  const folder = path.dirname(list)
  write(folder, { 'locked.txt': 'acme-secret\n', 'plain/a.txt': 'x\n' })
  chmodSync(path.join(folder, 'locked.txt'), 0o000)
  const realPath = process.env['PATH'] ?? ''
  const failing = (command: string): string => {
    const bin = tree()
    program(bin, 'git', [
      '#!/bin/bash',
      `for word in "$@"; do [ "$word" = ${command} ] && { echo "fatal: stand-in failure" >&2; exit 128; }; done`,
      `PATH='${realPath}' exec git "$@"`,
    ])
    return `${bin}:${realPath}`
  }
  const rule = `This repository is public: take out each name ${list} lists (examples use acme/shop)`
  const files = ['a.txt:1', 'hit.txt:2', 'staged.txt:1', pathsLine(root, list)]
  // Act
  const found = look(root, list, base)
  const withoutBase = look(root, list, 'no-such-base')
  vi.stubEnv('PATH', failing('grep'))
  const grepFails = look(root, list, base)
  vi.stubEnv('PATH', failing('log'))
  const logFails = look(root, list, base)
  vi.stubEnv('PATH', realPath)
  // Assert
  expect(commits).toHaveLength(5)
  expect(found).toEqual([...files, ...commits, rule])
  expect(listed(found)).toBe('dir-Acme-Secret/f.txt\n')
  expect(withoutBase).toEqual([
    'the commits were not read: no commit in common with no-such-base (DW_CHECK_BASE), or no no-such-base',
    ...files,
    rule,
  ])
  expect(look(root, path.join(folder, 'no-list.txt'), base)).toEqual([
    `skipped: no list of names to keep out at ${folder}/no-list.txt (one a line)`,
  ])
  expect(look(root, path.join(folder, 'locked.txt'), base)).toEqual([
    `the list of names to keep out, ${folder}/locked.txt, cannot be read`,
  ])
  expect(look(path.join(folder, 'plain'), list, base)).toEqual([
    `${folder}/plain is no git repository: nothing was read`,
  ])
  expect(grepFails).toEqual([`git grep could not read the files of ${root}`])
  expect(logFails).toEqual([`git log could not read the commits of ${root} since ${base}`])
  expect(stepOfCheck("this public repository: no name of the owner's other projects")).toBe(privateNames)
})

// Value: protects=issue 204: a list that holds only comments and blank lines, as one the owner has just begun, is skipped
//   fails_when=git grep is handed no pattern and stops (exit 128), and the step fails
test('scripts/check skips a list of names that holds only comments and blank lines, saying it holds no name, and passes', () => {
  // Arrange
  const { root, base, list } = repositoryWithName()
  write(path.dirname(list), {
    'none.txt': ['# Names of the other projects, one a line', '', '   ', '  # a comment after spaces'],
  })
  const none = path.join(path.dirname(list), 'none.txt')
  vi.stubEnv('DW_PRIVATE_NAMES', none)
  vi.stubEnv('DW_CHECK_BASE', base)
  const notes: string[] = []
  // Act
  const problems = privateNames(root, (line) => notes.push(line))
  // Assert
  expect(problems).toEqual([])
  expect(notes).toEqual([`skipped: ${none} holds no name`])
})

// Value: protects=issue 204: a list that is a link to a file that is gone cannot be read, so the names in it went unread
//   fails_when=the step takes the link for no list, says "skipped: no list" and passes
test('scripts/check fails on a list of names that is a link to a file that is gone, naming the list, and does not skip it', () => {
  // Arrange
  const { root, base, list } = repositoryWithName()
  const link = path.join(path.dirname(list), 'dangling.txt')
  symlinkSync(path.join(path.dirname(list), 'gone.txt'), link)
  // Act
  vi.stubEnv('DW_PRIVATE_NAMES', link)
  vi.stubEnv('DW_CHECK_BASE', base)
  const problems = privateNames(root, () => {})
  // Assert
  expect(problems).toEqual([`the list of names to keep out, ${link}, cannot be read`])
})

// Value: protects=issue 204: the command names the tree by its absolute path, whatever path the step was given
//   fails_when=run from another folder, it lists that folder's files, or none; no_claim=a path that holds a single quote
test('the command the private-names step gives lists the paths that hold a name from any folder, also for a tree given as .', () => {
  // Arrange
  const { root, base, list } = repositoryWithName()
  const relative = path.relative(process.cwd(), root)
  // Act
  const found = look(relative, list, base)
  // Assert
  expect(found).toContain(pathsLine(root, list))
  expect(listed(found)).toBe('dir-Acme-Secret/f.txt\n')
})

// Value: protects=issue 204: the step prints no name in two more ways: git grep names a file it cannot read, path and all,
//   and goes on; and a path can hold a name whose capital is outside ASCII in its other letter case
//   fails_when=git grep's errors are printed, a file it cannot read passes, or a name in its other letter case is found only
//   under a UTF-8 locale or not in a path
//   no_claim=a name that matches only by full case folding in a line that git grep reads (ß and SS)
test.each(['C', UTF8])(
  'scripts/check fails on a tracked file it cannot read without printing its path, and sets letter case aside outside ASCII too, under any locale, printing no name',
  (locale) => {
    // Arrange: a name with a capital outside ASCII, the same with each letter in its other case, and one in ASCII
    vi.stubEnv('LC_ALL', locale)
    const [upper, lower] = ['\u00DCber-acme', '\u00FCber-ACME']
    const list = path.join(tree({ 'names.txt': [upper!, 'acme-secret'] }), 'names.txt')
    const root = repository({ 'a.txt': 'clean\n' })
    gitIn(root, 'commit', '-q', '-m', 'base')
    const base = gitIn(root, 'rev-parse', 'HEAD')
    write(root, { [`${lower}/f.txt`]: `${upper} here\n`, 'notes.txt': `see ${lower}\n` })
    gitIn(root, 'add', '-A')
    gitIn(root, 'commit', '-q', '-m', 'a folder and a note')
    // In the index alone, and in the work tree alone: each of the two greps finds one
    write(root, { 'staged.txt': `staged ${lower}\n` })
    gitIn(root, 'add', 'staged.txt')
    write(root, { 'staged.txt': 'clean now\n', 'a.txt': `not staged: ${lower}\n` })
    const unread = repository({ 'acme-secret-notes/n.txt': 'x\n' })
    gitIn(unread, 'commit', '-q', '-m', 'base')
    chmodSync(path.join(unread, 'acme-secret-notes/n.txt'), 0o000)
    // Act
    const found = look(root, list, base)
    const notRead = look(unread, list)
    // Assert
    expect(found).toEqual([
      'a.txt:1',
      'notes.txt:1',
      'staged.txt:1',
      pathsLine(root, list),
      ...commitsSince(root, base),
      `This repository is public: take out each name ${list} lists (examples use acme/shop)`,
    ])
    expect(listed(found)).toBe(`${lower}/f.txt\n`)
    expect(notRead).toEqual([
      `git grep could not read every tracked file of ${unread} (its errors are not printed: a path may hold a name)`,
    ])
  },
)

// Value: protects=issue 204: a commit that adds a file whose path alone holds a name outside ASCII, and the one that takes
//   it out, are both named; and a list with a line that is not UTF-8 fails the step, for the names behind it went unread
//   fails_when=git log quotes the path ("\303\274…"), so neither commit is named; or the list is read as far as that line
//   no_claim=a path whose bytes are not UTF-8
test.each(['C', UTF8])(
  'scripts/check names the commits that add and take out a file whose path alone holds a name outside ASCII, and fails on a list with a line that is not UTF-8, under any locale, printing no name',
  (locale) => {
    // Arrange
    vi.stubEnv('LC_ALL', locale)
    const folder = tree({ 'names.txt': ['\u00DCber-acme'] })
    mkdirSync(path.join(folder, 'bytes'))
    runIn(folder, '/bin/bash', ['-c', String.raw`printf '\377\376\nacme-secret\n' > bytes/names.txt`])
    const root = repository({ 'a.txt': 'clean\n' })
    gitIn(root, 'commit', '-q', '-m', 'base')
    const base = gitIn(root, 'rev-parse', 'HEAD')
    write(root, { '\u00FCber-ACME.txt': 'x\n' })
    gitIn(root, 'add', '-A')
    gitIn(root, 'commit', '-q', '-m', 'add a file')
    gitIn(root, 'rm', '-q', '\u00FCber-ACME.txt')
    gitIn(root, 'commit', '-q', '-m', 'take it out')
    // Act
    const found = look(root, path.join(folder, 'names.txt'), base)
    const bytes = look(root, path.join(folder, 'bytes/names.txt'), base)
    // Assert
    expect(commitsSince(root, base)).toHaveLength(2)
    expect(found).toEqual([
      ...commitsSince(root, base),
      `This repository is public: take out each name ${folder}/names.txt lists (examples use acme/shop)`,
    ])
    expect(bytes).toEqual([
      `the list of names to keep out, ${folder}/bytes/names.txt, holds a line that is not UTF-8: no name was looked for`,
    ])
  },
)
