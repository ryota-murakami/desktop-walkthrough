import { chmodSync, existsSync, readFileSync } from 'node:fs'
import path from 'node:path'

import { expect, test } from 'vitest'

import { ROOT } from './lib/root.ts'
import { runIn, tree } from './testing/tree.ts'

/** The command under "## Default Layout" in CLAUDE.md. */
function wayBack(): string {
  const manual = readFileSync(path.join(ROOT, 'CLAUDE.md'), 'utf8')
  return /^## Default Layout$[\s\S]*?^```sh\n([\s\S]*?)^```$/m.exec(manual)?.[1] ?? ''
}

// Value: protects=issue 22: the command that puts the frames back from before Default Layout copies the kept files before it
//   removes the current ones, stops without removing any when a copy fails, and takes an empty layout-before/ for no frames
//   fails_when=rm runs before cp, a failed copy goes unseen, or an empty layout-before/ fails
//   seam=the command itself, run by /bin/sh with HOME in a scratch folder
test("CLAUDE.md's way back copies kept files before removing current ones, stops on copy failure, and handles an empty layout-before/", () => {
  // Arrange
  const command = wayBack()
  const state = '.local/state/desktop-walkthrough'
  const current = {
    [`${state}/layout-before/.kept`]: '',
    [`${state}/hud-position`]: '0,1069\n',
    [`${state}/hud-width`]: '1728\n',
    [`${state}/hud-height`]: '24\n',
    [`${state}/hud-layout`]: '0,1069,1728,24\n',
  }
  const kept = { ...current, [`${state}/layout-before/hud-position`]: '10,20\n' }
  const works = tree(kept)
  const fails = tree({ ...kept, [`${state}/layout-before/explain-frame`]: '1,2,3,4\n' })
  chmodSync(path.join(fails, state, 'layout-before/explain-frame'), 0o000)
  const empty = tree(current)
  const names = ['hud-position', 'hud-width', 'hud-height', 'hud-layout']
  const run = (home: string) => {
    const { status } = runIn(home, '/bin/sh', ['-c', command], { HOME: home })
    return { status, there: names.filter((name) => existsSync(path.join(home, state, name))) }
  }
  // Act and assert
  expect(command).toContain('layout-before')
  expect(run(works)).toEqual({ status: 0, there: ['hud-position'] })
  expect(readFileSync(path.join(works, state, 'hud-position'), 'utf8')).toBe('10,20\n')
  expect(run(fails)).toEqual({ status: 1, there: names })
  expect(run(empty)).toEqual({ status: 0, there: [] })
})
