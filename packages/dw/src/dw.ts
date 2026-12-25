import { writeSync } from 'node:fs'
import { homedir } from 'node:os'
import path from 'node:path'

import { errorCode, isThere } from './os/files.ts'
import { run, type RunOptions, type RunResult } from './os/run.ts'
import { readTools, type Tools } from './os/tools.ts'

/** The files and folders of a walkthrough. */
export interface Paths {
  /** The state folder (`DW_HOME`). */
  home: string
  /** What the Bridge, the HUD and `dw` hand each other. */
  bridge: string
  /** The Explainer's pages, the Notes and the libraries that draw them. */
  explain: string
  /** The timing log of the walkthrough that runs. */
  timing: string
  /** One folder per Record. */
  records: string
  /** This plugin's folder. */
  plugin: string
}

/** A rectangle on the screen, in points from the top-left corner. */
export interface Frame {
  x: number
  y: number
  width: number
  height: number
}

/** What this call of `dw` has learned so far. Everything a shell would keep in a global variable. */
export interface CallState {
  /** The demonstration this call acts in ('' outside one): only the dispatcher and `dw act` set it. */
  demonstration: string
  /** The context `dw act` asked its card in ('' for any other card). */
  actContext: string
  /** The app of each window that `dw act` places: agent-desktop then lists that app alone, four times as fast. */
  appOfWindow: ReadonlyMap<string, string>
  /** The frames `placeWindow` gave windows in this call, for what `dw act` compares the screen with. */
  placed: Map<string, Frame>
  /** The size of the Mirror's inbox at the gate: a message sent later ends the call. */
  inboxAtGate: number | undefined
  /** Whose panel it was as the call began (`panelOf`). */
  panelAtBegin: string
  /** Between its `dw.in` and its `dw.out` a call counts as running; `user` while a card waits for its answer. */
  timing: 'off' | 'running' | 'user'
}

/**
 * One call of `dw`: where everything is, and the only way to what lies outside.
 *
 * Every function takes it first. A test hands over one with a clock, a `sleep` or a `run` of its own.
 */
export interface Dw {
  paths: Paths
  env: Record<string, string | undefined>
  tools: Tools
  /** The session of Claude Code that calls, '' outside one. */
  session: string
  call: CallState
  now: () => number
  sleep: (ms: number) => Promise<void>
  run: (program: string, args: readonly string[], options?: RunOptions) => Promise<RunResult>
  /** Standard output, as it is: the caller writes the line break. */
  out: (text: string) => void
  /** Standard error, as it is. */
  err: (text: string) => void
  /** Runs CLEANUP however the call ends. The function it gives takes that back. */
  onExit: (cleanup: () => void | Promise<void>) => () => void
  /** What `onExit` holds, for the end of the call. */
  cleanups: (() => void | Promise<void>)[]
}

/**
 * The call this process makes. Called once, by cli.ts; tests start from it and replace parts.
 *
 * @param env - The environment of the process, the one the launcher changed put back.
 */
export function createDw(env: Record<string, string | undefined>): Dw {
  const home = env['DW_HOME'] || path.join(env['HOME'] || homedir(), '.local/state/desktop-walkthrough')
  const config = env['DW_CONFIG'] || path.join(env['HOME'] || homedir(), '.config/desktop-walkthrough')
  const plugin = env['SKILL_DIR'] || env['DW_SKILL_DIR'] || pluginFolder(import.meta.dirname)
  const cleanups: Dw['cleanups'] = []
  const onExit: Dw['onExit'] = (cleanup) => {
    cleanups.push(cleanup)
    return () => {
      const at = cleanups.indexOf(cleanup)
      if (at !== -1) cleanups.splice(at, 1)
    }
  }
  return {
    paths: {
      home,
      bridge: path.join(home, 'bridge'),
      explain: path.join(home, 'explain'),
      timing: path.join(home, 'timing'),
      records: path.join(config, 'walkthroughs'),
      plugin,
    },
    env,
    tools: readTools(plugin, env),
    session: env['CLAUDE_CODE_SESSION_ID'] ?? '',
    call: {
      demonstration: '',
      actContext: '',
      appOfWindow: new Map(),
      placed: new Map(),
      inboxAtGate: undefined,
      panelAtBegin: '',
      timing: 'off',
    },
    now: Date.now,
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    run: async (program, args, options) => {
      // A program that still runs as a signal ends the call goes with it: a compiler would go on without its lock
      let forget: (() => void) | undefined
      try {
        return await run(program, args, {
          ...options,
          env: { ...env, ...options?.env },
          onStart: (end) => (forget = onExit(end)),
        })
      } finally {
        forget?.()
      }
    },
    out: (text) => write(1, text),
    err: (text) => write(2, text),
    cleanups,
    onExit,
  }
}

/** The nearest folder above that holds the plugin's manifest: the bundle and the sources lie at different depths. */
function pluginFolder(from: string): string {
  let folder = from
  while (!isThere(path.join(folder, '.claude-plugin/plugin.json'))) {
    const above = path.dirname(folder)
    if (above === folder) throw new Error(`dw: no .claude-plugin/plugin.json above ${from}`)
    folder = above
  }
  return folder
}

/**
 * Writes at once. Why not `process.stdout.write`: on a pipe it goes on after the call, and `process.exit` cuts it.
 *
 * A reader that has gone is no error of the command.
 */
function write(stream: 1 | 2, text: string): void {
  let rest = Buffer.from(text, 'utf8')
  while (rest.length > 0) {
    try {
      rest = rest.subarray(writeSync(stream, rest))
    } catch (error) {
      const code = errorCode(error)
      // A pipe that is full takes more once its reader has read
      if (code === 'EAGAIN') Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5)
      // Nothing can be said of an error of standard error itself. A disk that is full under standard output is the command's
      else if (code === 'EPIPE' || stream === 2) return
      else throw error
    }
  }
}
