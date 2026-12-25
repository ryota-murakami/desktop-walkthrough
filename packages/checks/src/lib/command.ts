/** A wrong argument: the command names it on standard error, prints its usage text there too, and ends with 2. */
export class UsageError extends Error {
  override readonly name = 'UsageError'
}

/** A program of scripts/. */
export interface Command {
  /** Its file name in scripts/, which begins each message about an argument. */
  name: string
  /** What `-h` and `--help` print. */
  usage: string
  /** Does the work and gives the exit status. Throws a `UsageError` for an argument it does not take. */
  run: (args: string[]) => Promise<number> | number
}

/**
 * Runs a program of scripts/ on the arguments of this process, and ends the process with its status.
 *
 * `-h` or `--help` anywhere prints the usage text and runs nothing. Called by each `src/<name>.ts`, as its last line.
 */
export async function start(command: Command): Promise<void> {
  // A reader that goes away early (`| head`) is no error of the program, which goes on: it may have others to end
  process.stdout.on('error', () => {})
  const args = process.argv.slice(2)
  if (args.includes('-h') || args.includes('--help')) {
    process.stdout.write(command.usage)
    return
  }
  try {
    process.exitCode = await command.run(args)
  } catch (error) {
    if (!(error instanceof UsageError)) throw error
    process.stderr.write(`${command.name}: ${error.message}\n${command.usage}`)
    process.exitCode = 2
  }
}
