import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import path from 'node:path'

import type { TestProject } from 'vitest/node'

import { createDw } from '../../dw.ts'
import { digestOf, ensureLibraries, LIBRARIES } from '../../explain/vendor.ts'
import { buildLog, copyRenderer } from '../renderer.ts'
import { noScreen } from './screen.ts'

declare module 'vitest' {
  interface ProvidedContext {
    /** A state folder of `dw` with the libraries and the renderer in it: each test takes a copy. */
    rendererState: string
    /** Why the renderer cannot run here, '' when it can. */
    noScreen: string
  }
}

const REPOSITORY = path.resolve(import.meta.dirname, '../../../../..')

/**
 * Makes what every test on the renderer needs and what takes long: the libraries that draw the pages, and the renderer as
 * `dw` builds it, with its flags and its digest (issue 192). The exports of the tests take that program and build nothing.
 *
 * Vitest calls it once, before the first test. An error here ends the run before any test.
 */
export default async function setup({ provide }: TestProject): Promise<(() => void) | undefined> {
  const missing = noScreen()
  provide('noScreen', missing ?? '')
  provide('rendererState', '')
  if (missing !== undefined) return undefined
  const folder = realpathSync(mkdtempSync(path.join(tmpdir(), 'dw-renderer-')))
  const remove = (): void => rmSync(folder, { recursive: true, force: true })
  try {
    const state = path.join(folder, 'state')
    mkdirSync(path.join(state, 'explain'), { recursive: true })
    // The verified ones of whoever runs this, when there are some; dw looks at each digest and fetches what is missing
    const own = path.join(homedir(), '.local/state/desktop-walkthrough/explain/vendor')
    if (existsSync(own)) cpSync(own, path.join(state, 'explain/vendor'), { recursive: true })
    const dw = createDw({
      ...process.env,
      DW_HOME: state,
      DW_CONFIG: path.join(folder, 'config'),
      DW_SKILL_DIR: REPOSITORY,
      DW_TOOLS: path.join(REPOSITORY, 'scripts/test-tools'),
    })
    await ensureLibraries(dw)
    // Without them both sides of the golden would show plain Markdown, and be the same
    const wrong = LIBRARIES.filter(
      ({ name, sha256 }) => digestOf(path.join(state, 'explain/vendor', name)) !== sha256,
    )
    if (wrong.length > 0) {
      throw new Error(
        `the libraries of the Explainer are missing: ${wrong.map(({ name }) => name).join(' ')}`,
      )
    }
    if (!(await copyRenderer(dw, path.join(folder, 'HandoutRenderer')))) {
      throw new Error(`dw did not build the renderer:\n${readFileSync(buildLog(dw), 'utf8')}`)
    }
    provide('rendererState', state)
    return remove
  } catch (error) {
    remove()
    throw error
  }
}
