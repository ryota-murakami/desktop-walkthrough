// @vitest-environment jsdom
import { expect, test } from 'vitest'

import { maskDiffLines, withoutDiffLines } from './diffPages'
import { scanForSecrets, scanRenderedPage } from './scan'

// Fake credentials are assembled at run time so secret scanners do not flag this public file.
const GITHUB_TOKEN = ['ghp', 'y'.repeat(36)].join('_')
const PRIVATE_KEY = [
  ['-----BEGIN', 'PRIVATE KEY-----'].join(' '),
  'M'.repeat(64),
  ['-----END', 'PRIVATE KEY-----'].join(' '),
]

/** A Diff page's source with these lines in its one file's diff. */
function source(lines: string[], role = '保存の API'): string {
  return `\`\`\`diff-page\n${JSON.stringify({ title: '保存', files: [{ path: 'src/a.ts', role, lines }] })}\n\`\`\`\n`
}

/** The same diff as page.html draws it for a Handout. */
function drawn(lines: string[]): string {
  const pre = document.createElement('pre')
  pre.className = 'diff-lines'
  for (const text of lines) {
    const line = document.createElement('span')
    line.textContent = `${text}\n`
    pre.append(line)
  }
  return `<section class="diff-page"><h1>保存</h1>${pre.outerHTML}</section>`
}

const page = (markdown: string) => ({ n: 3, title: '保存', section: '', markdown, built: 'pages/003.html' })

// Value: protects=issue 228: a pull request with a token-shaped fixture still becomes a Handout, without the value;
//   fails_when=the source scan stops on the diff, or the value stays in the page; no_claim=the renderer (scripts/handout-check)
test('a token in a diff does not stop the export and is masked in the colleague’s copy', () => {
  // Arrange
  const lines = ['@@ -0,0 +1,2 @@', `+const token = '${GITHUB_TOKEN}'`, '+send(token)']
  // Act
  const findings = scanForSecrets([page(source(lines))])
  const result = maskDiffLines(drawn(lines))
  // Assert
  expect(findings).toEqual([])
  expect(result.masked).toBe(1)
  expect(result.html).not.toContain(GITHUB_TOKEN)
  expect(result.html).toContain('+send(token)')
  expect(scanRenderedPage(page(''), result.html)).toEqual([])
})

// Value: protects=a key written over several lines leaves with no part of it; fails_when=only its first line is masked;
//   no_claim=none beyond protects
test('a diff that adds a private key is left out as a whole', () => {
  // Act
  const result = maskDiffLines(drawn(PRIVATE_KEY.map((line) => `+${line}`)))
  // Assert
  expect(result.masked).toBeGreaterThan(0)
  expect(result.html).not.toContain('M'.repeat(64))
  expect(scanRenderedPage(page(''), result.html)).toEqual([])
})

// Value: protects=a diff without a value stays readable for the colleague; fails_when=empty variables on lines of their own
//   read as one value and the whole diff is left out; no_claim=that page.html ends its lines this way (handout-check)
test('empty variables of an example env file are no secret', () => {
  // Arrange
  const html = drawn(['+OPENAI_API_KEY=', '+GITHUB_TOKEN=', '+PORT=3000'])
  // Act and Assert
  expect(maskDiffLines(html)).toEqual({ html, masked: 0 })
})

// Value: protects=a value the agent wrote itself still stops the export; fails_when=the whole block is left out of the scan;
//   no_claim=none beyond protects
test('a token in the text the agent wrote for a file still stops the export', () => {
  // Act
  const findings = scanForSecrets([page(source(['+a'], `トークン ${GITHUB_TOKEN}`))])
  // Assert
  expect(findings).toMatchObject([{ code: 'HANDOUT_SECRET', page: 3, line: 2 }])
})

// Value: protects=pages without a Diff page reach the scan and the Handout as they were; fails_when=their text or HTML
//   changes, a look-alike block that dw did not write passes unscanned; no_claim=none beyond protects
test('every other page stays as it is', () => {
  // Arrange
  const other = `# 設定\n\n\`\`\`ts\nconst lines = ['a']\n\`\`\`\n`
  const broken = `\`\`\`diff-page\nnot JSON ${GITHUB_TOKEN}\n\`\`\`\n`
  const html = `<pre><code>${GITHUB_TOKEN}</code></pre>`
  // Act and Assert
  expect(withoutDiffLines(other)).toBe(other)
  expect(withoutDiffLines(broken)).toBe(broken)
  expect(maskDiffLines(html)).toEqual({ html, masked: 0 })
})
