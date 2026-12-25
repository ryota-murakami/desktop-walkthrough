import { chmodSync, existsSync, readFileSync, symlinkSync } from 'node:fs'
import path from 'node:path'

import { expect, test } from 'vitest'

import { makeScratch, type Scratch } from '../testing/scratch.ts'
import { readyToStart, succeeds } from '../testing/walkthrough.ts'

/** A Record of two pages, with the pictures of its Pauses in images/. Gives the folder. */
function recordWith(scratch: Scratch, name: string, pictures: Record<string, string> = {}): string {
  const folder = path.join(scratch.records, name)
  scratch.writeAt(path.join(folder, 'journal.md'), `# 記録：${name}\n`)
  scratch.writeAt(path.join(folder, 'pages/01-一枚目.md'), '# 一枚目\n\n本文 1\n')
  scratch.writeAt(path.join(folder, 'pages/02-二枚目.md'), '# 二枚目\n\n本文 2\n')
  scratch.writeAt(path.join(folder, 'pages/sections.tsv'), '1\t\n2\t\n')
  for (const [picture, text] of Object.entries(pictures))
    scratch.writeAt(path.join(folder, 'images', picture), text)
  return folder
}

const [FIRST, SECOND, THIRD] = [
  'pause-20261210-101500-1.png',
  'pause-20261210-101600-2.png',
  'pause-20261210-101700-3.png',
] as const

function ready(): Scratch {
  const scratch = makeScratch()
  readyToStart(scratch)
  return scratch
}

const inExplainer = (scratch: Scratch, picture: string): string | undefined =>
  scratch.read(`explain/images/${picture}`)

const notPutBack = (scratch: Scratch, count: number): string =>
  `dw: ${count} of the Pauses' pictures could not be put back into the Explainer (${scratch.at('explain/images')}): their pages show no picture\n`

// Value: protects=#55: the pages of a resumed Pause show their pictures, whose copies dw end removed; a picture that is a
//   link is not followed, and neither is the Record's images/ when it is one
//   fails_when=a resumed page draws a broken picture, or a link puts its target where the HUD reads pictures
//   no_claim=the HUD drawing the picture
test("dw resume brings the Pauses' pictures back from the record into the Explainer, and follows no link there", async () => {
  // Arrange
  const [own, linked] = [ready(), ready()]
  const folder = recordWith(own, 'pause-pictures', { [FIRST]: 'png 1' })
  symlinkSync(path.join(folder, 'journal.md'), path.join(folder, 'images', SECOND))
  const elsewhere = path.join(linked.folder, 'elsewhere')
  linked.writeAt(path.join(elsewhere, FIRST), 'png 1')
  symlinkSync(elsewhere, path.join(recordWith(linked, 'pause-pictures'), 'images'))
  // Act
  await Promise.all([own, linked].map((scratch) => succeeds(scratch, 'resume', 'pause-pictures')))
  // Assert
  expect([inExplainer(own, FIRST), inExplainer(own, SECOND)]).toEqual(['png 1', undefined])
  expect(inExplainer(linked, FIRST)).toBeUndefined()
})

// Value: protects=#59: a picture goes back only where nothing stands, and one that could not is said while the resume goes on
//   fails_when=a file in the Explainer's folder is written over, also through a link, or a failed copy is passed over
//   no_claim=how a file of that name comes to be there
test("dw resume puts a Pause's picture back only where nothing stands, writes through no link, and says a picture it could not put back", async () => {
  // Arrange: one picture is there already, one is a link to another file
  const pictures = { [FIRST]: 'record 1', [SECOND]: 'record 2', [THIRD]: 'record 3' }
  const [beside, without] = [ready(), ready()]
  for (const scratch of [beside, without]) recordWith(scratch, 'pause-pictures', pictures)
  beside.write(`explain/images/${FIRST}`, 'there already')
  const another = beside.writeAt(path.join(beside.folder, 'another-file'), 'another file')
  symlinkSync(another, beside.at('explain/images', SECOND))
  // Arrange: a file has the name of the folder
  without.write('explain/images', '')
  // Act
  const [kept, said] = await Promise.all(
    [beside, without].map((scratch) => succeeds(scratch, 'resume', 'pause-pictures')),
  )
  // Assert
  expect([inExplainer(beside, FIRST), readFileSync(another, 'utf8'), inExplainer(beside, THIRD)]).toEqual([
    'there already',
    'another file',
    'record 3',
  ])
  expect(kept!.stderr).not.toContain('could not be put back')
  expect(said!.stderr).toContain(notPutBack(without, 3))
})

// Value: protects=a picture that could not be copied leaves no part of itself, and the next resume puts the whole one back
//   fails_when=the part stays: every later resume takes it for the picture, and its page shows a broken one
//   seam=a picture that cannot be read
test("dw resume leaves no part of a Pause's picture after a copy that broke off, and the next resume puts it back whole", async () => {
  // Arrange
  const scratch = ready()
  const folder = recordWith(scratch, 'pause-pictures', { [FIRST]: 'the whole picture' })
  chmodSync(path.join(folder, 'images', FIRST), 0o000)
  // Act
  const broken = await succeeds(scratch, 'resume', 'pause-pictures')
  const left = existsSync(scratch.at('explain/images', FIRST))
  chmodSync(path.join(folder, 'images', FIRST), 0o644)
  await succeeds(scratch, 'resume', 'pause-pictures')
  // Assert
  expect(broken.stderr).toContain(notPutBack(scratch, 1))
  expect(left).toBe(false)
  expect(inExplainer(scratch, FIRST)).toBe('the whole picture')
})

// Value: protects=a dw resume that bridge.lock refuses changes no picture of the walkthrough that runs
//   fails_when=the pictures are copied before the lock is had
test("a dw resume that the bridge lock refuses leaves the Explainer's pictures as they are", async () => {
  // Arrange
  const scratch = ready()
  recordWith(scratch, 'pause-pictures', { [FIRST]: 'png 1', [SECOND]: 'png 2' })
  scratch.write(`explain/images/${FIRST}`, 'of the walkthrough that runs')
  scratch.hold('bridge/bridge.lock')
  // Act
  const { status } = await scratch.start(['resume', 'pause-pictures'], { env: { DW_LOCK_WAIT: '0' } }).done
  // Assert
  expect(status).toBe(1)
  expect([inExplainer(scratch, FIRST), inExplainer(scratch, SECOND)]).toEqual([
    'of the walkthrough that runs',
    undefined,
  ])
})

// Value: protects=dw resume does not open the Explainer that the user had closed: the HUD takes pages that are there at its
//   launch for read
//   fails_when=the pages come back after the launch: the HUD then opens the panel for each
//   seam=a HUD that counts the pages in the index as it starts; no_claim=that the HUD leaves the panel closed
test("dw resume puts the record's pages back into the Explainer before the HUD starts", async () => {
  // Arrange
  const scratch = makeScratch()
  readyToStart(scratch, { hud: 'jq ".pages | length" "$1/explain/index.json" > "$1/pages-at-launch"' })
  recordWith(scratch, 'resume-before-hud')
  // Act
  const { output } = await succeeds(scratch, 'resume', 'resume-before-hud')
  // Assert
  expect(scratch.read('pages-at-launch')).toBe('2\n')
  expect(output).toMatch(/^resumed: {2}2 page\(s\) back in the explainer/m)
})
