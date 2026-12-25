import { BUN, NODE_REAL, NODE_SHIM, type Place } from './prepare.ts'

/** One way to run `dw`: the program and what comes before `say`. */
export interface Way {
  name: string
  size: 'say alone' | 'whole dw' | 'today' | 'baseline'
  command: string[]
  /** True for a way that finds the plugin's folder by itself, as the Bash tool calls dw. */
  findsFolder?: true
}

/** Every way the ticket compares. Called by same.ts and measure.ts. */
export function ways(place: Place): Way[] {
  const sizes = [
    { size: 'say alone' as const, entry: 'main', dist: 'say' },
    { size: 'whole dw' as const, entry: 'whole', dist: 'whole' },
  ]
  const direct = sizes.flatMap(({ size, entry, dist }): Way[] => [
    { name: 'Node, .ts', size, command: [NODE_SHIM, `${place.code}/src/${entry}.ts`] },
    { name: 'Node, bundle', size, command: [NODE_SHIM, `${place.code}/dist/${dist}/dw.mjs`] },
    { name: 'Node without the Vite+ shim, bundle', size, command: [NODE_REAL, `${place.code}/dist/${dist}/dw.mjs`] },
    { name: 'Bun, .ts', size, command: [BUN, `${place.code}/src/${entry}.ts`] },
    { name: 'Bun, bundle', size, command: [BUN, `${place.code}/dist/${dist}/dw.mjs`] },
    { name: 'bun compile, executable', size, command: [`${place.code}/dist/${dist}/dw`] },
    { name: 'bun compile --no-compile-runtime', size, command: [BUN, '--aot-program-file', `${place.code}/dist/${dist}/dw.aot`] },
  ])
  const launched = ['node-bundle', 'bun-bundle', 'bun-compile'].map(
    (name): Way => ({ name: `bash launcher, ${name}`, size: 'whole dw', command: [`${place.plugin}/scripts/launch-${name}`], findsFolder: true }),
  )
  return [{ name: 'bash scripts/dw', size: 'today', command: [`${place.plugin}/scripts/dw`], findsFolder: true }, ...direct, ...launched]
}
