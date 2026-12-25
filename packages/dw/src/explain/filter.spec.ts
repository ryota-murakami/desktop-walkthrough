import { expect, test } from 'vitest'

import { filterMarkdown, firstHeading } from './filter.ts'

// Value: protects=issue 113: dw handout hands the Handout's secret scan the text the Handout carries, line for line, and a
//   value in a hud-only block is not in that text at all
//   fails_when=the kept text is shorter than the page (a finding would name another line), or holds the other audience's
//   no_claim=that the Handout's scan reads this text (the renderer's tests)
test("the filter of a page gives the Handout's text with the page's own line numbers when it keeps lines, and else the lines the audience reads", () => {
  // Arrange: a page of 12 lines with a block for each audience
  const page =
    'a\n<!-- hud-only -->\n\nfor the user\n\n<!-- /hud-only -->\n<!-- handout-only -->\n\nfor a Handout\n\n<!-- /handout-only -->\nz\n'
  // Act
  const forHandout = filterMarkdown(page, 'handout', { keepLines: true })
  const forHud = filterMarkdown(page, 'hud')
  // Assert
  expect(forHandout).toEqual({ text: 'a\n\n\n\n\n\n\n\nfor a Handout\n\n\nz\n', problems: [], failed: false })
  expect(forHud).toEqual({ text: 'a\n\nfor the user\n\nz\n', problems: [], failed: false })
})

test('a page with Windows line endings leaves its hud-only block out of a Handout', () => {
  // Arrange
  const page = '本文\r\n<!-- hud-only -->\r\nこの段落は残さない\r\n<!-- /hud-only -->\r\n'
  // Act
  const { text, failed } = filterMarkdown(page, 'handout')
  // Assert
  expect([text, failed]).toEqual(['本文\n', false])
})

test('a marker written another way stops like a marker without its partner; one shown as code does not', () => {
  // Arrange
  const written = [
    ['<!--hud-only-->', '<!--/hud-only-->'],
    ['<!-- HUD-only -->', '<!-- /HUD-only -->'],
    ['<!-- hud only -->', '<!-- /hud only -->'],
    ['本文 <!-- hud-only -->', '<!-- /hud-only --> 本文'],
  ]
  const spoken = '`<!-- hud-only -->` で囲んだ段落は HUD だけに出ます\n'
  // Act
  const failed = written.map(
    ([opens, closes]) => filterMarkdown(`${opens}\n秘密の段落\n${closes}\n`, 'handout').failed,
  )
  const shown = filterMarkdown(spoken, 'handout')
  // Assert
  expect(failed).toEqual([true, true, true, true])
  expect([shown.failed, shown.text]).toEqual([false, spoken])
})

test('a line like ```x``` is code in a line, not a fence: the hud-only block after it is still left out', () => {
  // Arrange
  const page = '```x```\n\n<!-- hud-only -->\nHUD だけの段落\n<!-- /hud-only -->\n'
  // Act
  const { text, failed } = filterMarkdown(page, 'handout')
  // Assert
  expect([text, failed]).toEqual(['```x```\n\n', false])
})

test("a fence opened on a list item's line closes at its indented fence: the hud-only block after it stays out", () => {
  // Arrange
  const page = '- ```bash\n  echo 書き出す\n  ```\n\n<!-- hud-only -->\nHUD だけの段落\n<!-- /hud-only -->\n'
  // Act
  const { text, failed } = filterMarkdown(page, 'handout')
  // Assert
  expect([text, failed]).toEqual(['- ```bash\n  echo 書き出す\n  ```\n\n', false])
})

test('a quoted fenced example holding a marker is an example, and the block after the quote is still left out', () => {
  // Arrange
  const page =
    '> ```markdown\n> <!-- hud-only -->\n> ```\n\n<!-- hud-only -->\nHUD だけの段落\n<!-- /hud-only -->\n'
  // Act
  const { text, failed } = filterMarkdown(page, 'handout')
  // Assert
  expect([text, failed]).toEqual(['> ```markdown\n> <!-- hud-only -->\n> ```\n\n', false])
})

test('a fence ends where its quote or list item ends: the audience blocks after it are read', () => {
  // Arrange
  const page =
    '> ```\n> 引用の中のコード\n引用の外\n<!-- handout-only -->\nHandout だけの段落\n<!-- /handout-only -->\n- ```bash\n  echo 項目の中\nリストの外\n<!-- handout-only -->\nもう一つの段落\n<!-- /handout-only -->\n'
  // Act
  const { text, failed } = filterMarkdown(page, 'hud')
  // Assert
  expect([text, failed]).toEqual([
    '> ```\n> 引用の中のコード\n引用の外\n- ```bash\n  echo 項目の中\nリストの外\n',
    false,
  ])
})

test('a marker inside a double-backtick code span is an example, not a marker written another way', () => {
  // Arrange
  const page = '記法は `` <!-- hud-only --> `` のとおり\n'
  // Act
  const { text, failed } = filterMarkdown(page, 'handout')
  // Assert
  expect([text, failed]).toEqual([page, false])
})

test('HUD wording inside a handout-only block gives a warning', () => {
  // Arrange
  const page = '<!-- handout-only -->\nHUD の右上を押します\n<!-- /handout-only -->\n'
  // Act
  const { problems } = filterMarkdown(page, 'handout')
  // Assert
  expect(problems).toEqual([{ kind: 'warning', line: 2, text: 'HUD' }])
})

// The screen border is blue since the acting label came: pages call it 青い枠 now, and 緑の枠 in older Records
test('a page that calls the screen border 青い枠 outside a hud-only block gets the HUD-wording warning', () => {
  // Arrange
  const page = '実演中は画面を青い枠が囲みます\n'
  // Act
  const { problems } = filterMarkdown(page, 'handout')
  // Assert
  expect(problems).toEqual([{ kind: 'warning', line: 1, text: '青い枠' }])
})

test('a page that names Claude using Mac outside a hud-only block gets the HUD-wording warning', () => {
  // Arrange
  const page = '右上の Claude using Mac が点いたら操作中です\n'
  // Act
  const { problems } = filterMarkdown(page, 'handout')
  // Assert
  expect(problems).toEqual([{ kind: 'warning', line: 1, text: 'Claude using Mac' }])
})

test('a tab before a would-be closing fence counts four columns: the marker after it stays code', () => {
  // Arrange
  const page = '```text\n\t```\n<!-- hud-only -->\n```\n'
  // Act
  const { text, problems } = filterMarkdown(page, 'hud')
  // Assert
  expect([text, problems]).toEqual([page, []])
})

test('keep-lines keeps the empty lines at the end of a page whose last line has no line break', () => {
  // Arrange
  const page = 'a\n<!-- hud-only -->\nx\n<!-- /hud-only -->'
  // Act
  const { text } = filterMarkdown(page, 'handout', { keepLines: true })
  // Assert: one line for each of the page's four
  expect(text).toBe('a\n\n\n')
})

test('a heading is a line that begins with #, also when a line separator stands in the lines', () => {
  // Arrange
  const page = '前の行\u2028# 偽\n# 本当の\u2028題\n'
  // Act
  const heading = firstHeading(page, 'hud')
  // Assert
  expect(heading).toBe('本当の\u2028題')
})
