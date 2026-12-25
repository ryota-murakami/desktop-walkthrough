import { closeSync, constants, openSync } from 'node:fs'

import { LOCK_DESCRIPTOR, type GuiLock } from './lock.ts'

/**
 * Makes this process the program: the same pid, no line of this one's code after it (`exec` of a shell).
 *
 * Why: ending this process, also with KILL, then ends the HUD under test, and nothing is left on the screen. A program
 * that this process only started would live on. It holds the lock until it ends, reads no input, and gets each signal as
 * a shell would hand it on. Called by the GUI checks once their program is built and its folder is ready.
 *
 * @param program - Its whole path.
 * @param options.errors - The file its standard error goes into.
 */
export function becomeProgram(
  lock: GuiLock,
  program: string,
  args: readonly string[],
  options: { env: Record<string, string | undefined>; errors: string },
): never {
  // Node ignores SIGPIPE, and a program inherits what is ignored. What has a listener goes back to its default
  process.on('SIGPIPE', () => {})
  // Of the descriptors Node opens, the program gets the three standard ones alone. So the lock goes over as standard
  // input, the first free number once that is closed, and a line of shell puts it where it belongs
  closeSync(0)
  if (openSync(`/dev/fd/${lock.descriptor}`, constants.O_RDWR) !== 0) {
    throw new Error('the lock could not be handed to the program')
  }
  const shell = `exec ${LOCK_DESCRIPTOR}<&0 0</dev/null 2>"$1"; shift; exec "$@"`
  become('/bin/sh', ['/bin/sh', '-c', shell, 'sh', options.errors, program, ...args], options.env)
}

/** `process.execve`, which a Node before 22.15 has not. Its arguments are all of argv, the program's name first. */
export function become(
  program: string,
  argv: readonly string[],
  env: Record<string, string | undefined>,
): never {
  if (process.execve === undefined)
    throw new Error(`Node ${process.version} is too old: 22.15 or later is needed`)
  process.execve(program, argv, env as NodeJS.ProcessEnv)
  throw new Error(`${program} could not take the place of this process`)
}
