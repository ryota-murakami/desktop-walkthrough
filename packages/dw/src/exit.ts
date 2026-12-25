/**
 * Ends the call of `dw` with a status, from however deep: what `exit` is to a shell.
 *
 * Thrown by `die`, by the Stop and typing checks and by refusals. `runCall` (call.ts) catches it at the top, and
 * `contained` catches it where a caller goes on after a command that ended.
 */
export class Exit extends Error {
  override readonly name = 'Exit'
  readonly status: number

  /**
   * @param status - The exit status of `dw`.
   * @param message - Printed on standard error as it is; left out, nothing is printed.
   */
  constructor(status: number, message = '') {
    super(message)
    this.status = status
  }
}

/**
 * Ends the call with status 1 and one line that begins with `dw: `.
 *
 * Called wherever a command cannot go on and the agent has to read why.
 */
export function die(message: string): never {
  throw new Exit(1, `dw: ${message}`)
}

/**
 * Runs WORK and gives its status, also when it ended the call: what `( … )` is to a shell.
 *
 * Called where a command runs another one and has to clean up or go on after it (dw step after dw say).
 *
 * @param print - Where the message of an Exit goes; standard error of the call.
 */
export async function contained(
  work: () => Promise<number> | number,
  print: (text: string) => void,
): Promise<number> {
  try {
    return await work()
  } catch (error) {
    if (!(error instanceof Exit)) throw error
    if (error.message !== '') print(`${error.message}\n`)
    return error.status
  }
}
