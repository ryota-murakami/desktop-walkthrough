import { existsSync, readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'

import { beforeEach, describe, expect, test } from 'vitest'

import { ROOT } from '../lib/root.ts'
import { gitIn, tree } from '../testing/tree.ts'
import { buildPages, keepTree, showNote, writeCode } from './previewFixture.ts'

const PAGES = [
  { number: 1, title: 'コードプレビューの確認', markdown: 'fixtures/code-preview/page-1.md' },
  { number: 2, title: '縦に長いページ', markdown: 'fixtures/code-preview/page-2.md' },
]

/** The data of a page that dw built. */
const dataOf = (page: string): unknown =>
  JSON.parse(/<script id="dw-data"[^>]*>\n([^\n]*)\n<\/script>/.exec(page)?.[1] ?? 'null')

describe.runIf(process.platform === 'darwin')('the fixture of the preview checks', () => {
  beforeEach(() => {
    process.env['DW_TOOLS'] = path.join(ROOT, 'scripts/test-tools')
  })

  // Value: protects=scripts/hud-preview-check and scripts/hud-preview-pointer-check show the pages that dw itself builds, and
  //   begin beside nothing else of a walkthrough
  //   fails_when=dw explain takes other arguments, waits for a panel or leaves files behind that the HUD reads as a
  //   walkthrough's; or the page of a Note loses its place for the data
  //   why_new=the two checks run in the VM and by hand alone; no_claim=what the HUD draws
  test("the fixture of the preview checks holds the pages of dw explain, a Note's page and the code of the links, and no other trace of a walkthrough", async () => {
    // Arrange
    const scratch = tree()
    const read = (name: string) => readFileSync(path.join(scratch, 'explain', name), 'utf8')
    // Act
    const missing = await buildPages(scratch, PAGES)
    writeCode(scratch, 'shown')
    const noted = await showNote(scratch, 'The Note of this test')
    // Assert
    expect([Array.isArray(missing), noted]).toEqual([true, true])
    const index = JSON.parse(read('index.json')) as { current: number; pages: object[] }
    expect(index).toMatchObject({
      current: 1,
      pages: [
        { n: 1, title: 'コードプレビューの確認', step: 'preview check', file: 'pages/001.html' },
        { n: 2, title: '縦に長いページ', step: 'preview check', file: 'pages/002.html' },
      ],
    })
    expect(readdirSync(path.join(scratch, 'explain/pages')).toSorted()).toEqual(['001.html', '002.html'])
    expect(dataOf(read('pages/002.html'))).toEqual({
      n: 2,
      title: '縦に長いページ',
      step: 'preview check',
      markdown: readFileSync(path.join(ROOT, PAGES[1]!.markdown), 'utf8'),
    })
    const template = read('note-template.html')
    expect(template.split('<!--DW_DATA-->')).toHaveLength(2)
    expect(template).not.toContain('<!--DW_CODE_LINKS-->')
    expect(template).not.toContain('The Note of this test')
    for (const name of ['note.json', 'note.html', 'on-screen', 'steps']) {
      expect(existsSync(path.join(scratch, 'explain', name)), name).toBe(false)
    }
    for (const name of ['settings.json', 'status.txt', 'narration.log', 'note-state', 'hud.pid']) {
      expect(existsSync(path.join(scratch, name)), name).toBe(false)
    }
    const code = JSON.parse(read('code/index.json')) as { files: Record<string, { lines: number }> }
    expect(Object.values(code.files).map(({ lines }) => lines)).toEqual([581, 40])
  })

  // Value: protects=W74 reads the rows that dw itself writes for a clone with a linked worktree, and the first free numbers
  //   for its two files
  //   fails_when=dw note reads the links of its text otherwise, or the fixture's own files are gone after it
  //   why_new=as above; no_claim=what a press on the preview opens (W74)
  test('the fixture of hud-preview-check keeps what dw note writes for the links into a clone with a linked worktree', async () => {
    // Arrange
    const scratch = tree()
    const code = path.join(scratch, 'explain/code')
    await buildPages(scratch, PAGES)
    writeCode(scratch, 'every answer')
    // Act
    const broken = await keepTree(scratch)
    // Assert
    expect(broken).toBeUndefined()
    const [linked, head] = ['tree-commit', 'tree-head'].map((name) =>
      readFileSync(path.join(scratch, name), 'utf8').trim(),
    )
    const clone = path.join(scratch, 'repos/tree')
    const main = gitIn(clone, 'rev-parse', 'main')
    const { files } = JSON.parse(readFileSync(path.join(code, 'index.json'), 'utf8')) as {
      files: Record<string, object>
    }
    expect(Object.keys(files)).toHaveLength(17)
    expect(files[`acme/tree@${linked}:src/New.ts`]).toMatchObject({
      status: 'ok',
      file: '0010.txt',
      lines: 3,
    })
    expect(files[`acme/tree@${linked}:src/shared.ts`]).toMatchObject({ status: 'ok', file: '0011.txt' })
    expect(readFileSync(path.join(code, 'files/0010.txt'), 'utf8')).toBe('new 1\nnew 2\nnew 3\n')
    expect(readFileSync(path.join(code, 'worktrees.tsv'), 'utf8').trimEnd().split('\n').toSorted()).toEqual(
      [
        `acme/tree@${main}\t${clone}\trefs/heads/main`,
        `acme/tree@${head}\t${clone}-task\trefs/heads/task`,
        `acme/tree@${linked}\t${clone}-task\trefs/heads/task`,
      ].toSorted(),
    )
    expect(readFileSync(path.join(code, 'clones.tsv'), 'utf8')).toBe(`acme/tree\t${clone}\n`)
  })
})
