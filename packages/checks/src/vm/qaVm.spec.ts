import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import path from 'node:path'

import { describe, expect, test } from 'vitest'

import { onPath } from '../gui/check.ts'
import { ROOT } from '../lib/root.ts'
import { eventually, linesIn, startProgram } from '../testing/scripts.ts'
import { gitIn, program, tree, write } from '../testing/tree.ts'

/** A VM of this Mac, as the stand-in cua lists it. */
interface Machine {
  name: string
  runtime: 'lume'
  state: 'running' | 'stopped'
}

/**
 * A Mac of a test's own: a home, a repository whose one commit holds scripts/qa-vm and a file, and a cua that keeps the VMs
 * in a file, writes each call down and runs what it is given for the guest in a folder of this Mac. The guest's programs
 * are stand-ins: nothing here is muted, installed or put on a screen. No real cua, and no real VM.
 */
function mac(...machines: Machine[]) {
  const root = tree({
    'home/.lume/dw-ui-check/config.json': '{"display": "1024x768"}\n',
    'guest/home/.kept': '',
    'repo/file': 'committed\n',
    'repo/.gitignore': '.claude/\npackages/\npackage.json\n',
  })
  const at = (...names: string[]): string => path.join(root, ...names)
  for (const name of ['scripts/qa-vm', 'package.json', 'packages/checks/src', 'packages/dw/src']) {
    cpSync(path.join(ROOT, name), at('repo', name), { recursive: true })
  }
  gitIn(at('repo'), 'init', '-q', '.')
  gitIn(at('repo'), 'add', '-A')
  gitIn(at('repo'), 'commit', '-qm', 'one')
  const setMachines = (...all: Machine[]): void => {
    writeFileSync(at('vms.json'), JSON.stringify(all))
    writeFileSync(at('calls'), '')
  }
  setMachines(...machines)
  makeCua(root)
  makeGuest(root)
  const env = { HOME: at('home'), PATH: `${root}/bin:${process.env['PATH']}` }
  const start = (...args: string[]) => startProgram(at('repo/scripts/qa-vm'), args, { env, cwd: at('repo') })
  return {
    at,
    setMachines,
    start,
    qaVm: (...args: string[]) => start(...args).ended,
    machines: () => JSON.parse(readFileSync(at('vms.json'), 'utf8')) as Machine[],
    /** The calls of cua that were more than a look. */
    calls: () => linesIn(at('calls')).filter((call) => !call.startsWith('ls ')),
    forgetCalls: () => writeFileSync(at('calls'), ''),
    /** The copies in the guest. */
    copies: () => (existsSync(at('guest/home/qa')) ? readdirSync(at('guest/home/qa')).toSorted() : []),
    copy: (id: string, ...names: string[]) => at('guest/home/qa', id, ...names),
  }
}

const ours = (state: Machine['state']): Machine => ({ name: 'dw-ui-check', runtime: 'lume', state })
const other = (name: string, state: Machine['state'] = 'running'): Machine => ({
  name,
  runtime: 'lume',
  state,
})

/**
 * cua. `no-list` makes its ls fail; `no-guest` holds a connection that goes: before the command (`run`), or at its end
 * (`after`).
 */
function makeCua(root: string): void {
  program(root, 'bin/cua', [
    '#!/bin/bash',
    `cd "${root}" || exit 1`,
    'shift',
    'echo "$*" >> calls',
    'change() { jq "${@:2}" "$1" vms.json > vms.new && mv vms.new vms.json; }',
    'name="${2#local:}"',
    'case "$1" in',
    '  ls) [ ! -e no-list ] || { echo "the daemon does not answer" >&2; exit 1; }; cat vms.json ;;',
    `  create) change '. + [{name: "dw-ui-check", runtime: "lume", state: "running"}]' ;;`,
    `  suspend) change 'map(if .name == $name then .state = "stopped" else . end)' --arg name "$name" ;;`,
    `  resume) change 'map(if .name == $name then .state = "running" else . end)' --arg name "$name" ;;`,
    `  rm) change 'map(select(.name != $name))' --arg name "$name" ;;`,
    '  cp) [[ "$3" = local:dw-ui-check:/* ]] || { echo "not found: sandbox local" >&2; exit 1; }',
    '    cp "$2" "${3#local:dw-ui-check:}" ;;',
    '  exec)',
    '    [ "$(cat no-guest 2>/dev/null)" != run ] || [ "$8" != run ] || exit 1',
    '    [ "$(cat no-guest 2>/dev/null)" != after ] || [[ "$8" =~ ^(run|setup|home)$ ]] || exit 1',
    `    shift 4; exec env -i HOME="${root}/guest/home" PATH="${root}/guest/bin:/usr/bin:/bin" "$@" ;;`,
    'esac',
  ])
}

/** The guest's programs. Node and gh come as archives (one here, for both), the others from npm. */
function makeGuest(root: string): void {
  const bin = (name: string, ...lines: string[]) =>
    program(root, `guest/bin/${name}`, ['#!/bin/bash', ...lines])
  bin('osascript', 'echo true')
  bin(
    'swiftc',
    'for out in "$@"; do :; done',
    `printf '#!/bin/bash\\necho 1728x1117\\n' > "$out"; chmod +x "$out"`,
  )
  for (const name of ['shasum', 'killall']) bin(name, 'exit 0')
  bin('curl', 'for out in "$@"; do :; done', `cp "${root}/node.tgz" "$out"`)
  // macOS has a jq of its own only from macOS 15 on
  symlinkSync(onPath('jq')!, path.join(root, 'guest/bin/jq'))
  program(root, 'archive/node/bin/node', ['#!/bin/bash', 'echo v22.24.0'])
  program(root, 'archive/node/bin/gh', ['#!/bin/bash', 'echo "gh version 2.108.0 (2026-11-18)"'])
  const granted = { state: 'granted' }
  const permissions = JSON.stringify({ data: { accessibility: granted, screen_recording: granted } })
  program(root, 'archive/node/bin/npm', [
    '#!/bin/bash',
    'echo "$*" >> "$HOME/installed"',
    'cd "$(dirname "$0")" || exit 1',
    `printf '#!/bin/bash\\necho 12.21.0\\n' > pnpm`,
    `printf '#!/bin/bash\\necho "2.1.357 (Claude Code)"\\n' > claude`,
    "cat > agent-desktop <<'PROGRAM'",
    '#!/bin/bash',
    `[ "$1" = permissions ] && echo '${permissions}' || echo "agent-desktop 1.4.1"`,
    'PROGRAM',
    'chmod +x ./*',
  ])
  gitIn(root, 'init', '-q', 'archive')
  gitIn(path.join(root, 'archive'), 'add', '-A')
  gitIn(path.join(root, 'archive'), 'commit', '-qm', 'node')
  gitIn(path.join(root, 'archive'), 'archive', '--format=tar.gz', '-o', path.join(root, 'node.tgz'), 'HEAD')
}

const read = (file: string): string => readFileSync(file, 'utf8')

/** The name of the run that said how it ended: the folder of its results, and of its copy in the guest. */
const idOf = (output: string): string =>
  /^qa-vm: status [0-9]+ after [0-9]+ s, in .*\/([^/\n]+)$/m.exec(output)?.[1] ?? 'no run'

describe.runIf(process.platform === 'darwin')('scripts/qa-vm (issue 263)', () => {
  // Value: protects=qa-vm up makes the VM with its display when there is none and wakes a stopped one; a second up installs
  //   nothing again; with two macOS VMs of others running it names them, ends with 1 and touches no VM
  //   fails_when=the VM keeps its 1024x768 (the preview check fails there), each up installs for minutes, a VM of another
  //   project is stopped to make room, or cua's own late error is all the user gets
  //   no_claim=a real VM (run by hand, the times stand on the issue)
  test('scripts/qa-vm up makes, sets up or wakes its VM, installs once, and beside two other VMs names them and touches none', async () => {
    // Arrange
    const { at, qaVm, calls, setMachines } = mac(other('others-one'), other('others-two', 'stopped'))
    const verbs = () =>
      calls()
        .map((call) => call.split(' ')[0])
        .filter((verb) => verb !== 'exec')
    const installs = () => linesIn(at('guest/home/installed')).length
    // Act and assert: no VM yet
    expect(await qaVm('up')).toMatchObject({ status: 0 })
    const config = JSON.parse(readFileSync(at('home/.lume/dw-ui-check/config.json'), 'utf8')) as object
    expect(config).toEqual({ display: '1728x1117' })
    expect(verbs()).toEqual(['create', 'suspend', 'resume'])
    expect(installs()).toBe(1)
    // Act and assert: again
    expect(await qaVm('up')).toMatchObject({ status: 0 })
    expect(installs()).toBe(1)
    // Act and assert: a stopped one
    setMachines(ours('stopped'), other('others-one'))
    expect(await qaVm('up')).toMatchObject({ status: 0 })
    expect(calls().filter((call) => !call.startsWith('exec'))).toEqual(['resume local:dw-ui-check'])
    // Act and assert: no room
    setMachines(ours('stopped'), other('others-one'), other('others-two'))
    const full = await qaVm('up')
    expect(full.status).toBe(1)
    expect(full.output).toContain('others-one, others-two')
    expect(calls()).toEqual([])
  })

  // Value: protects=qa-vm run copies the commit it was given and nothing that is not committed, as a repository of its own,
  //   ends with the command's own status, brings out/ to this Mac and leaves no copy in the VM; --keep leaves one that the
  //   next run lets be; a copy that an earlier run could not take away goes with the next one; a commit that is not there,
  //   and a command that is not there, end with 125 (the command's own 127 stays 127)
  //   fails_when=a failed check passes for a good one, an edit that nobody committed is tested, a check that asks Git for its
  //   files finds none, the evidence stays in the VM, or copies pile up there (more than 500 did)
  //   no_claim=what a check shows in the VM
  test("scripts/qa-vm run ends with the command's status, tests the commit alone, brings out/ here and leaves a copy only with --keep", async () => {
    // Arrange
    const { at, qaVm, copies, copy } = mac(ours('running'))
    writeFileSync(at('repo/file'), 'edited\n')
    const command =
      'cp file out/file; git ls-files > out/files; echo mine > out/run.txt; mkdir out/deep; echo "$1" > out/deep/argument; exit 7'
    // Act and assert
    const ran = await qaVm('run', 'HEAD', '--', 'bash', '-c', command, '_', 'two words')
    expect(ran.status).toBe(7)
    expect(copies()).toEqual([])
    const results = at('repo/.claude/tmp/qa', idOf(ran.output))
    const brought = (name: string) => readFileSync(path.join(results, name), 'utf8')
    expect(brought('out/file')).toBe('committed\n')
    expect(brought('out/files')).toBe('.gitignore\nfile\nscripts/qa-vm\n')
    expect(brought('out/run.txt')).toBe('mine\n')
    expect(brought('out/deep/argument')).toBe('two words\n')
    expect(brought('run.txt')).toMatch(
      /^commit: [0-9a-f]{40}\ncommand: bash -c .*\nstatus: 7\nseconds: [0-9]+\n$/,
    )
    // Act and assert: a copy that is to stay
    const kept = await qaVm('run', 'HEAD', '--keep', '--', 'true')
    expect(kept.status).toBe(0)
    expect(copies()).toEqual([idOf(kept.output)])
    // Act and assert: the next run takes away what an earlier one could not, and that copy alone
    mkdirSync(copy('cut-off'))
    expect(await qaVm('run', 'HEAD', '--', 'true')).toMatchObject({ status: 0 })
    expect(copies()).toEqual([idOf(kept.output)])
    // Act and assert: what never comes to its command
    expect(await qaVm('run', 'no-such-commit', '--', 'true')).toMatchObject({ status: 125 })
    expect(await qaVm('run', 'HEAD', 'true')).toMatchObject({ status: 2 })
    const absent = await qaVm('run', 'HEAD', '--', 'no-such-command')
    expect(absent.status).toBe(125)
    expect(absent.output).toContain('have no command no-such-command')
    expect(await qaVm('run', 'HEAD', '--', 'bash', '-c', 'exit 127')).toMatchObject({ status: 127 })
  }, 60_000)

  // Value: protects=when out/ does not come to this Mac, the copy stays in the VM, the run says where, and a command that
  //   passed ends with 125, as one does that never ran because cua did not reach the VM; a cua that cannot list the VMs ends
  //   up, down and rm with 1 and the reason, and no VM is made, stopped or taken for gone; an up that cannot give the leave
  //   to capture the screen fails
  //   fails_when=the only copy of a check's evidence is deleted after a broken connection, a check passes for one whose
  //   result nobody has, or down says that nothing runs while a check goes on
  //   seam=a guest without tar, and a cua whose ls fails; no_claim=which errors cua really gives
  test('scripts/qa-vm keeps the copy whose out/ did not come here, and does nothing to a VM when cua cannot list them', async () => {
    // Arrange
    const { at, qaVm, copies, copy, calls, forgetCalls } = mac(ours('running'))
    const archives = () => copies().filter((name) => name.endsWith('.tgz'))
    const guest = path.dirname(at('guest/bin/tar'))
    // Act and assert: a guest that cannot pack out/
    program(guest, 'tar', [
      '#!/bin/bash',
      'case "$*" in *"-cf - out"*) exit 1 ;; esac',
      'exec /usr/bin/tar "$@"',
    ])
    const lost = await qaVm('run', 'HEAD', '--', 'bash', '-c', 'echo proof > out/proof')
    rmSync(path.join(guest, 'tar'))
    const id = idOf(lost.output)
    expect(lost.status).toBe(125)
    expect(lost.output).toContain(
      `out/ did not come here: it stays in the VM (cua sb cp local:dw-ui-check:${copy(id, 'out/<file>')} .)`,
    )
    expect(read(copy(id, 'out/proof'))).toBe('proof\n')
    // Act and assert: a connection that goes before the command
    writeFileSync(at('no-guest'), 'run')
    const never = await qaVm('run', 'HEAD', '--', 'true')
    expect(never.status).toBe(125)
    expect(never.output).toContain('did not come here')
    expect(archives()).toHaveLength(1)
    // Act and assert: one that goes while the command runs: it ends in the VM, and nothing can be said to the VM any more
    writeFileSync(at('no-guest'), 'after')
    const cut = await qaVm('run', 'HEAD', '--', 'bash', '-c', 'echo late > out/proof')
    rmSync(at('no-guest'))
    expect(cut.status).toBe(125)
    expect(await qaVm('up')).toMatchObject({ status: 0 })
    expect(read(copy(idOf(cut.output), 'out/proof'))).toBe('late\n')
    expect(archives()).toEqual([])
    // Act and assert: macOS would ask over the screen of the next check
    program(guest, 'python3', ['#!/bin/bash', 'exit 1'])
    const asks = await qaVm('up')
    rmSync(path.join(guest, 'python3'))
    expect(asks.status).toBe(1)
    expect(asks.output).toContain('the leave to capture the screen could not be written')
    // Act and assert: no list
    writeFileSync(at('no-list'), '')
    forgetCalls()
    for (const args of [['up'], ['down'], ['rm', '--yes']]) {
      const { status, output } = await qaVm(...args)
      expect([status, output]).toEqual([1, expect.stringContaining("cua could not list this Mac's VMs")])
    }
    expect(calls()).toEqual([])
  }, 60_000)

  // Value: protects=a run that is stopped ends with the signal's status and leaves no copy in the VM; a second run waits for
  //   the first one's end and says so
  //   fails_when=a check that somebody stopped fills the VM, or two checks draw on one screen
  //   no_claim=that the command's processes end in the VM (they carry the run's name in their environment, which macOS shows
  //   of its own programs only without System Integrity Protection, as in the VM: tried there by hand)
  test('a scripts/qa-vm run that is stopped leaves nothing in the VM, and a second one waits for the first', async () => {
    // Arrange
    const { at, start, copies, copy } = mac(ours('running'))
    const run = (command: string) => start('run', 'HEAD', '--', 'bash', '-c', command)
    const began = () => copies().some((id) => existsSync(copy(id, 'out/began')))
    // Act and assert: stopped
    const stopped = run('touch out/began; sleep 5')
    await eventually(began)
    process.kill(stopped.pid, 'SIGTERM')
    expect((await stopped.ended).status).toBe(143)
    expect(copies()).toEqual([])
    // Act and assert: two at once
    const order = at('order')
    const first = run(`touch out/began; sleep 1; echo first >> '${order}'`)
    await eventually(began)
    const second = await run(`echo second >> '${order}'`).ended
    await first.ended
    expect(linesIn(order)).toEqual(['first', 'second'])
    expect(second.output).toContain('another run is on in the VM: waiting for its end')
  })

  // Value: protects=status changes nothing and wakes no stopped VM; down takes every copy away, a kept one too, and stops
  //   this VM alone; rm deletes it only with --yes, and says before what goes
  //   fails_when=a look at the VM starts it (its sound is on then), copies stay for good, another project's VM is stopped or
  //   deleted, or a tool, a sign-in and 150 GB go at one word
  //   no_claim=what cua does with the VM's disk
  test('scripts/qa-vm status wakes nothing, down empties and stops its own VM alone, and rm deletes it only with --yes', async () => {
    // Arrange
    const { at, qaVm, calls, copies, copy, forgetCalls, machines, setMachines } = mac(
      ours('stopped'),
      other('others-one'),
    )
    // Act and assert
    expect(await qaVm('status')).toEqual({ status: 0, output: 'VM:       dw-ui-check stopped\n' })
    expect(calls()).toEqual([])
    setMachines(ours('running'), other('others-one'))
    write(at(), { [path.relative(at(), copy('kept', '.keep'))]: '' })
    expect(await qaVm('down')).toMatchObject({ status: 0 })
    expect(copies()).toEqual([])
    expect(calls().filter((call) => !call.startsWith('exec'))).toEqual(['suspend local:dw-ui-check'])
    forgetCalls()
    const asked = await qaVm('rm')
    expect(asked.status).toBe(2)
    expect(asked.output).toContain('scripts/qa-vm rm --yes')
    expect(calls()).toEqual([])
    expect(await qaVm('rm', '--yes')).toMatchObject({ status: 0 })
    expect(calls()).toEqual(['rm local:dw-ui-check --force'])
    expect(machines().map(({ name }) => name)).toEqual(['others-one'])
  })
})

// Value: protects=the command of a run is its own: its options, -h and --keep among them, are none of qa-vm's
//   fails_when=qa-vm run HEAD -- scripts/check -h prints qa-vm's usage and runs nothing
//   why_new=the commands above have no option that qa-vm has too; no_claim=what cua makes of the words
test.runIf(process.platform === 'darwin')('qa-vm run hands the options of its command on', async () => {
  // Arrange
  const { qaVm, copies } = mac(ours('running'))
  // Act
  const { status, output } = await qaVm('run', 'HEAD', '--', 'bash', '-c', 'echo "$*"', '_', '-h', '--keep')
  // Assert
  expect(status).toBe(0)
  expect(output).toMatch(/^-h --keep$/m)
  expect(copies()).toEqual([])
})
