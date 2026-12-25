import { readFileSync } from 'node:fs'
import path from 'node:path'

import { expect, test } from 'vitest'

import { filesIn, filesUnder, isTest, linesOf, readIn } from './lib/files.ts'
import { ROOT } from './lib/root.ts'
import { sourceWithImports } from './static/source.ts'
import { gitIn, runIn } from './testing/tree.ts'

const workflow = (name: string): string =>
  readFileSync(path.join(ROOT, '.github/workflows', `${name}.yml`), 'utf8')

/** The patterns that push and pull_request of a workflow share, under an anchor. */
function paths(text: string, anchor: string): string[] {
  const shared = new RegExp(
    String.raw`^on:\n  push:\n    branches: \[main\]\n    paths: &${anchor}\n((?: +(?:- |#).*\n)+)  pull_request:\n    branches: \[main\]\n    paths: \*${anchor}$`,
    'm',
  )
  return linesOf(shared.exec(text)?.[1] ?? '')
    .filter((line) => !/^ *#/.test(line))
    .map((line) => {
      const pattern = /^ +- (?:'([^']+)'|"([^"\\]+)"|([^\s'"!*&#][^\s#]*)) *(?:#.*)?$/.exec(line)
      if (!pattern) throw new Error(`a pattern this test cannot read: ${line}`)
      return (pattern[1] ?? pattern[2] ?? pattern[3])!
    })
}

/** Whether a change of the files starts the workflow, as GitHub documents it: the last pattern that matches a file decides. */
function starts(patterns: readonly string[], ...files: string[]): boolean {
  return files.some((file) => {
    let counts = false
    for (const pattern of patterns) {
      const glob = pattern.replace(/^!/, '')
      const parts = glob
        .split(/(\*\*|\*)/)
        .map((part) =>
          part === '**'
            ? '.*'
            : part === '*'
              ? '[^/]*'
              : part.replaceAll(/[.+?^${}()|[\]\\]/g, String.raw`\$&`),
        )
      if (new RegExp(`^${parts.join('')}$`).test(file)) counts = !pattern.startsWith('!')
    }
    return counts
  })
}

/** Every document whose name stands in a test of the HUD, or in a script that runs one, outside a comment. */
function documentsTheTestsRead(): string[] {
  const code = [
    ...filesUnder(ROOT, 'hud-tests', (file) => file.endsWith('.swift')).map((file) => readIn(ROOT, file)!),
    ...filesIn(ROOT, 'scripts', '')
      .filter((file) => file.startsWith('scripts/hud-'))
      // The text that -h prints sends a person to a document
      .map((file) => sourceWithImports(ROOT, file).replaceAll(/^const USAGE = `(?:[^`\\]|\\.)*`$/gms, '')),
  ]
    .flatMap(linesOf)
    .filter((line) => !/^\s*(?:\/\/|#|\*|\/\*)/.test(line))
    .join('\n')
  return gitIn(ROOT, 'ls-files', '*.md', ':!fixtures')
    .split('\n')
    .filter((file) => {
      const name = file.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`)
      // At the root a name counts where a path begins: "README.md" and ./README.md, not https://github.com/…/README.md
      return new RegExp(String.raw`(?:^|[\s"'(<>=]|\./)${name}(?![\w./-])`, 'm').test(code)
    })
}

// Value: protects=issue 269: a change of the documents alone starts no macOS job, and a change of anything else starts them
//   all: code, a .md beside the code or among the test data, and the documents the HUD's tests read. The workflow docs
//   starts for every .md, for a pull request and on main
//   fails_when=a ! wins over what comes behind it, a .md that a check of the sources or Prettier reads counts as a document,
//   a test begins to read another document and the workflow does not name it, or a workflow leaves out push or pull_request
//   no_claim=GitHub's own matcher, and a test that builds a document's name from parts
test("CI's macOS jobs start for code, for a .md beside it or among the test data and for each document a test of the HUD reads, and not for the other documents", () => {
  // Arrange
  const code = paths(workflow('desktop-walkthrough'), 'code')
  const documents = [
    'SKILL.md',
    'README.md',
    'GLOSSARY.md',
    'references/pitfalls.md',
    'docs/adr/0002-the-input-box-is-native.md',
    'fixtures/skill-evals/tasks.json',
  ]
  const others = [
    'scripts/dw',
    'hud/Bar.swift',
    'scripts/rules',
    '.github/workflows/docs.yml',
    'fixtures/code-preview/page-1.md',
    'packages/mirror/README.md',
    'hud/README.md',
    'hooks/notes.md',
    '.claude/skills/verify-dw-explain-protocol/SKILL.md',
  ]
  // Act
  const read = documentsTheTestsRead()
  // Assert
  expect(documents.filter((file) => starts(code, file))).toEqual([])
  expect(others.filter((file) => !starts(code, file))).toEqual([])
  expect(starts(code, 'SKILL.md', 'scripts/dw')).toBe(true)
  expect(read).toContain('references/hud.md')
  expect(read.filter((file) => !starts(code, file))).toEqual([])
  expect(paths(workflow('docs'), 'documents')).toEqual(['**.md', 'fixtures/skill-evals/**'])
})

// Value: protects=issue 309: the checks run in CI under Node as they are, and a step that CI names is there
//   fails_when=a step of scripts/check gets another name, and the job that asks for it by the old one stops
//   why_new=CI cut the function out of the bash script before
test('each step that CI asks scripts/check for by its name is there', () => {
  // Arrange
  const calls = [...workflow('desktop-walkthrough').matchAll(/scripts\/check --only "([^"]+)"/g)]
  const steps = filesUnder(ROOT, 'packages/checks/src/check', (file) => !isTest(file))
    .map((file) => readIn(ROOT, file))
    .join('\n')
  // Assert
  expect(calls.length).toBeGreaterThan(0)
  for (const [, words] of calls) expect(steps).toContain(words)
})

// Value: protects=pull request 312's review: a type error is seen by whoever makes it: turbo runs the type check of a package
//   again when a file changes that the package reads outside its own folder
//   fails_when=@dw/checks imports a module of packages/dw that its task in turbo.json does not name: a change there that
//   breaks the checks passes as "cached", here and in CI
//   seam=the files that tsc itself lists for each package; no_claim=the inputs of the tests (those of @dw/checks and @dw/hud
//   are never cached)
test('turbo checks the types of a package again after a change of any file that they come from', () => {
  // Arrange
  const { tasks, globalDependencies } = JSON.parse(readFileSync(path.join(ROOT, 'turbo.json'), 'utf8')) as {
    tasks: Record<string, { cache?: boolean; inputs?: string[] }>
    globalDependencies: string[]
  }
  const places = filesUnder(ROOT, 'packages', (file) => /^packages\/[^/]+\/tsconfig\.json$/.test(file))
  const unnamed = places.map(path.dirname).flatMap((folder) => {
    const { name, dependencies, devDependencies } = JSON.parse(readIn(ROOT, `${folder}/package.json`)!) as {
      name: string
      dependencies?: Record<string, string>
      devDependencies?: Record<string, string>
    }
    const inputs = (tasks[`${name}#typecheck`]?.inputs ?? [])
      .filter((input) => input.startsWith('$TURBO_ROOT$/'))
      .map((input) => input.slice('$TURBO_ROOT$/'.length))
    // The build of a package that this one depends on comes first, and a change there makes this one run again too
    const known = Object.keys({ ...dependencies, ...devDependencies })
      .filter((other) => other.startsWith('@dw/'))
      .map((other) => `packages/${other.slice('@dw/'.length)}/**`)
    // Act
    const tsc = path.join(ROOT, folder, 'node_modules/typescript/bin/tsc')
    const { status, stdout } = runIn(path.join(ROOT, folder), process.execPath, [tsc, '--listFilesOnly'])
    expect(status, folder).toBe(0)
    return linesOf(stdout)
      .map((file) => path.relative(ROOT, path.resolve(ROOT, folder, file)))
      .filter((file) => !file.startsWith(`${folder}/`) && !file.includes('node_modules/'))
      .filter((file) => !starts([...inputs, ...known], file))
      .map((file) => `${name}: ${file}`)
  })
  // Assert
  expect(places).toContain('packages/checks/tsconfig.json')
  expect(unnamed).toEqual([])
  expect(globalDependencies).toContain('tsconfig.base.json')
})
