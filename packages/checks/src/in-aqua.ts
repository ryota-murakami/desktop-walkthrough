import { isProgram, isThere } from '../../dw/src/os/files.ts'
import { AquaRun, ENDING_SIGNALS, walkthroughRuns } from './aqua/caller.ts'
import { runJob } from './aqua/job.ts'
import { DOMAIN, inScreenSession, launchctl } from './aqua/launchd.ts'
import { become } from './gui/become.ts'
import { onPath } from './gui/check.ts'
import { complain, writeAll } from './gui/print.ts'

const USAGE = `in-aqua — run a command in the screen session (Aqua) of the user who is logged in, from a shell outside it.

Why it exists: a shell that no window stands behind (an agent's, one over ssh) has the launchd session Background, and
programs that need the screen refuse or fail there. Five cases of scripts/dw-check --strict failed in every such shell,
on a tree without a fault too (issue 264). launchd starts a job of the session Aqua from any shell of the same user.

It gives the command the way to the screen, not the leave to use it: a check that puts a HUD on the screen still runs in
the VM (scripts/qa-vm) or in CI.

Usage: scripts/in-aqua <command> [<argument>…]   run it: its output as it comes, its exit status at the end
       scripts/in-aqua --probe                   run nothing: 0 when a command can run, 1 when it cannot: no screen session
                                                 is there, or a walkthrough's HUD runs
       scripts/in-aqua -h | --help               this text

The command gets this folder, the variables HOME, PATH, LANG, TMPDIR, HUD_LIBRARY and those that begin with DW_, and an
empty standard input. From a shell that is in the screen session already, it runs in place of this script, with all it
has. When it is ended early, what it says of that still comes. The command never outlives this script, killed or not.

Exit: the command's own status (128 and the signal's number when a signal ended it), or
      2   no screen session, or launchd did not start the command (--probe tells the first from a command's own 2)
      7   a walkthrough's HUD runs, or began to run: the command was ended, or never started
      129, 130, 143   HUP, Ctrl-C and TERM: the command was ended first
`

// The command's own arguments are none of this program's: `-h` counts as the first word alone
process.exit(await inAqua(process.argv.slice(2)))

async function inAqua(args: string[]): Promise<number> {
  const [first, second] = args
  if (args.length === 2 && first === '--job') return runJob(second!)
  if (first === undefined || first === '-h' || first === '--help') {
    writeAll(1, USAGE)
    return first === undefined ? 2 : 0
  }
  const inside = inScreenSession()
  const reachable = inside || launchctl('print', DOMAIN)
  if (first === '--probe') return inside || (reachable && !walkthroughRuns()) ? 0 : 1
  if (first.startsWith('-')) {
    complain(`in-aqua: unknown argument: ${first} (it takes a command, --probe and -h)`)
    return 2
  }
  // scripts/in-aqua asked before Node started, which takes back what the caller had this program ignore
  const { IN_AQUA_IGNORES: ignores = '', ...env } = process.env
  const ignored = ENDING_SIGNALS.filter((signal) => ignores.split(' ').includes(signal))
  delete process.env['IN_AQUA_IGNORES']
  if (inside) return runHere(args, env, ignored)
  if (!reachable) {
    complain("in-aqua: no screen session: nobody is logged in at this Mac's screen as this user")
    return 2
  }
  if (walkthroughRuns()) {
    complain("in-aqua: a walkthrough's HUD runs: not started")
    return 7
  }
  return new AquaRun().run(args, new Set(ignored))
}

/** Runs the command in place of this program, with all it has: its streams, its environment and the signals it ignores. */
function runHere(command: string[], env: NodeJS.ProcessEnv, ignored: readonly string[]): number {
  const [name = ''] = command
  const program = name.includes('/') ? name : onPath(name)
  // Looked at first: Node ends this process, with words of its own, when the program cannot take its place
  if (program === undefined || !isThere(program)) {
    complain(`in-aqua: ${name}: No such file or directory`)
    return 127
  }
  if (!isProgram(program)) {
    complain(`in-aqua: ${name}: Permission denied`)
    return 126
  }
  // Node ignores SIGPIPE, and a program inherits what is ignored. What has a listener goes back to its default
  process.on('SIGPIPE', () => {})
  if (ignored.length === 0) become(program, command, env)
  const names = ignored.map((signal) => signal.slice(3)).join(' ')
  become('/bin/sh', ['/bin/sh', '-c', `trap '' ${names}; exec "$@"`, 'sh', program, ...command.slice(1)], env)
}
