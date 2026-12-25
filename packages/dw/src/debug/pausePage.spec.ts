import { spawnSync } from 'node:child_process'
import { mkdirSync, readFileSync, rmSync } from 'node:fs'
import path from 'node:path'

import { expect, test } from 'vitest'

import { writeHtml } from '../testing/panel.ts'
import { makeScratch, type Scratch } from '../testing/scratch.ts'
import { dividePage, hidePause } from './pausePage.ts'

/** Writes the page of two forms as packages/debug does (its pausePage.spec.ts holds their shape). Gives the folder. */
function twoForms(scratch: Scratch, name: string, hud: string, handout: string): string {
  const folder = path.join(scratch.folder, name)
  mkdirSync(folder)
  const block = (reader: string, text: string): string =>
    `<!-- ${reader}-only -->\n\n${text}\n\n<!-- /${reader}-only -->\n`
  scratch.writeAt(path.join(folder, 'page.hud.md'), `${hud}\n`)
  scratch.writeAt(path.join(folder, 'page.handout.md'), `${handout}\n`)
  scratch.writeAt(path.join(folder, 'page.md'), `${block('hud', hud)}\n${block('handout', handout)}`)
  return folder
}

const VALUE = 'session = "alice-42"'
const MASKED = 'session = •••'

// Value: protects=issue 113: a page of two forms is shown only when dw's filter gives each reader exactly their form
//   fails_when=a page whose text for one reader differs by one line is shown in two forms, one form alone is shown unchecked, or
//   a page is said to be shown masked that dw explain then refuses
//   seam=the function on pages written by hand; no_claim=that dw debug show calls it (show.spec.ts)
test("a Pause's page keeps its two forms only when dw's filter gives each reader exactly their form, and is the Handout's form otherwise", () => {
  // Arrange
  const scratch = makeScratch()
  const divided = (folder: string): { shown: boolean; said: boolean; page: string } => {
    const { dw, printed } = scratch.call()
    const shown = dividePage(dw, folder)
    return {
      shown,
      said: printed().includes('the page shows the values masked, as a Handout reads them'),
      page: readFileSync(path.join(folder, 'page.md'), 'utf8'),
    }
  }
  const fine = twoForms(scratch, 'fine', VALUE, MASKED)
  const before = readFileSync(path.join(fine, 'page.md'), 'utf8')
  const openFence = '~~~text\nopen\n\n'
  const fence = twoForms(scratch, 'fence', openFence + VALUE, openFence + MASKED)
  // Marker lines of the forms' own would swap the two readers' texts. They have no partners, so dw explain refuses the page
  const swap = '<!-- /hud-only -->\n\n<!-- handout-only -->\n\n'
  const markers = twoForms(scratch, 'markers', swap + VALUE, swap + MASKED)
  // The filter reads this one without an error, and only the comparison can tell
  const oneLine = twoForms(scratch, 'one-line', VALUE, MASKED)
  scratch.writeAt(path.join(oneLine, 'page.hud.md'), `one more line\n${VALUE}\n`)
  const half = twoForms(scratch, 'half', VALUE, MASKED)
  rmSync(path.join(half, 'page.hud.md'))
  // A marker of the meaning's own that has no partner: the refusal of dw explain names it
  const lone = '<!-- hud-only -->\n\n'
  const broken = twoForms(scratch, 'broken', lone + VALUE, lone + MASKED)
  // Without the Handout's form there is nothing that both readers may see
  const noHandout = twoForms(scratch, 'no-handout', VALUE, MASKED)
  rmSync(path.join(noHandout, 'page.handout.md'))
  // Act and Assert
  expect(divided(fine)).toEqual({ shown: true, said: false, page: before })
  expect(divided(fence)).toEqual({ shown: true, said: true, page: `${openFence}${MASKED}\n` })
  expect(divided(markers)).toEqual({ shown: true, said: false, page: `${swap}${MASKED}\n` })
  expect(divided(oneLine)).toEqual({ shown: true, said: true, page: `${MASKED}\n` })
  expect(divided(half)).toEqual({ shown: true, said: true, page: `${MASKED}\n` })
  expect(divided(broken)).toEqual({ shown: true, said: false, page: `${lone}${MASKED}\n` })
  expect(divided(noHandout).shown).toBe(false)
})

const PAUSE = { status: 0, number: 3, build: 'abc-123' }

/** A panel whose page 3 is a Pause, and that the user has just asked to show. */
function pauseIsInFront(): Scratch {
  const scratch = makeScratch()
  scratch.program('swiftc', 'exit 1')
  scratch.write('explain/index.json', '{"current":3,"pages":[{"n":3,"title":"停止の説明"}]}')
  writeHtml(scratch, 3, { buildId: 'abc-123' })
  scratch.write('explain/visibility-request', 'show')
  return scratch
}

const requested = (scratch: Scratch): string | undefined => scratch.read('explain/visibility-request')

// Value: protects=issue 159: a lock that is held explains a skipped hide, and what was asked of the panel stays
//   fails_when=the failure replaces the request; seam=the function, with a lock that it does not wait for
test('dw debug show warns about a busy page lock and leaves the pending show request alone', async () => {
  // Arrange
  const scratch = pauseIsInFront()
  scratch.env['DW_LOCK_WAIT'] = '0'
  scratch.hold('explain/.dw-lock')
  const { dw, printed } = scratch.call()
  // Act
  const asked = await hidePause(dw, PAUSE)
  // Assert
  expect(asked).toBe(false)
  expect(printed()).toContain(
    'debug show: skipped hiding the Explainer because the page lock was unavailable\n',
  )
  expect(requested(scratch)).toBe('show')
})

// Value: protects=the HUD can tell the hide of one Pause from what the user asked for
//   fails_when=the request of a Pause closes whatever page is in front, or dw explain --hide names a page
test('a Pause hide names the page and build while dw explain --hide remains unconditional', async () => {
  // Arrange
  const scratch = pauseIsInFront()
  const { dw } = scratch.call()
  // Act
  const asked = await hidePause(dw, PAUSE)
  const ofPause = requested(scratch)
  const { status } = await scratch.dw('explain', '--hide')
  // Assert
  expect([asked, ofPause]).toEqual([true, 'hide-pause 3 abc-123\n'])
  expect([status, requested(scratch)]).toEqual([0, 'hide'])
})

// Value: protects=a hide that could not be asked for is said, and the request on file stays whole
//   fails_when=the HUD reads a part of a line; seam=macOS lets nothing take the file's place (chflags uchg)
test('dw debug show explains a failed hide request and keeps the manual request', async () => {
  // Arrange
  const scratch = pauseIsInFront()
  scratch.write('explain/visibility-request', 'hide')
  spawnSync('/usr/bin/chflags', ['uchg', scratch.at('explain/visibility-request')])
  const { dw, printed } = scratch.call()
  // Act
  const asked = await hidePause(dw, PAUSE)
  // Assert
  expect([asked, printed()]).toEqual([
    false,
    'debug show: skipped hiding the Explainer because the request could not be written\n',
  ])
  expect(requested(scratch)).toBe('hide')
})
