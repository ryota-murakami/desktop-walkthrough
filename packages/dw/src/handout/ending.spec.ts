import { existsSync, readdirSync } from 'node:fs'
import path from 'node:path'

import { expect, test } from 'vitest'

import { twoPageRecord } from '../testing/panel.ts'
import { eventually, type Outcome, type Scratch } from '../testing/scratch.ts'
import { makeHandoutScratch, placeRenderer, PUBLISHED } from './testing.ts'

/*
 * dw handout ended by a signal while its renderer runs. The renderer is no part of that end: it looks whether dw is there.
 * src/handout/webkit/ended.spec.ts has the real one.
 */

/** Exports the Record `demo` with a renderer that runs BODY, and sends TERM once BODY has made the file `now`. */
async function endedAtNow(scratch: Scratch, body: string): Promise<Outcome> {
  twoPageRecord(scratch, 'demo')
  const now = path.join(scratch.folder, 'now')
  placeRenderer(scratch, body.replaceAll('$NOW', now))
  const running = scratch.start(['handout', 'demo'])
  await eventually(() => existsSync(now), 20_000)
  try {
    process.kill(running.pid, 'SIGTERM')
  } catch {
    // It has ended by itself: nothing was left for it to do
  }
  return running.done
}

const isNoted = (scratch: Scratch): boolean => scratch.journal('demo').includes('📤 Handout → ')

const scratchFolders = (scratch: Scratch): string[] => readdirSync(path.join(scratch.folder, 'tmp'))

// Value: protects=the user hears of a Handout that is there: the real renderer lives on for a second after its line
//   fails_when=dw waits for the renderer's end, and a signal in that second ends it without its last line and without the
//   journal's, or dw ends the renderer while it still puts things in order
test('a signal in the second that the renderer lives on after its line costs neither the line of dw handout nor that of the journal, and the renderer comes to its end', async () => {
  // Arrange
  const scratch = makeHandoutScratch()
  const wound = path.join(scratch.folder, 'wound-down')
  // Act: dw has had 0.3 s to read the line
  const { stdout } = await endedAtNow(scratch, `${PUBLISHED}\nsleep 0.3\n: > '$NOW'\nsleep 1\n: > '${wound}'`)
  // Assert
  expect(stdout).toContain('handout: written ')
  expect(isNoted(scratch)).toBe(true)
  await eventually(() => existsSync(wound))
  await eventually(() => scratchFolders(scratch).length === 0)
})

// Value: protects=the same between the moment the Handout takes its place and the line: the renderer still compares and reads
//   fails_when=dw goes at once, and the Handout is there without a word
test('a signal between the moment the Handout is in its place and the line of the renderer waits for that line', async () => {
  // Arrange
  const scratch = makeHandoutScratch()
  const target = path.join(scratch.records, 'demo/handout.html')
  // Act
  const { status, stdout } = await endedAtNow(
    scratch,
    `echo 'a Handout' > '${target}'\n: > '$NOW'\nsleep 0.7\n${PUBLISHED}`,
  )
  // Assert
  expect(status).toBe(143)
  expect(stdout).toContain(`handout: written ${target} (2 pages, 0 diagrams, 0 warnings)\n`)
  expect(isNoted(scratch)).toBe(true)
  await eventually(() => scratchFolders(scratch).length === 0)
})

// Value: protects=the scratch folder holds the pages, and by then a finished Handout: nobody would ever remove it
//   fails_when=dw removes the folder once, finds it not empty as the renderer has just put a file there, and goes
//   seam=a renderer that writes its check copy for a second, or until the folder is gone
test('a signal while the renderer writes into the scratch folder leaves no scratch folder', async () => {
  // Arrange
  const scratch = makeHandoutScratch()
  const writes = `copy="$(dirname "$1")/explain/handout-verify"
mkdir -p "$copy"
write() { i=0; while [ "$SECONDS" -lt 2 ] && [ -d "$copy" ]; do i=$((i + 1)); : > "$copy/$1-$i"; done; }
SECONDS=0
write a 2> /dev/null &
write b 2> /dev/null &
write c 2> /dev/null &
sleep 0.2
: > '$NOW'
wait`
  // Act
  const { status, stdout } = await endedAtNow(scratch, writes)
  // Assert
  expect(status).toBe(143)
  expect(stdout).not.toContain('written')
  await eventually(() => scratchFolders(scratch).length === 0)
})
