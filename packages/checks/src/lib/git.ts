import { spawnSync } from 'node:child_process'

/** What a call of git left. */
export interface GitResult {
  /** Its exit status; 127 when git could not be started. */
  status: number
  stdout: string
  stderr: string
}

/**
 * Runs git in a folder and waits for it.
 *
 * @param env - Over the environment of this process.
 */
export function git(folder: string, args: readonly string[], env: Record<string, string> = {}): GitResult {
  const { status, stdout, stderr, error } = spawnSync('git', ['-C', folder, ...args], {
    encoding: 'utf8',
    env: { ...process.env, ...env },
    // The commits of a long branch
    maxBuffer: 1024 * 1024 * 1024,
  })
  return { status: status ?? 127, stdout: stdout ?? '', stderr: error ? `${error.message}\n` : stderr }
}

/**
 * The files git tracks under the paths, each name as it is, in git's order.
 *
 * Why git: a log that .gitignore names (.turbo) is no code. A string instead of the list is git's complaint: a check
 * that could not list its files must not pass.
 */
export function trackedFiles(root: string, paths: readonly string[]): string[] | string {
  // -z: git quotes no name that holds a quote or a letter outside ASCII
  const { status, stdout, stderr } = git(root, ['ls-files', '-z', '--', ...paths])
  if (status !== 0) return stderr.trim() || `git ls-files ended with ${status} in ${root}`
  return stdout.split('\0').slice(0, -1)
}
