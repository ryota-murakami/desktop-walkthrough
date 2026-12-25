import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import path from 'node:path'

import { LIBRARIES } from '../explain/vendor.ts'
import type { Scratch } from './scratch.ts'

/** The text that stands in for a library. */
export const libraryText = (name: string): string => `/* a stand-in for ${name} */\n`

/**
 * Gives a scratch folder a plugin whose Explainer libraries are short texts, and a `curl` that has them: `dw` checks the
 * digest of each library, and the real ones are on the network. The bundle gets the digests of the texts.
 *
 * @param there - The libraries are in place already.
 */
export function standInLibraries(scratch: Scratch, there = true): void {
  const bundle = 'packages/dw/dist/dw.mjs'
  const pinned = LIBRARIES.reduce(
    (text, { name, sha256 }) =>
      text.replaceAll(sha256, createHash('sha256').update(libraryText(name)).digest('hex')),
    readFileSync(path.join(scratch.plugin, bundle), 'utf8'),
  )
  scratch.plugin = scratch.pluginWith({ [bundle]: pinned }, 'plugin-with-libraries')
  // curl -sfL --max-time 60 <url> -o <part>
  const answers = LIBRARIES.map(
    ({ name, url }) => `  '${url}') printf '%s\\n' '${libraryText(name).trimEnd()}' ;;`,
  )
  scratch.program('curl', `case "$4" in\n${answers.join('\n')}\nesac > "$6"`)
  if (there) for (const { name } of LIBRARIES) scratch.write(`explain/vendor/${name}`, libraryText(name))
}
