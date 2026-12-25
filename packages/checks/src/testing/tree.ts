import { spawnSync } from 'node:child_process'
import { chmodSync, cpSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { onTestFinished } from 'vitest'

import { stepsOf } from '../check/steps.ts'
import type { StaticStep } from '../check/step.ts'
import { git } from '../lib/git.ts'
import { ROOT } from '../lib/root.ts'

/** The files of a tree by their paths, each as its text or its lines. */
export type Files = Record<string, string | readonly string[]>

/** Writes files under a folder, the folders they need included. */
export function write(root: string, files: Files): void {
  for (const [name, text] of Object.entries(files)) {
    const file = path.join(root, name)
    mkdirSync(path.dirname(file), { recursive: true })
    writeFileSync(file, typeof text === 'string' ? text : text.map((line) => `${line}\n`).join(''))
  }
}

/** A folder with the files, for one test. It goes with the test. */
export function tree(files: Files = {}): string {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), 'checks-test-')))
  onTestFinished(() => {
    spawnSync('chmod', ['-R', 'u+rwx', root])
    rmSync(root, { recursive: true, force: true })
  })
  write(root, files)
  return root
}

/** The same as a git repository that has the files added. */
export function repository(files: Files = {}): string {
  const root = tree(files)
  gitIn(root, 'init', '-q', '-b', 'main', '.')
  gitIn(root, 'add', '-A')
  return root
}

/** Runs git in a repository of a test and gives what it printed. */
export function gitIn(root: string, ...args: string[]): string {
  const { status, stdout, stderr } = git(root, args)
  if (status !== 0) throw new Error(`git ${args.join(' ')}: ${stderr}`)
  return stdout.trim()
}

/** Writes a program. */
export function program(root: string, name: string, lines: readonly string[]): string {
  write(root, { [name]: lines })
  const file = path.join(root, name)
  chmodSync(file, 0o755)
  return file
}

/**
 * This repository's scripts/ and what stands behind them, in a folder of their own: a check that ignores a wrong argument
 * finds nothing there to run, and shows nothing on the screen.
 */
export function copyOfScripts(files: Files = {}): string {
  const root = tree(files)
  for (const name of ['package.json', 'scripts', 'packages/checks/src', 'packages/dw/src']) {
    cpSync(path.join(ROOT, name), path.join(root, name), { recursive: true })
  }
  return root
}

/** What a program left. */
export interface Outcome {
  status: number | null
  stdout: string
  stderr: string
}

/** Runs a program to its end. A variable that is undefined is taken away. */
export function runIn(
  cwd: string,
  command: string,
  args: readonly string[] = [],
  env: Record<string, string | undefined> = {},
): Outcome {
  const { status, stdout, stderr } = spawnSync(command, args, {
    cwd,
    env: { ...process.env, ...env } as NodeJS.ProcessEnv,
    encoding: 'utf8',
  })
  return { status, stdout, stderr }
}

/** What scripts/check looks for under the name of a step: undefined when it has no such step. */
export function stepOfCheck(name: string): StaticStep['find'] | undefined {
  const machine = { macos: true, atScreen: true, installed: true, cores: 8, has: () => true }
  const step = stepsOf(ROOT, machine, { strict: false, screen: false }).find((one) => one.name === name)
  return step?.kind === 'static' ? step.find : undefined
}
