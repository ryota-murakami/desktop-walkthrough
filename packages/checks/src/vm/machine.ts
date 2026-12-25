import { writeFileSync } from 'node:fs'

import { readJson, works } from '../../../dw/src/os/files.ts'
import { print } from '../gui/print.ts'
import { die, type Vm } from './cua.ts'

const IMAGE = 'ghcr.io/trycua/macos:26'
const CPUS = '6'
const MEMORY = '12GB'
/** The image has 1024x768, too low for the preview check (its W19 wants 20 rows in view). */
const DISPLAY = '1728x1117'

/**
 * What the checks run in the VM beside what the image has (swiftc, jq, git, Google Chrome). dw go starts only where gh and
 * claude are there too; nobody is signed in to either.
 */
const NODE = {
  version: '22.24.0',
  sha256: '3c50870c74752340f1413be9b5005f1b1d71dbbe8e1a890a9425568614a75b5b',
}
const GH = {
  version: '2.108.0',
  sha256: '1d64e18a3b08c9c22109179b4c7e71efee59851afdcf36a67f0dbedbb77dc509',
}
const FROM_NPM = ['pnpm@12.21.0', 'agent-desktop@1.4.1', '@anthropic-ai/claude-code@2.1.357']

/** `qa-vm up`: makes the VM or wakes it, brings it up to date, and says what it has. */
export async function up(vm: Vm): Promise<number> {
  const status = await bringUp(vm)
  if (status !== 0) return status
  print(
    `${vm.name} is up: display ${DISPLAY}, sound muted, node@${NODE.version} gh@${GH.version} ${FROM_NPM.join(' ')}`,
  )
  return 0
}

/**
 * Makes the VM or wakes it, and brings its display and tools up to date: the same result however often it runs. Gives the
 * status of its set-up (3: it needs a hand). Called by up and by each run.
 */
export async function bringUp(vm: Vm): Promise<number> {
  const { state, others } = await vm.look()
  if (state !== 'running') {
    roomForOne(others)
    if (state === '') {
      print(`making the VM ${vm.name} from ${IMAGE}`)
      const wanted = ['--on', 'local', '--name', vm.name, '--cpu', CPUS, '--memory', MEMORY]
      if ((await vm.run(['create', IMAGE, ...wanted], { output: 'drop' })) !== 0) {
        die('the VM could not be made (the reason is above)')
      }
    } else await wake(vm)
  }
  const config = readJson(vm.config)
  const settings = typeof config === 'object' && config !== null ? config : {}
  if (!('display' in settings) || settings.display !== DISPLAY) {
    if ((await vm.run(['suspend', vm.id], { output: 'drop' })) !== 0) {
      die('the VM could not be stopped to get its display (the reason is above)')
    }
    const changed = `${JSON.stringify({ ...settings, display: DISPLAY }, undefined, 2)}\n`
    if (config === undefined || !works(() => writeFileSync(vm.config, changed))) {
      die(`${vm.config} could not be written`)
    }
    await wake(vm)
  }
  const tools = [NODE.version, NODE.sha256, GH.version, GH.sha256, ...FROM_NPM]
  return vm.guest(['setup', vm.id, DISPLAY, ...tools])
}

async function wake(vm: Vm): Promise<void> {
  if ((await vm.run(['resume', vm.id], { output: 'drop' })) !== 0) {
    die('the VM did not wake (the reason is above)')
  }
}

/**
 * macOS runs two macOS VMs at most: a third one does not start. The others are somebody's work, so their names are said
 * and nothing is stopped.
 */
function roomForOne(others: Awaited<ReturnType<Vm['look']>>['others']): void {
  const running = others.filter(({ runtime, state }) => runtime === 'lume' && state === 'running')
  if (running.length < 2) return
  const names = running.map(({ name }) => name).join(', ')
  die(
    `two macOS VMs run already (${names}), and macOS runs no third one. Stop one that is not in use, then run this again`,
  )
}
