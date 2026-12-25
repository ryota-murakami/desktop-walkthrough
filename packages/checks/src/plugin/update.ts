import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import path from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'

import { readJson } from '../../../dw/src/os/files.ts'
import { liveHud, liveState } from '../gui/check.ts'
import { Ended } from '../gui/ending.ts'
import { complain, print } from '../gui/print.ts'
import { run } from '../lib/run.ts'
import { unlessEnded } from '../lib/signals.ts'
import { TimeLimit } from './limit.ts'
import { versionOf } from './versions.ts'

const PLUGIN = 'desktop-walkthrough'
const ID = `${PLUGIN}@${PLUGIN}`

function die(why: string): never {
  complain(`plugin-update: ${why}`)
  throw new Ended(1)
}

type Entry = Record<string, unknown>

/** The first entry of a JSON list for which the test holds; none when there is no such entry or no list. */
function entryOf(json: string, wanted: (entry: Entry) => boolean): Entry {
  try {
    const all: unknown = JSON.parse(json)
    const entries = Array.isArray(all) ? (all as Entry[]) : []
    return entries.find((entry) => typeof entry === 'object' && entry !== null && wanted(entry)) ?? {}
  } catch {
    return {}
  }
}

const textOf = (entry: Entry, name: string): string | undefined => {
  const value = entry[name]
  return typeof value === 'string' && value !== '' ? value : undefined
}

/** Where Claude Code keeps its clone of the marketplace, and the branch it follows. */
interface Marketplace {
  clone: string
  /** The branch the marketplace is pinned to, else GitHub's default branch (`HEAD`). */
  ref: string
  /** Its name in what the run prints. */
  branch: string
}

/**
 * One run of scripts/plugin-update: Claude Code updates its copy until it holds what the branch holds, file by file.
 *
 * Why the comparison: Claude Code's own update ends with 0 when it brought nothing.
 */
export class PluginUpdate {
  readonly #limit = new TimeLimit('plugin-update')
  /** What the run waits for, once it knows. */
  #waiting = ''

  async run(): Promise<number> {
    const entry = await this.#userEntry()
    if (entry['enabled'] !== true) {
      die(`Claude Code has no enabled ${ID}. Fix: follow README.md, Install`)
    }
    const folder = textOf(entry, 'readFromFolder')
    if (folder !== undefined) {
      die(
        `Claude Code reads the plugin from ${folder}, so no version arrives. Fix: claude plugin marketplace remove ${PLUGIN}, then follow README.md, Install`,
      )
    }
    const marketplace = await this.#marketplace()
    let said = false
    while (true) {
      const turn = await this.#turn(marketplace)
      if (turn === 'done') return 0
      if (turn === 'again') continue
      if (turn === 'not raised' && !said) {
        print(
          `${marketplace.branch} holds a change, and its new version is not there yet: waiting for the workflow plugin-version, ${this.#limit.seconds} s at most`,
        )
        said = true
      }
      if (this.#limit.left <= 3000)
        die(`not within the ${this.#limit.seconds} s of this run: ${this.#waiting}`)
      await unlessEnded(() => sleep(3000))
    }
  }

  /** Runs a step in the time that is left. Ends the run when it gets no answer, or with WHY when it fails. */
  async #step(why: string, program: string, ...args: string[]): Promise<string> {
    const { status, stdout } = await this.#limit.step(program, args, this.#waiting)
    return status === 0 ? stdout : die(why)
  }

  /**
   * The user's entry of the plugin, as Claude Code lists it. A session started in the home folder adds a second entry, of
   * that folder as a project.
   */
  async #userEntry(): Promise<Entry> {
    const why = 'Claude Code could not list its plugins (its reason is above)'
    const listed = await this.#step(why, 'claude', 'plugin', 'list', '--json')
    return entryOf(listed, (entry) => entry['id'] === ID && entry['scope'] === 'user')
  }

  async #marketplace(): Promise<Marketplace> {
    const why = 'Claude Code could not list its marketplaces (its reason is above)'
    const listed = await this.#step(why, 'claude', 'plugin', 'marketplace', 'list', '--json')
    const entry = entryOf(listed, (one) => one['name'] === PLUGIN)
    const ref = textOf(entry, 'ref') ?? 'HEAD'
    return { clone: textOf(entry, 'installLocation') ?? '', ref, branch: ref === 'HEAD' ? 'main' : ref }
  }

  /** One look at GitHub and one update of Claude Code's copy, and what came of it. */
  async #turn({ clone, ref, branch }: Marketplace): Promise<'done' | 'again' | 'not raised' | 'behind'> {
    // A step of its own: claude plugin update passes over a refresh that failed, or was made less than 30 s ago
    await this.#step(
      'the marketplace could not be refreshed (the reason is above)',
      'claude',
      'plugin',
      'marketplace',
      'update',
      PLUGIN,
    )
    const unread = `GitHub's commit could not be read (${clone})`
    const here = git('-C', clone, 'rev-parse', 'HEAD')?.trim() ?? die(unread)
    const there = (await this.#step(unread, 'git', '-C', clone, 'ls-remote', 'origin', ref)).split(/\s/, 1)[0]
    if (!there) die(unread)
    if (here !== there) {
      // A merge landed after the refresh: the next turn has it
      this.#waiting = `GitHub is at ${there}, and Claude Code's clone of it stays at ${here} (${clone})`
      return 'behind'
    }
    await this.#step(
      'the update failed (the reason is above)',
      'claude',
      'plugin',
      'update',
      '--scope',
      'user',
      ID,
    )
    const copy = textOf(await this.#userEntry(), 'installPath') ?? ''
    const changed = changedFiles(clone, copy)
    // Another session's refresh puts a new clone in this one's place, at any moment: the next turn compares with that one
    const now = git('-C', clone, 'log', '-1', '--format=%H %h %s')?.trim() ?? ''
    if (!now.startsWith(`${here} `)) return 'again'
    if (changed?.length === 0) {
      print(
        `${PLUGIN} ${versionIn(copy)} is installed: ${copy}\n(${branch} at ${now.slice(here.length + 1)})\nA new session runs it. An open one keeps its version until /reload-plugins.`,
      )
      await this.#buildHud(copy)
      return 'done'
    }
    // Installed from the commit main is at, and still not the same: no newer version is on its way
    if (installedFrom() === here) {
      die(`the installed copy is not what its install put there (${copy}):
${(changed ?? []).slice(0, 20).join('\n')}
Put what is worth keeping into ~/.config/desktop-walkthrough/notes.md or a pull request.
Fix: install it again: claude plugin uninstall ${ID} && claude plugin install ${ID}`)
    }
    this.#waiting = `${branch} holds a change under the version Claude Code has already (${versionIn(clone)}), so it did not arrive.
Fix: look at the last run of the workflow plugin-version on GitHub, or raise the version by hand: scripts/plugin-version --push ${branch}. Then run this again`
    return 'not raised'
  }

  /**
   * Builds the HUD of the version in a folder in the time that is left, and fetches the libraries of its pages.
   *
   * The update is done by then: what is not ready is said, and changes nothing of how the run ends. As the build behind a
   * session start (--ahead), it leaves the libraries alone once a walkthrough began meanwhile: they are its version's
   * (issue 223).
   */
  async #buildHud(folder: string): Promise<void> {
    if (liveHud(liveState()) !== undefined) {
      print(
        "No HUD is built beside a walkthrough that runs: the next dw go builds this version's when it is not there yet (about 30 s).",
      )
      return
    }
    const { left, seconds } = this.#limit
    const build = path.join(folder, 'scripts/dw')
    const built = left > 0 && (await run(build, ['build', '--ahead'], { stdout: 'inherit', limitMs: left }))
    if (!built || built.ended) {
      complain(
        `plugin-update: the build did not end within the ${seconds} s of this run: the next dw go does the rest`,
      )
    } else if (built.status === 0) print('Its HUD is built.')
    else if (built.status === 3) {
      complain('plugin-update: its HUD could not be built (the reason is above): the next dw go tries again')
    } else {
      complain(
        'plugin-update: the libraries of its pages are not ready (the reason is above): the next dw go fetches them',
      )
    }
  }
}

const versionIn = (folder: string): string => {
  try {
    return versionOf(readFileSync(path.join(folder, '.claude-plugin/plugin.json'), 'utf8')) ?? ''
  } catch {
    return ''
  }
}

/** The commit the copy was installed from, as Claude Code notes it. It stays when an update brings nothing. */
function installedFrom(): string | undefined {
  const config = process.env['CLAUDE_CONFIG_DIR'] || path.join(process.env['HOME'] || homedir(), '.claude')
  const noted = readJson(path.join(config, 'plugins/installed_plugins.json'))
  if (typeof noted !== 'object' || noted === null || !('plugins' in noted)) return undefined
  const { plugins } = noted
  if (typeof plugins !== 'object' || plugins === null) return undefined
  const entries = JSON.stringify((plugins as Entry)[ID] ?? [])
  return textOf(
    entryOf(entries, (entry) => entry['scope'] === 'user'),
    'gitCommitSha',
  )
}

/**
 * The files of the copy that are not as in the clone's commit; undefined when git could not compare them.
 *
 * The copy is taken as the commit's work tree: every file Git knows is compared, and the copy is searched for files Git
 * does not know, which a merge took away or somebody put there (.in_use and .orphaned_at are Claude Code's own marks).
 */
function changedFiles(clone: string, copy: string): string[] | undefined {
  const repository = `--git-dir=${path.join(clone, '.git')}`
  const changed = git(repository, `--work-tree=${copy}`, 'diff', '--name-status', 'HEAD', '--')
  const marks = ['-x', '.in_use', '-x', '.orphaned_at']
  const others = ['ls-files', '--others', '--exclude-per-directory=.gitignore', ...marks]
  const added = gitIn(copy, repository, '--work-tree=.', ...others)
  if (changed === undefined || added === undefined) return undefined
  return (changed + added).split('\n').filter((line) => line !== '')
}

const git = (...args: string[]): string | undefined => gitIn(process.cwd(), ...args)

/** Runs git in a folder and gives what it printed, or undefined when it failed. */
function gitIn(folder: string, ...args: string[]): string | undefined {
  const { status, stdout } = spawnSync('git', args, {
    cwd: folder,
    encoding: 'utf8',
    env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' },
    stdio: ['ignore', 'pipe', 'inherit'],
    maxBuffer: 64 * 1024 * 1024,
  })
  return status === 0 ? stdout : undefined
}
