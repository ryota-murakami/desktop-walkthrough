// The Diff page of explainer/page.html (issue 228), in a DOM without layout
// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

import { type DiffPageData, type DiffPageFile, loadDiffPage } from './diffPage'
import { mountExplainerPage, unmountExplainerPage } from './explainerPage'

const { diffPage } = loadDiffPage()
const STARTED = Date.parse('2026-12-22T10:00:00Z')

/** One file of the pull request, with what a case changes. */
function file(changes: Partial<DiffPageFile>): DiffPageFile {
  return {
    path: 'src/NewItemModal.tsx',
    previous: null,
    additions: 2,
    deletions: 1,
    role: '開いたモーダル',
    again: false,
    link: 'https://github.com/acme/shop/blob/0123456789abcdef0123456789abcdef01234567/src/NewItemModal.tsx',
    url: 'https://github.com/acme/shop/pull/42/files#diff-1',
    lines: ['@@ -1,2 +1,3 @@', '-const a = 1', '+const a = 2', '+const b = 3'],
    above: 0,
    below: 0,
    focus: 2,
    ...changes,
  }
}

const THREE_FILES = [
  file({}),
  file({
    path: 'src/ItemForm.tsx',
    role: '追加と編集で共通のフォーム',
    again: true,
    lines: ['@@ -0,0 +1 @@', '+form'],
  }),
  file({ path: 'src/saveItem.ts', role: '保存の API を呼ぶ', lines: ['@@ -0,0 +1 @@', '+save'] }),
]

/** Put a Diff page into the document and start it, as the page's main script does. */
function show(changes: Partial<DiffPageData> = {}, options: { handout?: boolean } = {}): HTMLElement {
  const data: DiffPageData = {
    title: '「＋ 商品を追加」を押す',
    spec: '必須は商品名だけ。40 文字まで。',
    total: 54,
    before: 20,
    excluded: 12,
    startedAt: STARTED,
    pace: 2,
    files: THREE_FILES,
    ...changes,
  }
  const page = diffPage(JSON.stringify(data), options)
  document.body.replaceChildren(page.section)
  page.start()
  return page.section
}

const count = (page: HTMLElement) => page.querySelector('.diff-count b')?.textContent
const marks = (page: HTMLElement) =>
  Array.from(page.querySelectorAll('.diff-files .diff-name'), (name) => name.textContent)
const diff = (page: HTMLElement) => page.querySelector('.diff-lines')?.textContent

beforeEach(() => {
  vi.useFakeTimers({ now: STARTED })
})
afterEach(() => {
  vi.useRealTimers()
  unmountExplainerPage()
})

describe('Diff page', () => {
  // Value: protects=the files come out one by one and the count follows; fails_when=they come at once, a file an earlier
  //   action showed counts again, or the count lags; no_claim=how it looks: jsdom lays nothing out
  test('shows one more file every pace and counts each file of the pull request once', () => {
    // Arrange
    const page = show()
    // Assert: the first file is out at once
    expect(marks(page)).toEqual(['✓ NewItemModal.tsx', '○ ItemForm.tsx', '○ saveItem.ts'])
    expect(count(page)).toBe('21')
    expect(page.querySelector('.diff-count')?.textContent).toBe('21/ 54 ファイル 見たほか 12 ファイルは除外')
    // Act: the second file, which an earlier action already counted
    vi.advanceTimersByTime(2000)
    // Assert
    expect(count(page)).toBe('21')
    expect(diff(page)).toContain('+form')
    // Act: the third
    vi.advanceTimersByTime(2000)
    // Assert
    expect(marks(page)).toEqual(['✓ NewItemModal.tsx', '✓ ItemForm.tsx', '✓ saveItem.ts'])
    expect(count(page)).toBe('22')
    expect(diff(page)).toContain('+save')
  })

  // Value: protects=a resumed page and one paged back to show their end at once; fails_when=they play again from the first
  //   file; no_claim=that dw brings the page back (scripts/dw-check)
  test('opens in its final state when its time has passed', () => {
    // Arrange
    vi.setSystemTime(STARTED + 86_400_000)
    // Act
    const page = show()
    // Assert
    expect(marks(page)).toEqual(['✓ NewItemModal.tsx', '✓ ItemForm.tsx', '✓ saveItem.ts'])
    expect(count(page)).toBe('22')
  })

  // Value: protects=the reader reads a file again while the others go on; fails_when=the clock takes the diff away from
  //   the reader, or a press changes the count; no_claim=that the app keeps the keyboard (the panel never becomes key)
  test('keeps the diff of the file the reader pressed while the count goes on', () => {
    // Arrange
    const page = show()
    vi.advanceTimersByTime(2000)
    // Act
    page.querySelectorAll<HTMLButtonElement>('.diff-files button')[0]?.click()
    // Assert
    expect(diff(page)).toContain('+const b = 3')
    expect(count(page)).toBe('21')
    // Act
    vi.advanceTimersByTime(2000)
    // Assert
    expect(diff(page)).toContain('+const b = 3')
    expect(count(page)).toBe('22')
  })

  // Value: protects=a file that is not out yet cannot be opened; fails_when=a press shows it before its turn;
  //   no_claim=none beyond protects
  test('leaves a file that is not out yet closed', () => {
    // Arrange
    const page = show()
    // Act
    page.querySelectorAll<HTMLButtonElement>('.diff-files button')[2]?.click()
    // Assert
    expect(diff(page)).toContain('+const b = 3')
  })

  // Value: protects=text of a diff never runs and never becomes an element; fails_when=it is set as HTML;
  //   no_claim=the JSON's way through Markdown (scripts/dw-check)
  test('shows HTML in a diff as text', () => {
    // Arrange
    const line = '+<img src=x onerror="alert(1)"></script><b>`</b>```'
    // Act
    const page = show({ files: [file({ lines: [line], focus: 0 })] })
    // Assert
    expect(diff(page)).toBe(`${line}\n`)
    expect(page.querySelector('.diff-lines img, .diff-lines b')).toBeNull()
  })

  // Value: protects=the reader learns why a file has no diff, and how many lines are left out;
  //   fails_when=the pane is empty or says the wrong reason; no_claim=that GitHub leaves `patch` out in these cases
  test('says why a file has no diff and how many lines it leaves out', () => {
    // Act
    const tooLarge = show({ files: [file({ lines: null, additions: 5961 })] }).textContent
    const picture = show({ files: [file({ lines: null, additions: 0, deletions: 0 })] }).textContent
    const renamed = show({
      files: [file({ lines: null, additions: 0, deletions: 0, previous: 'src/OldModal.tsx' })],
    })
    const renamedText = renamed.textContent
    const cut = diff(show({ files: [file({ above: 120, below: 1180 })] }))
    // Assert
    expect(tooLarge).toContain('大きすぎるため、GitHub がこのファイルの diff を返しません')
    expect(picture).toContain(
      '変わった行はありません（画像などのバイナリ、空のファイル、または権限だけの変更です）',
    )
    expect(renamedText).toContain('OldModal.tsx → NewItemModal.tsx')
    expect(renamedText).toContain('名前だけの変更です：src/OldModal.tsx → src/NewItemModal.tsx')
    expect(cut).toContain('… 上の 120 行は GitHub で')
    expect(cut).toContain('… 下の 1180 行は GitHub で')
  })

  // Value: protects=a removed file gives no code link that leads nowhere; fails_when=its path is a link;
  //   no_claim=what a click opens (the HUD's)
  test('links a file at the head commit, and a removed file only to the Diff', () => {
    // Act
    const kept = Array.from(show().querySelectorAll('.diff-head a'), (link) => link.getAttribute('href'))
    const removed = show({ files: [file({ link: null })] })
    // Assert
    expect(kept).toEqual([
      'https://github.com/acme/shop/blob/0123456789abcdef0123456789abcdef01234567/src/NewItemModal.tsx',
      'https://github.com/acme/shop/pull/42/files#diff-1',
    ])
    expect(Array.from(removed.querySelectorAll('.diff-head a'), (link) => link.textContent)).toEqual([
      'GitHub の Diff',
    ])
  })

  // Value: protects=a colleague who opens the Handout sees every file; fails_when=only the file on show is written, or a
  //   button that does nothing; no_claim=the export (scripts/handout-check)
  test('lists every file with its diff in a Handout', () => {
    // Act
    const page = show({}, { handout: true })
    // Assert
    expect(count(page)).toBe('22')
    expect(Array.from(page.querySelectorAll('.diff-lines'), (lines) => lines.textContent)).toEqual([
      '@@ -1,2 +1,3 @@\n-const a = 1\n+const a = 2\n+const b = 3\n',
      '@@ -0,0 +1 @@\n+form\n',
      '@@ -0,0 +1 @@\n+save\n',
    ])
    expect(page.querySelector('button')).toBeNull()
  })
})

describe('A page with a diff-page block', () => {
  /** What marked makes of the block, beside the diagram the page's stand-in needs. */
  const html = (json: string) => {
    const holder = document.createElement('div')
    holder.innerHTML =
      '<pre><code class="language-diff-page"></code></pre><pre><code class="language-mermaid">graph TD</code></pre>'
    const block = holder.querySelector('.language-diff-page')
    if (block) block.textContent = json
    return holder.innerHTML
  }

  // Value: protects=the main script draws the block and reports no error; fails_when=the block stays JSON on screen;
  //   no_claim=the HUD's web view; marked and mermaid are stand-ins
  test('draws the Diff page in the Explainer and reports no problem', async () => {
    // Arrange
    vi.useRealTimers()
    const data = {
      title: '保存',
      spec: '一覧に出る',
      total: 3,
      before: 0,
      excluded: 0,
      startedAt: 0,
      pace: 2,
      files: THREE_FILES,
    }
    // Act
    const page = mountExplainerPage(html(JSON.stringify(data)))
    await page.finishDiagrams()
    // Assert
    expect(document.querySelector('#content .diff-page h1')?.textContent).toBe('保存')
    expect(page.posted).toContainEqual(expect.objectContaining({ type: 'rendered', errors: [] }))
  })

  // Value: protects=dw hears that a page is broken instead of the reader finding JSON; fails_when=the error is swallowed or
  //   stops the page's script; no_claim=none beyond protects
  test('reports a block it cannot read', async () => {
    // Arrange
    vi.useRealTimers()
    // Act
    const page = mountExplainerPage(html('{"files":[]}'))
    await page.finishDiagrams()
    // Assert
    expect(page.posted).toContainEqual(
      expect.objectContaining({ type: 'rendered', errors: ['diff-page: not the data of a Diff page'] }),
    )
  })
})
