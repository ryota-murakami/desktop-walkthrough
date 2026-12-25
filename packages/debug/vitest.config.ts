import path from 'node:path'

import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    // Not `*.test.ts`: `claude plugin test` treats every `*.test.ts` file under the plugin as a hooks test.
    include: ['src/**/*.spec.ts'],
    // `scripts/dw --check-demonstration` runs on Node: the one on PATH, as the paths of scripts/tools are this Mac's alone
    env: { DW_TOOLS: path.resolve(import.meta.dirname, '../../scripts/test-tools') },
  },
})
