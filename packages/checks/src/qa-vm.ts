import { onPath } from './gui/check.ts'
import { ending } from './gui/ending.ts'
import { complain, writeAll } from './gui/print.ts'
import { UsageError } from './lib/command.ts'
import { die, Vm } from './vm/cua.ts'
import { up } from './vm/machine.ts'
import { runInVm } from './vm/run.ts'

const USAGE = `qa-vm — the macOS VM for the checks that need a screen: made, used and cleaned up by one command (issue 263).

Why it exists: a check that draws windows never runs on the user's screen. The VM it runs in was made by hand from
memory, and when it was deleted on 2026-12-24 more than 500 folders of old checks were in it.
Run on this Mac, by whoever needs a screen for a check. It uses the VM dw-ui-check alone and starts, stops and deletes
no other one. macOS runs two macOS VMs at a time at most.

Usage: scripts/qa-vm up                              make the VM or wake it, and bring its display and tools up to date
       scripts/qa-vm run <commit> [--keep] -- <command> [<argument>...]
                                                    run the command in the VM, in a copy of that commit, and end with its
                                                    status. What it writes into out/ comes to this Mac (the last line says
                                                    where). The copy goes with the run; --keep leaves it in the VM.
                                                    Another run is waited for
       scripts/qa-vm status                          what the VM is, has and still holds. Changes and wakes nothing
       scripts/qa-vm down                            take every copy away and stop the VM. One that is stopped already
                                                    stays as it is, with the copies in it
       scripts/qa-vm rm --yes                        delete the VM. Without --yes: say what goes
       scripts/qa-vm -h | --help                     this text
Exit: 0 done; 1 it could not be done, and the last lines say why; 2 usage, and rm without --yes; 3 up needs a hand: the
      last lines say which. run ends with the command's own status, or 125 when the command could not be run
`

/** What scripts/qa-vm was asked for. */
type Asked =
  | { kind: 'help' }
  | { kind: 'up' }
  | { kind: 'status' }
  | { kind: 'down' }
  | { kind: 'rm'; yes: boolean }
  | { kind: 'run'; commit: string; keep: boolean; command: string[] }

async function main(args: string[]): Promise<number> {
  try {
    return await qaVm(read(args))
  } catch (error) {
    if (!(error instanceof UsageError)) throw error
    complain(`qa-vm: ${error.message}`)
    writeAll(2, USAGE)
    return 2
  }
}

/** Reads the arguments. The command of a run is taken as it is, its own `-h` too. */
function read([command, ...rest]: string[]): Asked {
  switch (command) {
    case '-h':
    case '--help':
      return { kind: 'help' }
    case 'up':
    case 'status':
    case 'down':
      if (rest.length > 0) throw new UsageError(`${command} takes no argument: ${rest[0]}`)
      return { kind: command }
    case 'rm':
      if (rest.length > 0 && rest.join(' ') !== '--yes') {
        throw new UsageError(`rm takes --yes alone: ${rest.join(' ')}`)
      }
      return { kind: 'rm', yes: rest.length > 0 }
    case 'run': {
      const [commit, ...others] = rest
      const keep = others[0] === '--keep'
      const [dashes, ...words] = keep ? others.slice(1) : others
      if (!commit || dashes !== '--' || words.length === 0) {
        throw new UsageError('run takes a commit, -- and a command')
      }
      return { kind: 'run', commit, keep, command: words }
    }
    case undefined:
    case '':
      throw new UsageError('a command is missing')
    default:
      throw new UsageError(`unknown command: ${command}`)
  }
}

async function qaVm(asked: Asked): Promise<number> {
  if (asked.kind === 'help') {
    writeAll(1, USAGE)
    return 0
  }
  for (const program of ['cua', 'git']) {
    if (onPath(program) === undefined) die(`${program} is not on this Mac's PATH`)
  }
  const vm = new Vm()
  switch (asked.kind) {
    case 'up':
      await vm.hold()
      return up(vm)
    case 'status':
      return vm.status()
    case 'down':
      await vm.hold()
      return vm.down()
    case 'rm':
      return vm.remove(asked.yes)
    case 'run':
      return runInVm(vm, asked)
    default:
      return asked satisfies never
  }
}

process.exit(await ending(main)(process.argv.slice(2)))
