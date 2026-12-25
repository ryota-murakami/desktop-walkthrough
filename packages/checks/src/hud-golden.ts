import { existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'

import { createDw, type Dw } from '../../dw/src/dw.ts'
import { problemLines } from '../../dw/src/explain/filter.ts'
import { buildPage } from '../../dw/src/explain/page.ts'
import { EMPTY_INDEX } from '../../dw/src/explain/panel.ts'
import { readText, works } from '../../dw/src/os/files.ts'
import { readSections, recordedTitle } from '../../dw/src/record/sections.ts'
import { recordPages } from '../../dw/src/record/store.ts'
import { start, UsageError } from './lib/command.ts'
import { ROOT } from './lib/root.ts'

const USAGE = `hud-golden — the HUD Explainer's regression baseline (eng review D5).

Why it exists: dw handout adds a Handout mode to explainer/page.html and audience markers to the build of a page
(packages/dw/src/explain/page.ts), and every HUD page goes through both. The baseline is the fixture Record's pages as dw
built them before that change; scripts/handout-check renders the baseline and a fresh HUD build of the same pages through
the Handout renderer in HUD mode and requires the same #content, the same reading-mark blocks and the same render report.

Usage: scripts/hud-golden capture       rebuild fixtures/hud-golden/baseline with the current dw and page.html; run it only
                                        when a change to HUD rendering is intended
       scripts/hud-golden -h | --help   this text
       DW_GOLDEN_DIR=<folder>           a copy of the fixtures to capture into instead
`

await start({ name: 'hud-golden', usage: USAGE, run })

function run(args: string[]): number {
  const [command = '', ...more] = args
  if (command !== 'capture' || more.length > 0) {
    const wrong = command === 'capture' ? more[0] : command
    throw new UsageError(`${wrong ? `unknown argument: ${wrong}` : 'no argument'} (it takes capture and -h)`)
  }
  return capture(process.env['DW_GOLDEN_DIR'] || path.join(ROOT, 'fixtures/hud-golden'))
}

/**
 * Builds every page of the fixture Record with dw's own code and puts them in the place of the baseline, all or none.
 *
 * They are built beside the earlier baseline, on the same volume, so each move is one step: a build that was cut short (a
 * volume that filled up) never takes the baseline's place. The baseline steps aside, and comes back unless the new one took
 * its place. No dw starts, and the state folder of whoever runs this is neither made nor read.
 */
function capture(golden: string): number {
  const baseline = path.join(golden, 'baseline')
  const staged = `${baseline}.new.${process.pid}`
  const aside = `${staged}.earlier`
  const say = (line: string): void => void process.stderr.write(`hud-golden: ${line}\n`)
  const asItWas = `${baseline} is as it was`
  // A folder of that name is not this run's to write into
  if (existsSync(aside) || !works(() => mkdirSync(staged))) {
    say(
      `the new baseline could not be staged at ${staged} (remove what an earlier run left there): ${asItWas}`,
    )
    return 1
  }
  try {
    const count = buildPages(path.join(golden, 'record'), staged)
    if (count === undefined) {
      say(`no baseline was written: ${asItWas}`)
      return 1
    }
    if (existsSync(baseline) && !works(() => renameSync(baseline, aside))) {
      say(`the earlier baseline could not be moved aside: ${asItWas}`)
      return 1
    }
    if (!works(() => renameSync(staged, baseline))) {
      const isBack = !existsSync(aside) || works(() => renameSync(aside, baseline))
      say(
        isBack
          ? `the new baseline could not be put in place: ${asItWas}`
          : `the new baseline could not be put in place, and the earlier one is at ${aside}: move it back to ${baseline}`,
      )
      return 1
    }
    rmSync(aside, { recursive: true, force: true })
    process.stdout.write(`hud-golden: ${count} page(s) built into ${baseline}/pages\n`)
    return 0
  } finally {
    rmSync(staged, { recursive: true, force: true })
  }
}

/** Builds the pages into FOLDER/pages and gives how many; undefined, with each reason said, when one could not be built. */
function buildPages(record: string, folder: string): number | undefined {
  // This tree's template, whatever plugin folder the caller's environment names
  const call = createDw({ ...process.env, DW_SKILL_DIR: ROOT })
  const dw: Dw = { ...call, paths: { ...call.paths, explain: folder } }
  const index = path.join(folder, 'index.json')
  writeFileSync(index, EMPTY_INDEX)
  // Title and section as a resume finds them
  const sections = readSections(record)
  const pages = recordPages(dw, record)
  const failed = pages.filter(({ number, file }) => {
    const title = recordedTitle({ number, file, text: readText(file) ?? '' }, sections, 'hud')
    const section = sections.get(number)?.section ?? ''
    const build = buildPage(dw, { number, title, section, source: file, current: number })
    if (build.kind === 'built') return false
    const name = path.basename(file)
    process.stderr.write(`hud-golden: ${name} could not be built\n${problemLines(name, build.problems)}`)
    return true
  })
  rmSync(index, { force: true })
  return failed.length === 0 && pages.length > 0 ? pages.length : undefined
}
