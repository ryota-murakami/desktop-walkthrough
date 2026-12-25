import { beforeEach, inject, type TestContext } from 'vitest'

import { cannotLook } from '../../testing/cannotLook.ts'

/**
 * Leaves a test out on a Mac without a screen for the renderer, with the reason.
 *
 * Runs before each test on the renderer, as the set-up file of vitest.webkit.config.ts.
 */
export function needsScreen(context: Pick<TestContext, 'skip'>): void {
  const missing = inject('noScreen')
  if (missing !== '') cannotLook(context, missing)
}

beforeEach(needsScreen)
