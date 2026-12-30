import path from 'node:path'

import { expect, test, vi } from 'vitest'

import { noteWalkthrough, plainNoteOf } from '../note/testing.ts'
import { makePageScratch, report } from '../testing/panel.ts'

/** What the user and the HUD do right after `dw` has read the switches: `act` runs at each such look. */
const meanwhile = vi.hoisted(() => ({ opened: undefined as number | undefined, act: () => {} }))

vi.mock('node:fs', async (original) => {
  const fs = await original<typeof import('node:fs')>()
  return {
    ...fs,
    openSync: (...args: Parameters<typeof fs.openSync>): number => {
      const file = fs.openSync(...args)
      if (path.basename(String(args[0])) === 'settings.json') meanwhile.opened = file
      return file
    },
    closeSync: (file: number): void => {
      fs.closeSync(file)
      if (file !== meanwhile.opened) return
      meanwhile.opened = undefined
      meanwhile.act()
    },
  }
})

const { confirmPage } = await import('../explain/show.ts')
const { note } = await import('../note/command.ts')

// Value: protects=issue 377: a page that the HUD reported right after the user switched the Explainer off does not count as shown
//   fails_when=dw looks at the switch, then at the report, and takes a report that came after the switch for a page on the screen
//   why_new=surfaces.spec.ts writes the two in one go, and meets this moment once in many runs
//   seam=the press and the report come right after dw has read the switch; no_claim=how the HUD draws the page
test('a page that is switched off between two looks of dw explain counts as not shown, though its report is there', async () => {
  // Arrange
  const scratch = makePageScratch()
  scratch.write('settings.json', JSON.stringify({ 'explain.on': 1 }))
  const { dw, printed } = scratch.call()
  meanwhile.act = () => {
    meanwhile.act = () => {}
    scratch.write('settings.json', JSON.stringify({ 'explain.on': 0 }))
    report(scratch, 1, 'build-1')
  }
  const page = { number: 1, shown: 0, rewrites: false, section: '', title: '合計', build: 'build-1' }
  // Act
  const status = await confirmPage(dw, { ...page, record: undefined, recorded: true })
  // Assert
  expect(status).toBe(78)
  expect(printed()).toContain('page 1 is kept in the panel and is not on the screen')
})

// Value: protects=issue 377: the same for a Note, whichever of its looks at the settings the press comes after
//   fails_when=dw note takes a frame that came after the switch for a Note on the screen
//   why_new=dw note reads the settings twice at each look, for the grant of a dw ask --banner and for the switch
//   seam=the press and the report come right after dw has read the settings, once the Note is in its place
//   no_claim=how the HUD draws the Note
test.each([1, 2, 3, 4])(
  'a Note that is switched off after look %i of dw note counts as not shown, though its frame is there',
  async (last) => {
    // Arrange
    const scratch = noteWalkthrough()
    scratch.hud()
    scratch.write('settings.json', JSON.stringify({ 'note.on': 1 }))
    const { dw, printed } = scratch.call()
    let looks = 0
    meanwhile.act = () => {
      const shown = plainNoteOf(scratch)
      if (!shown || ++looks !== last) return
      scratch.write('settings.json', JSON.stringify({ 'note.on': 0 }))
      scratch.write('explain/note-shown.json', JSON.stringify({ id: shown.id, frame: [0, 0, 460, 200] }))
    }
    // Act
    const status = await note(dw, ['合計を計算する', '--title', '合計'])
    // Assert
    expect(status).toBe(78)
    expect(printed()).toContain('the text is kept and is not on the screen')
  },
)
