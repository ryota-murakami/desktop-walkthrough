import { existsSync, readdirSync } from 'node:fs'
import path from 'node:path'

import { filesOf, filesUnder, isTest, lineAsFound, linesOf, readIn } from '../lib/files.ts'

/** An import of hooks/secrets.ts, the masker. */
const IMPORT = /from '[./]*\/hooks\/secrets(?:\.ts)?'|from '\.\/secrets(?:\.ts)?'/
/** Its users: the Handout's builder, the two files that make a Pause's Handout form, and the tests of the masker itself. */
const USERS =
  /^(?:packages\/handout\/src\/|packages\/debug\/src\/(?:values|pausePage)(?:\.spec)?\.ts$|hooks\/(?:secrets|register)\.test\.ts$)/
/** The names a masker of dw's or the HUD's own had. */
const OWN_MASKER = /mask_secrets|mask-secrets-stdin|maskCodeSecrets|CodeSecretMasker|maskSecretsOfInput/

/**
 * Finds a mask anywhere but on the way into a Handout.
 *
 * Why: the plugin has one user, who sees every text as it is (issue 113, the owner's rule of 2026-12-17).
 */
export function masksOnlyForAHandout(root: string): string[] {
  const packages = existsSync(path.join(root, 'packages')) ? readdirSync(path.join(root, 'packages')) : []
  // packages/checks masks nothing: the samples of this check stand there
  const sources = [
    'hooks',
    ...packages.filter((name) => name !== 'checks').map((name) => `packages/${name}/src`),
  ]
  const imports = sources
    .flatMap((folder) => filesUnder(root, folder, () => true))
    .filter((file) => !USERS.test(file))
  const own = [
    'scripts/dw',
    ...filesUnder(root, 'packages/dw/src', (file) => !isTest(file)),
    ...filesOf(root, 'hud', '.swift'),
    ...filesOf(root, 'hooks', '.ts').filter((file) => !isTest(file)),
  ]
  const found = [...linesWith(root, imports, IMPORT), ...linesWith(root, own, OWN_MASKER)]
  if (found.length === 0) return []
  return [
    ...found,
    "values are masked only for a Handout (issue 113): take the mask out, or make the Handout's form in packages/debug",
  ]
}

function linesWith(root: string, files: readonly string[], pattern: RegExp): string[] {
  return files.flatMap((file) =>
    linesOf(readIn(root, file) ?? '').flatMap((text, at) =>
      pattern.test(text) ? [lineAsFound({ file, number: at + 1, text })] : [],
    ),
  )
}
