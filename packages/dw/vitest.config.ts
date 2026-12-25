import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    // Not `*.test.ts`: `claude plugin test` treats every `*.test.ts` file under the plugin as a hooks test.
    include: ['src/**/*.spec.ts'],
    // Builds the bundle the tests start, once for all files
    globalSetup: ['src/testing/buildBundle.ts'],
    // A test starts several programs, and some wait out a limit of dw
    testTimeout: 30_000,
  },
})
