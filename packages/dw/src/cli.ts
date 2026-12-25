import { WATCHER, watchStep } from './ask/watcher.ts'
import { runCall } from './call.ts'
import { createDw } from './dw.ts'
import { works } from './os/files.ts'

/** What scripts/dw keeps of its caller before it starts Node, by the variable each belongs in: `=<value>`, or '' for unset. */
const CALLERS = {
  DW_CALLER_PATH: 'PATH',
  DW_CALLER_NODE_VERSION: 'VP_NODE_VERSION',
  DW_CALLER_VP_HOME: 'VP_HOME',
  DW_CALLER_VP_TOOLS: 'VP_PATH_INJECTED_TOOLS',
} as const

/**
 * Goes back to the folder `dw` was called in, and gives the environment as the caller had it.
 *
 * Why: scripts/dw starts Node in `/`, and Vite+'s node puts a Node and an npm of its own first on PATH. The HUD, an editor
 * or a project's command that `dw` starts would inherit both.
 */
function backToCaller(): Record<string, string | undefined> {
  const env: Record<string, string | undefined> = { ...process.env }
  const folder = env['DW_CALLER_FOLDER']
  if (folder !== undefined) {
    // A folder that is gone by now is no reason to end: only a relative path needs it, and does not find it
    works(() => process.chdir(folder))
    env['PWD'] = folder
  }
  delete env['DW_CALLER_FOLDER']
  for (const [kept, name] of Object.entries(CALLERS)) {
    const value = env[kept]
    delete env[kept]
    // Started without scripts/dw: the environment is the caller's already
    if (value === undefined) continue
    if (value === '') delete env[name]
    else env[name] = value.replace(/^=/, '')
  }
  return env
}

const [first, ...rest] = process.argv.slice(2)
// The watcher is no call of dw: it hears no signal, and writes nothing into the walkthrough
process.exit(
  await (first === WATCHER ? watchStep(rest) : runCall(createDw(backToCaller()), process.argv.slice(2))),
)
