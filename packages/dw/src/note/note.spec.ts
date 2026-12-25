import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'

import { expect, test } from 'vitest'

import { pagesAreShown } from '../diff/testing.ts'
import { eventually, type Scratch } from '../testing/scratch.ts'
import { keptIds, keptNotesOf, noteWalkthrough, notesAreShown, plainNoteOf, shownId } from './testing.ts'

/** The texts of the Notes that the Record keeps, by their file names. */
function recordedNotes(scratch: Scratch): Record<string, string> {
  const folder = path.join(scratch.records, 'notes/notes')
  if (!existsSync(folder)) return {}
  return Object.fromEntries(
    readdirSync(folder)
      .toSorted()
      .map((name) => [name, readFileSync(path.join(folder, name), 'utf8')]),
  )
}

// Value: protects=a title can name the option itself: only a real --code needs the Mac
//   fails_when=the look for --code takes a value for an option, and the Note asks for a demonstration
test('a Note titled --code appears outside a demonstration', async () => {
  // Arrange
  const { scratch } = notesAreShown()
  // Act
  const { status } = await scratch.dw('note', 'About the option', '--title', '--code')
  // Assert
  expect(status).toBe(0)
  expect(plainNoteOf(scratch)?.title).toBe('--code')
})

// Value: protects=issue 78: two dw note --keep leave both Notes on file, each in files of its own, and the Note without
//   --keep untouched; each command prints its id, and the Record keeps both
//   fails_when=the second Note overwrites the first, the id is not printed, so that dw note --clear could not name it, or a
//   kept Note skips the Record; no_claim=the HUD folding the first Note (W106)
test('two dw note --keep leave both Notes on file with their ids, the Note without --keep untouched, and the record keeps both', async () => {
  // Arrange
  const { scratch } = notesAreShown()
  scratch.write('explain/note.json', '{"id":"plain-1","title":"説明","width":460,"anchor":null,"seq":1}')
  // Act
  const first = await scratch.dw('note', '一つ目の答え', '--keep', '--title', '最初の質問')
  const second = await scratch.dw('note', '二つ目の答え', '--keep', '--title', '次の質問')
  // Assert
  expect([first.status, second.status]).toEqual([0, 0])
  expect(keptIds(scratch)).toEqual([shownId(first), shownId(second)])
  expect(keptNotesOf(scratch).map(({ note }) => [note.title, note.seq])).toEqual([
    ['最初の質問', 2],
    ['次の質問', 3],
  ])
  expect(scratch.read(`explain/kept/${shownId(first)}.html`)).toContain('一つ目の答え')
  expect(plainNoteOf(scratch)?.id).toBe('plain-1')
  expect(second.stdout).toBe(
    `note: shown (次の質問) at x=10 y=20 460x300 (bottom-left origin) id=${shownId(second)}\n`,
  )
  expect(recordedNotes(scratch)).toEqual({
    '001-最初の質問.md': '一つ目の答え\n',
    '002-次の質問.md': '二つ目の答え\n',
  })
  expect(scratch.journal('notes')).toContain('💡 メモ「最初の質問」 → notes/001-最初の質問.md\n')
})

// Value: protects=issue 78: a kept Note's page loads the libraries from explain/vendor, one folder up
//   fails_when=the kept page is the note template as it is: the libraries are looked for in explain/kept/vendor, and the Note
//   is plain text; no_claim=that WebKit loads them
test("a kept Note's page takes the explainer's libraries from one folder up", async () => {
  // Arrange
  const { scratch } = notesAreShown()
  // Act
  const kept = await scratch.dw('note', '答え', '--keep')
  await scratch.dw('note', '説明')
  // Assert
  expect(scratch.read(`explain/kept/${shownId(kept)}.html`)).toContain(
    '<meta charset="utf-8">\n<base href="../">\n',
  )
  expect(scratch.read('explain/note.html')).not.toContain('<base')
})

// Value: protects=issue 78: dw note without --keep replaces only the Note without --keep
//   fails_when=the plain Note removes or rewrites the kept ones; no_claim=the panel's rows (W111)
test('dw note without --keep replaces the Note without --keep and leaves the kept Notes', async () => {
  // Arrange
  const { scratch } = notesAreShown()
  await scratch.dw('note', '説明', '--title', '説明 1')
  await scratch.dw('note', '一つ目の答え', '--keep', '--title', '最初の質問')
  await scratch.dw('note', '二つ目の答え', '--keep', '--title', '次の質問')
  const keptBefore = keptIds(scratch)
  // Act
  const { status, stdout } = await scratch.dw('note', '選んだ行の説明', '--title', '説明 2')
  // Assert
  expect(status).toBe(0)
  expect(keptIds(scratch)).toEqual(keptBefore)
  expect(plainNoteOf(scratch)).toMatchObject({ title: '説明 2', seq: 4 })
  expect(stdout).toMatch(/^note: shown \(説明 2\) at x=10 y=20 460x236 \(bottom-left origin\) id=[0-9-]+\n$/)
})

// Value: protects=issue 78: dw note --clear <id> removes that Note and its three files alone, an id that is no Note fails and
//   removes nothing, and dw note --clear removes every Note
//   fails_when=--clear <id> clears everything, an unknown id passes in silence, or --clear leaves kept/
//   no_claim=the HUD taking the rows away
test('dw note --clear <id> removes that Note alone, an unknown id fails and removes nothing, and --clear removes every Note', async () => {
  // Arrange
  const { scratch } = notesAreShown()
  await scratch.dw('note', '説明')
  const first = shownId(await scratch.dw('note', '一つ目の答え', '--keep'))
  const second = shownId(await scratch.dw('note', '二つ目の答え', '--keep'))
  // Act
  const one = await scratch.dw('note', '--clear', first)
  const left = readdirSync(scratch.at('explain/kept')).toSorted()
  const unknown = await scratch.dw('note', '--clear', '123-456')
  const keptAfterUnknown = keptIds(scratch)
  const all = await scratch.dw('note', '--clear')
  // Assert
  expect([one.status, one.output]).toEqual([0, `note: cleared ${first}\n`])
  expect(left).toEqual([`${second}-shown.json`, `${second}.html`, `${second}.json`])
  expect([unknown.status, unknown.output]).toEqual([
    1,
    'dw: there is no Note with id 123-456 (dw note prints the id of each Note it shows): nothing was removed\n',
  ])
  expect(keptAfterUnknown).toEqual([second])
  expect([all.status, all.output]).toEqual([0, 'note: cleared\n'])
  expect(existsSync(scratch.at('explain/kept'))).toBe(false)
  expect(existsSync(scratch.at('explain/note.json'))).toBe(false)
})

// Value: protects=an id given to dw note --clear never leaves the kept Notes' folder: "../../settings" names the HUD's
//   settings.json from there; fails_when=the id goes into a path as it is, and the file is taken for a kept Note
test('dw note --clear with a path for an id removes no file outside the kept Notes and says there is no such Note', async () => {
  // Arrange
  const scratch = noteWalkthrough()
  scratch.write('explain/kept/.keep', '')
  scratch.write('settings.json', '{"kept":"by the check"}\n')
  // Act
  const { status, output } = await scratch.dw('note', '--clear', '../../settings')
  // Assert
  expect(status).toBe(1)
  expect(output).toContain('there is no Note with id ../../settings')
  expect(scratch.read('settings.json')).toBe('{"kept":"by the check"}\n')
})

// Value: protects=issue 78: a sixth kept Note closes the oldest, dw note says which, and the new Note's file names it for
//   the bar's line (W112)
//   fails_when=a sixth Note is refused, another Note than the oldest goes, or nothing says that one went
test("a sixth kept Note closes the oldest, dw note names it, and the new Note's file carries its title for the bar", async () => {
  // Arrange
  const { scratch } = notesAreShown()
  for (const n of [1, 2, 3, 4, 5]) await scratch.dw('note', `答え ${n}`, '--keep', '--title', `質問 ${n}`)
  const [oldest, ...others] = keptIds(scratch)
  // Act
  const sixth = await scratch.dw('note', '答え 6', '--keep', '--title', '質問 6')
  // Assert
  expect(sixth.status).toBe(0)
  expect(keptIds(scratch)).toEqual([...others, shownId(sixth)])
  expect(readdirSync(scratch.at('explain/kept')).filter((name) => name.startsWith(oldest!))).toEqual([])
  expect(sixth.stdout).toContain(
    `note: closed the oldest kept Note (質問 1, id=${oldest}): five are kept at most\n`,
  )
  expect(keptNotesOf(scratch).at(-1)?.note['closed']).toBe('質問 1')
})

// Value: protects=issue 78: a kept Note whose panel does not answer is written, and dw note says so with 3
//   fails_when=dw note --keep waits forever, or reports it shown; no_claim=why the HUD is gone
test('dw note --keep without a HUD writes the Note and ends with exit 3', async () => {
  // Arrange: the user quit the HUD, so that dw starts none
  const scratch = noteWalkthrough()
  scratch.write('hud-closed-by-user', '')
  // Act
  const { status, stdout } = await scratch.dw('note', '答え', '--keep', '--title', 'HUD なし')
  // Assert
  expect([status, stdout]).toEqual([
    3,
    'note: written, but the popup did not confirm it is on screen (HUD closed?)\n',
  ])
  expect(keptNotesOf(scratch).map(({ note }) => note.title)).toEqual(['HUD なし'])
})

// Value: protects=issue 78, finding 10: two dw note at once take turns, up to the frame the HUD reports, so neither waits in
//   vain for a frame that the other's Note took
//   fails_when=dw note writes while another holds explain/.note-lock, or lets the lock go before its Note is on screen
test('dw note waits for another dw note: the lock is held for the whole command', async () => {
  // Arrange: the first Note is in place, and no HUD has shown it yet
  const { scratch, hud } = notesAreShown()
  hud.stop()
  scratch.write('hud.pid', String(process.pid))
  const first = scratch.start(['note', '一つ目', '--title', '先'])
  await eventually(() => plainNoteOf(scratch))
  // Act
  const second = await scratch.start(['note', '答え', '--keep', '--title', '待つ'], {
    env: { DW_LOCK_WAIT: '0' },
  }).done
  // Assert
  expect(second.status).toBe(1)
  expect(second.output).toContain('is being changed by another dw')
  expect(keptIds(scratch)).toEqual([])
  expect((await first.done).status).toBe(3)
})

// Value: protects=issue 78: a new Explainer page removes only the Note without --keep
//   fails_when=dw explain removes kept/ with note.json; no_claim=the HUD
test('a new Explainer page removes the Note without --keep and leaves the kept Notes', async () => {
  // Arrange
  const { scratch } = notesAreShown()
  pagesAreShown(scratch)
  await scratch.dw('note', '答え', '--keep', '--title', '残る')
  await scratch.dw('note', '説明', '--title', '消える')
  const page = scratch.writeAt(path.join(scratch.folder, 'next-page.md'), '# 次のページ\n\n本文\n')
  // Act
  const { status } = await scratch.dw('explain', page)
  // Assert
  expect(status).toBe(0)
  expect(keptNotesOf(scratch).map(({ note }) => note.title)).toEqual(['残る'])
  expect(plainNoteOf(scratch)).toBeUndefined()
  expect(scratch.read('explain/note-shown.json')).toBeUndefined()
})

// Value: protects=issue 113: nothing is masked on the HUD. A Note's title and text reach its page, its file, the Record's copy
//   and the journal as they were given, and dw note does not need the HUD's program for it
//   fails_when=dw note puts them through a masker again, or builds or asks the HUD's program before it shows a Note
//   no_claim=a Handout, which stops on such a value (scripts/handout-check)
test("dw note shows and keeps a title and a text with a token in them as they are, without the HUD's program", async () => {
  // Arrange: the value is put together here, so that no scanner takes this file for a leak
  const { scratch } = notesAreShown()
  const token = `ghp_${'y'.repeat(36)}`
  // Act
  const { status } = await scratch.dw('note', `鍵は ${token} です`, '--keep', '--title', `${token} の説明`)
  // Assert
  expect(status).toBe(0)
  const [kept] = keptNotesOf(scratch)
  expect(kept?.note.title).toBe(`${token} の説明`)
  expect(scratch.read(`explain/kept/${kept?.note.id}.html`)).toContain(`鍵は ${token} です`)
  expect(Object.values(recordedNotes(scratch))).toEqual([`鍵は ${token} です\n`])
  expect(scratch.journal('notes')).toContain(`💡 メモ「${token} の説明」`)
  expect(readdirSync(scratch.at('bin'))).toEqual([])
})

// Value: protects=a Note whose file is no UTF-8 text is not shown, and nothing of it is written: JSON would have U+FFFD in
//   place of the byte, and the panel would show another text than the Record keeps (issue 113)
//   fails_when=dw note shows the Note with a replacement character, or writes the file into the Record
test('dw note shows no Note whose file is not UTF-8 text, and writes nothing of it', async () => {
  // Arrange: a byte that is no UTF-8, and a value over U+10FFFF, which macOS iconv takes for UTF-8
  const { scratch } = notesAreShown()
  const files = [Buffer.from('hello\n\xFF\n', 'latin1'), Buffer.from('hello\n\xF4\x90\x80\x80\n', 'latin1')]
  // Act
  const file = path.join(scratch.folder, 'no-text.md')
  const said: [number, string][] = []
  for (const bytes of files) {
    writeFileSync(file, bytes)
    const { status, output } = await scratch.dw('note', file, '--title', '題')
    said.push([status, output])
  }
  // Assert
  const refused = `dw: the Note is not shown: its text is not UTF-8 (${file})\n`
  expect(said.map(([status, output]) => [status, output.endsWith(refused)])).toEqual([
    [1, true],
    [1, true],
  ])
  expect(plainNoteOf(scratch)).toBeUndefined()
  expect(scratch.read('explain/note.md')).toBeUndefined()
  expect(recordedNotes(scratch)).toEqual({})
  expect(scratch.journal('notes')).toBe('# 記録：notes\n')
})

// Value: protects=issue 172: a source that is a file when dw note starts is read as a file after the Notes' lock too
//   fails_when=dw note looks at the source only after the lock and takes the path of a file that went meanwhile for the
//   Note's text; seam=the file goes while another dw holds the lock
//   no_claim=a file removed before dw note starts, which it takes for text
test("dw note shows no Note whose file was removed while it waited for the Notes' lock, and writes nothing of it", async () => {
  // Arrange
  const { scratch } = notesAreShown()
  const file = scratch.writeAt(path.join(scratch.folder, 'gone-note.md'), '# 次\n\n本文\n')
  const release = scratch.hold('explain/.note-lock')
  const noting = scratch.start(['note', file, '--title', '題'])
  // dw note has looked at its source by the time it marks the narration, and the lock is still to come
  await eventually(() => existsSync(scratch.at('activity-narration')))
  // Act
  rmSync(file)
  release()
  const { status, output } = await noting.done
  // Assert
  expect(status).toBe(1)
  expect(output).toContain('the Note is not shown')
  expect(plainNoteOf(scratch)).toBeUndefined()
  expect(scratch.read('explain/note.md')).toBeUndefined()
  expect(recordedNotes(scratch)).toEqual({})
})

// Value: protects=issue 238: what dw note writes says whether the Note is about code: the place of a step, "-" for a text that
//   holds code, nothing for sentences
//   fails_when=the reading card of a code run has no Playground, or that of a sentence has it
test("dw note says which code its Note is about: a step's place, a text with code, and none for sentences", async () => {
  // Arrange
  const { scratch } = notesAreShown()
  const notes = [
    ['合計を `total()` が返します。', '--step', '合計', '--place', 'Cart.php:7-13'],
    ['ブラウザに戻ります。', '--step', '表示', '--place', 'ブラウザ'],
    ['動かす例です。\n\n```php\necho 1;\n```'],
    ['この画面で商品を選びます。'],
  ]
  // Act
  const about: unknown[] = []
  for (const args of notes) {
    await scratch.dw('note', ...args)
    about.push(plainNoteOf(scratch)?.['code'])
  }
  // Assert
  expect(about).toEqual(['Cart.php:7-13', undefined, '-', undefined])
})

// Value: protects=the most common call: a Note whose text stands in the command
//   fails_when=a text longer than a file's name can be is looked for as a file, and the command ends with ENAMETOOLONG
test('a Note takes a text of more than 255 characters as its words', async () => {
  // Arrange
  const { scratch } = notesAreShown()
  const text = 'この行は注文を保存します。'.repeat(100)
  // Act
  const { status } = await scratch.dw('note', text)
  // Assert
  expect(status).toBe(0)
  expect(scratch.read('explain/note.html')).toContain(text)
})
