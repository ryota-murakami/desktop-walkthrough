import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { Ended, ending } from './gui/ending.ts'
import { complain, print } from './gui/print.ts'
import { start, UsageError } from './lib/command.ts'
import { ROOT } from './lib/root.ts'
import { endedBySignals } from './lib/signals.ts'
import { TimeLimit } from './plugin/limit.ts'
import { compareVersions, readVersion, versionOf } from './plugin/versions.ts'

const USAGE = `plugin-version — give what main holds a version it never had, so that it reaches the installed plugin (issue 223).

Why it exists: Claude Code runs a copy of this repository and replaces it only when the version in
.claude-plugin/plugin.json changes. The version goes up after the merge, on main itself: several pull requests are
open at once, and each would change the same line. No file is left out, so nothing has to decide which merge counts.
Called by .github/workflows/plugin-version.yml at every push to main, and by hand when that run failed.

It works on origin's branch and makes its commit without a working tree: the checkout it runs in keeps its commit,
its branch and its changes.

Usage: scripts/plugin-version [--push] [--before COMMIT] [BRANCH]
  (no option)   say whether the tip of BRANCH (default: main) has a version of its own
  --push        when it has none, put a commit on it that raises the highest version so far by one, and push it
  --before COMMIT  where BRANCH was before the push that started this run, as GitHub gives it to the workflow: the merge
                of a git pull has that commit as its second parent, and takes its version over
  -h | --help   this text
  DW_PLUGIN_WAIT=<seconds>  how long the run takes at most (default 300)
Exit: 0 the tip has a version of its own (with --push: now); 1 it has none, or could not get one; 2 usage
`

const MANIFEST = '.claude-plugin/plugin.json'

function die(why: string): never {
  complain(`plugin-version: ${why}`)
  throw new Ended(1)
}

/** What the arguments ask for. */
interface Asked {
  push: boolean
  branch: string
  /** Where the branch was before the push that started this run. */
  before: string | undefined
}

function read(args: string[]): Asked {
  const asked: Asked = { push: false, branch: 'main', before: undefined }
  for (let at = 0; at < args.length; at++) {
    const word = args[at]!
    if (word === '--push') asked.push = true
    else if (word === '--before') {
      const commit = args[++at] ?? ''
      if (!/^[0-9a-f]{40}$/.test(commit)) {
        complain(`plugin-version: --before takes a commit's whole id: '${commit}'`)
        throw new Ended(2)
      }
      // GitHub's name for no commit: the branch is new
      if (!/^0+$/.test(commit)) asked.before = commit
    } else if (word.startsWith('-')) throw new UsageError(`unknown argument: ${word}`)
    else asked.branch = word
  }
  return asked
}

async function pluginVersion(args: string[]): Promise<number> {
  const { push, branch, before } = read(args)
  const limit = new TimeLimit('plugin-version')
  process.chdir(ROOT)
  let last = ''
  while (true) {
    // The commit's own id, as GitHub names it: FETCH_HEAD and origin/main are written by every fetch in this checkout,
    // another session's too. FETCH_HEAD stays as it is here, for a git pull that runs beside this
    const named = await limit.step('git', ['ls-remote', '--exit-code', 'origin', `refs/heads/${branch}`])
    if (named.status !== 0) die(`origin's ${branch} could not be read`)
    const tip = named.stdout.split(/\s/, 1)[0]!
    const fetched = await limit.step('git', ['fetch', '-q', '--no-write-fetch-head', 'origin', tip])
    if (fetched.status !== 0) die(`origin's ${branch} could not be fetched`)
    // A push that failed while nobody else pushed is no lost race: Git has printed why
    if (tip === last) die(`the raised version could not be pushed to ${branch}`)
    const text = versionAt(tip) ?? ''
    const version = readVersion(text)
    if (!version) die(`${MANIFEST} at ${tip} has no version of three numbers: '${text}'`)
    // Where the branch was is on no way to its tip after somebody has rewritten it: no clone has that commit by itself
    if (before !== undefined && git('cat-file', '-e', `${before}^{commit}`) === undefined) {
      await limit.step('git', ['fetch', '-q', '--no-write-fetch-head', 'origin', before])
    }
    const highest = highestBefore([`${tip}^`, ...(before === undefined ? [] : [before])])
    // Without every earlier version a merge would pass for a new one, or get a version that main had before
    if (!highest || git('rev-parse', '--is-shallow-repository')?.trim() !== 'false') {
      die(`not every version before ${tip} is in this clone. Fix: git fetch --unshallow, then run this again`)
    }
    if (compareVersions(version, highest) > 0) {
      print(`${branch} is at version ${text} (${git('log', '-1', '--format=%h %s', tip)?.trim()})`)
      return 0
    }
    if (!push) {
      print(
        `${branch} has no version of its own: ${text} stands since an earlier commit (highest so far: ${highest.join('.')})`,
      )
      return 1
    }
    const next = `${highest[0]}.${highest[1]}.${highest[2] + 1}`
    const commit =
      commitVersion(tip, next) ?? die(`the commit that raises the version to ${next} could not be made`)
    // The branch can move after the look, forward or back: the push asks for it at the tip and is refused otherwise, and
    // the next turn looks at the new tip
    const lease = `--force-with-lease=${branch}:${tip}`
    const pushed = await limit.step('git', ['push', '-q', lease, 'origin', `${commit}:refs/heads/${branch}`])
    last = pushed.status === 0 ? '' : tip
  }
}

/** The version the manifest has at a commit. */
const versionAt = (commit: string): string | undefined => {
  const manifest = git('show', `${commit}:${MANIFEST}`)
  return manifest === undefined ? undefined : versionOf(manifest)
}

/**
 * The highest version the branch had: of every manifest it ever had on the first-parent way to each of the commits. One
 * that cannot be read (a merge broke it, a later one repaired it) had no version. Undefined when one of the ways cannot be
 * read: a version on it would be given a second time.
 */
function highestBefore(commits: readonly string[]): ReturnType<typeof readVersion> {
  const ways = commits.map((from) => git('log', '--first-parent', '--format=%H', from, '--', MANIFEST))
  if (ways.includes(undefined)) return undefined
  return ways
    .flatMap((way) => way!.split('\n'))
    .filter((commit) => commit !== '')
    .map((commit) => readVersion(versionAt(commit) ?? ''))
    .filter((version) => version !== undefined)
    .toSorted(compareVersions)
    .at(-1)
}

/**
 * A commit on another one that sets the version and changes nothing else. Gives its id, or undefined.
 *
 * It is made with an index of its own: the checkout this runs in keeps its commit, its branch and its changes.
 */
function commitVersion(on: string, version: string): string | undefined {
  const folder = mkdtempSync(path.join(tmpdir(), 'plugin-version-'))
  const env = { ...process.env, GIT_INDEX_FILE: path.join(folder, 'index') }
  const inIndex = (args: readonly string[], input?: string): string | undefined => {
    const { status, stdout } = spawnSync('git', args, {
      encoding: 'utf8',
      env,
      input,
      stdio: ['pipe', 'pipe', 'inherit'],
    })
    return status === 0 ? stdout.trim() : undefined
  }
  try {
    const manifest: unknown = JSON.parse(git('show', `${on}:${MANIFEST}`) ?? '')
    if (typeof manifest !== 'object' || manifest === null) return undefined
    const raised = `${JSON.stringify({ ...manifest, version }, undefined, 2)}\n`
    const blob = inIndex(['hash-object', '-w', '--stdin'], raised)
    if (blob === undefined || inIndex(['read-tree', on]) === undefined) return undefined
    if (inIndex(['update-index', '--cacheinfo', `100644,${blob},${MANIFEST}`]) === undefined) {
      return undefined
    }
    const tree = inIndex(['write-tree'])
    return tree === undefined
      ? undefined
      : inIndex(['commit-tree', tree, '-p', on, '-m', `Raise the version to ${version}`])
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
}

/** Runs git here and gives what it printed, or undefined when it failed. */
function git(...args: string[]): string | undefined {
  const { status, stdout } = spawnSync('git', args, {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
    maxBuffer: 64 * 1024 * 1024,
  })
  return status === 0 ? stdout : undefined
}

await start({ name: 'plugin-version', usage: USAGE, run: ending(endedBySignals(pluginVersion)) })
