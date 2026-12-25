import { defineConfig } from 'vitest/config'

/**
 * The tests of dw handout on its real renderer. scripts/handout-check runs them; `vitest run` alone leaves them out.
 *
 * Why apart: WebKit lays out only in the screen session of whoever is logged in, and they take minutes.
 */
export default defineConfig({
  test: {
    include: ['src/handout/webkit/**/*.spec.ts'],
    globalSetup: ['src/testing/buildBundle.ts', 'src/handout/webkit/setup.ts'],
    setupFiles: ['src/handout/webkit/needsScreen.ts'],
    // Each program a test starts has a limit of its own (testing.ts), and says which one it was
    testTimeout: 60 * 60_000,
    hookTimeout: 60_000,
  },
})
