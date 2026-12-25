import path from 'node:path'

import { expect, test } from 'vitest'

import { twoPageRecord } from '../testing/panel.ts'
import type { Scratch } from '../testing/scratch.ts'
import { makeHandoutScratch, placeRenderer, PUBLISHED } from './testing.ts'
import {
  againAtPageLimit,
  exportRecord,
  loadAverage,
  pageLimitMs,
  render,
  renderForHud,
  type RendererInput,
} from './webkit/testing.ts'

const line = (result: object): string => `printf '%s\\n' '${JSON.stringify(result)}'`

const stopped = (code: string, message: string): string =>
  line({ v: 1, ok: false, diagnostics: [{ code, message }], log: '/tmp/host.log' })

const LATE = (page: number): string =>
  `page ${page} did not finish rendering within 90 s (page render limit hit, load average 8.80 7.10 6.20)`

/** A renderer that runs the first text the first time and the other one after that. Gives how often it ran. */
function rendererThat(scratch: Scratch, first: string, then: string): () => number {
  const runs = path.join(scratch.folder, 'runs')
  scratch.writeAt(runs, '')
  placeRenderer(
    scratch,
    `echo run >> '${runs}'\nif [ "$(wc -l < '${runs}')" -eq 1 ]; then\n${first}\nelse\n${then}\nfi`,
  )
  return () => (scratch.read('../runs') ?? '').split('\n').length - 1
}

// Value: protects=the tests on the real renderer hold while other checks load the Mac, and one that fails for its time says so
//   fails_when=a page has the 30 s of a real walkthrough there, a run that hit that limit fails at once, or another failure
//   is tried again and hidden; no_claim=the renderer itself (src/handout/webkit)
test('handout-check defaults to 90 s per page, reports load average, and retries once on page render timeouts only', async () => {
  // Arrange
  const scratch = makeHandoutScratch()
  twoPageRecord(scratch, 'demo')
  const input = { log: scratch.writeAt(path.join(scratch.folder, 'run/host.log'), '') } as RendererInput
  const late = stopped('HANDOUT_RENDERER', LATE(1))
  const broken = stopped('HANDOUT_DIAGRAM', 'page 2:23: diagram 3 did not render')
  const page = { page: 'pages/001.html', content: 'ok', blocks: 1, report: { errors: [], diagrams: 1 } }
  // Act
  const limits = ['', '120000', '045000', '0', 'bad'].map((asked) => pageLimitMs(asked))
  let runs = rendererThat(scratch, late, PUBLISHED)
  const flaky = [(await exportRecord(scratch, 'demo')).status, runs()]
  runs = rendererThat(scratch, late, late)
  const twice = await exportRecord(scratch, 'demo')
  const runsOfTwice = runs()
  runs = rendererThat(scratch, broken, PUBLISHED)
  const diagram = [(await exportRecord(scratch, 'demo')).status, runs()]
  runs = rendererThat(scratch, late, PUBLISHED)
  const alone = [(await render(scratch, input)).ok, runs()]
  runs = rendererThat(scratch, `echo '${LATE(1)}' >&2\nexit 1`, line(page))
  const hud = [await renderForHud(scratch, scratch.folder, ['pages/001.html']), runs()]
  let works = 0
  await againAtPageLimit(
    () => Promise.resolve(++works),
    () => '',
  )
  // Assert
  expect(limits).toEqual([90_000, 120_000, 45_000, 90_000, 90_000])
  expect(loadAverage()).toMatch(/^load average \d+\.\d{2} \d+\.\d{2} \d+\.\d{2}$/)
  expect(flaky).toEqual([0, 2])
  expect([twice.status, runsOfTwice]).toEqual([1, 2])
  expect(twice.stdout).toContain('load average 8.80 7.10 6.20')
  expect(diagram).toEqual([1, 1])
  expect(alone).toEqual([true, 2])
  expect(hud).toEqual([[page], 2])
  expect(works).toBe(1)
})
