import { homedir } from 'node:os'
import path from 'node:path'

import { isProgram, readText } from './files.ts'

/** The programs `dw` starts, by their names in scripts/tools. */
export type Tool =
  | 'AGENT_DESKTOP_BIN'
  | 'NODE_BIN'
  | 'GIT_BIN'
  | 'GH_BIN'
  | 'CLAUDE_BIN'
  | 'PLAYWRIGHT_BIN'
  | 'MAGICK_BIN'
  | 'FFMPEG_BIN'
  | 'ZED_BIN'
  | 'PHPSTORM_BIN'
  | 'WEBSTORM_BIN'
  | 'SWIFTC_BIN'
  | 'CODESIGN_BIN'
  | 'PYTHON_BIN'
  | 'SSH_BIN'
  | 'PGREP_BIN'

/** Where each program is. A name without a program gives ''. */
export type Tools = Record<Tool, string>

/**
 * Reads the paths of the programs out of scripts/tools, and out of the file `DW_TOOLS` names over them.
 *
 * Why: one file holds the paths of this Mac for `dw`, its doctor and the checks. A check names stand-ins in a file of its
 * own. Called once a call, by `createDw`.
 *
 * @param pluginFolder - The folder that holds scripts/tools.
 */
export function readTools(pluginFolder: string, env: Record<string, string | undefined>): Tools {
  const tools = {} as Record<string, string>
  for (const file of [path.join(pluginFolder, 'scripts/tools'), env['DW_TOOLS'] ?? '']) {
    if (file === '') continue
    for (const [name, value] of entriesOf(file)) tools[name] = pathOf(value, env)
  }
  return new Proxy(tools as Tools, { get: (all, name: string) => all[name as Tool] ?? '' })
}

/** The names and values of a file such as scripts/tools, in its order. */
function entriesOf(file: string): [name: string, value: string][] {
  return (readText(file) ?? '').split('\n').flatMap((line) => {
    const [, name, value] = /^([A-Z]+(?:_[A-Z]+)*_BIN)=(.*)$/.exec(line) ?? []
    return name && value !== undefined ? [[name, value]] : []
  })
}

/** The names of the programs that a file such as scripts/tools has, in its order: what dw doctor looks for. */
export function toolNames(file: string): Tool[] {
  return entriesOf(file).map(([name]) => name as Tool)
}

/** One value as the two files write it: a path, one under `$HOME`, or a name to look up on `PATH`. */
function pathOf(value: string, env: Record<string, string | undefined>): string {
  // The checks' own file alone asks for the first program of a name: "$(<the shell's look-up> git || true)"
  const lookUp = /^\$\(.* ([\w.-]+) \|\| true\)$/.exec(value)
  if (lookUp) return onPath(lookUp[1]!, env)
  return value.replace(/^"(.*)"$/, '$1').replace(/^\$HOME(?=\/)/, env['HOME'] || homedir())
}

/** The first program of that name in the folders of `PATH`, or ''. */
function onPath(name: string, env: Record<string, string | undefined>): string {
  for (const folder of (env['PATH'] ?? '').split(':')) {
    const program = path.join(folder || '.', name)
    if (isProgram(program)) return program
  }
  return ''
}
