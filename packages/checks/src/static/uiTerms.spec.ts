import { expect, test } from 'vitest'

import { ROOT } from '../lib/root.ts'
import { tree } from '../testing/tree.ts'
import { uiTermsFromTheGlossary } from './uiTerms.ts'

/** A HUD whose names agree everywhere. */
const RIGHT = {
  'GLOSSARY.md': [
    '**Status bar**:',
    'The line of the HUD.',
    '',
    '**Previous page button**, **Next page button**:',
    'Its pages.',
    '',
    '**Row**:',
    'There are two kinds: **Prompt row** and **Tool row**.',
  ],
  'hud/UITermRules.swift': [
    'enum UITerm: String, CaseIterable {',
    '    case statusBar = "Status bar", nextPageButton = "Next page button"',
    '}',
  ],
  'hud/UITerm.swift': ['extension NSView { func apply() { toolTip = helpText } }'],
  'hud/Bar.swift': [
    '// A toolTip is written through helpText',
    'bar.uiTerm = .statusBar',
    'next.uiTerm = .nextPageButton',
    'next.helpText = "次へ"',
  ],
  'explainer/page.html': [
    '<script>',
    'window.dwUITerms = {',
    "  'Prompt row': '.prompt',",
    `  'Tool row': 'a[href*="/x/"], .tool',`,
    '}',
    '</script>',
  ],
  'packages/mirror/src/UITerm.tsx': ['<div data-ui-term={name}>'],
  'packages/mirror/src/Row.tsx': ['<UITerm name="Tool row"><b /></UITerm>'],
}

// Value: protects=issue 356: the label shows no name that GLOSSARY.md does not have, wherever it is written;
//   fails_when=a name of a view, of a page's table or of the Mirror's component is not looked up, or a name in
//   the glossary's text or in a heading of two is not found; seam=none, a tree of files; no_claim=that a name fits its part
test('a name of a part that GLOSSARY.md does not have is named with its place, in the HUD and in its pages', () => {
  // Arrange
  const right = tree(RIGHT)
  const wrong = tree({
    ...RIGHT,
    'hud/UITermRules.swift': [
      'enum UITerm: String {',
      '    case statusBar = "Status bar", nextPageButton = "Forward button"',
      '}',
    ],
    'explainer/page.html': [
      "window.dwUITerms = { 'Tick': '.mark' }",
      'window.dwUITermsThrough = {',
      "  'Tool line': '#line',",
      '}',
    ],
    'packages/mirror/src/Row.tsx': ['<UITerm name="Chip"><b /></UITerm>', '<UITerm', '  name="Pill"', '>'],
  })

  // Act and Assert
  expect(uiTermsFromTheGlossary(right)).toEqual([])
  const say = 'is no name of GLOSSARY.md: write its entry there, or use the name it has'
  expect(uiTermsFromTheGlossary(wrong)).toEqual([
    `hud/UITermRules.swift: "Forward button" ${say}`,
    `explainer/page.html:1: "Tick" ${say}`,
    `explainer/page.html:3: "Tool line" ${say}`,
    `packages/mirror/src/Row.tsx:1: "Chip" ${say}`,
    `packages/mirror/src/Row.tsx:2: "Pill" ${say}`,
  ])
})

// Value: protects=issue 356: every name of the list is on a view, and every name of a page can be read by the check;
//   fails_when=a part is taken out and its name stays, or a name is put together at run time and nobody looks it up;
//   seam=none; no_claim=that every part has a name (W501)
test('a name that no view carries, and one that is not written out in a page, fail', () => {
  // Arrange
  const root = tree({
    ...RIGHT,
    'hud/Bar.swift': ['bar.uiTerm = .statusBar'],
    'packages/mirror/src/Row.tsx': ['<UITerm name={kind}><b /></UITerm>', '<UITerm', '  name={kind}', '>'],
  })

  // Act and Assert
  expect(uiTermsFromTheGlossary(root)).toEqual([
    'hud/UITermRules.swift: no view of hud/ has the name "Next page button" (.nextPageButton)',
    'packages/mirror/src/Row.tsx:1: write the name of the part out, so that this check reads it',
    'packages/mirror/src/Row.tsx:2: write the name of the part out, so that this check reads it',
  ])
})

// Value: protects=issue 356: no tooltip of macOS lies over the label; fails_when=a view's toolTip is written outside
//   hud/UITerm.swift, or a comment about it is taken for one; seam=none; no_claim=what AppKit shows (W500, P30)
test('a toolTip written past helpText fails, a comment that names it does not', () => {
  // Arrange
  const root = tree({
    ...RIGHT,
    'hud/Note.swift': ['// the toolTip of the row', 'row.toolTip = "メモを開く"'],
  })

  // Act and Assert
  expect(uiTermsFromTheGlossary(root)).toEqual([
    'hud/Note.swift:2: write helpText: a toolTip lies over the UI term label',
  ])
})

// Value: protects=the check above reads this repository's own files; fails_when=a file it reads moves and it finds nothing;
//   seam=none; no_claim=none beyond protects
test('the names of this repository agree', () => {
  expect(uiTermsFromTheGlossary(ROOT)).toEqual([])
})
