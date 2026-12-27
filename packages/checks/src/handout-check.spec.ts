import { existsSync, readdirSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import path from 'node:path'

import { expect, test } from 'vitest'

import { describeAtTheScreen, eventually, gone, linesIn, startProgram } from './testing/scripts.ts'
import { copyOfScripts, program, runIn, write } from './testing/tree.ts'

/** What a start of the stand-in for vitest left. */
interface Started {
  args: string[]
  cwd: string
  strict: string
}

/**
 * This repository's scripts in a folder of their own, with two sections of the test's own and stand-ins: for vitest, which
 * notes how it was started, for the screen (unlocked while there is no file `locked`), and for the disk images.
 *
 * `DW_TEST_WAITS` has the stand-in for vitest go on as a run in the middle of a test: with a renderer, which is a process
 * that sleeps for a minute, with a folder, and with a disk image that is mounted there.
 */
function checkout() {
  const root = realpathSync(copyOfScripts())
  const at = (...names: string[]): string => path.join(root, ...names)
  const tests = at('packages/dw/src/handout/webkit')
  for (const name of readdirSync(tests)) if (name.endsWith('.spec.ts')) rmSync(path.join(tests, name))
  write(root, {
    'packages/dw/src/handout/webkit/one.spec.ts': "describe('exports: one', () => {})\n",
    'packages/dw/src/handout/webkit/two.spec.ts': "describe('exports: two', () => {})\n",
    'tmp/.kept': '',
    'packages/dw/node_modules/vitest/vitest.mjs': `
import { spawn } from 'node:child_process'
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs'
const started = { args: process.argv.slice(2), cwd: process.cwd(), strict: process.env.DW_CHECK_STRICT }
appendFileSync('${root}/starts', JSON.stringify(started) + '\\n')
if (process.env.DW_TEST_WAITS) {
  mkdirSync(process.env.TMPDIR + 'dw-test-1/fat', { recursive: true })
  writeFileSync('${root}/mounted', '/dev/disk9 on ' + process.env.TMPDIR + 'dw-test-1/fat (msdos, local)\\n')
  const renderer = spawn('/bin/sleep', ['61'], { stdio: 'ignore' })
  writeFileSync('${root}/renderer', String(renderer.pid))
  // Until it is ended, and no longer than the tests run: the signal 0 throws once their process is gone
  setInterval(() => process.kill(${process.pid}, 0), 1000)
} else process.exitCode = Number(process.env.DW_TEST_STATUS ?? 0)
`,
  })
  program(root, 'bin/sysctl', ['#!/bin/bash', 'echo "${DW_TEST_VM:-0}"'])
  program(root, 'bin/ioreg', [
    '#!/bin/bash',
    `if [ -e '${root}/locked' ]; then echo '<key>CGSSessionScreenIsLocked</key><true/>'; fi`,
  ])
  program(root, 'bin/mount', ['#!/bin/bash', `cat '${root}/mounted' 2> /dev/null`])
  program(root, 'bin/hdiutil', ['#!/bin/bash', `echo "$*" >> '${root}/images'`])
  const env = { PATH: `${at('bin')}:${process.env['PATH']}`, TMPDIR: at('tmp'), DW_CHECK_JOBS: '2' }
  return {
    root,
    at,
    env,
    check: (args: string[], more: Record<string, string> = {}) =>
      runIn(root, 'scripts/handout-check', args, { ...env, ...more }),
    /** How the stand-in for vitest was started since the last look. */
    starts: (): Started[] => {
      const starts = linesIn(at('starts')).map((line) => JSON.parse(line) as Started)
      rmSync(at('starts'), { force: true })
      return starts
    },
    /** What a run left in its temporary folder. */
    left: (): string[] => readdirSync(at('tmp')).filter((name) => name.startsWith('handout-check-')),
  }
}

describeAtTheScreen('scripts/handout-check', () => {
  // Value: protects=issue 240: scripts/handout-check runs its sections at the same time in one run of vitest, whose set-up
  //   builds the renderer once for all, and ends as that run ends; an unknown argument ends it with 2; in a macOS VM the
  //   sections run one after another, also when DW_CHECK_JOBS asks for more; with a locked screen it says that it could not
  //   look, as every page would wait for its time limit
  //   fails_when=a failed case passes, a mistyped option runs every case, or several renderers at the same time hang the VM's
  //   WindowServer again; seam=a stand-in for vitest; no_claim=its real sections and WebKit
  test('scripts/handout-check builds the renderer once, runs its sections at the same time, one after another in a VM, and counts them all; --only runs one, and an unknown argument none', async () => {
    // Arrange
    const { root, at, check, starts, left } = checkout()
    const [one, two] = ['src/handout/webkit/one.spec.ts', 'src/handout/webkit/two.spec.ts']
    const whole = ['run', '--config', 'vitest.webkit.config.ts', '--maxWorkers=2', one, two]
    // Act
    const together = [check([]).status, starts()]
    const failed = check([], { DW_TEST_STATUS: '1' }).status
    starts()
    const inVm = [check([], { DW_TEST_VM: '1' }).status, starts().map(({ args }) => args[3])]
    const alone = [check(['--only', 'two']).status, starts().map(({ args }) => args.slice(4))]
    const mistyped = check(['--onyl', 'one'])
    const noText = check(['--only'])
    const noSection = check(['--only', 'three'])
    write(root, { locked: '' })
    const locked = check([])
    // Assert
    expect(together).toEqual([0, [{ args: whole, cwd: at('packages/dw'), strict: '1' }]])
    expect(failed).toBe(1)
    expect(inVm).toEqual([0, ['--maxWorkers=1']])
    expect(alone).toEqual([0, [['--reporter=verbose', two]]])
    const first = ({ status, stderr }: typeof mistyped) => [status, stderr.split('\n', 1)[0]]
    expect(first(mistyped)).toEqual([2, 'handout-check: unknown argument: --onyl (it takes --only and -h)'])
    expect(first(noText)).toEqual([2, "handout-check: --only takes a part of a section's heading"])
    expect([noSection.status, noSection.stderr]).toEqual([
      2,
      'handout-check: no section\'s heading holds "three". The headings:\nexports: one\nexports: two\n',
    ])
    expect(first(locked)).toEqual([3, 'handout-check: not checked: the screen is locked'])
    expect(starts()).toEqual([])
    expect(left()).toEqual([])
  })

  // Value: protects=issue 240: a run of scripts/handout-check that is ended early leaves no renderer, no mounted disk image
  //   and no folder: with TERM, as a time limit ends it, with Ctrl-C, and inside another run, as in scripts/check, which ends
  //   all processes at once
  //   fails_when=the renderer runs on by itself, or the TERM of the outer run ends the clean-up, and an image stays mounted
  //   seam=a stand-in for vitest with a process that goes on for a minute, and for hdiutil
  //   no_claim=WebKit's own processes, which end with the renderer they belong to, and a run ended with KILL
  test('a run of scripts/handout-check that is ended early, by a time limit or Ctrl-C, leaves no renderer and no folder', async () => {
    // Arrange
    const { at, env, left, root } = checkout()
    write(root, {
      'outer.ts': `import { programs } from './packages/checks/src/lib/programs.ts'
await programs().run({ name: 'the inner run', command: '${root}/scripts/handout-check' })
`,
    })
    const endEarly = async (signal: NodeJS.Signals, command: string, args: string[]) => {
      for (const name of ['renderer', 'images', 'mounted']) rmSync(at(name), { force: true })
      const run = startProgram(command, args, { env: { ...env, DW_TEST_WAITS: '1' }, cwd: root })
      const renderer = Number(
        await eventually(() => existsSync(at('renderer')) && readFileSync(at('renderer'), 'utf8')),
      )
      // Ctrl-C goes to the whole process group, TERM to the program alone
      process.kill(signal === 'SIGINT' ? -run.pid : run.pid, signal)
      const { status } = await run.ended
      await gone(renderer)
      await eventually(() => left().length === 0)
      return { status, images: linesIn(at('images')).map((line) => line.replace(/ \S+$/, '')) }
    }
    const check = at('scripts/handout-check')
    // Act
    const whole = await endEarly('SIGTERM', check, [])
    const section = await endEarly('SIGINT', check, ['--only', 'two'])
    const inner = await endEarly('SIGTERM', process.execPath, [at('outer.ts')])
    // Assert
    const images = ['detach -quiet -force']
    expect(whole).toEqual({ status: 143, images })
    expect(section).toEqual({ status: 130, images })
    expect(inner).toEqual({ status: 143, images })
  })
})
