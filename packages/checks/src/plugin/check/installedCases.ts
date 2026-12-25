import { spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import {
  appendFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import path from 'node:path'

import { isLink, isProgram, readText } from '../../../../dw/src/os/files.ts'
import { readTools } from '../../../../dw/src/os/tools.ts'
import { liveHud } from '../../gui/check.ts'
import { trackedFiles } from '../../lib/git.ts'
import { ROOT } from '../../lib/root.ts'
import { cleaningUp } from '../../lib/signals.ts'
import { type Cases, lastLines, type Outcome } from './cases.ts'
import { git, stalledPrograms, StandInGitHub, writeProgram } from './github.ts'
import { manualDw, requestTexts, sameFile, ScratchHome, waitUntil } from './home.ts'

const PLUGIN = 'desktop-walkthrough@desktop-walkthrough'
const REPOSITORY = 'https://github.com/ryota-murakami/desktop-walkthrough.git'

/** What the cases of the installed plugin share. They run in order: each goes on from what the ones before it left. */
interface Stage {
  cases: Cases
  scratch: string
  user: ScratchHome
  github: StandInGitHub
  /** The folder of the version that was installed first, and its version. */
  old: string
  oldVersion: string
  /** The folder of the version that main holds now. */
  newest: () => string
  /** Whether a folder holds what GitHub's main holds, file by file, beside the two marks Claude Code puts into its copies. */
  holdsMain: (folder: string) => boolean
}

/**
 * The cases of the installed plugin: real sessions of Claude Code in a home of the run's own, and scripts/plugin-update,
 * against a GitHub whose main holds this working tree.
 */
export async function installedCases(cases: Cases, scratch: string): Promise<void> {
  const user = new ScratchHome(scratch)
  await cleaningUp(
    () => user.end(),
    () => casesIn(user, cases, scratch),
  )
}

async function casesIn(user: ScratchHome, cases: Cases, scratch: string): Promise<void> {
  if (!(await user.startApi())) {
    cases.fail('the stand-in for the Messages API did not start')
    return
  }
  const stage = prepare(cases, scratch, user)
  await install(stage)
  await besideTheCheckout(stage)
  user.buildStandInHud()
  // The real compiler would build the real HUD, and dw would start it on this Mac's screen: no walkthrough without the
  // stand-in
  const compiler = readTools(stage.old, {
    PATH: `${user.walkBin}:/usr/bin:/bin`,
    HOME: user.home,
    DW_TOOLS: path.join(stage.old, 'scripts/test-tools'),
  }).SWIFTC_BIN
  if (compiler !== path.join(user.walkBin, 'swiftc')) {
    cases.fail(`the walkthroughs were not run: dw would build the HUD with '${compiler}'`)
    return
  }
  await updateDuringAWalkthrough(stage)
  await twoVersionsOfAWalkthrough(stage)
  await sessionAfterTheUpdate(stage)
  await pluginFolders(stage)
  await copyThatRan(stage)
  await hudOfTheNewVersion(stage)
  await mergeWhileItLooks(stage)
  await refreshOfAnotherSession(stage)
  await copyChangedByHand(stage)
  await mergeThatTakesAFileAway(stage)
  await noAnswer(stage)
  await pinnedBranch(stage)
  await withoutGitHub(stage)
}

/**
 * The GitHub of the installed plugin: its main holds this working tree (the files Git knows, with their changes). The URL
 * README.md installs from leads to it. The user's checkout is a clone of it.
 */
function prepare(cases: Cases, scratch: string, user: ScratchHome): Stage {
  const github = new StandInGitHub(path.join(scratch, 'installed'))
  const seed = path.join(github.folder, 'seed')
  const files = trackedFiles(ROOT, ['.'])
  if (typeof files === 'string') throw new Error(files)
  for (const file of files) {
    const from = path.join(ROOT, file)
    if (!existsSync(from) && !isLink(from)) continue
    mkdirSync(path.dirname(path.join(seed, file)), { recursive: true })
    cpSync(from, path.join(seed, file), { verbatimSymlinks: true })
  }
  git(seed, 'init', '-q')
  git(seed, 'add', '-A')
  git(seed, 'commit', '-qm', 'This working tree')
  git(scratch, 'clone', '-q', '--bare', seed, github.github)
  for (const clone of [github.work, github.other, user.checkout]) {
    git(scratch, 'clone', '-q', github.github, clone)
  }
  const ssh = 'git@github.com:ryota-murakami/desktop-walkthrough.git'
  appendFileSync(
    process.env['GIT_CONFIG_GLOBAL']!,
    `[url "file://${github.github}"]\n\tinsteadOf = ${REPOSITORY}\n\tinsteadOf = ${ssh}\n[protocol "file"]\n\tallow = always\n`,
  )
  const oldVersion = github.mainVersion
  const main = path.join(scratch, 'main')
  return {
    cases,
    scratch,
    user,
    github,
    oldVersion,
    old: path.join(user.cache, oldVersion),
    newest: () => path.join(user.cache, github.mainVersion),
    holdsMain: (folder) => {
      rmSync(main, { recursive: true, force: true })
      mkdirSync(main)
      const archive = `${main}.tar`
      git(github.github, 'archive', '-o', archive, 'main')
      if (spawnSync('tar', ['-xf', archive, '-C', main]).status !== 0) return false
      const marks = ['--exclude=.in_use', '--exclude=.orphaned_at']
      return spawnSync('diff', ['-r', ...marks, main, folder]).status === 0
    },
  }
}

const enabledRow = (rows: Record<string, unknown>[]): string =>
  rows.map((row) => `${row['enabled']} ${row['installPath']}`).join('\n')

// Value: protects=issue 223: the command of README.md's Install puts the plugin into Claude Code's own folder: one
//   enabled entry, read from no checkout, and the folder holds what main holds. Auto-update is off then, as README.md
//   says before it sends the reader to /plugin;
//   fails_when=the command registers a folder (readFromFolder), leaves two enabled entries or none, or Claude Code turns
//   auto-update on by itself, so that README.md asks for a step nobody needs;
//   seam=a bare repository behind GitHub's URL; no_claim=GitHub's answer over HTTPS (a run on the issue), and the
//   Marketplaces tab of /plugin
async function install({ cases, user, old, holdsMain }: Stage): Promise<void> {
  const readme = readFileSync(path.join(ROOT, 'README.md'), 'utf8')
  const command = /^## Install\b.*?^```sh\n(.*?)^```/ms.exec(readme)?.[1] ?? 'exit 1'
  const { out } = await user.run('/bin/bash', ['-c', command])
  const entry = (await user.rows())
    .map(({ id, enabled, installPath, readFromFolder }) =>
      [id, enabled, installPath, readFromFolder ?? 'none'].join(' '),
    )
    .join('\n')
  const auto = user.autoUpdate()
  cases.say(
    entry === `${PLUGIN} true ${old} none` && auto !== true && holdsMain(old),
    "README.md's Install puts one enabled copy into Claude Code's folder, read from no checkout, and leaves auto-update off",
    () => `README.md's Install: auto-update '${String(auto)}', entries '${entry}': ${lastLines(out, 3)}`,
  )
  // What the Marketplaces tab of /plugin writes: a case below checks that a Fix keeps it
  user.turnAutoUpdateOn()
}

// Value: protects=issue 223: another branch and an uncommitted edit in the checkout change nothing in a new session,
//   also in one that starts inside the checkout: the skill, dw and the SessionStart hook are the installed version's;
//   fails_when=the session loads the checkout, or a second copy beside the installed one;
//   seam=a real session, with a stand-in for the Messages API; no_claim=what the model does with the manual
async function besideTheCheckout({ cases, user, old }: Stage): Promise<void> {
  git(user.checkout, 'checkout', '-q', '-b', 'try-a-branch')
  appendFileSync(path.join(user.checkout, 'SKILL.md'), 'CHECKOUT-WORD\n')
  const { loaded, skillDw, requests, calls } = await user.session('beside-the-checkout', user.checkout)
  cases.say(
    loaded === old &&
      skillDw === `${old}/scripts/dw` &&
      !requests.includes('CHECKOUT-WORD') &&
      calls.split('\n').some((line) => line.startsWith('swiftc ') && line.includes(`${old}/hud/HUD.swift`)),
    'a new session runs the installed version, whatever the checkout holds',
    () =>
      `a session beside a checkout on another branch: loaded '${loaded}', dw '${skillDw}', calls '${calls.slice(0, 160)}'`,
  )
}

/** A walkthrough of the older version runs while a merge arrives through scripts/plugin-update. */
async function updateDuringAWalkthrough(stage: Stage): Promise<void> {
  const { cases, scratch, user, github, old, oldVersion, newest, holdsMain } = stage
  const started = await user.begin(old, 'older', 'during-the-update')
  const oldHud = user.runningHud()
  // A pull request that changes the manual and the HUD is merged on GitHub
  const { other } = github
  git(other, 'checkout', '-q', '-b', 'newer')
  appendFileSync(path.join(other, 'SKILL.md'), '\nNEW-MANUAL-WORD\n')
  appendFileSync(path.join(other, 'hud/main.swift'), '\n// A newer HUD\n')
  appendFileSync(path.join(other, 'packages/mirror/dist/index.html'), '<!-- A newer page -->\n')
  git(other, 'commit', '-qam', 'Change the manual and the HUD')
  git(other, 'checkout', '-q', 'main')
  git(other, 'merge', '-q', '--no-ff', '-m', 'Merge pull request: newer', 'newer')
  git(other, 'push', '-q', 'origin', 'main')

  // Value: protects=issue 223: an update that cannot bring the merge says so: main rests on the version Claude Code has,
  //   because nothing raised it; fails_when=plugin-update ends with 0 there, or does not name what raises the version;
  //   seam=a merge on the bare repository, and a wait of 5 s in place of 5 minutes; no_claim=how long GitHub takes
  const early = await user.pluginUpdate({ DW_PLUGIN_WAIT: '5' })
  cases.say(
    early.code === 1 &&
      /Fix: .*scripts\/plugin-version --push/.test(early.out) &&
      enabledRow(await user.rows()) === `true ${old}`,
    'an update of a merge whose version was not raised fails and says how to raise it',
    () => `plugin-update before the version is raised (exit ${early.code}): ${early.out}`,
  )

  // Value: protects=issue 223: a merge reaches Claude Code's folder with no git pull: plugin-update, started before the
  //   version is raised, waits for it, ends with 0 and names the new folder, which holds what main holds; the older
  //   version's folder stays, and so does the checkout. The walkthrough above runs meanwhile, so the run builds no HUD and
  //   says so (issue 260);
  //   fails_when=it ends before the new version is there, passes the older copy off as new, changes the checkout, or
  //   compiles for 30 s beside the walkthrough;
  //   seam=the workflow's script runs by hand in a clone; no_claim=GitHub's queue
  // Its refs too: the uncommitted SKILL.md stops a git pull after the fetch
  const checkoutState = (): string =>
    [['rev-parse', 'HEAD'], ['for-each-ref'], ['status', '--porcelain']]
      .map((args) => git(user.checkout, ...args))
      .join('\n')
  const before = checkoutState()
  user.forgetCalls()
  const output = path.join(scratch, 'update.out')
  const said = (): string => readText(output) ?? ''
  const updater = user.startPluginUpdate(output)
  await waitUntil(60, () => said().includes('waiting'))
  await github.pluginVersion(['--push'])
  const code = await updater
  const rows = await user.rows()
  cases.say(
    code === 0 &&
      newest() !== old &&
      said().includes(newest()) &&
      existsSync(old) &&
      enabledRow(rows) === `true ${newest()}` &&
      holdsMain(newest()) &&
      checkoutState() === before &&
      /^No HUD is built beside a walkthrough that runs: the next dw go builds/m.test(said()) &&
      user.builds() === 0,
    "plugin-update waits for the raised version and brings it into Claude Code's folder, with no git pull and no build beside a walkthrough",
    () =>
      `plugin-update during the raise (exit ${code}) from ${oldVersion} to ${github.mainVersion}: ${said()}; entries: ${JSON.stringify(rows)}`,
  )

  // Value: protects=issue 223: a session that starts with the new version while a walkthrough of the older one runs
  //   replaces nothing under it, neither the HUD's program nor the Explainer's libraries (the older dw would build its own
  //   program again at its next dw code, about 30 s, once for each session that starts);
  //   fails_when=the SessionStart hook builds or downloads while a HUD runs; why_new=without a HUD it must do both, which
  //   the case beside the checkout holds; seam=stand-ins for the HUD, swiftc and curl; no_claim=a real HUD
  const { loaded, calls } = await user.session('during-the-walkthrough', user.project)
  cases.say(
    started === 0 &&
      loaded === newest() &&
      !/^(?:swiftc|curl) /m.test(calls) &&
      user.runningHud() === oldHud &&
      isProgram(path.join(user.state, 'bin', oldHud.slice(0, 12), 'StatusHUD')) &&
      liveHud(user.state) !== undefined,
    'a session of the new version prepares nothing under a walkthrough of the older one',
    () =>
      `a new session during the walkthrough (its start: ${started}, ${user.walkOutput()}): loaded '${loaded}', calls '${calls.slice(0, 160)}'`,
  )

  // Value: protects=issue 223: a walkthrough that runs during the update goes on and ends normally with its own version's
  //   dw: a section, a page and the end, each with 0 and with no build, and the Record holds the page;
  //   fails_when=the older dw cannot go on beside the new version (its folder is gone, it builds, or the walkthrough is no
  //   longer its own); seam=stand-ins for the HUD and agent-desktop; no_claim=a real HUD, and the Bridge's side of it
  user.forgetCalls()
  const { went } = await user.goOn(old, 'older', 'during-the-update')
  cases.say(
    went === '0 0 0 older' && user.builds() === 0,
    'a walkthrough that runs during the update goes on and ends normally',
    () => `the walkthrough after the update: ${went}: ${user.walkOutput()}`,
  )
}

// Value: protects=issues 209, 223: a walkthrough of the new version that begins while one of the older version runs takes
//   the state folder over with its own HUD and its own Mirror page, and ends normally; so does one of the older version
//   after it; the newer version's HUD is built once, the older one's never again (issue 260);
//   fails_when=a version shows the other's program or page, its walkthrough cannot begin or end, or each change of the
//   version builds a HUD for about 30 s;
//   why_new=the tests of dw have two checkouts whose functions they call, and here are two installed versions with whole
//   commands; seam=as above; no_claim=a real HUD
async function twoVersionsOfAWalkthrough({ cases, user, old, newest }: Stage): Promise<void> {
  const page = 'packages/mirror/dist/index.html'
  const shown = path.join(user.state, 'mirror/index.html')
  const begin = async (folder: string, session: string, record: string): Promise<string> => {
    const status = await user.begin(folder, session, record)
    const ownPage = sameFile(path.join(folder, page), shown) ? '' : ', not its own page'
    return `${status}:${user.owner()}${ownPage}`
  }
  user.forgetCalls()
  await user.begin(old, 'older', 'older-again')
  const oldHud = user.runningHud()
  const newerBegan = await begin(newest(), 'newer', 'newer-one')
  const newHud = user.runningHud()
  const newer = await user.goOn(newest(), 'newer', 'newer-one')
  const olderBegan = await begin(old, 'older', 'older-last')
  const lastHud = user.runningHud()
  const older = await user.goOn(old, 'older', 'older-last')
  const builds = user.builds()
  cases.say(
    newerBegan === '0:newer' &&
      newHud !== oldHud &&
      newer.went === '0 0 0 newer' &&
      olderBegan === '0:older' &&
      lastHud === oldHud &&
      older.went === '0 0 0 older' &&
      builds === 1,
    'walkthroughs of two versions follow each other, each with its own HUD, built once, and Mirror page',
    () =>
      `walkthroughs of two versions: the newer '${newerBegan} ${newer.went}', the older after it '${olderBegan} ${older.went}', HUDs '${oldHud}' '${newHud}' '${lastHud}', ${builds} builds: ${user.walkOutput()}`,
  )
}

// Value: protects=issue 223: after the update a new session runs the new version, all of it: the manual, dw, and the
//   Bridge, whose Rules message names the dw of that folder and holds the new manual; a fact that a session wrote into
//   notes.md before the update is in that message;
//   fails_when=one part comes from another folder, the message leaves ${CLAUDE_PLUGIN_ROOT} for the agent to guess, or
//   the fact is gone; why_new=hooks/register.test.ts has a stand-in for the engine and for the files;
//   seam=a real session that owns a walkthrough by the files a start writes, with a stand-in for the Messages API;
//   no_claim=that the model follows the rules
async function sessionAfterTheUpdate({ cases, user, newest }: Stage): Promise<void> {
  const id = randomUUID()
  const ownerFile = path.join(user.state, 'bridge/owner')
  mkdirSync(path.dirname(ownerFile), { recursive: true })
  writeFileSync(ownerFile, id)
  const stopBeat = user.beat()
  const { loaded, skillDw, requests } = await user.session('owner', user.project, [], id)
  stopBeat()
  rmSync(ownerFile, { force: true })
  const last = requests.trimEnd().split('\n').at(-1) ?? ''
  const rules = requestTexts(last)
    .filter((text) => text.includes('The rules of this walkthrough'))
    .join('\n')
  const dw = `${newest()}/scripts/dw`
  cases.say(
    loaded === newest() &&
      skillDw === dw &&
      manualDw(rules) === dw &&
      rules.includes('NEW-MANUAL-WORD') &&
      rules.includes('plugin-check-fact'),
    'after the update a new session has the new manual, dw and Bridge, and the fact written before it',
    () =>
      `a session after the update: loaded '${loaded}', dw '${skillDw}'; the Rules message (${rules.length} characters) names '${manualDw(rules)}', holds the new manual ${rules.includes('NEW-MANUAL-WORD')} and the fact ${rules.includes('plugin-check-fact')}`,
  )
}

// Value: protects=issue 223: a branch before its merge, and an earlier version, each run in one session as its only
//   copy, and the installed one stays as it is; fails_when=the session loads two copies, or the installed one;
//   seam=a real session, with a stand-in for the Messages API; no_claim=what claude plugin list prints with the flag (the
//   installed entry stays enabled in the settings, beside the session's own)
async function pluginFolders({ cases, user, old, newest }: Stage): Promise<void> {
  const branch = await user.session('a-branch', user.project, ['--plugin-dir', user.checkout])
  const earlier = await user.session('an-earlier-version', user.project, ['--plugin-dir', old])
  const rows = await user.rows()
  cases.say(
    branch.loaded === user.checkout &&
      branch.skillDw === `${user.checkout}/scripts/dw` &&
      branch.requests.includes('CHECKOUT-WORD') &&
      earlier.loaded === old &&
      earlier.skillDw === `${old}/scripts/dw` &&
      enabledRow(rows) === `true ${newest()}`,
    'a branch, and an earlier version, run in one session as its only copy',
    () =>
      `--plugin-dir: the branch '${branch.loaded} ${branch.skillDw}', the earlier version '${earlier.loaded} ${earlier.skillDw}', entries: ${JSON.stringify(rows)}`,
  )
}

// Value: protects=issue 223: plugin-update ends with 0 for the copy that main holds, also once sessions and a walkthrough ran
//   it; fails_when=a file that Claude Code or dw writes into the copy they run passes for a change by hand;
//   why_new=the cases below look at a copy that nothing ran; seam=the sessions and the walkthrough above; no_claim=a mark
//   that a later Claude Code puts there
async function copyThatRan({ cases, user, newest }: Stage): Promise<void> {
  const { code, out } = await user.pluginUpdate({ DW_PLUGIN_WAIT: '20' })
  cases.say(
    code === 0 && out.includes(newest()),
    'plugin-update takes a copy that sessions and a walkthrough ran for what main holds',
    () => `plugin-update on a copy that ran (exit ${code}): ${out}`,
  )
}

// Value: protects=issue 260: with no walkthrough on screen plugin-update ends with the new version's HUD built, and the
//   first dw go of that version compiles nothing. A build that fails, or does not end within DW_PLUGIN_WAIT, is said with
//   its reason on standard error and the run still ends with 0: Claude Code has what main holds;
//   fails_when=the first walkthrough after an update waits about 30 s for a build again, a HUD that was not built passes
//   for built, or a merge counts as not delivered for a compiler's error;
//   why_new=in the cases above a walkthrough runs, or the HUD is the one that was built already;
//   seam=a merge that changes the HUD, and three stand-ins for swiftc: one that fails, one that waits 40 s, and the one
//   that makes the HUD's stand-in; no_claim=what the real compiler builds, and how long it takes
async function hudOfTheNewVersion({ cases, scratch, user, github, newest }: Stage): Promise<void> {
  const compiler = (name: string, text: string): string => {
    writeProgram(path.join(scratch, name, 'swiftc'), text)
    return path.join(scratch, name)
  }
  const failing = compiler('bad-swiftc', '#!/bin/bash\necho "error: bad source" >&2\nexit 1\n')
  const slow = compiler('slow-swiftc', '#!/bin/bash\nsleep 40\n')
  const good = compiler('good-swiftc', `#!/bin/bash\nexec "${path.join(user.walkBin, 'swiftc')}" "$@"\n`)
  const update = (folder: string, seconds: string): Promise<Outcome> =>
    user.pluginUpdate({ PATH: user.path(folder), DW_PLUGIN_WAIT: seconds })
  github.mergeFile('hud/Newest.swift', '// The newest HUD')
  await github.pluginVersion(['--push'])
  const failed = await update(failing, '60')
  const late = await update(slow, '12')
  const built = await update(good, '60')
  user.forgetCalls()
  const began = `${await user.begin(newest(), 'newest', 'newest-one')}:${user.owner()}`
  const { went } = await user.goOn(newest(), 'newest', 'newest-one')
  cases.say(
    failed.code === 0 &&
      failed.stdout.includes(newest()) &&
      /^error: bad source/m.test(failed.stderr) &&
      failed.stderr.includes('its HUD could not be built (the reason is above)') &&
      late.code === 0 &&
      late.stderr.includes('the build did not end within the 12 s of this run') &&
      built.code === 0 &&
      /^Its HUD is built\./m.test(built.out) &&
      existsSync(path.join(newest(), 'hud/Newest.swift')) &&
      `${began} ${went}` === '0:newest 0 0 0 newest' &&
      user.builds() === 0,
    "plugin-update builds the new version's HUD, so its first walkthrough waits for no build, and says a build that failed or ran out of time",
    () =>
      `the HUD of a new version: a failing build (exit ${failed.code}) '${failed.stderr}'; a slow one (exit ${late.code}) '${late.stderr}'; a good one (exit ${built.code}) '${built.out}'; its first walkthrough '${began} ${went}', calls '${user.callsSoFar().slice(0, 120)}'`,
  )
}

// Value: protects=issue 223: a merge that lands between plugin-update's refresh and its look at GitHub is brought too;
//   fails_when=the clone Claude Code made is not compared with the commit GitHub names, so the copy of the merge before it
//   passes for what main holds; why_new=in the cases above no merge lands during a look;
//   seam=the git that plugin-update finds merges a file, and raises the version, right before it asks GitHub;
//   no_claim=how soon GitHub names a merge
async function mergeWhileItLooks({ cases, user, github, newest, holdsMain }: Stage): Promise<void> {
  const { bin, happened } = github.gitDoingFirst(
    'late-merge',
    `-C\\ ${user.home}/*\\ ls-remote\\ *`,
    'merge_file late.ts late; ( cd "$work" && scripts/plugin-version --push )',
  )
  const { code, out } = await user.pluginUpdate({ PATH: user.path(bin), DW_PLUGIN_WAIT: '60' })
  cases.say(
    happened() &&
      code === 0 &&
      out.includes(newest()) &&
      existsSync(path.join(newest(), 'late.ts')) &&
      holdsMain(newest()),
    'plugin-update brings a merge that lands while it looks',
    () =>
      `plugin-update with a merge after its refresh (exit ${code}), main at ${github.mainVersion}: ${out}`,
  )
}

// Value: protects=issue 223: a refresh by another session (auto-update) during plugin-update's comparison brings a newer
//   clone, and the run goes on with it; fails_when=the copy it has just installed is compared with the newer commit, so the
//   run says that somebody changed the copy by hand, or it names a commit the copy does not hold;
//   why_new=in the case above the merge lands on GitHub and Claude Code's clone stays; seam=the git that plugin-update
//   finds merges a file, raises the version and refreshes the marketplace, right before the comparison;
//   no_claim=the moment in which Claude Code puts the new clone in the old one's place
async function refreshOfAnotherSession({ cases, user, github, newest, holdsMain }: Stage): Promise<void> {
  const { bin, happened } = github.gitDoingFirst(
    'another-refresh',
    '*\\ --work-tree=*',
    'merge_file refreshed.ts refreshed; ( cd "$work" && scripts/plugin-version --push ); claude plugin marketplace update desktop-walkthrough',
  )
  const { code, out } = await user.pluginUpdate({ PATH: user.path(bin), DW_PLUGIN_WAIT: '60' })
  cases.say(
    happened() &&
      code === 0 &&
      out.includes(newest()) &&
      existsSync(path.join(newest(), 'refreshed.ts')) &&
      holdsMain(newest()),
    'plugin-update goes on with the clone that another session refreshed meanwhile',
    () =>
      `plugin-update beside another session's refresh (exit ${code}), main at ${github.mainVersion}: ${out}`,
  )
}

// Value: protects=issue 223: an installed copy that was changed by hand is said at once, with its files, and the Fix it
//   names brings main's content back; fails_when=it waits for a version that is there already, names the workflow as the
//   cause, leaves a file out, or its Fix changes nothing or turns auto-update off;
//   why_new=in the other cases a copy that differs is an older one; seam=a line put into a rule file of the copy, as six
//   of six answers did under the old manual, a file taken away and one added; no_claim=a session that runs that copy
//   meanwhile
async function copyChangedByHand({ cases, user, newest, holdsMain }: Stage): Promise<void> {
  appendFileSync(path.join(newest(), 'references/this-mac.md'), '- a fact\n')
  rmSync(path.join(newest(), 'LICENSE'))
  writeFileSync(path.join(newest(), 'references/by-hand.md'), '# By hand\n')
  const { code, out } = await user.pluginUpdate({ DW_PLUGIN_WAIT: '10' })
  const fix = /^Fix: .*: (claude plugin .*)$/m.exec(out)?.[1] ?? ''
  const applied = await user.run('/bin/bash', ['-c', fix])
  const fixed = await user.pluginUpdate({ DW_PLUGIN_WAIT: '10' })
  cases.say(
    code === 1 &&
      !out.includes('waiting') &&
      out.includes('references/this-mac.md') &&
      out.includes('LICENSE') &&
      out.includes('references/by-hand.md') &&
      fix !== '' &&
      fixed.code === 0 &&
      holdsMain(newest()) &&
      enabledRow(await user.rows()) === `true ${newest()}` &&
      user.autoUpdate() === true,
    "plugin-update names the files of a copy that was changed by hand, and its Fix brings main's back",
    () =>
      `plugin-update on a changed copy (exit ${code}): ${out}; its Fix '${fix}': ${lastLines(applied.out, 1)}; after it (exit ${fixed.code}): ${fixed.out}`,
  )
}

// Value: protects=issue 223: a merge that only takes a file away is a change too: the copy that still has the file does not
//   pass for main, and the raised version brings a folder without it;
//   fails_when=plugin-update compares only the files that main has, and ends with 0 before the version is raised;
//   why_new=in the cases above each merge adds or changes a file; seam=a merge on the bare repository, and a wait of 5 s in
//   place of 5 minutes; no_claim=a file that somebody put into the copy by hand
async function mergeThatTakesAFileAway({ cases, user, github, newest, holdsMain }: Stage): Promise<void> {
  github.mergeRemoval('remove-late', 'late.ts')
  const early = await user.pluginUpdate({ DW_PLUGIN_WAIT: '5' })
  await github.pluginVersion(['--push'])
  const { code, out } = await user.pluginUpdate({ DW_PLUGIN_WAIT: '60' })
  cases.say(
    early.code === 1 &&
      /Fix: .*scripts\/plugin-version --push/.test(early.out) &&
      code === 0 &&
      !existsSync(path.join(newest(), 'late.ts')) &&
      holdsMain(newest()),
    'plugin-update sees a merge that only takes a file away',
    () =>
      `plugin-update after a merge that removes late.ts (exit ${early.code}): ${early.out}; after the raise (exit ${code}): ${out}`,
  )
}

// Value: protects=issue 223: plugin-update ends within DW_PLUGIN_WAIT whichever of its steps gets no answer, and says
//   which; a value that is no number of seconds is refused, for it would never end the wait;
//   fails_when=a step runs without a limit, or 5m is taken for a number;
//   why_new=every step answers in the cases above; seam=a git and a claude that wait 40 s at one step each, and a limit of
//   5 s; no_claim=how long a real step takes
async function noAnswer({ cases, scratch, user }: Stage): Promise<void> {
  const bin = stalledPrograms(path.join(scratch, 'stalled-update'))
  const endless: string[] = []
  // Claude Code's refresh runs a git ls-remote of its own: plugin-update's is the one with the clone's folder before it
  for (const step of [
    'plugin list',
    'marketplace update',
    'desktop-walkthrough ls-remote',
    'plugin update',
  ]) {
    const began = Date.now()
    const { code, out } = await user.pluginUpdate({
      PATH: user.path(bin),
      STALLED: step,
      DW_PLUGIN_WAIT: '5',
    })
    const seconds = (Date.now() - began) / 1000
    if (code !== 1 || seconds >= 20 || !new RegExp(`5 s of this run: .*${step}`).test(out)) {
      endless.push(`${step} (exit ${code}, ${seconds} s): ${out}`)
    }
  }
  const refused = await user.pluginUpdate({ DW_PLUGIN_WAIT: '5m' })
  cases.say(
    endless.length === 0 && refused.code === 2 && /DW_PLUGIN_WAIT.*5m/.test(refused.out),
    'plugin-update ends within its limit whichever step gets no answer, and refuses a limit that is no number',
    () =>
      `plugin-update without an end: ${endless.join(' / ')}; with DW_PLUGIN_WAIT=5m (exit ${refused.code}): ${refused.out}`,
  )
}

// Value: protects=issue 223: with the marketplace pinned to another branch (README.md's Install pins none), plugin-update
//   names the branch it compared with, and a way to raise that branch's version; fails_when=it says main for it;
//   why_new=every case above follows main; seam=a branch of the bare repository, first as main is, then with a merge more;
//   no_claim=a pin to a tag
async function pinnedBranch({ cases, user, github }: Stage): Promise<void> {
  const { other } = github
  git(github.github, 'branch', 'pinned-branch', 'main')
  // Claude Code keeps the marketplace it has when the same name is added again: it is removed first
  const pin = await user.run('/bin/bash', [
    '-c',
    `claude plugin marketplace remove desktop-walkthrough && claude plugin marketplace add "$1" && claude plugin install ${PLUGIN}`,
    '_',
    `${REPOSITORY}#pinned-branch`,
  ])
  const pinned = await user.pluginUpdate({ DW_PLUGIN_WAIT: '20' })
  git(other, 'fetch', '-q', 'origin')
  git(other, 'checkout', '-q', '-B', 'pinned-branch', 'origin/pinned-branch')
  writeFileSync(path.join(other, 'pinned.ts'), 'pinned\n')
  git(other, 'add', 'pinned.ts')
  git(other, 'commit', '-qm', 'Add pinned')
  git(other, 'push', '-q', 'origin', 'pinned-branch')
  git(other, 'checkout', '-q', 'main')
  // Long enough for Claude Code's own refresh on a busy Mac. It waits the whole time for a version that never comes
  const { code, out } = await user.pluginUpdate({ DW_PLUGIN_WAIT: '15' })
  cases.say(
    pinned.code === 0 &&
      /^\(pinned-branch at /m.test(pinned.out) &&
      code === 1 &&
      out.includes('pinned-branch holds a change') &&
      /Fix: .*scripts\/plugin-version --push pinned-branch/.test(out) &&
      !out.includes('main holds'),
    'plugin-update names the branch the marketplace is pinned to',
    () =>
      `plugin-update on a pinned branch (${lastLines(pin.out, 1)}; exit ${pinned.code}): ${pinned.out}; with a change on it (exit ${code}): ${out}`,
  )
}

// Value: protects=issue 223: plugin-update never passes an old copy off as new: it fails while GitHub cannot be reached,
//   and while Claude Code reads the plugin from a folder; one command registers the checkout again, which is the way back;
//   fails_when=either ends with 0 or does not say what to do; seam=the bare repository moved away;
//   no_claim=GitHub's own errors
async function withoutGitHub({ cases, user, github }: Stage): Promise<void> {
  const away = `${github.github}.away`
  renameSync(github.github, away)
  const unreachable = await user.pluginUpdate({ DW_PLUGIN_WAIT: '10' })
  renameSync(away, github.github)
  await user.run('claude', ['plugin', 'marketplace', 'add', user.checkout])
  const back = (await user.rows()).map((row) => row['readFromFolder']).join('\n')
  const fromFolder = await user.pluginUpdate({ DW_PLUGIN_WAIT: '10' })
  cases.say(
    unreachable.code === 1 &&
      fromFolder.code === 1 &&
      back === user.checkout &&
      unreachable.out.includes('could not be refreshed') &&
      /Fix: .*marketplace remove desktop-walkthrough/.test(fromFolder.out),
    'plugin-update fails without GitHub, and while Claude Code reads the plugin from a folder',
    () =>
      `plugin-update without GitHub (exit ${unreachable.code}): ${unreachable.out}; from the folder '${back}' (exit ${fromFolder.code}): ${fromFolder.out}`,
  )
}
