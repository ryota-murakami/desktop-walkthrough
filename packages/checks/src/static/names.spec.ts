import { expect, test } from 'vitest'

import { repository, stepOfCheck } from '../testing/tree.ts'
import { namesOnTheScreen, oneNameForEachSurface } from './names.ts'

const RULE = 'a surface has one name, the one of GLOSSARY.md (issue 354): use the new one'

// Value: protects=issue 354: the Dialog, the Next dialog and Note keep one name in the code, on the screen and in the
//   manual
//   fails_when=an old name in a rule of today is not found, or the record of an incident, an ADR or a built file is told to
//   change its words; no_claim=names that GLOSSARY.md does not list as gone
test('scripts/check names a line of today that calls the Dialog, the Next dialog or the Note by an old name, and leaves the records alone', () => {
  // Arrange
  const today = repository({
    'GLOSSARY.md': ['**Dialog**:'],
    'SKILL.md': ['Open a Prompt card.', 'Run `$DW wait-user --step --read "x"`.', 'Run `$DW ask --banner`.'],
    'hud/Note.swift': ['let label = "メモを閉じる"'],
    'references/pitfalls.md': ['| a reading card covered it | a Prompt card | Move the reading card | W1 |'],
  })
  const records = repository({
    'GLOSSARY.md': ['_Avoid_: Prompt card (its name until issue 354)'],
    'docs/adr/0001.md': ['The Prompt card stays.'],
    'references/incidents.md': ['| The Prompt card covered the title |'],
    'references/pitfalls.md': ['| a reading card covered it | a Prompt card | Move the Next dialog | W1 |'],
    'packages/dw/dist/dw.mjs': ['// Prompt card'],
    'packages/dw/src/note/note.spec.ts': ["const text = 'ただのメモ'"],
  })
  // Act
  const found = oneNameForEachSurface(today)
  const left = oneNameForEachSurface(records)
  // Assert
  expect(found).toEqual([
    expect.stringMatching(/^SKILL\.md:1:.*\(now: Dialog\)$/),
    expect.stringMatching(/^SKILL\.md:2:.*\(now: dw wait-user --next\)$/),
    expect.stringMatching(/^SKILL\.md:3:.*\(now: dw ask --note\)$/),
    expect.stringMatching(/^hud\/Note\.swift:1:.*\(now: Note\)$/),
    expect.stringMatching(/^references\/pitfalls\.md:1:.*\(now: Next dialog\)$/),
    RULE,
  ])
  expect(left).toEqual([])
  expect(oneNameForEachSurface(repository({ 'SKILL.md': ['A Dialog.'] }))).toEqual([
    'GLOSSARY.md is not there: it names the surfaces',
  ])
  expect(stepOfCheck('one name for each surface: no name that GLOSSARY.md took away')).toBe(
    oneNameForEachSurface,
  )
})

// Value: protects=issue 382: the owner reads in the settings, on a surface and in a line of dw the very name that the code and
//   GLOSSARY.md have
//   fails_when=a title, a help text, a page, the Mirror or a line of dw goes back to ミラー, or GLOSSARY.md takes up a second name
//   no_claim=words that ordinary sentences use too (設定, 回答, 枠), which are read by eye
test('scripts/check names a line that shows a surface by another name than GLOSSARY.md, and an entry with a second name for the screen', () => {
  // Arrange
  const twoNames = repository({
    'GLOSSARY.md': ['**Mirror**:', '_On screen_: ミラー'],
    'hud/Settings.swift': ['Setting(id: "mirror.visible", title: "ミラーを表示")'],
    'explainer/note.html': ['<p>説明バナー</p>'],
    'packages/mirror/src/answers/Area.tsx': ['<section aria-label="回答欄" />'],
    'packages/dw/src/annotate/command.ts': ['journal(dw, `✎ 2 個の注釈`)'],
    'hooks/answers.ts': ["const context = '入力欄'"],
  })
  const oneName = repository({
    'GLOSSARY.md': ['**Mirror**:', '_Avoid_: ミラー'],
    'hud/Settings.swift': ['Setting(id: "mirror.visible", title: "Mirror を表示")'],
    // The words that find the pages of a Record from before, and what a test writes
    'packages/dw/src/explain/filter.ts': ["export const HUD_WORDS = ['ミラー', 'ステータスバー']"],
    'packages/dw/src/explain/filter.spec.ts': ["const page = '実演中は画面を青い枠が囲みます'"],
  })
  // Act
  const found = namesOnTheScreen(twoNames)
  // Assert
  expect(found).toEqual([
    'GLOSSARY.md:2: the headword is the name on the screen too: write _Label_ or _Avoid_',
    expect.stringMatching(/^hud\/Settings\.swift:1:.*\(ミラー is Mirror\)$/),
    expect.stringMatching(/^explainer\/note\.html:1:.*\(説明バナー is Note\)$/),
    expect.stringMatching(/^packages\/mirror\/src\/answers\/Area\.tsx:1:.*\(回答欄 is Answers area\)$/),
    expect.stringMatching(/^packages\/dw\/src\/annotate\/command\.ts:1:.*\(注釈 is Annotation\)$/),
    expect.stringMatching(/^hooks\/answers\.ts:1:.*\(入力欄 is Input box\)$/),
  ])
  expect(namesOnTheScreen(oneName)).toEqual([])
  expect(
    stepOfCheck(
      'one name from the code to the screen: what the HUD calls a surface is its name in GLOSSARY.md',
    ),
  ).toBe(namesOnTheScreen)
})

// Value: protects=issue 397: the Note is the Note in the lines of dw, in its help and in the names of the tests
//   fails_when=a line of dw note says popup again, or a failed case names a banner that nobody finds in GLOSSARY.md
//   why_new=the test above has the option --banner alone; no_claim=names of variables such as noteBanner
test('scripts/check names a line that calls the Note a banner or a popup, and leaves the Clear banner and the popups of other apps alone', () => {
  // Arrange
  const old = repository({
    'GLOSSARY.md': ['**Note**:'],
    'hud-tests/acting/SwitchTests.swift': [
      'report.test("W505", "a banner goes at once with its switch") { expect in',
      'report.test("W508", "banner first, and the banner\'s switch") { expect in',
    ],
    'packages/dw/src/debug/pause.spec.ts': [
      "test('dw pause succeeds by the page while the banner is off', () => {})",
    ],
    'packages/dw/src/note/show.ts': ["dw.out('note: written, but the popup did not confirm it')"],
  })
  const kept = repository({
    'GLOSSARY.md': ['_Avoid_: popup, tooltip, banner'],
    'hud-tests/acting/UITermTests.swift': [
      '// a Clear banner and an Achievement',
      'play("banner", strip, at: middle(page))',
    ],
    'hud/DialogNotification.swift': ['completionHandler([.banner, .list])'],
    'packages/dw/src/ask/arguments.ts': ["const GONE = 'dw ask: --banner is gone'"],
    'references/pitfalls.md': [
      '| It hung | A popup was open | Popups (Go to File) are separate surfaces | W1 |',
    ],
  })
  // Act
  const found = oneNameForEachSurface(old)
  // Assert
  expect(found).toEqual([
    expect.stringMatching(/^hud-tests\/acting\/SwitchTests\.swift:1:.*\(now: Note\)$/),
    expect.stringMatching(/^hud-tests\/acting\/SwitchTests\.swift:2:.*\(now: Note\)$/),
    expect.stringMatching(/^packages\/dw\/src\/debug\/pause\.spec\.ts:1:.*\(now: Note\)$/),
    expect.stringMatching(/^packages\/dw\/src\/note\/show\.ts:1:.*\(now: Note\)$/),
    RULE,
  ])
  expect(oneNameForEachSurface(kept)).toEqual([])
})
