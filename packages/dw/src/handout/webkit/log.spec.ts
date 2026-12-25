import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, rmdirSync, statSync } from 'node:fs'
import path from 'node:path'

import { describe, expect, test } from 'vitest'

import { isAlive } from '../../os/process.ts'
import { eventually } from '../../testing/scratch.ts'
import {
  aclOf,
  exportRecord,
  filesBeside,
  firstExport,
  goldenRecord,
  htmlOf,
  makeRendererScratch,
  render,
  rendererInput,
} from './testing.ts'

describe('the renderer: its log, a web content process that ends, the folder of the earlier Handout', () => {
  // Value: protects=issue 166: the Handout's log says where an export stood when it stopped: for each page, in order, its
  //   report, then the start and the end of its measurement
  //   fails_when=a line is missing, or a page's lines are mixed with the next one's; why_new=no test read them (issue 173)
  //   no_claim=the times on the lines, and an export that stops part way
  test("the Handout's log shows each page's report, then the start and the end of its measurement, page by page", async () => {
    // Arrange
    const scratch = makeRendererScratch()
    goldenRecord(scratch, 'measured-log')
    // Act
    const { status } = await exportRecord(scratch, 'measured-log')
    // Assert
    const lines = (scratch.read('handout.log') ?? '').split('\n')
    const measured = lines.flatMap(
      (line) => / page (\d+ reported(?=: )|\d+ measurement (?:started|completed)$)/.exec(line)?.[1] ?? [],
    )
    expect(status).toBe(0)
    expect(measured).toEqual([
      '1 reported',
      '1 measurement started',
      '1 measurement completed',
      '2 reported',
      '2 measurement started',
      '2 measurement completed',
      '3 reported',
      '3 measurement started',
      '3 measurement completed',
    ])
  })

  // Value: protects=a crash's own words are in the log that dw names: the renderer's standard error goes there too
  //   fails_when=the renderer makes the file anew, and what was written before is gone
  test('the renderer adds to the log dw sends its standard error to, so nothing written there is lost', async () => {
    // Arrange
    const scratch = makeRendererScratch()
    const input = await rendererInput(scratch, goldenRecord(scratch, 'direct'), 'log')
    scratch.writeAt(input.log, 'dw: before the renderer\n')
    const before = statSync(input.log).ino
    // Act
    await render(scratch, input)
    // Assert
    expect(statSync(input.log).ino).toBe(before)
    expect(htmlOf(input.log)).toMatch(/^dw: before the renderer\n.*start: 3 page\(s\)/)
  })

  // Value: protects=a crash of WebKit while a page renders is said with the page, and nothing is published
  //   fails_when=the export waits for a page that no process draws; seam=limits.endPageProcessAt ends that process as the
  //   page begins to load: WebKit tells the renderer as it tells of a crash
  test('a page whose web content process ends while it renders stops with HANDOUT_RENDERER and its number: nothing is published', async () => {
    // Arrange
    const scratch = makeRendererScratch()
    const input = await rendererInput(scratch, goldenRecord(scratch, 'direct'), 'crashed')
    // Act
    const { ok, diagnostics } = await render(scratch, {
      ...input,
      limits: { ...input.limits, endPageProcessAt: 2 },
    })
    // Assert
    expect(ok).toBe(false)
    expect(diagnostics[0]).toMatchObject({ code: 'HANDOUT_RENDERER', page: 2 })
    expect(diagnostics[0]?.message).toContain('the web content process of page 2 ended')
    expect(existsSync(input.out)).toBe(false)
  })

  // Value: protects=an earlier Handout that could not be read first cannot be told from a save
  //   fails_when=it goes without a word; seam=limits.digestLimitBytes of one byte, as for a file past 512 MiB
  test('an earlier Handout whose content could not be read first is kept beside, with its own warning', async () => {
    // Arrange
    const scratch = makeRendererScratch()
    const input = await rendererInput(scratch, goldenRecord(scratch, 'direct'), 'unread')
    await firstExport(scratch, input)
    // Act
    const { ok, warnings } = await render(scratch, {
      ...input,
      limits: { ...input.limits, digestLimitBytes: 1 },
    })
    // Assert
    const [kept = ''] = filesBeside(input.out)
    expect(ok).toBe(true)
    expect(warnings.map(({ message }) => message)).toContain(
      `the earlier Handout could not be checked for a save made while it was replaced: it is kept at ${kept}`,
    )
    expect(htmlOf(kept)).toContain('<meta name="dw-handout" content="1">')
  })

  // Value: protects=while the earlier Handout is out of its place, only its owner can change it
  //   fails_when=the run's folder inherits the entry of the folder around it, which lets everyone add and remove files
  //   seam=the earlier Handout is kept there, as its content could not be read first
  test('the earlier Handout is swapped out into a folder its owner alone can change, whatever the folder around it allows', async () => {
    // Arrange
    const scratch = makeRendererScratch()
    const folder = path.join(scratch.folder, 'owned')
    mkdirSync(folder)
    const entry = 'everyone allow list,add_file,search,delete_child,file_inherit,directory_inherit'
    execFileSync('/bin/chmod', ['+a', entry, folder])
    const control = path.join(folder, 'control')
    mkdirSync(control)
    const inherited = aclOf(control)
    rmdirSync(control)
    const input = await rendererInput(
      scratch,
      goldenRecord(scratch, 'direct'),
      'owned-run',
      path.join(folder, 'handout.html'),
    )
    await firstExport(scratch, input)
    // Act
    const { ok } = await render(scratch, { ...input, limits: { ...input.limits, digestLimitBytes: 1 } })
    // Assert
    const [kept = ''] = filesBeside(input.out)
    const holder = path.dirname(kept)
    expect(ok).toBe(true)
    // Without this a folder made there would have had no list anyway
    expect(inherited).toHaveLength(1)
    expect((statSync(holder).mode & 0o777).toString(8)).toBe('700')
    expect(aclOf(holder)).toEqual([])
  })
})

describe('dw handout ended while its renderer runs', () => {
  // Value: protects=an export that is ended by a signal publishes nothing and leaves nothing: neither the renderer, nor the
  //   scratch folder with the pages
  //   fails_when=dw ends its renderer in the middle of a write, which leaves its folder beside the target, or the renderer
  //   goes on for good; why_new=the renderer is a program that dw does not end: it looks whether dw is there
  test('an export that is ended while the renderer runs publishes nothing and leaves no renderer and no scratch folder', async () => {
    // Arrange
    const scratch = makeRendererScratch()
    const record = goldenRecord(scratch, 'ended')
    const running = scratch.start(['handout', 'ended'])
    const renderer = await eventually(() => rendererOf(scratch.folder), 60_000)
    // Act
    process.kill(running.pid, 'SIGTERM')
    const { status } = await running.done
    await eventually(() => !isAlive(renderer), 60_000)
    // Assert
    expect(status).toBe(143)
    expect(existsSync(path.join(record, 'handout.html'))).toBe(false)
    expect(filesBeside(path.join(record, 'handout.html'))).toEqual([])
    expect(execFileSync('/bin/ls', [path.join(scratch.folder, 'tmp')], { encoding: 'utf8' })).toBe('')
  })
})

/** The process id of the renderer that runs for a scratch folder: its input is in there. */
function rendererOf(folder: string): number | undefined {
  const rows = execFileSync('/bin/ps', ['-axo', 'pid=,command='], { encoding: 'utf8' }).split('\n')
  const row = rows.find((one) => one.includes(`${folder}/`) && one.includes('/HandoutRenderer '))
  return row === undefined ? undefined : Number(row.trim().split(' ', 1)[0])
}
