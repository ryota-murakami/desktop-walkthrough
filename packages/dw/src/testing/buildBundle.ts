import { mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { build } from 'vite'
import type { TestProject } from 'vitest/node'

declare module 'vitest' {
  interface ProvidedContext {
    /** A plugin folder with the bundle of these sources in it. */
    plugin: string
  }
}

const REPOSITORY = path.resolve(import.meta.dirname, '../../../..')

/**
 * Builds the bundle once for all test files, into a plugin folder of its own: links to everything of this repository, and
 * a packages/dw/dist made from the sources as they are now. The committed bundle is not touched.
 *
 * Vitest calls it before the first test; what it returns runs after the last one.
 */
export default async function buildBundle({ provide }: TestProject): Promise<() => void> {
  const plugin = realpathSync(mkdtempSync(path.join(tmpdir(), 'dw-plugin-')))
  const link = (folder: string, but: readonly string[]): void => {
    mkdirSync(path.join(plugin, folder), { recursive: true })
    for (const name of readdirSync(path.join(REPOSITORY, folder))) {
      if (!but.includes(name))
        symlinkSync(path.join(REPOSITORY, folder, name), path.join(plugin, folder, name))
    }
  }
  link('.', ['packages', '.git', 'node_modules', '.claude', '.turbo'])
  link('packages', ['dw', 'node_modules'])
  await build({
    root: path.join(REPOSITORY, 'packages/dw'),
    logLevel: 'silent',
    build: { outDir: path.join(plugin, 'packages/dw/dist'), emptyOutDir: true },
  })
  provide('plugin', plugin)
  return () => rmSync(plugin, { recursive: true, force: true })
}
