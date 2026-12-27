import { cpSync, readdirSync } from 'node:fs'
import path from 'node:path'

import { describe, expect, onTestFinished, test } from 'vitest'

import { onPath } from '../gui/check.ts'
import { StandInGitHub } from '../plugin/check/github.ts'
import { describeAtTheScreen, eventually, isThere, linesIn, startProgram } from '../testing/scripts.ts'
import { gitIn, program, tree, write } from '../testing/tree.ts'
import { ROOT } from './root.ts'

/** A program that notes its pid and that of one it starts, and would go on for five minutes. */
const goesOn = (root: string): string => `sleep 300 & echo "$$ $!" > "${root}/pids"; wait`

/**
 * Starts a script whose stand-in program goes on, sends the signal once the stand-in runs, and gives the status of the
 * script. The program and what it started have to be gone by then, and so have the script's own folders.
 */
async function endedDuring(
  root: string,
  signal: NodeJS.Signals,
  script: string,
  args: readonly string[],
  env: Record<string, string> = {},
): Promise<number> {
  write(root, { 'tmp/.kept': '', 'home/.kept': '' })
  const running = startProgram(script, args, {
    env: {
      HOME: `${root}/home`,
      TMPDIR: `${root}/tmp`,
      PATH: `${root}/bin:${process.env['PATH']}`,
      HUD_LIBRARY: '',
      ...env,
    },
  })
  const pids = await eventually(() => linesIn(`${root}/pids`)[0]?.split(' ').map(Number))
  // They are in groups of their own: a run that leaves them must not leave them to the Mac
  onTestFinished(() => pids.filter(isThere).forEach((pid) => process.kill(pid, 'SIGKILL')))
  process.kill(running.pid, signal)
  const { status, output } = await running.ended
  expect(pids.filter(isThere), output).toEqual([])
  const own = readdirSync(`${root}/tmp`).filter((name) => /^(?:tmp\.|dw-|plugin-|check)/.test(name))
  expect(own, output).toEqual([])
  return status
}

const script = (name: string): string => path.join(ROOT, 'scripts', name)

describe.runIf(process.platform === 'darwin')('a signal to a program of scripts/', () => {
  // Value: protects=pull request 312's review: Ctrl-C, TERM and HUP end the step that a script has started with it: a push,
  //   a compiler, a session of Claude Code; and the scratch folders go
  //   fails_when=the script ends alone: its program goes on out of sight (a session asks its model, a compiler loads the
  //   Mac), or a folder stays for each run that was ended
  //   seam=a stand-in for the program that the script runs first; no_claim=a program that ignores TERM (programs.spec.ts)
  test.each([
    ['SIGINT', 130, 'hud-library', ['-o', '/dev/null', 'acting'], 'swiftc'],
    ['SIGTERM', 143, 'hud-library', ['--keep', 'acting', 'preview'], 'swiftc'],
    ['SIGHUP', 129, 'hud-unit', [], 'swiftc'],
    ['SIGINT', 130, 'rules-live-check', [], 'claude'],
    ['SIGTERM', 143, 'delivery-live-check', [], 'claude'],
    ['SIGINT', 130, 'plugin-update', [], 'claude'],
  ] as const)(
    '%s ends the program that a script runs, and then the script with %i: scripts/%s %j',
    async (signal, status, name, args, standIn) => {
      // Arrange
      const root = tree()
      program(root, `bin/${standIn}`, [
        '#!/bin/bash',
        'if [ "$1" = --version ]; then echo "a stand-in"; exit 0; fi',
        goesOn(root),
      ])
      const env = name === 'hud-library' && args[0] === '--keep' ? { HUD_LIBRARY: `${root}/kept` } : {}
      // Act and assert
      expect(await endedDuring(root, signal, script(name), args, env)).toBe(status)
    },
  )

  // Value: protects=as above, for scripts/plugin-check, whose steps are scripts that run programs of their own
  //   fails_when=the signal reaches the script under test and not its git
  test('Ctrl-C during scripts/plugin-check ends the script under test with its git, and leaves no folder', async () => {
    // Arrange
    const root = tree()
    program(root, 'bin/git', [
      '#!/bin/bash',
      `case "$*" in ls-remote*) ${goesOn(root)} ;; esac`,
      `exec "${onPath('git')}" "$@"`,
    ])
    // Act and assert
    expect(await endedDuring(root, 'SIGINT', script('plugin-check'), [])).toBe(130)
  })

  // Value: protects=a version that somebody stopped with Ctrl-C is not raised after all
  //   fails_when=the push goes on: main was raised 4 s after the Ctrl-C
  //   seam=a git whose push waits before it begins; no_claim=a push that GitHub has taken already
  test.each([
    ['SIGINT', 130],
    ['SIGTERM', 143],
  ] as const)('%s during the push of scripts/plugin-version raises no version', async (signal, status) => {
    // Arrange
    const root = tree()
    const github = StandInGitHub.small(root, 'github')
    github.mergeFile('hook.ts', 'a hook')
    program(root, 'bin/git', [
      '#!/bin/bash',
      `case "$*" in push*) sleep 2 & echo "$$ $!" > "${root}/pids"; wait ;; esac`,
      `exec "${onPath('git')}" "$@"`,
    ])
    const raise = path.join(github.work, 'scripts/plugin-version')
    // Act and assert
    expect(await endedDuring(root, signal, raise, ['--push'])).toBe(status)
    expect(github.mainVersion).toBe('0.21.1')
  })

  // Value: protects=the build of the new version's HUD ends with scripts/plugin-update, which runs it last
  //   fails_when=swiftc goes on for 30 s after Ctrl-C; why_new=the build is started past the steps with a limit
  //   seam=a claude whose plugin is up to date, and a dw in its copy whose build goes on
  test('Ctrl-C during the build of scripts/plugin-update ends the build', async () => {
    // Arrange
    const root = tree()
    program(root, 'seed/scripts/dw', ['#!/bin/bash', goesOn(root)])
    write(root, { 'seed/.claude-plugin/plugin.json': '{"version":"1.2.3"}' })
    gitIn(root, 'init', '-q', '-b', 'main', 'seed')
    gitIn(`${root}/seed`, 'add', '-A')
    gitIn(`${root}/seed`, 'commit', '-qm', 'one')
    gitIn(root, 'clone', '-q', 'seed', 'clone')
    cpSync(`${root}/seed`, `${root}/copy`, { recursive: true, filter: (file) => !file.endsWith('/.git') })
    const id = 'desktop-walkthrough@desktop-walkthrough'
    const plugin = [{ id, scope: 'user', enabled: true, installPath: `${root}/copy` }]
    const marketplace = [{ name: 'desktop-walkthrough', installLocation: `${root}/clone` }]
    program(root, 'bin/claude', [
      '#!/bin/bash',
      'case "$*" in',
      `  "plugin list --json") echo '${JSON.stringify(plugin)}' ;;`,
      `  "plugin marketplace list --json") echo '${JSON.stringify(marketplace)}' ;;`,
      'esac',
    ])
    // Act and assert
    expect(await endedDuring(root, 'SIGINT', script('plugin-update'), [])).toBe(130)
  })
})

describeAtTheScreen('a signal to a program that measures a HUD', () => {
  // Value: protects=the HUD of the typing bench, which types real keys, goes with the bench
  //   fails_when=TERM ends the bench alone, and its HUD stays on the screen and types on
  //   seam=a swiftc whose program goes on; no_claim=the real HUD (the VM)
  test('TERM ends the HUD that scripts/hud-typing-bench measures', async () => {
    // Arrange
    const root = tree()
    program(root, 'hud', ['#!/bin/bash', goesOn(root)])
    program(root, 'bin/swiftc', [
      '#!/bin/bash',
      'if [ "$1" = --version ]; then echo "a stand-in"; exit 0; fi',
      'while [ "$1" != -o ]; do shift; done',
      `cp "${root}/hud" "$2"`,
    ])
    const env = { DW_HOME: `${root}/state`, DW_GUI_LOCK_FILE: `${root}/gui.lock` }
    // Act and assert
    expect(await endedDuring(root, 'SIGTERM', script('hud-typing-bench'), ['--idle-only'], env)).toBe(143)
  })
})
