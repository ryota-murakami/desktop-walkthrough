import { spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'

import { describe, expect, test } from 'vitest'

import {
  foldersBeside,
  goldenRecord,
  htmlOf,
  makeRendererScratch,
  render,
  rendererInput,
  standInDw,
  startRenderer,
  whileItRuns,
} from './testing.ts'

describe('the renderer: what it never writes over, and dw gone before it publishes', () => {
  // Value: protects=eng D7: a file that another program puts at the target after dw looked stays as it is
  //   fails_when=the renderer trusts dw's look, or writes something beside that file
  test('a non-Handout file found at write time is left byte-identical, nothing written beside it (eng D7)', async () => {
    // Arrange
    const scratch = makeRendererScratch()
    const input = await rendererInput(scratch, goldenRecord(scratch, 'direct'), 'other')
    scratch.writeAt(input.out, 'someone else wrote this\n')
    // Act
    const { diagnostics } = await render(scratch, input)
    // Assert
    expect(diagnostics[0]?.code).toBe('HANDOUT_OUT_EXISTS')
    expect(readFileSync(input.out, 'utf8')).toBe('someone else wrote this\n')
    expect(foldersBeside(input.out)).toEqual([])
  })

  // Value: protects=a page about Handouts, or a form with a field of that name, is another program's file
  //   fails_when=the marker's text anywhere near the top makes a file a Handout
  test('a file that only mentions the marker (a form field named dw-handout) is not taken for a Handout', async () => {
    // Arrange
    const scratch = makeRendererScratch()
    const input = await rendererInput(scratch, goldenRecord(scratch, 'direct'), 'form')
    const form = '<!doctype html>\n<form><input name="dw-handout"></form>\n'
    scratch.writeAt(input.out, form)
    // Act
    const { diagnostics } = await render(scratch, input)
    // Assert
    expect(diagnostics[0]?.code).toBe('HANDOUT_OUT_EXISTS')
    expect(readFileSync(input.out, 'utf8')).toBe(form)
  })

  // Value: protects=the renderer opens a copy of the finished file to check it: that copy has a folder of its own
  //   fails_when=it is written over a file of its name in the explain folder, or stays there
  test('a file named like the verification copy in the explain folder is left as it was, and nothing of the check stays', async () => {
    // Arrange
    const scratch = makeRendererScratch()
    const input = await rendererInput(scratch, goldenRecord(scratch, 'direct'), 'verified')
    const same = scratch.writeAt(
      path.join(input.explainDir, 'handout-verify.html'),
      'a file of the same name\n',
    )
    // Act
    const { ok } = await render(scratch, input)
    // Assert
    expect(ok).toBe(true)
    expect(htmlOf(same)).toBe('a file of the same name\n')
    expect(readdirSync(input.explainDir).filter((name) => name.startsWith('handout-verify'))).toEqual([
      'handout-verify.html',
    ])
  })

  // Value: protects=an export whose dw was killed, or whose terminal was closed, publishes nothing
  //   fails_when=the renderer goes on by itself; seam=the pid of a process that has ended
  test("the renderer stops without publishing once dw's process is gone", async () => {
    // Arrange
    const scratch = makeRendererScratch()
    const input = await rendererInput(scratch, goldenRecord(scratch, 'direct'), 'orphan')
    const { pid } = spawnSync('/usr/bin/true')
    // Act
    const { diagnostics } = await render(scratch, { ...input, parentPid: pid })
    // Assert
    expect(diagnostics[0]?.code).toBe('HANDOUT_RENDERER')
    expect(diagnostics[0]?.message).toContain('ended before the export finished')
    expect(existsSync(input.out)).toBe(false)
  })

  // Value: protects=the last look at dw, right before the Handout takes its place
  //   fails_when=dw that ended since the look before is not noticed, and a Handout appears that nobody hears of
  //   seam=the renderer looks every 10 minutes (parentMs), so only that last look can stop it; thirty pages keep it busy
  //   long after its builder is loaded
  test('dw ending while the pages render stops the renderer right before it would publish', async () => {
    // Arrange
    const scratch = makeRendererScratch()
    const record = goldenRecord(scratch, 'late-orphan')
    for (let number = 4; number <= 30; number++) {
      const page = `pages/${String(number).padStart(2, '0')}-copy.md`
      copyFileSync(path.join(record, 'pages/01-書き出しの流れ.md'), path.join(record, page))
    }
    const input = await rendererInput(scratch, record, 'late-orphan')
    const dw = standInDw()
    const limits = { ...input.limits, parentMs: 600_000 }
    // Act
    const running = startRenderer(scratch, { ...input, parentPid: dw.pid, limits })
    await whileItRuns(running, () => htmlOf(input.log).includes('builder loaded'))
    await dw.end()
    const wasRunning = running.isRunning()
    const { diagnostics } = await running.result
    // Assert
    expect(wasRunning).toBe(true)
    expect(diagnostics[0]?.code).toBe('HANDOUT_RENDERER')
    expect(diagnostics[0]?.message).toContain('ended before the export finished')
    expect(existsSync(input.out)).toBe(false)
  })
})
