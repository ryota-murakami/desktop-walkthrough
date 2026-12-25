import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import path from 'node:path'

import { expect, test } from 'vitest'

import { twoPageRecord } from '../testing/panel.ts'
import { eventually, type Scratch } from '../testing/scratch.ts'
import { Exit } from '../exit.ts'
import { handout } from './command.ts'
import {
  dwAfter,
  makeHandoutScratch,
  placeRenderer,
  PUBLISHED,
  seenInput,
  STAND_IN_LIBRARIES,
  whileBuilding,
} from './testing.ts'

/** A file that begins as every Handout does. */
const aHandout = (body = ''): string =>
  `<!doctype html>\n<html lang="ja">\n<head>\n<meta charset="utf-8">\n<meta name="dw-handout" content="1">\n</head><body>${body}</body></html>\n`

/**
 * A renderer that notes when it comes and when it goes. It stays for SECONDS, or until the function that this gives is
 * called; it ends with the scratch folder in any case.
 */
function slowRenderer(scratch: Scratch, stay: { seconds: number } | 'until told'): () => void {
  const goOn = path.join(scratch.folder, 'go-on')
  const wait =
    stay === 'until told'
      ? `while [ -d '${scratch.folder}' ] && [ ! -e '${goOn}' ]; do sleep 0.02; done`
      : `sleep ${stay.seconds}`
  const trace = path.join(scratch.folder, 'trace')
  placeRenderer(scratch, `echo enter >> '${trace}'\n${wait}\necho leave >> '${trace}'\n${PUBLISHED}`)
  return () => writeFileSync(goOn, '')
}

const traceOf = (scratch: Scratch): string[] => {
  const trace = path.join(scratch.folder, 'trace')
  return existsSync(trace) ? readFileSync(trace, 'utf8').trimEnd().split('\n') : []
}

// Value: protects=a file that is no Handout is never replaced, and an earlier Handout may be
//   fails_when=the marker's text anywhere near the top makes a file a Handout
test('--out never replaces a file that only mentions the marker; a file that starts as a Handout may be replaced', async () => {
  // Arrange
  const scratch = makeHandoutScratch()
  twoPageRecord(scratch, 'guarded')
  const text = '<!doctype html>\n<form><input name="dw-handout"></form>\n'
  const form = scratch.writeAt(path.join(scratch.folder, 'form.html'), text)
  const earlier = scratch.writeAt(path.join(scratch.folder, 'earlier-handout.html'), aHandout())
  // Act
  const refused = await scratch.dw('handout', 'guarded', '--out', form)
  const reached = seenInput(scratch)
  await scratch.dw('handout', 'guarded', '--out', earlier)
  // Assert
  expect(refused.status).toBe(1)
  expect(refused.stdout).toContain(
    `HANDOUT_OUT_EXISTS ${form} holds a file that is not a Handout: it was left as it is; choose another --out\n`,
  )
  expect(readFileSync(form, 'utf8')).toBe(text)
  expect(reached).toBeUndefined()
  expect(seenInput(scratch)).toBeDefined()
})

// Value: protects=the user's own file under the name of a Handout, in the Record too
//   fails_when=dw takes handout.html in its Record for its own without a look
test('a file that is not a Handout is left untouched, at handout.html and at --out (HANDOUT_OUT_EXISTS)', async () => {
  // Arrange
  const scratch = makeHandoutScratch()
  const record = twoPageRecord(scratch, 'guard')
  const own = scratch.writeAt(path.join(record, 'handout.html'), 'my own notes\n')
  const other = scratch.writeAt(path.join(scratch.folder, 'notes.html'), 'other notes\n')
  // Act
  const inRecord = await scratch.dw('handout', 'guard')
  const atOut = await scratch.dw('handout', 'guard', '--out', other)
  // Assert
  expect([inRecord.status, atOut.status]).toEqual([1, 1])
  expect(inRecord.stdout).toContain(`HANDOUT_OUT_EXISTS ${own} holds a file that is not a Handout`)
  expect(atOut.stdout).toContain(`HANDOUT_OUT_EXISTS ${other} holds a file that is not a Handout`)
  expect([readFileSync(own, 'utf8'), readFileSync(other, 'utf8')]).toEqual([
    'my own notes\n',
    'other notes\n',
  ])
})

// Value: protects=the agent hears that a file name is missing
//   fails_when=dw writes beside the folder, or a name of its own into it
test('--out naming a folder is refused', async () => {
  // Arrange
  const scratch = makeHandoutScratch()
  twoPageRecord(scratch, 'guard')
  // Act
  const { status, stdout } = await scratch.dw('handout', 'guard', '--out', scratch.folder)
  // Assert
  expect(status).toBe(1)
  expect(stdout).toContain(`HANDOUT_OUT_EXISTS ${scratch.folder} is a folder: name a file\n`)
})

// Value: protects=reading a pipe waits for a writer for good
//   fails_when=dw opens the target to look whether it is a Handout before it knows what it is
test('--out naming a pipe is refused at once, never read', async () => {
  // Arrange
  const scratch = makeHandoutScratch()
  twoPageRecord(scratch, 'piped')
  const pipe = path.join(scratch.folder, 'out.fifo')
  execFileSync('/usr/bin/mkfifo', [pipe])
  // Act
  const { status, stdout } = await scratch.dw('handout', 'piped', '--out', pipe)
  // Assert
  expect(status).toBe(1)
  expect(stdout).toContain(`HANDOUT_OUT_EXISTS ${pipe} is not a regular file: it was left as it is`)
})

// Value: protects=a link would be replaced by a file, and the file it points to stay as it was
//   fails_when=the export goes on as the link leads to a Handout
test('--out naming a symbolic link is refused: name the file itself', async () => {
  // Arrange
  const scratch = makeHandoutScratch()
  twoPageRecord(scratch, 'linked')
  const file = scratch.writeAt(path.join(scratch.folder, 'linked-target.html'), aHandout())
  const link = path.join(scratch.folder, 'linked.html')
  symlinkSync(file, link)
  // Act
  const { status, stdout } = await scratch.dw('handout', 'linked', '--out', link)
  // Assert
  expect(status).toBe(1)
  expect(stdout).toContain(`HANDOUT_OUT_EXISTS ${link} is a symbolic link: name the file itself\n`)
  expect(seenInput(scratch)).toBeUndefined()
})

// Value: protects=two exports of one Record write one file
//   fails_when=the second renderer starts while the first one runs, or the second export fails instead of waiting
test('two concurrent exports of the same Record serialize cleanly without overlapping', async () => {
  // Arrange
  const scratch = makeHandoutScratch()
  twoPageRecord(scratch, 'serial')
  slowRenderer(scratch, { seconds: 0.6 })
  // Act
  const both = await Promise.all([scratch.dw('handout', 'serial'), scratch.dw('handout', 'serial')])
  // Assert
  expect(both.map(({ status }) => status)).toEqual([0, 0])
  expect(traceOf(scratch)).toEqual(['enter', 'leave', 'enter', 'leave'])
})

// Value: protects=the wait for another export has an end, and says why
//   fails_when=the export waits for good, or goes on beside the other one
test('a concurrent export of a busy Record times out with HANDOUT_RECORD before starting the renderer', async () => {
  // Arrange
  const scratch = makeHandoutScratch()
  twoPageRecord(scratch, 'busy')
  const goOn = slowRenderer(scratch, 'until told')
  const first = scratch.start(['handout', 'busy'])
  await eventually(() => traceOf(scratch).length === 1, 20_000)
  // Act
  const second = await scratch.start(['handout', 'busy'], { env: { DW_LOCK_WAIT: '1' } }).done
  const trace = traceOf(scratch)
  goOn()
  // Assert
  expect(second.status).toBe(1)
  expect(second.stdout).toContain(
    'HANDOUT_RECORD another export of busy is already running: export again in a moment\n',
  )
  expect(trace).toEqual(['enter'])
  expect((await first.done).status).toBe(0)
})

/** A folder, and a link to it, to name one file in two ways. */
function folderAndLink(scratch: Scratch): { folder: string; link: string } {
  const [folder, link] = [
    path.join(scratch.folder, 'real-folder'),
    path.join(scratch.folder, 'linked-folder'),
  ]
  mkdirSync(folder)
  symlinkSync(folder, link)
  return { folder, link }
}

// Value: protects=two exports write one target one after the other, whatever path leads there
//   fails_when=the lock is made from the path as it was given
test('concurrent exports of different Records to the same --out (via symlinked parent) serialize cleanly', async () => {
  // Arrange
  const scratch = makeHandoutScratch()
  for (const name of ['target-a', 'target-b']) twoPageRecord(scratch, name)
  const { folder, link } = folderAndLink(scratch)
  slowRenderer(scratch, { seconds: 0.6 })
  // Act
  const both = await Promise.all([
    scratch.dw('handout', 'target-a', '--out', path.join(folder, 'shared.html')),
    scratch.dw('handout', 'target-b', '--out', path.join(link, 'shared.html')),
  ])
  // Assert
  expect(both.map(({ status }) => status)).toEqual([0, 0])
  expect(traceOf(scratch)).toEqual(['enter', 'leave', 'enter', 'leave'])
})

// Value: protects=the wait for another export has an end, and says why
//   fails_when=the export waits for good, or two exports write one file at the same time
test('a concurrent export to a busy --out path stops with HANDOUT_OUT_EXISTS before starting the renderer', async () => {
  // Arrange
  const scratch = makeHandoutScratch()
  for (const name of ['target-a', 'target-b']) twoPageRecord(scratch, name)
  const { folder, link } = folderAndLink(scratch)
  const goOn = slowRenderer(scratch, 'until told')
  const first = scratch.start(['handout', 'target-a', '--out', path.join(folder, 'busy.html')])
  await eventually(() => traceOf(scratch).length === 1, 20_000)
  // Act
  const args = ['handout', 'target-b', '--out', path.join(link, 'busy.html')]
  const second = await scratch.start(args, { env: { DW_LOCK_WAIT: '1' } }).done
  const trace = traceOf(scratch)
  goOn()
  // Assert
  expect(second.status).toBe(1)
  expect(second.stdout).toContain(
    `HANDOUT_OUT_EXISTS another export is already writing ${link}/busy.html: export again in a moment\n`,
  )
  expect(trace).toEqual(['enter'])
  expect((await first.done).status).toBe(0)
})

// Value: protects=an edit of the earlier Handout made during an export: the renderer tells it by the digest from before
//   fails_when=dw takes the digest after the pages were built, or two exports write one log
test('input.json carries targetSnapshot from export start (pre-edit digest) and an isolated per-run log', async () => {
  // Arrange
  const scratch = makeHandoutScratch()
  const record = twoPageRecord(scratch, 'snapshot')
  const file = path.join(record, 'handout.html')
  // Act
  await scratch.dw('handout', 'snapshot')
  const withoutOne = seenInput(scratch)?.targetSnapshot
  rmSync(file, { force: true })
  writeFileSync(file, aHandout('original'))
  whileBuilding(scratch, () => writeFileSync(file, aHandout('edited while dw builds')))
  await scratch.dw('handout', 'snapshot')
  const { targetSnapshot, log } = seenInput(scratch)!
  // Assert
  expect(withoutOne).toEqual({ existed: false })
  expect(targetSnapshot).toMatchObject({
    existed: true,
    digest: createHash('sha256').update(aHandout('original')).digest('hex'),
  })
  expect(log).not.toBe(scratch.at('handout.log'))
  expect(readFileSync(file, 'utf8')).toBe(aHandout('edited while dw builds'))
})

// Value: protects=the path that dw says and notes is the one the caller knows, and leads to the file
//   fails_when=the links on the way are resolved, or a folder that is gone counts as /: dw starts Node there
test("a relative --out is said and noted under the caller's own name for the folder, links left in it, and refused from a folder that is gone", async () => {
  // Arrange
  const scratch = makeHandoutScratch()
  twoPageRecord(scratch, 'relative')
  const { link } = folderAndLink(scratch)
  const gone = path.join(scratch.folder, 'gone')
  placeRenderer(scratch, PUBLISHED)
  // Act
  const args = ['handout', 'relative', '--out', 'shared.html']
  const inLink = await scratch.start(args, { cwd: link, env: { PWD: link } }).done
  const journal = scratch.journal('relative')
  const fromGone = dwAfter(scratch, `mkdir '${gone}' && cd '${gone}' && rmdir '${gone}'`, args)
  // Assert
  expect(inLink.status).toBe(0)
  expect(inLink.stdout).toContain(`handout: written ${link}/shared.html (`)
  expect(journal).toContain(`📤 Handout → ${link}/shared.html\n`)
  expect(fromGone.status).toBe(1)
  expect(fromGone.stdout).toContain(
    `HANDOUT_OUT_EXISTS the folder of ${gone}/shared.html does not exist: create it, or choose another --out\n`,
  )
})

// Value: protects=nothing is written into / for a caller whose folder has no name any more: a shell that began in a folder
//   that was gone; fails_when=no name counts as the name of /; seam=the environment as src/cli.ts gives it then
test('a relative --out from a folder that has no name is refused, not taken from /', async () => {
  // Arrange
  const scratch = makeHandoutScratch()
  twoPageRecord(scratch, 'nameless')
  scratch.env['PWD'] = ''
  const { dw, printed } = scratch.call()
  // Act
  const status = await handout(dw, ['nameless', '--out', 'shared.html'], STAND_IN_LIBRARIES).catch(
    (error: unknown) => (error instanceof Exit ? error.status : error),
  )
  // Assert
  expect(status).toBe(1)
  expect(printed()).toBe(
    'handout: HANDOUT_OUT_EXISTS the folder dw was called in is gone, so shared.html names no file: give --out a path from /\n',
  )
})
