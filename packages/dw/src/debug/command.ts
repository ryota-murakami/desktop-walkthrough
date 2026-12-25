import type { Dw } from '../dw.ts'
import { isFile } from '../os/files.ts'
import { readObject } from '../os/json.ts'
import type { DemonstrationNeed } from '../session/demonstration.ts'
import { gate } from '../session/gate.ts'
import type { Access } from '../session/owner.ts'
import { USAGE } from '../usage.ts'
import { attach } from './attach.ts'
import { browserRuns, recordedBrowser, windowOfProcess } from './browser.ts'
import { cookie } from './cookie.ts'
import { debugBrowserRuns, end } from './end.ts'
import { layout } from './layout.ts'
import { runDebug } from './program.ts'
import { resume } from './resume.ts'
import { show } from './show.ts'
import { debugFile } from './state.ts'
import { wait } from './wait.ts'

/** The subcommands of dw debug, by the word the agent types. */
const SUBCOMMANDS: Record<string, (dw: Dw, args: string[]) => Promise<number>> = {
  attach,
  break: setBreakpoints,
  cookie,
  end,
  layout,
  resume,
  show,
  status,
  wait: async (dw, args) => {
    await gate(dw)
    return wait(dw, args)
  },
}

/**
 * `dw debug <subcommand> …`: a program under the debugger of the user's IDE, explained at each of its Pauses.
 *
 * packages/debug talks to the IDE and keeps the sessions; dw has the gate, the windows, the Explainer and the Notes.
 */
export async function debug(dw: Dw, [name = '', ...args]: string[]): Promise<number> {
  const subcommand = Object.hasOwn(SUBCOMMANDS, name) ? SUBCOMMANDS[name] : undefined
  if (subcommand) return subcommand(dw, args)
  // The lines of dw's own usage about it
  const lines = USAGE.split('\n').filter((line) => line.startsWith('  debug '))
  dw.out(lines.map((line) => `dw ${line.trimStart()}\n`).join(''))
  return 2
}

/** `dw debug break <name> <file>:<line>… | --clear`: the IDE's side does all of it. */
async function setBreakpoints(dw: Dw, args: string[]): Promise<number> {
  await gate(dw)
  return (await runDebug(dw, ['break', ...args], { stdout: 'inherit' })).status
}

const notRunning = (port: string): string =>
  `debug browser: not running (the IDE opened it on port ${port}; dw debug attach opens one again)\n`

/** `dw debug status`: a line about the Debug browser, then one for each session. */
async function status(dw: Dw): Promise<number> {
  const browser = recordedBrowser(dw)
  const file = debugFile(dw, 'browser.json')
  if (!browser && isFile(file)) {
    // Written halfway, or by hand: dw debug attach opens a browser that is known again
    const { port } = readObject(file) ?? {}
    dw.out(notRunning(typeof port === 'number' ? String(port) : '?'))
  } else if (browser) {
    const { pid, port } = browser
    dw.out(
      (await browserRuns(dw, browser))
        ? `debug browser: ${(await windowOfProcess(dw, pid)) ?? 'w-?'} pid ${pid} port ${port}\n`
        : notRunning(port),
    )
  }
  return (await runDebug(dw, ['status'], { stdout: 'inherit' })).status
}

/** Any session may look at the status, and one that ends sessions is taken once the owner has let the walkthrough go. */
export function debugAccess(args: string[]): Access {
  if (args.length === 1 && args[0] === 'status') return 'reads'
  return args[0] === 'end' ? 'ends' : 'changes'
}

/**
 * What dw debug does with the demonstration: attach and layout move windows, a wait hands the Mac back, and an end closes
 * the Debug browser when there is one.
 */
export function debugDemonstration(dw: Dw, [name = '', ...args]: string[]): DemonstrationNeed {
  if (name === 'attach' || name === 'layout') return 'acts'
  if (name === 'wait') return 'ends'
  if (name !== 'end') return 'none'
  // --forget can stand before or after the name. `end` refuses any other argument before it does anything
  const session = args.filter((word) => word !== '--forget').at(-1)
  return debugBrowserRuns(dw, session) ? 'closesBrowser' : 'none'
}
