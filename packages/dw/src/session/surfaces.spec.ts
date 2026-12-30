import { expect, test } from 'vitest'

import { diffOf, pullRequestIsOpen } from '../diff/testing.ts'
import { dialogWalkthrough } from '../ask/testing.ts'
import { noteWalkthrough, notesAreShown, plainNoteOf } from '../note/testing.ts'
import { drawPages, htmlData, listedPages, makePageScratch, report } from '../testing/panel.ts'
import { eventually, makeScratch, type Scratch } from '../testing/scratch.ts'
import { endHud, go, readyToStart } from '../testing/walkthrough.ts'

/** Writes the user's switches as the Settings card does. */
const switches = (scratch: Scratch, chosen: Record<string, number>): string =>
  scratch.write('settings.json', JSON.stringify(chosen))

const BANNER_OFF =
  "dw note: Note is OFF in the user's settings: nothing was shown or saved. Fix: write it beside the thing with dw annotate, and go on. Do not ask the user to switch it on, unless code needs more words than that: then dw ask --note.\n"

/** Every way to ask for a Note, by its name. */
const NOTES: [string, string[]][] = [
  ['its text', ['note', '合計を計算する']],
  ['--keep', ['note', '合計を計算する', '--keep']],
  ['--step', ['note', '合計を計算する', '--step', 'total()']],
  ['--anchor', ['note', '合計を計算する', '--anchor', '10,20,300,40']],
  // Outside a demonstration, which its keys would need
  ['--code', ['note', '合計を計算する', '--code', 'src/Cart.php:3-5', '--in', 'w-7']],
]

// Value: protects=issue 354: no form of dw note shows a banner until the user has switched it on in the settings
//   fails_when=a settings.json without the switch lets one through, a form is looked at before the switch (--code would ask for
//   a demonstration), or the refused text goes into the Record
//   no_claim=the HUD's own look at the switch (hud-tests/acting)
test.each(NOTES)(
  'as installed, dw note with %s shows and saves no banner and says what to do instead',
  async (_form, args) => {
    // Arrange
    const { scratch } = notesAreShown('カートの合計')
    switches(scratch, {})
    // Act
    const { status, stdout, stderr } = await scratch.dw(...args)
    // Assert
    expect([status, stdout, stderr]).toEqual([78, '', BANNER_OFF])
    expect(plainNoteOf(scratch)).toBeUndefined()
    expect([scratch.read('explain/kept'), scratch.read('explain/steps/run.json')]).toEqual([
      undefined,
      undefined,
    ])
    expect(scratch.journal('notes')).not.toContain('Note「')
  },
)

// Value: protects=issue 354: a settings.json that cannot be read never lets a banner through
//   fails_when=an unreadable file counts as ON
test('dw note shows no banner while settings.json cannot be read', async () => {
  // Arrange
  const { scratch } = notesAreShown()
  scratch.write('settings.json', '{"note.on": 1')
  // Act
  const { status } = await scratch.dw('note', '合計を計算する')
  // Assert
  expect(status).toBe(78)
})

// Value: protects=issue 354: the agent learns at once that the user switched the banner off while it came, and that the text is kept
//   fails_when=dw waits its 4 s for a HUD that will not show it, or says that nothing was saved
//   seam=a HUD that reports no Note, as one does whose switch is off
test('a banner switched off while it comes up ends dw note at once and says that its text is in the Record', async () => {
  // Arrange
  const scratch = noteWalkthrough()
  scratch.hud()
  const running = scratch.start(['note', '合計を計算する', '--title', '合計'])
  await eventually(() => plainNoteOf(scratch))
  // Act
  const pressedAt = Date.now()
  switches(scratch, { 'note.on': 0 })
  const { status, stderr } = await running.done
  // Assert
  expect([status, stderr]).toEqual([
    78,
    expect.stringContaining("Note is OFF in the user's settings: the text is kept and is not on the screen."),
  ])
  expect(Date.now() - pressedAt).toBeLessThan(2500)
})

// Value: protects=issue 354: with the Explainer switched off no command makes a page or brings the panel
//   fails_when=a page takes a number, a file of the pull request counts as shown, or dw act and dw stage move a window for a
//   panel that will not come
test('with the Explainer off, dw explain, dw diff show, dw act and dw stage refuse and leave everything as it was', async () => {
  // Arrange
  const { scratch, hud } = await pullRequestIsOpen()
  const pagesBefore = listedPages(scratch).length
  switches(scratch, { 'explain.on': 0 })
  // Act
  const page = await scratch.dw('explain', scratch.writeAt(`${scratch.folder}/page.md`, '# 合計\n'))
  const show = await scratch.dw('explain', '--show')
  const diff = await scratch.dw('diff', 'show', '1')
  const act = await scratch.dw('act', '画面を並べます', '--left', 'w-1', '--right', 'explainer')
  hud.demonstrate()
  const stage = await scratch.dw('stage', 'w-1')
  // Assert
  expect([page, show, diff, act, stage].map(({ status, stderr }) => [status, stderr.split(':')[0]])).toEqual([
    [78, 'dw explain'],
    [78, 'dw explain --show'],
    [78, 'dw diff show'],
    [78, 'dw act --right explainer'],
    [78, 'dw stage'],
  ])
  expect(listedPages(scratch)).toHaveLength(pagesBefore)
  expect(diffOf(scratch)?.shown).toEqual([])
  expect(scratch.calls('agent-desktop').filter((args) => args.includes('resize-window'))).toEqual([])
})

// Value: protects=issue 354: what does not bring the panel goes on with the Explainer off
//   fails_when=the agent cannot read the reader's marks or put the panel away
test('with the Explainer off, dw explain --progress, --hide and --clear still work', async () => {
  // Arrange
  const scratch = makePageScratch()
  drawPages(scratch)
  await scratch.dw('explain', scratch.writeAt(`${scratch.folder}/page.md`, '# 合計\n'))
  switches(scratch, { 'explain.on': 0 })
  // Act
  const statuses = []
  for (const option of ['--progress', '--hide', '--clear']) {
    statuses.push((await scratch.dw('explain', option)).status)
  }
  // Assert
  expect(statuses).toEqual([0, 0, 0])
})

// Value: protects=issue 354: a page switched off while the panel draws it is kept, and the agent is told where
//   fails_when=dw waits its 10 s, or says that nothing was saved
//   seam=a HUD that draws no page
test('an Explainer switched off while a page comes up ends dw explain at once and names the kept page', async () => {
  // Arrange
  const scratch = makePageScratch()
  scratch.record('demo')
  scratch.hud()
  const running = scratch.start(['explain', scratch.writeAt(`${scratch.folder}/page.md`, '# 合計\n')])
  await eventually(() => listedPages(scratch).length > 0)
  // Act
  const pressedAt = Date.now()
  switches(scratch, { 'explain.on': 0 })
  const { status, stderr } = await running.done
  // Assert
  expect(status).toBe(78)
  expect(stderr).toContain('page 1 is saved in the Record and is not on the screen')
  expect(Date.now() - pressedAt).toBeLessThan(5000)
})

// Value: protects=issue 354: 次へ is never offered for something that would not show
//   fails_when=a Dialog goes out before the switch of its step was looked at
test('a prepared banner, page or Pause whose surface is off is refused before anything is asked', async () => {
  // Arrange
  const { scratch } = notesAreShown()
  switches(scratch, { 'note.on': 0, 'explain.on': 0 })
  const page = scratch.writeAt(`${scratch.folder}/page.md`, '# 合計\n')
  const pause = ['pause', 'cart', '--at', 'src/store.ts:42', '--title', '保存', '--meaning', page]
  // Act
  const outcomes = []
  for (const step of [['note', '合計を計算する'], ['explain', page], pause]) {
    outcomes.push(await scratch.dw('wait-user', '--next', '--then', ...step))
  }
  // Assert
  expect(outcomes.map(({ status, stderr }) => [status, stderr.split(' OFF')[0]])).toEqual([
    [78, 'dw wait-user --then note: Note is'],
    [78, 'dw wait-user --then explain: Explainer is'],
    [78, 'dw wait-user --then pause: Explainer and Note are'],
  ])
  expect(scratch.read('ask.json')).toBeUndefined()
})

// Value: protects=issue 354: the agent knows the switches from dw go on, and hears of each press once
//   fails_when=dw go says nothing, a press is told twice or by two commands at once, or never
test('dw go names the switches, and the next command says once what the user switched since', async () => {
  // Arrange
  const scratch = makeScratch()
  readyToStart(scratch)
  switches(scratch, {})
  const { stdout } = await go(scratch, 'switches')
  const before = await scratch.dw('say', '合計を見ます')
  // Act
  switches(scratch, { 'note.on': 1, 'explain.on': 0 })
  const atOnce = await Promise.all([1, 2, 3].map(() => scratch.dw('step', '合計')))
  const later = await scratch.dw('say', '合計を見ました')
  switches(scratch, { 'note.on': 1 })
  const back = await scratch.dw('say', '合計を見ました')
  await endHud(scratch)
  // Assert
  expect(stdout).toContain('surfaces: Explainer ON, Note OFF, Annotation ON\n')
  expect(before.stderr).toBe('')
  const told = atOnce.map(({ stderr }) => stderr).join('')
  expect(told.match(/^settings: .*$/gm)).toEqual([
    'settings: Explainer OFF, Note ON (the user switched them): put a Note beside what you explain now, and go on with both',
  ])
  expect(later.stderr).toBe('')
  expect(back.stderr).toBe('settings: Explainer ON (the user switched it)\n')
})

// Value: protects=issue 382: a walkthrough that goes on over an update of the plugin hears of no press that nobody made
//   fails_when=the other name that an earlier version wrote for the Note, or a surface that had no switch yet, reads as switched
//   seam=the file of the version before, written by hand
test('a switch that an earlier version named another way is not said to have been pressed', async () => {
  // Arrange
  const scratch = makeScratch()
  readyToStart(scratch)
  switches(scratch, {})
  await go(scratch, 'update')
  const [whose] = (scratch.read('surfaces-told') ?? '').split('\n')
  scratch.write('surfaces-told', `${whose}\nExplainer OFF, 説明バナー OFF\n`)
  // Act
  const { stderr } = await scratch.dw('say', '合計の行を見ています')
  const told = scratch.read('surfaces-told')
  await endHud(scratch)
  // Assert
  expect(stderr).toBe('settings: Explainer ON (the user switched it)\n')
  expect(told).toBe(`${whose}\nExplainer ON, Note OFF, Annotation ON\n`)
})

// Value: protects=issue 354: a page or a Note that the HUD reported in the moment the user switched it off counts as not shown
//   fails_when=the report is read before the switch: dw says shown, and the agent goes on as if the user had read it
//   seam=a HUD that reports nothing by itself: the switch and the report are written in one go
test('a report that comes together with the switch does not count as shown', async () => {
  // Arrange
  const pages = makePageScratch()
  pages.hud()
  const page = pages.start(['explain', pages.writeAt(`${pages.folder}/page.md`, '# 合計\n')])
  await eventually(() => listedPages(pages).length > 0)
  const notes = noteWalkthrough()
  notes.hud()
  const note = notes.start(['note', '合計を計算する', '--title', '合計'])
  const { id } = await eventually(() => plainNoteOf(notes))
  // Act
  switches(pages, { 'explain.on': 0 })
  report(pages, 1, htmlData(pages, 1)['buildId'])
  switches(notes, { 'note.on': 0 })
  notes.write('explain/note-shown.json', JSON.stringify({ id, frame: [0, 0, 460, 200] }))
  const [shownPage, shownNote] = await Promise.all([page.done, note.done])
  // Assert
  expect([shownPage.status, shownNote.status]).toEqual([78, 78])
})

// Value: protects=issue 380: while the Annotations are OFF no message sends the agent to them, and each names what is ON
//   fails_when=a Fix line of the Note, the Explainer, a Dialog or a Pause still says dw annotate, or a surface that is OFF
//   no_claim=what the agent does with the line (skill-eval)
test.each([
  [{ 'note.on': 1, 'explain.on': 1 }, 'with dw note'],
  [
    { 'note.on': 0, 'explain.on': 1 },
    'on a page with dw explain if the user chose pages, else in your reply, which the Mirror shows',
  ],
  [{ 'note.on': 0, 'explain.on': 0 }, 'in your reply, which the Mirror shows, with one line of dw say'],
])('with Annotation OFF and %j every Fix line names what is on', async (others, where) => {
  // Arrange
  const { scratch } = dialogWalkthrough()
  switches(scratch, { 'annotation.on': 0, ...others })
  const refused = [
    ['annotate', '--near', '1,2,3,4', 'ここです'],
    ['wait-user', '--next', '読んでください'],
    ['wait-user', '--read', '読んでください'],
    ['ask', '一行目\n二行目'],
    ...(others['note.on'] === 0 ? [['note', '合計を計算する']] : []),
    ...(others['explain.on'] === 0 ? [['explain', '--show']] : []),
  ]
  // Act
  const said = await Promise.all(refused.map((args) => scratch.dw(...args)))
  // Assert
  for (const { stderr } of said) {
    expect(stderr).toContain(where)
    expect(stderr).not.toContain('dw annotate,')
    expect(stderr).not.toContain('with dw annotate')
  }
})
