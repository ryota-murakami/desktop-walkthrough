import type { TestContext } from 'vitest'

/**
 * Ends a test that cannot be set up here: skipped with the reason, or failed where nothing may be left out (`CI`,
 * `scripts/check --strict`), as a test that was skipped there would pass for one that held.
 *
 * Called by the tests that need the screen, or something else that not every account has.
 */
export function cannotLook(context: Pick<TestContext, 'skip'>, why: string): never {
  if (process.env['CI'] || process.env['DW_CHECK_STRICT']) {
    throw new Error(`not checked, and nothing may be left out here (CI, scripts/check --strict): ${why}`)
  }
  return context.skip(why)
}
