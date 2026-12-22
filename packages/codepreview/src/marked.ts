import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'

/** The part of marked that the page uses. */
export type Marked = {
  parse(markdown: string, options: { gfm: boolean }): string
}

/** The file of marked 18.1.3 that `dw` vendors. The package exports its ES module alone, so its folder finds it. */
const VENDORED_MARKED = readFileSync(
  resolve(dirname(createRequire(import.meta.url).resolve('marked/package.json')), 'lib/marked.umd.js'),
)

/**
 * The real marked, run from the file that `dw` vendors.
 *
 * Why it exists: the file is a classic script in a package of ES modules, so Node would load it as a module, which
 * exports nothing. Called once, for {@link marked}.
 *
 * @returns What the script exports.
 */
function loadMarked(): Marked {
  const loaded = { exports: {} }
  new Function('module', 'exports', VENDORED_MARKED.toString('utf8'))(loaded, loaded.exports)
  return loaded.exports as Marked
}

/** The real marked, built as `dw` vendors it. */
export const marked = loadMarked()

/** The SHA-256 of the file {@link marked} comes from, as hex. */
export function vendoredMarkedDigest(): string {
  return createHash('sha256').update(VENDORED_MARKED).digest('hex')
}
