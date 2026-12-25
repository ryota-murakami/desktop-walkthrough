/** Ends a program of scripts/ with a status, from however deep: what `exit` is to a shell. What there is to say is said. */
export class Ended extends Error {
  override readonly name = 'Ended'
  readonly status: number

  constructor(status: number) {
    super(`ended with ${status}`)
    this.status = status
  }
}

/** Gives MAIN as a function whose status is also the one that an `Ended` in it carries. Wraps the `run` of a command. */
export function ending(
  main: (args: string[]) => Promise<number> | number,
): (args: string[]) => Promise<number> {
  return async (args) => {
    try {
      return await main(args)
    } catch (error) {
      if (!(error instanceof Ended)) throw error
      return error.status
    }
  }
}
