import { createHash } from 'node:crypto'
import { chmodSync, readFileSync } from 'node:fs'
import path from 'node:path'

import { LIBRARIES } from '../explain/vendor.ts'
import type { Scratch } from './scratch.ts'

/** The text that stands in for a library. */
export const libraryText = (name: string): string => `/* a stand-in for ${name} */\n`

/**
 * Gives a scratch folder a plugin whose Explainer libraries are short texts, and a `curl` that has them: `dw` checks the
 * digest of each library, and the real ones are on the network. Both kinds of `dw` get the digests of the texts.
 *
 * @param there - The libraries are in place already.
 */
export function standInLibraries(scratch: Scratch, there = true): void {
  const pinned = (file: string): string =>
    LIBRARIES.reduce(
      (text, { name, sha256 }) =>
        text.replaceAll(sha256, createHash('sha256').update(libraryText(name)).digest('hex')),
      readFileSync(path.join(scratch.plugin, file), 'utf8'),
    )
  const same = ['scripts/tools', 'scripts/test-tools', 'scripts/rules'].map((file) => [
    file,
    readFileSync(path.join(scratch.plugin, file), 'utf8'),
  ])
  scratch.plugin = scratch.pluginWith(
    {
      ...(Object.fromEntries(same) as Record<string, string>),
      'scripts/dw': pinned('scripts/dw'),
      'packages/dw/dist/dw.mjs': pinned('packages/dw/dist/dw.mjs'),
    },
    'plugin-with-libraries',
  )
  chmodSync(path.join(scratch.plugin, 'scripts/dw'), 0o755)
  scratch.env['DW_TOOLS'] = path.join(scratch.plugin, 'scripts/test-tools')
  // curl -sfL --max-time 60 <url> -o <part>
  const answers = LIBRARIES.map(
    ({ name, url }) => `  '${url}') printf '%s\\n' '${libraryText(name).trimEnd()}' ;;`,
  )
  scratch.program('curl', `case "$4" in\n${answers.join('\n')}\nesac > "$6"`)
  if (there) for (const { name } of LIBRARIES) scratch.write(`explain/vendor/${name}`, libraryText(name))
}
