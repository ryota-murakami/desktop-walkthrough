import { existsSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import path from 'node:path'

import type { StandInHud } from '../testing/hud.ts'
import { makeScratch, type Scratch } from '../testing/scratch.ts'
import type { DiffPage } from './page.ts'
import type { DiffRecord } from './store.ts'

export const PULL_REQUEST = 'https://github.com/acme/shop/pull/42'
export const HEAD = '0123456789abcdef0123456789abcdef01234567'
/** Leaves the one test file of the pull request out. */
export const WITHOUT_SPECS = ['--exclude', '**/*.spec.*']

const longPatch = ['@@ -0,0 +1,1699 @@', ...Array.from({ length: 1699 }, (_, at) => `+\tline ${at + 1};`)]

/**
 * The six files of pull request 42 of acme/shop on two pages of GitHub's list, in GitHub's shapes (read from its API on
 * 2026-12-22). The form's diff holds what could end the page's block or its script, and a link to another file; the long one
 * has 1,700 lines; the picture has no patch.
 */
const FILES = [
  [
    {
      filename: 'src/ItemForm.tsx',
      status: 'added',
      additions: 4,
      deletions: 0,
      patch:
        '@@ -0,0 +1,4 @@\n+const form = 1\n+</script><!-- hud-only -->\n+```\n+// https://github.com/acme/other/blob/main/a.ts#L1',
    },
    {
      filename: 'src/new/ItemModal.tsx',
      previous_filename: 'src/old/ItemModal.tsx',
      status: 'renamed',
      additions: 0,
      deletions: 0,
    },
    { filename: 'src/gone.ts', status: 'removed', additions: 0, deletions: 1, patch: '@@ -1 +0,0 @@\n-gone' },
  ],
  [
    {
      filename: 'src/long.ts',
      status: 'added',
      additions: 1699,
      deletions: 0,
      patch: longPatch.join('\n'),
    },
    { filename: 'public/item.png', status: 'modified', additions: 0, deletions: 0 },
    {
      filename: 'ItemForm.spec.tsx',
      status: 'added',
      additions: 9,
      deletions: 0,
      patch: '@@ -0,0 +1 @@\n+test',
    },
  ],
]

/** The three actions that use every file of it but the test file. */
export const ACTIONS = [
  {
    title: '「＋ 商品を追加」を押す',
    spec: '必須は商品名だけ。',
    files: [
      { path: 'src/ItemForm.tsx', role: 'フォーム' },
      { path: 'src/new/ItemModal.tsx', role: 'モーダル' },
    ],
  },
  {
    title: '鉛筆を押す',
    spec: '同じフォームで直す。',
    files: [
      { path: 'src/ItemForm.tsx', role: 'フォーム' },
      { path: 'src/long.ts', role: '一覧\nの行', at: '\tline 900;' },
    ],
  },
  {
    title: '画面に出ないもの',
    spec: '消したファイルと画像。',
    files: [
      { path: 'src/gone.ts', role: '使わなくなった' },
      { path: 'public/item.png', role: '画像' },
    ],
  },
]

/** A walkthrough kept in the Record `diff`, and GitHub with the pull request behind a stand-in gh. */
export function pullRequestIsThere(): { scratch: Scratch; hud: StandInHud; map: string } {
  const scratch = makeScratch()
  scratch.own()
  scratch.record('diff')
  scratch.program('curl', 'exit 22')
  const at = path.join(scratch.folder, 'github')
  const pr = {
    title: '商品を追加できるようにする',
    changed_files: 6,
    head: { sha: HEAD },
    base: { sha: 'b' },
  }
  scratch.writeAt(path.join(at, 'pr.json'), JSON.stringify(pr))
  scratch.writeAt(path.join(at, 'files.json'), JSON.stringify(FILES))
  // With a next.json the pull request gets a push while its files are read. GitHub reads an owner in any letter case
  scratch.program(
    'gh',
    `cd '${at}'
shopt -s nocasematch
case "\${!#}" in
  repos/acme/shop/pulls/42) cat pr.json ;;
  'repos/acme/shop/pulls/42/files?per_page=100') cat files.json; [ ! -f next.json ] || mv next.json pr.json ;;
  *) echo '{"message":"Not Found","status":"404"}'; echo 'gh: Not Found (HTTP 404)' >&2; exit 1 ;;
esac`,
  )
  const hud = scratch.hud()
  showsPages(scratch, hud)
  return { scratch, hud, map: writeMap(scratch, { steps: ACTIONS }) }
}

/** The same once dw diff open has read it. */
export async function pullRequestIsOpen(): Promise<{ scratch: Scratch; hud: StandInHud; map: string }> {
  const there = pullRequestIsThere()
  const { status, output } = await openPullRequest(there.scratch, there.map)
  if (status !== 0) throw new Error(`dw diff open: ${output}`)
  return there
}

export const openPullRequest = (scratch: Scratch, map: string): ReturnType<Scratch['dw']> =>
  scratch.dw('diff', 'open', PULL_REQUEST, '--map', map, ...WITHOUT_SPECS)

/** Writes the file of actions: the value as JSON, or a text as it is. Gives its path. */
export function writeMap(scratch: Scratch, value: unknown): string {
  const text = typeof value === 'string' ? value : JSON.stringify(value)
  return scratch.writeAt(path.join(scratch.folder, 'map.json'), text)
}

/** Changes what GitHub answers for the pull request, or with `next.json` what it answers from the second look on. */
export function changePullRequest(scratch: Scratch, over: object, name = 'pr.json'): void {
  const at = path.join(scratch.folder, 'github')
  const pr = JSON.parse(readFileSync(path.join(at, 'pr.json'), 'utf8')) as object
  scratch.writeAt(path.join(at, name), JSON.stringify({ ...pr, ...over }))
}

/** What the panel reports of the pages it draws from now on. */
export interface PanelReport {
  errors: string[]
}

/**
 * The HUD's Explainer reports each page of dw explain as drawn, under the id of its build. Gives what it says of the pages: a
 * test writes a problem in there.
 */
function showsPages(scratch: Scratch, hud: StandInHud): PanelReport {
  const report: PanelReport = { errors: [] }
  reports.set(hud, report)
  hud.also(() => {
    const folder = scratch.at('explain/pages')
    if (!existsSync(folder)) return
    for (const name of readdirSync(folder).filter((one) => /^[0-9]+\.html$/.test(one))) {
      const [, buildId] = /"buildId":"([^"]+)"/.exec(readFileSync(path.join(folder, name), 'utf8')) ?? []
      const file = `explain/rendered/${buildId}.json`
      if (buildId === undefined || reported.has(file)) continue
      reported.add(file)
      const page = Number.parseInt(name, 10)
      const part = scratch.write(
        'explain/rendered/.part',
        JSON.stringify({ type: 'rendered', page, diagrams: 0, ...report, buildId }),
      )
      renameSync(part, scratch.at(file))
    }
  })
  return report
}

const reported = new Set<string>()
const reports = new WeakMap<StandInHud, PanelReport>()

/** The panel meets a problem in every page from now on. */
export function breakPages(hud: StandInHud, error: string): void {
  reports.get(hud)?.errors.push(error)
}

/** The Record's diff.json; undefined when there is none. */
export function diffOf(scratch: Scratch): DiffRecord | undefined {
  const file = path.join(scratch.records, 'diff/diff.json')
  return existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as DiffRecord) : undefined
}

export function writeDiff(scratch: Scratch, over: Partial<DiffRecord>): void {
  writeFileSync(path.join(scratch.records, 'diff/diff.json'), JSON.stringify({ ...diffOf(scratch), ...over }))
}

/** The Markdown of page N as the Record keeps it. */
export function recordedPage(scratch: Scratch, n: number): string {
  const folder = path.join(scratch.records, 'diff/pages')
  const name = readdirSync(folder).find((one) => one.startsWith(`${String(n).padStart(2, '0')}-`))
  return readFileSync(path.join(folder, name ?? ''), 'utf8')
}

/** The data of the Diff page N, as the page's script reads it. */
export const pageOf = (scratch: Scratch, n: number): DiffPage =>
  JSON.parse(recordedPage(scratch, n).split('\n')[1]!) as DiffPage
