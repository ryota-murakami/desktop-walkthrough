import { beforeEach, inject, type TestContext } from 'vitest'

/**
 * Skips a test on a Mac without a screen for the renderer, with the reason. Where every test has to run (`CI`, or
 * `DW_STRICT`), it fails instead: a test that was skipped there would pass for one that held.
 *
 * Runs before each test on the renderer, as the set-up file of vitest.webkit.config.ts.
 */
export function needsScreen({ skip }: Pick<TestContext, 'skip'>): void {
  const missing = inject('noScreen')
  if (missing === '') return
  if (process.env['CI'] || process.env['DW_STRICT']) throw new Error(`this test has to run: ${missing}`)
  skip(missing)
}

beforeEach(needsScreen)
