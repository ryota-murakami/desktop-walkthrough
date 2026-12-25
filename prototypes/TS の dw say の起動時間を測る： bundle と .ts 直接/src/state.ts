import { accessSync, constants, lstatSync, readFileSync, statSync } from 'node:fs'
import { homedir } from 'node:os'

/** The state folder of the walkthrough, as `DW_HOME` in scripts/dw. */
export const DW_HOME = process.env['DW_HOME'] || `${homedir()}/.local/state/desktop-walkthrough`
/** The files the Bridge, the HUD and dw share, as `BRIDGE` in scripts/dw. */
export const BRIDGE = `${DW_HOME}/bridge`
/** The Explainer's files, as `EXPLAIN` in scripts/dw. */
export const EXPLAIN = `${DW_HOME}/explain`
/** The walkthrough's timing log, as `TIMING` in scripts/dw. */
export const TIMING = `${DW_HOME}/timing`

/**
 * Ends the command with the exit status and the words of scripts/dw.
 *
 * bash calls `exit` in the middle of a function. Here main.ts catches this, writes `dw.out`, and exits.
 */
export class Exit extends Error {
  readonly status: number
  constructor(status: number, message = '') {
    super(message)
    this.status = status
  }
}

/** A path of scripts/dw that this prototype leaves out. Ends with 70, so a measurement can never hide it. */
export function leftOut(what: string): never {
  throw new Exit(70, `prototype: ${what} is left out`)
}

/** The whole file, or undefined when it is absent. Called by every reader below. */
export function readText(path: string): string | undefined {
  try {
    return readFileSync(path, 'utf8')
  } catch {
    return undefined
  }
}

/** The first line without its line break, as `IFS= read -r` gives it. Empty when the file is absent. */
export function readLine(path: string): string {
  return (readText(path) ?? '').split('\n', 1)[0]!.replace(/\r$/, '')
}

/** `[ -f path ]`. */
export function isFile(path: string): boolean {
  return statSync(path, { throwIfNoEntry: false })?.isFile() ?? false
}

/** `[ -d path ]`. */
export function isFolder(path: string): boolean {
  return statSync(path, { throwIfNoEntry: false })?.isDirectory() ?? false
}

/** `[ -w path ]`. */
export function isWritable(path: string): boolean {
  try {
    accessSync(path, constants.W_OK)
    return true
  } catch {
    return false
  }
}

/** `plain_or_absent` of scripts/dw: nothing there yet, or a plain file that is no link. */
export function plainOrAbsent(path: string): boolean {
  return lstatSync(path, { throwIfNoEntry: false })?.isFile() ?? true
}

/** `kill -0 pid`: whether a process of this user runs under that id. */
export function isAlive(pid: string): boolean {
  if (!/^[1-9][0-9]*$/.test(pid)) return false
  try {
    process.kill(Number(pid), 0)
    return true
  } catch {
    return false
  }
}

/** `date +%H:%M:%S`. */
export function clock(now = new Date()): string {
  const two = (value: number) => String(value).padStart(2, '0')
  return `${two(now.getHours())}:${two(now.getMinutes())}:${two(now.getSeconds())}`
}
