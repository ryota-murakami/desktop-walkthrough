import { spawnSync } from 'node:child_process'
import { closeSync, mkdirSync, openSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'

import { folderTime } from '../../../dw/src/os/clock.ts'
import { isFolder, readBody, works } from '../../../dw/src/os/files.ts'
import { Ended } from '../gui/ending.ts'
import { complain } from '../gui/print.ts'
import { ROOT } from '../lib/root.ts'
import { die, type Vm } from './cua.ts'
import { bringUp } from './machine.ts'

/** How a run says that it did not come to its command. */
const NOT_RUN = 125

/**
 * `qa-vm run`: runs a command in the VM, in a copy of a commit, and gives its status. What it writes into out/ comes to
 * this Mac.
 *
 * The commit itself goes over: nothing of the checkout that is not committed. The copy goes with the run, unless it is to
 * stay or its out/ did not come here: what the command left is the evidence.
 */
export async function runInVm(
  vm: Vm,
  asked: { commit: string; keep: boolean; command: readonly string[] },
): Promise<number> {
  const sha = git('rev-parse', '--verify', '--quiet', `${asked.commit}^{commit}`)
  if (sha === undefined) die(`there is no commit ${asked.commit}`, NOT_RUN)
  await vm.hold()
  if ((await contained(() => bringUp(vm))) !== 0) return NOT_RUN
  const home = await vm.guestHome()
  if (home === '') die('the VM did not name its home folder (the reason is above)', NOT_RUN)
  const { id, here } = await resultsFolder(sha)
  await sendCopy(vm, { sha, id, here, to: `${home}/qa/${id}.tgz`, commit: asked.commit })

  const began = Date.now()
  const stopped = await runCommand(vm, [id, asked.keep ? '1' : '', ...asked.command])
  // A command that writes on would give half a file
  if (stopped !== undefined) await vm.guest(['end', id], { shielded: true })
  const brought = await bringResults(vm, id, here)
  let status = brought.status
  if (!brought.here) {
    complain(
      `qa-vm: out/ did not come here: it stays in the VM (cua sb cp ${vm.id}:${home}/qa/${id}/out/<file> .)`,
    )
  } else if (status === undefined && stopped === undefined) {
    complain('qa-vm: the command did not come to its end: the VM or the connection to it went')
  }
  status = stopped ?? status ?? NOT_RUN
  const seconds = Math.floor((Date.now() - began) / 1000)
  const words = asked.command.join(' ')
  writeFileSync(
    path.join(here, 'run.txt'),
    `commit: ${sha}\ncommand: ${words}\nstatus: ${status}\nseconds: ${seconds}\n`,
  )
  const stays = asked.keep || !brought.here
  if ((await vm.guest([stays ? 'keep' : 'clean', id], { shielded: true })) !== 0) {
    complain(`qa-vm: the copy ~/qa/${id} could not be taken out of the VM: the next run or up does it`)
  } else if (stays) complain(`qa-vm: the copy stays in the VM: ~/qa/${id}`)
  complain(`qa-vm: status ${status} after ${seconds} s, in ${here}`)
  return status
}

/** The status of a step, also when it ended the run in words of its own. */
async function contained(step: () => Promise<number>): Promise<number> {
  try {
    return await step()
  } catch (error) {
    if (!(error instanceof Ended)) throw error
    return error.status
  }
}

/** A folder for what comes out of this run, beside the main checkout, which stays when a worktree goes. */
async function resultsFolder(sha: string): Promise<{ id: string; here: string }> {
  const common = git('rev-parse', '--path-format=absolute', '--git-common-dir') ?? path.join(ROOT, '.git')
  const results = path.join(path.dirname(common), '.claude/tmp/qa')
  if (!works(() => mkdirSync(results, { recursive: true }))) die(`${results} could not be made`, NOT_RUN)
  while (true) {
    // <month><day>-<time>
    const id = `${sha.slice(0, 8)}-${folderTime(Date.now()).slice(4)}`
    const here = path.join(results, id)
    if (works(() => mkdirSync(here))) return { id, here }
    if (!isFolder(here)) die(`${here} could not be made`, NOT_RUN)
    // A run of the same second has the name already
    await sleep(1000)
  }
}

async function sendCopy(
  vm: Vm,
  copy: { sha: string; id: string; here: string; to: string; commit: string },
): Promise<void> {
  const archive = path.join(copy.here, 'copy.tgz')
  const packed = git('archive', '--format=tar.gz', '-o', archive, copy.sha) !== undefined
  // cua's cp takes whole paths alone
  if (!packed || (await vm.run(['cp', archive, `${vm.id}:${copy.to}`], { output: 'drop' })) !== 0) {
    die(`the copy of ${copy.commit} did not get into the VM`, NOT_RUN)
  }
  rmSync(archive)
}

/**
 * Runs the command in the VM to its end here. Gives the status of the signal that stopped it, or undefined.
 *
 * A signal is taken at once. The end of the connection on this side ends the command in the VM alone; `guest end` ends
 * what it started. From then on a signal changes nothing: what the command left still has to come here.
 */
async function runCommand(vm: Vm, args: readonly string[]): Promise<number | undefined> {
  let stopped: number | undefined
  let end: (() => void) | undefined
  for (const [signal, status] of [
    ['SIGINT', 130],
    ['SIGTERM', 143],
    ['SIGHUP', 143],
  ] as const) {
    process.on(signal, () => {
      stopped ??= status
      end?.()
    })
  }
  await vm.guest(['run', ...args], { onStart: (stop) => (end = stop) })
  // A signal that comes later changes nothing
  end = undefined
  return stopped
}

/** Brings out/ and the command's own status here: the status of the connection can be its own. */
async function bringResults(
  vm: Vm,
  id: string,
  here: string,
): Promise<{ here: boolean; status: number | undefined }> {
  const archive = path.join(here, 'out.tar')
  const statusFile = path.join(here, '.status')
  const file = openSync(archive, 'w')
  const sent = await vm.guest(['out', id], { output: file, shielded: true })
  closeSync(file)
  const unpacked =
    sent === 0 && spawnSync('tar', ['-xf', archive, '-C', here], { stdio: 'inherit' }).status === 0
  const status = readBody(statusFile)
  rmSync(archive, { force: true })
  rmSync(statusFile, { force: true })
  return { here: unpacked, status: unpacked && /^[0-9]+$/.test(status) ? Number(status) : undefined }
}

/** Runs git in this checkout and gives the text it printed, or undefined when it failed. */
function git(...args: string[]): string | undefined {
  const { status, stdout } = spawnSync('git', ['-C', ROOT, ...args], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'inherit'],
  })
  return status === 0 ? stdout.trim() : undefined
}
