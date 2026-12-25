import { writeSync } from 'node:fs'
import { constants } from 'node:os'

import { errorCode } from '../../../dw/src/os/files.ts'

/** Prints a line on standard output. */
export function print(line: string): void {
  writeAll(1, `${line}\n`)
}

/** Prints a line on standard error. */
export function complain(line: string): void {
  writeAll(2, `${line}\n`)
}

/**
 * Writes a text to a stream of this process at once.
 *
 * Why not `process.stdout.write`: on a pipe it goes on after the call, and what is left is lost when this process
 * becomes another program (`becomeProgram`) or ends. A reader that has gone ends this process as SIGPIPE ends a shell.
 */
export function writeAll(stream: 1 | 2, text: string): void {
  let rest = Buffer.from(text, 'utf8')
  while (rest.length > 0) {
    try {
      rest = rest.subarray(writeSync(stream, rest))
    } catch (error) {
      // A pipe that is full takes more once its reader has read
      if (errorCode(error) === 'EAGAIN') pause(5)
      else if (errorCode(error) === 'EPIPE') process.exit(128 + constants.signals.SIGPIPE)
      else return
    }
  }
}

/** Stops this whole process for a moment. Only where nothing else has to run meanwhile. */
function pause(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
}
