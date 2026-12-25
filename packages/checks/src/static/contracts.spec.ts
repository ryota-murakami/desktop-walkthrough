/** The checks that compare what two sides of the plugin say: Navigation, the Handout's contract, builds and pages. */
import { rmSync } from 'node:fs'
import path from 'node:path'

import { expect, test } from 'vitest'

import { ROOT } from '../lib/root.ts'
import { type Files, gitIn, repository, stepOfCheck, tree, write } from '../testing/tree.ts'
import { committedBuilds } from './builds.ts'
import { handoutContract } from './handoutContract.ts'
import { navigationSources } from './navigation.ts'
import { pageScripts } from './pages.ts'

const BASH_DW = [
  'write_status() {',
  '  local tmp="" path="$DW_HOME/status.txt"',
  `  printf '%s\\n' "$2" > "$tmp"`,
  '  mv -f "$tmp" "$path"',
  '}',
  '  write_status starting "開始します"',
  '  write_status narration "$line"',
  '  write_status chatQuestion "$question"',
]
const STATUS_MODULE = [
  'export function writeStatus(dw: Dw, _template: StatusTemplate, text: string): boolean {',
  "  return works(() => replaceFile(path.join(dw.paths.home, 'status.txt'), text))",
  '}',
]
const NAVIGATION: Files = {
  'hud/NavigationRules.swift': [
    'case .bar: return [.init("starting", x), .init("narration", x), .init("chatQuestion", x)]',
    'case .mirror: return [.init("emptyAnswer", x), .init("open", x)]',
    'case .explainer: return [.init("reading", x)]',
    'case .note: return []',
    'case .preview: return []',
  ],
  'packages/protocol/src/index.ts': ["state: z.enum(['empty', 'open']),"],
  'explainer/page.html': ['<div data-state="reading"></div>'],
  'packages/mirror/src/Answers.tsx': ['<div data-state={current.state}></div>'],
}

// Value: protects=Navigation outside Swift: every line dw writes on the Status bar, in both of its languages, and every
//   state of an Answer has its row
//   fails_when=such a line or state has no row, a page gains a literal data-state without one, a call names no template, or
//   dw writes status.txt in another way
//   why_new=nothing ran this step on a broken tree; no_claim=the states the pages show with hidden and classes
test('scripts/check names a Status bar line, an Answer state and a data-state of a page that Navigation has no row for', () => {
  // Arrange
  const bash = { ...NAVIGATION, 'scripts/dw': BASH_DW }
  const typescript = {
    ...NAVIGATION,
    'packages/dw/src/narration/status.ts': STATUS_MODULE,
    'packages/dw/src/go/command.ts': [
      "writeStatus(dw, 'starting', '開始します')",
      "if (!writeStatus(dw, 'narration', line)) return 1",
      'writeStatus(',
      '  dw,',
      "  'chatQuestion',",
      '  question,',
      ')',
    ],
  }
  // Act and assert
  expect(navigationSources(tree(bash))).toEqual([])
  expect(navigationSources(tree(typescript))).toEqual([])
  expect(navigationSources(tree({ ...bash, ...typescript }))).toEqual([])
  expect(
    navigationSources(
      tree({
        ...bash,
        'scripts/dw': [
          ...BASH_DW,
          '  write_status paused "止まっています"',
          '  write_status "$template" "$line"',
          '  echo "$line" > "$DW_HOME/status.txt"',
        ],
        'packages/protocol/src/index.ts': ["state: z.enum(['empty', 'open', 'sent']),"],
        'explainer/note.html': ['<div data-state="kept"></div>'],
      }),
    ),
  ).toEqual([
    'scripts/dw: write Status bar lines through the atomic write_status publisher',
    'scripts/dw: name a Navigation row for each write_status call',
    'bar Navigation row missing for paused',
    'mirror Navigation row missing for sent',
    'note Navigation row missing for kept',
  ])
  expect(
    navigationSources(
      tree({
        ...typescript,
        'packages/dw/src/go/command.ts': [
          "writeStatus(dw, 'starting', '開始します')",
          "writeStatus(dw, 'paused', '止まっています')",
          'writeStatus(dw, template, line)',
          "writeFileSync(path.join(dw.paths.home, 'status.txt'), line)",
        ],
      }),
    ),
  ).toEqual([
    'packages/dw/src/go/command.ts:4: write Status bar lines through writeStatus',
    'packages/dw/src/go/command.ts:3: name a Navigation row for each writeStatus call',
    'bar Navigation row missing for paused',
    'Missing status template narration',
    'Missing status template chatQuestion',
  ])
  expect(navigationSources(ROOT)).toEqual([])
  expect(stepOfCheck('Navigation covers Status bar lines and web states')).toBe(navigationSources)
})

const HANDOUT: Files = {
  'packages/handout/src/contract.ts': [
    'export const HANDOUT_HEAD =',
    `  '<!doctype html>\\n<html lang="ja">'`,
    'export const handoutCodeSchema = z.enum([',
    "  'HANDOUT_RENDERER',",
    "  'HANDOUT_BUSY',",
    '])',
  ],
  'packages/handout/src/constants.ts': [
    'export const PAGE_RENDER_LIMIT_MS = 30_000',
    'export const RUN_LIMIT_MS = 600_000',
  ],
  'packages/handout/src/builder/build.ts': ["fail('HANDOUT_BUSY')"],
  'handout/main.swift': [
    String.raw`let handoutHead = "<!doctype html>\n<html lang=\"ja\">"`,
    'fail("HANDOUT_RENDERER")',
  ],
  'references/handout.md': ['| `HANDOUT_RENDERER` | run it again |', '| `HANDOUT_BUSY` | wait |'],
  'scripts/dw': [
    'HANDOUT_PAGE_LIMIT_MS=30000',
    'HANDOUT_RUN_LIMIT_MS=600000',
    `HANDOUT_HEAD='<!doctype html>`,
    `<html lang="ja">'`,
    '  handout_fail HANDOUT_BUSY "another export runs"',
  ],
}
const HANDOUT_IN_TYPESCRIPT = [
  'export const HANDOUT_PAGE_LIMIT_MS = 30_000',
  'const HANDOUT_RUN_LIMIT_MS = 600_000',
  `const HANDOUT_HEAD = '<!doctype html>\\n<html lang="ja">'`,
  "fail('HANDOUT_BUSY', `${HANDOUT_HEAD}`)",
]

// Value: protects=dw handout's stable codes are one list (A5): the contract's enum, the table of references/handout.md and
//   every code dw, the renderer and the builder raise; and the time limits and the first bytes of a Handout are one
//   fails_when=a code is raised that the contract does not know, the table misses one, or a limit or the head differs in one
//   of the languages of dw; why_new=nothing ran this step on a broken tree
test('scripts/check names a Handout code, a time limit and a head on which dw, the renderer, the builder and references/handout.md differ', () => {
  // Arrange
  const typescript = {
    ...HANDOUT,
    'scripts/dw': '',
    'packages/dw/src/handout/command.ts': HANDOUT_IN_TYPESCRIPT,
  }
  // Act and assert
  expect(handoutContract(tree(HANDOUT))).toEqual([])
  expect(handoutContract(tree(typescript))).toEqual([])
  expect(
    handoutContract(
      tree({
        ...HANDOUT,
        'references/handout.md': ['| `HANDOUT_RENDERER` | run it again |', '| `HANDOUT_GONE` | - |'],
        'packages/dw/src/handout/command.ts': [
          'const HANDOUT_PAGE_LIMIT_MS = 20_000',
          'const HANDOUT_RUN_LIMIT_MS = 600_000',
          `const HANDOUT_HEAD = '<html>'`,
          "fail('HANDOUT_UNKNOWN')",
        ],
      }),
    ),
  ).toEqual([
    "references/handout.md's code table and contract.ts differ:",
    'contract.ts alone: HANDOUT_BUSY',
    'references/handout.md alone: HANDOUT_GONE',
    'codes raised but not in contract.ts: HANDOUT_UNKNOWN',
    'the time limits differ between packages/dw/src (page 20000, run 600000) and constants.ts (page 30000, run 600000)',
    'the Handout head differs between contract.ts and packages/dw/src:',
    String.raw`  "<!doctype html>\n<html lang=\"ja\">"`,
    '  "<html>"',
  ])
  expect(handoutContract(tree({ ...HANDOUT, 'scripts/dw': '' }))).toEqual([
    'no source of dw names HANDOUT_PAGE_LIMIT_MS and HANDOUT_RUN_LIMIT_MS',
    'no source of dw names HANDOUT_HEAD',
  ])
  expect(handoutContract(ROOT)).toEqual([])
  expect(stepOfCheck('Handout: codes, references/handout.md table and marker agree')).toBe(handoutContract)
})

// Value: protects=the HUD and dw load packages/<name>/dist as committed (eng D4): a build that changed one fails, also one
//   that is new or gone; a copy of the plugin inside another repository is left out, and says so
//   fails_when=a source is changed and its build never committed, and the step passes; or the step looks at the outer
//   repository; why_new=only the copy in another repository had a case
test('scripts/check names a committed build that a fresh one changed, and looks at none in a copy inside another repository', () => {
  // Arrange
  const root = repository({ 'packages/mirror/dist/index.html': 'one\n', 'packages/dw/dist/dw.mjs': 'one\n' })
  gitIn(root, 'commit', '-q', '-m', 'the builds')
  const outer = repository({ 'vendor/copy/packages/mirror/dist/index.html': 'one\n' })
  const notes: string[] = []
  // Act and assert
  expect(committedBuilds(root, () => {})).toEqual([])
  write(root, { 'packages/mirror/dist/index.html': 'two\n', 'packages/debug/dist/debug.mjs': 'new\n' })
  rmSync(path.join(root, 'packages/dw/dist'), { recursive: true })
  expect(committedBuilds(root, () => {})).toEqual([
    ' D packages/dw/dist/dw.mjs',
    ' M packages/mirror/dist/index.html',
    '?? packages/debug/dist/',
    'the committed build differs from a fresh one: commit packages/<name>/dist with its source (pnpm build rebuilds it)',
  ])
  expect(committedBuilds(path.join(outer, 'vendor/copy'), (line) => notes.push(line))).toEqual([])
  expect(notes).toEqual([
    `skipped: this copy of the skill is not at the root or skills/desktop-walkthrough of its git repository (${outer})`,
  ])
  expect(stepOfCheck('committed builds match their sources (packages/*/dist)')).toBe(committedBuilds)
})

// Value: protects=an inline script of a page template runs only in the HUD's web views, so a slip in it is seen late
//   fails_when=a script that does not parse passes; or a library, data or the script of another type is taken for one
//   why_new=nothing ran this step on a broken tree
test('scripts/check names the inline script of a page that does not parse, with its line', () => {
  // Arrange
  const root = tree({
    'explainer/page.html': [
      '<script src="library.js">not read (</script>',
      '<script type="application/json">{ "data": 1 }</script>',
      '<script>const fine = 1</script>',
      '<script>',
      '  const open = (',
      '</script>',
    ],
  })
  // Act
  const [problem = '', ...more] = pageScripts(root)
  // Assert
  expect(problem).toMatch(/^explainer\/page\.html:[56]\n[\s\S]*SyntaxError/)
  expect(more).toEqual([])
  expect(pageScripts(ROOT)).toEqual([])
  expect(stepOfCheck('page templates: inline scripts parse')).toBe(pageScripts)
})
