import { readFileSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'

import { describe, expect, test } from 'vitest'

import { exportRecord, goldenRecord, htmlOf, makeRendererScratch } from './testing.ts'

/** Takes the pages of a golden Record away, for a test that writes its own. */
function withoutPages(record: string): string {
  const pages = path.join(record, 'pages')
  rmSync(pages, { recursive: true })
  return pages
}

describe('exports: a Record becomes one Handout', () => {
  // Value: protects=dw handout as a whole, on a Record of three pages with two diagrams
  //   fails_when=the file is missing, the summary counts something else, or the journal does not say it
  test('a Record becomes one verified Handout with a summary line and a journal line (within 600 s)', async () => {
    // Arrange
    const scratch = makeRendererScratch()
    const record = goldenRecord(scratch, 'golden')
    const file = path.join(record, 'handout.html')
    const began = Date.now()
    // Act
    const { status, stdout } = await exportRecord(scratch, 'golden')
    // Assert
    expect(status).toBe(0)
    expect(stdout).toBe(
      `handout: record golden (${record})\nhandout: written ${file} (3 pages, 2 diagrams, 0 warnings)\n`,
    )
    expect(htmlOf(file)).toContain('<meta name="dw-handout" content="1">')
    expect(scratch.journal('golden')).toMatch(/^- \d\d:\d\d:\d\d 📤 Handout → .*\/golden\/handout\.html$/m)
    expect(Date.now() - began).toBeLessThan(600_000)
  })

  // Value: protects=a diagram keeps the colours and lines Mermaid gave it: its style rules name the id of its own svg
  //   fails_when=WebKit's parser reads back rules that name another id, and the sanitizer drops them
  test('both diagrams keep the style mermaid scoped to them', async () => {
    // Arrange
    const scratch = makeRendererScratch()
    const record = goldenRecord(scratch, 'styled')
    // Act
    await exportRecord(scratch, 'styled')
    // Assert: a flowchart's <style> is the first child of its svg, a sequence diagram's comes later
    const html = htmlOf(path.join(record, 'handout.html'))
    const ids = [...html.matchAll(/<svg[^>]*\bid="(p\d+-d\d+)"/g)].map(([, id]) => id!)
    expect(ids).toHaveLength(2)
    expect(ids.filter((id) => new RegExp(`<style>#${id}[ {]`).test(html))).toEqual(ids)
  })

  // Value: protects=a Handout can be made again: the file there is one, so it may go
  //   fails_when=dw takes its own Handout for another program's file
  test('exporting again replaces the earlier Handout', async () => {
    // Arrange
    const scratch = makeRendererScratch()
    const file = path.join(goldenRecord(scratch, 'again'), 'handout.html')
    await exportRecord(scratch, 'again')
    const earlier = readFileSync(file)
    writeFileSync(file, Buffer.concat([earlier, Buffer.from('<!-- the earlier one -->')]))
    // Act
    const { status, stdout } = await exportRecord(scratch, 'again')
    // Assert
    expect(status).toBe(0)
    expect(stdout).toContain('(3 pages, 2 diagrams, 0 warnings)')
    expect(readFileSync(file)).toEqual(earlier)
  })

  // Value: protects=the colleague reads the pages in the order of the Explainer
  //   fails_when=page 100 comes before page 9, or the title given with --title is lost
  test('pages 9, 10 and 100 export in numeric order; a title given with --title is kept', async () => {
    // Arrange
    const scratch = makeRendererScratch()
    const record = goldenRecord(scratch, 'order')
    const pages = withoutPages(record)
    scratch.writeAt(path.join(pages, '09-p9.md'), '本文 9\n')
    scratch.writeAt(path.join(pages, '10-p10.md'), '本文 10（見出しなし）\n')
    scratch.writeAt(path.join(pages, '100-p100.md'), '# 百\n本文 100\n')
    scratch.writeAt(path.join(pages, 'sections.tsv'), '9\t章\n10\t章\t指定 したタイトル\n100\t章\n')
    // Act
    const { status } = await exportRecord(scratch, 'order')
    // Assert
    const [, toc = '[]'] =
      /<script type="application\/json" id="handout-toc">(.*)<\/script>/.exec(
        htmlOf(path.join(record, 'handout.html')),
      ) ?? []
    const listed = (JSON.parse(toc) as { n: number; title: string }[]).map(({ n, title }) => [n, title])
    expect(status).toBe(0)
    expect(listed).toEqual([
      [9, 'p9'],
      [10, '指定 したタイトル'],
      [100, '百'],
    ])
  })

  // Value: protects=issue 228: a colleague reads every file of a Diff page in the Handout, though nothing there can be
  //   pressed, and a token-shaped value of the diff is masked there instead of stopping the export
  //   fails_when=the block stays JSON, only the file on screen is written, the diff's own HTML becomes an element, the value
  //   is in the file, the export says nothing of the mask, or three empty variables on lines of their own read as one value
  //   no_claim=how it looks beside the panel
  test('a Diff page lists every file with its diff in the Handout, a token in it masked', async () => {
    // Arrange
    const scratch = makeRendererScratch()
    const record = goldenRecord(scratch, 'diff-page')
    const pages = withoutPages(record)
    // Put together here, so that no file of the repository holds one
    const token = ['ghp_', 'a1B2c3D4e5F6', 'a1B2c3D4e5F6', 'a1B2c3D4e5F6'].join('')
    const url = 'https://github.com/acme/shop/pull/42/files#diff'
    const data = {
      title: '保存を押す',
      spec: '名前は 40 文字まで。',
      total: 5,
      before: 2,
      excluded: 1,
      startedAt: 1,
      pace: 2,
      files: [
        {
          path: 'src/a.ts',
          previous: null,
          additions: 1,
          deletions: 0,
          role: '保存の API',
          again: false,
          link: null,
          url: `${url}-1`,
          lines: [
            '@@ -0,0 +1,4 @@',
            '+first <b>line</b>',
            '+OPENAI_API_KEY=',
            '+GITHUB_TOKEN=',
            '+PORT=3000',
          ],
          above: 0,
          below: 0,
          focus: 1,
        },
        {
          path: 'src/b.ts',
          previous: null,
          additions: 1,
          deletions: 0,
          role: '一覧',
          again: true,
          link: null,
          url: `${url}-2`,
          lines: ['@@ -0,0 +1,2 @@', '+second', `+token = ${token}`],
          above: 0,
          below: 7,
          focus: 1,
        },
      ],
    }
    scratch.writeAt(
      path.join(pages, '01-保存を押す.md'),
      `\`\`\`diff-page\n${JSON.stringify(data)}\n\`\`\`\n`,
    )
    scratch.writeAt(path.join(pages, 'sections.tsv'), '1\t保存\t保存を押す\n')
    // Act
    const { status, stdout } = await exportRecord(scratch, 'diff-page')
    // Assert
    const html = htmlOf(path.join(record, 'handout.html'))
    const count = (text: string): number => html.split(text).length - 1
    expect(status).toBe(0)
    expect(count('class="diff-lines"')).toBe(2)
    expect([count('+first &lt;b&gt;line&lt;/b&gt;'), count('+second'), count('<b>3</b>')]).toEqual([1, 1, 1])
    expect([count('language-diff-page'), count(token)]).toEqual([0, 0])
    expect(stdout).toContain('a secret shape in its diff is masked in the Handout (1 place(s))')
  })
})
