import { spawnSync } from 'node:child_process'
import { existsSync, readdirSync } from 'node:fs'
import path from 'node:path'

import { expect, onTestFinished, test } from 'vitest'

import { makePageScratch, pauseAt } from '../testing/panel.ts'
import type { Outcome, Scratch } from '../testing/scratch.ts'
import { keptIds, showsNotes } from './testing.ts'

/*
 * A prepared Note, and a prepared page, as the commands that 次へ runs: what the wait's own end of the step is in
 * ask/stepEnds.spec.ts. Here the step looks by itself whether its wait still holds, right before it puts its files in place.
 */

/** A walkthrough whose Dialog dialog-1 WAITER waits for: the command below is its step. */
function stepOfDialog(waiter: number): { scratch: Scratch; env: Record<string, string> } {
  const scratch = makePageScratch()
  scratch.own()
  showsNotes(scratch, scratch.hud())
  const owner = `${waiter} dialog-1`
  scratch.write('ask-waiter', owner)
  return { scratch, env: { DW_WAIT_OWNER: owner, DW_WAIT_GENERATION: 'generation-1', DW_INBOX_BASE: '0' } }
}

const markdown = (scratch: Scratch): string =>
  scratch.writeAt(path.join(scratch.folder, 'next.md'), '# 次のページ\n\n本文\n')

/** Everything of the panel and of the Notes that the HUD would show. */
function shown(scratch: Scratch): string[] {
  const folder = scratch.at('explain')
  const files = existsSync(folder) ? readdirSync(folder, { recursive: true, encoding: 'utf8' }) : []
  return files.filter((name) => /^pages\/|\.html$|^(?:kept\/.*|note)\.json$/.test(name)).toSorted()
}

const stops = (scratch: Scratch): string => scratch.write('bridge/stop', 'on\n')
const sends = (scratch: Scratch): string => scratch.write('bridge/inbox.jsonl', '{"text":"質問"}\n')

/** Runs a step in which EVENT comes after its first look, while it fetches its libraries, and before it writes. */
async function meets(
  step: { scratch: Scratch; env: Record<string, string> },
  args: string[],
  event: (scratch: Scratch) => unknown,
): Promise<Outcome> {
  const { scratch, env } = step
  const hold = pauseAt(scratch, 'libraries')
  const running = scratch.start(args, { env: { ...env, ...hold.env } })
  await hold.reached()
  event(scratch)
  hold.goOn()
  return running.done
}

// Value: protects=issue 80: a page or a Note that began before Stop or a message shows nothing after it
//   fails_when=dw explain or dw note does not look again right before it writes
//   no_claim=the wait's own end of its step, and dw pause
test('a prepared page and a prepared Note write nothing once Stop or a message came after their first look', async () => {
  // Arrange
  const cases = [
    ['explain', stops, 130],
    ['explain', sends, 76],
    ['note', stops, 130],
    ['note', sends, 76],
  ] as const
  // Act
  const ends = await Promise.all(
    cases.map(async ([command, event]) => {
      const step = stepOfDialog(process.pid)
      const { status } = await meets(step, [command, markdown(step.scratch), '--title', '次'], event)
      return [command, event, status, shown(step.scratch)]
    }),
  )
  // Assert
  expect(ends).toEqual(cases.map((one) => [...one, []]))
})

// Value: protects=issue 197: a step whose wait is gone shows nothing: KILL leaves the wait's line in ask-waiter
//   fails_when=the looks compare the text of that line alone, and a page goes out in the moment before the step is ended
//   no_claim=a pid that another process has by then
test('a prepared page and a prepared Note write nothing once the wait that started them is gone', async () => {
  // Act
  const ends = await Promise.all(
    ['explain', 'note'].map(async (command) => {
      const { scratch, env } = stepOfDialog(spawnSync('/usr/bin/true').pid)
      const args = [command, markdown(scratch), '--title', '次']
      const { status } = await scratch.start(args, { env }).done
      return [command, status, shown(scratch)]
    }),
  )
  // Assert
  expect(ends).toEqual([
    ['explain', 77, []],
    ['note', 77, []],
  ])
})

const FIVE = ['1-1', '1-2', '1-3', '1-4', '1-5']

/** The same with five kept Notes, the most there can be: 1-1 is the oldest. */
function withFiveKept(): { scratch: Scratch; env: Record<string, string> } {
  const step = stepOfDialog(process.pid)
  for (const [at, id] of FIVE.entries()) {
    const note = { id, title: `答え ${at + 1}`, seq: at + 1 }
    step.scratch.write(`explain/kept/${id}.json`, `${JSON.stringify(note)}\n`)
    step.scratch.write(`explain/kept/${id}.html`, `<p>答え ${at + 1}</p>\n`)
  }
  return step
}

// Value: protects=issue 197: an answer that the user keeps goes only once the new one is in its place
//   fails_when=dw note closes the oldest before its last look; no_claim=a TERM while the files go into place
test('a prepared --keep Note that gives way at its last look closes none of the five kept Notes', async () => {
  // Arrange
  const step = withFiveKept()
  // Act
  const { status, output } = await meets(
    step,
    ['note', markdown(step.scratch), '--keep', '--title', '次'],
    stops,
  )
  // Assert
  expect([status, keptIds(step.scratch)]).toEqual([130, FIVE])
  expect(output).not.toContain('closed the oldest kept Note')
})

// Value: protects=issue 197: the same for a Note that cannot be put in place
//   fails_when=the oldest goes before the renames; seam=macOS lets files into the folder, and lets none be renamed there
test('a --keep Note that cannot be put in place closes none of the five kept Notes', async () => {
  // Arrange
  const { scratch, env } = withFiveKept()
  const kept = scratch.at('explain/kept')
  spawnSync('/bin/chmod', ['+a', 'everyone deny delete,delete_child,file_inherit', kept])
  onTestFinished(() => void spawnSync('/bin/chmod', ['-R', '-N', kept]))
  // Act
  const { status, output } = await scratch.start(['note', markdown(scratch), '--keep', '--title', '次'], {
    env,
  }).done
  // Assert
  expect([status, keptIds(scratch)]).toEqual([1, FIVE])
  expect(output).toContain('the Note could not be put in place')
  expect(output).not.toContain('closed the oldest kept Note')
})

// Value: protects=issue 197: the oldest goes before the line that says so
//   fails_when=an output that nobody reads any more ends dw at that line, and six Notes stay
test('a sixth kept Note closes the oldest also when nobody reads what dw note prints', () => {
  // Arrange
  const { scratch } = withFiveKept()
  const program = path.join(scratch.plugin, 'scripts/dw')
  // Act: the reader has gone before dw writes its first line
  spawnSync(
    '/bin/bash',
    ['-c', '"$0" note "$1" --keep --title 次 2> /dev/null | true', program, markdown(scratch)],
    {
      env: scratch.env as NodeJS.ProcessEnv,
      cwd: scratch.folder,
    },
  )
  // Assert
  const ids = keptIds(scratch)
  expect(ids).toHaveLength(5)
  expect(ids.slice(0, 4)).toEqual(['1-2', '1-3', '1-4', '1-5'])
})
