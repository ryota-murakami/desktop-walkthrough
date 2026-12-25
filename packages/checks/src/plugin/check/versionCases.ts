import { readFileSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'

import { onPath } from '../../gui/check.ts'
import { readText } from '../../../../dw/src/os/files.ts'
import { ROOT } from '../../lib/root.ts'
import { call, type Cases, type Outcome } from './cases.ts'
import { git, MANIFEST, quoted, stalledPrograms, StandInGitHub, writeProgram } from './github.ts'

/** The first folder of PATH for one run. */
const first = (folder: string): Record<string, string> => ({ PATH: `${folder}:${process.env['PATH']}` })

/** The cases of the version on main: scripts/plugin-version against a bare repository that stands in for GitHub. */
export async function versionCases(cases: Cases, scratch: string): Promise<void> {
  const github = (name: string): StandInGitHub => StandInGitHub.small(scratch, name)
  await oneMerge(cases, github('one-merge'))
  await twoMerges(cases, github('two-merges'))
  await mergeDuringThePush(cases, github('race'))
  await anotherFetch(cases, github)
  await mergeTakenBack(cases, github('taken-back'))
  await refusedPush(cases, github('refused'))
  await versionByHand(cases, github('by-hand'))
  await manifestsWrittenOtherwise(cases, github)
  await mergeOfGitPull(cases, github)
  await rewrittenMain(cases, github('rewritten'))
  await shallowClone(cases, github('shallow'))
  await noAnswer(cases, github('stalled'), scratch)
}

// Value: protects=issue 223: a merge into main gets a version main never had, so Claude Code replaces its copy (27 pull
//   requests were merged at 0.21.1); without --push the script says that a version is due and changes nothing;
//   fails_when=main keeps the version after a merge, the commit changes another line or file, does not stand on the
//   merge, or the clone it ran in is left on another commit, on another branch, with changes or with another FETCH_HEAD
//   (a git pull of another session reads it); the script says a version is due when it is not, or raises it a second time;
//   seam=a bare repository as GitHub; no_claim=that GitHub runs the workflow, and that its token may push (a run on
//   GitHub showed both, issue 223)
async function oneMerge(cases: Cases, github: StandInGitHub): Promise<void> {
  github.mergeFile('hook.ts', 'a hook')
  const merge = github.commit()
  const state = (): string =>
    [
      git(github.work, 'status', '--porcelain'),
      git(github.work, 'symbolic-ref', '--short', 'HEAD'),
      git(github.work, 'rev-parse', 'HEAD'),
      readText(path.join(github.work, '.git/FETCH_HEAD')) ?? '',
    ].join('|')
  const before = state()
  const due = await github.pluginVersion()
  const dueVersion = github.mainVersion
  const raised = await github.pluginVersion(['--push'])
  const changed = (git(github.github, 'diff', '--unified=0', merge, 'main') ?? '')
    .split('\n')
    .filter((line) => /^[-+]/.test(line))
    .join('|')
  cases.say(
    `${due.code}:${dueVersion}` === '1:0.21.1' &&
      `${raised.code}:${github.mainVersion}` === '0:0.21.2' &&
      github.commit('main^') === merge &&
      state() === before &&
      changed === `--- a/${MANIFEST}|+++ b/${MANIFEST}|-  "version": "0.21.1",|+  "version": "0.21.2",`,
    'a merge into main gets the next version in a commit of its own, and the clone it is raised from stays as it is',
    () =>
      `a merge at 0.21.1: due ${due.code}:${dueVersion}, raised ${raised.code}:${github.mainVersion}, parent ${github.commit('main^')} of ${merge}, clone '${state()}', changed '${changed}': ${raised.out}`,
  )
  const tip = github.commit()
  const again = await github.pluginVersion(['--push'])
  const looked = await github.pluginVersion()
  cases.say(
    `${again.code}:${github.mainVersion}` === '0:0.21.2' && looked.code === 0 && github.commit() === tip,
    'a second run for the same merge raises nothing',
    () =>
      `a second run (exit ${looked.code}): ${again.code}:${github.mainVersion}, main ${github.commit()} of ${tip}: ${looked.out}`,
  )
}

// Value: protects=issue 223: two merges that land before the version is raised arrive together, under one version;
//   fails_when=the second merge stays at a version main had before, or a file of either is missing from the version;
//   seam=a bare repository as GitHub; no_claim=how GitHub queues the two runs of the workflow
async function twoMerges(cases: Cases, github: StandInGitHub): Promise<void> {
  github.mergeFile('first.ts', 'first')
  github.mergeFile('second.ts', 'second')
  const { code, out } = await github.pluginVersion(['--push'])
  const found = `${code}:${github.mainVersion}:${github.mainFile('first.ts')}:${github.mainFile('second.ts')}`
  cases.say(
    found === '0:0.21.2:first:second',
    'two merges before one run arrive together under one version',
    () => `two merges before one run (exit:version:first:second): ${found}: ${out}`,
  )
}

// Value: protects=issue 223: a merge that lands while the version is pushed keeps its commit and gets a version too;
//   fails_when=the lost push ends the run, the merge is pushed over (a forced push), or main rests on the merge without
//   a version; why_new=the cases above have no other writer; seam=the clone's git merges a file once, right before it
//   pushes; no_claim=GitHub's own answer to a lost push, and a merge in the moment after Git compared main: GitHub
//   refuses that push by itself, a forced one too
async function mergeDuringThePush(cases: Cases, github: StandInGitHub): Promise<void> {
  github.mergeFile('early.ts', 'early')
  const { bin, happened } = github.gitDoingFirst('bin', 'push\\ *', 'merge_file late.ts late')
  const { code, out } = await github.pluginVersion(['--push'], first(bin))
  const found = `${code}:${github.mainVersion}:${github.mainFile('early.ts')}:${github.mainFile('late.ts')}`
  cases.say(
    happened() && found === '0:0.21.2:early:late',
    'a merge that lands during the push stays on main and is under the raised version',
    () => `a merge during the push (exit:version:early:late): ${found}: ${out}`,
  )
}

// Value: protects=issue 223: what plugin-version looks at and pushes is main's own commit, also while another session or an
//   editor runs git fetch in the same checkout: a branch that is not merged never lands on main, and its version never
//   passes for main's; fails_when=the commit is read from what every fetch writes (FETCH_HEAD): the branch is pushed to
//   main, or the 0.30.0 it sets ends the run with 0 and the merge stays at 0.21.1;
//   why_new=nobody else fetches in the clone of the cases above; seam=a git that fetches the branch before each call of the
//   script; no_claim=a fetch that writes in the middle of one call
async function anotherFetch(cases: Cases, make: (name: string) => StandInGitHub): Promise<void> {
  const found: string[] = []
  let said = ''
  for (const version of ['0.21.1', '0.30.0']) {
    const github = make(`another-fetch-${version}`)
    const { other, work } = github
    github.mergeFile('hook.ts', 'a hook')
    git(other, 'checkout', '-q', '-b', 'unmerged')
    writeFileSync(path.join(other, 'unmerged.ts'), 'unmerged\n')
    github.changeManifest({ version })
    git(other, 'add', '-A')
    git(other, 'commit', '-qm', `Not merged yet, at ${version}`)
    git(other, 'push', '-q', 'origin', 'unmerged')
    const real = quoted(onPath('git')!)
    const bin = path.join(github.folder, 'bin')
    writeProgram(
      path.join(bin, 'git'),
      `#!/bin/bash\n${real} -C ${quoted(work)} fetch -q origin unmerged\nexec ${real} "$@"\n`,
    )
    const { code, out } = await github.pluginVersion(['--push'], first(bin))
    said = out
    found.push(
      `${code}:${github.mainVersion}:${github.mainFile('hook.ts')}:${github.mainFile('unmerged.ts')}`,
    )
  }
  cases.say(
    found.join(' ') === '0:0.21.2:a hook: 0:0.21.2:a hook:',
    'a branch that another session fetches meanwhile is not taken for main',
    () =>
      `beside a git fetch of a branch at 0.21.1, then at 0.30.0 (exit:version:merged:unmerged): ${found.join(' ')}: ${said}`,
  )
}

// Value: protects=issue 223: the raised version lands only on the commit it was made for: a merge that is taken back from
//   main during the push does not come back with it;
//   fails_when=the push does not say where it expects main, so it goes through as a fast-forward of an earlier commit;
//   why_new=in the cases above main only goes forward, and GitHub refuses such a push without being told;
//   seam=a bare repository whose main goes back once, right before the push; no_claim=who takes a merge back that way
async function mergeTakenBack(cases: Cases, github: StandInGitHub): Promise<void> {
  github.mergeFile('first.ts', 'first')
  const merged = github.commit()
  github.mergeFile('second.ts', 'second')
  const back = `git -C ${quoted(github.github)} update-ref refs/heads/main ${merged}`
  const { bin, happened } = github.gitDoingFirst('bin', 'push\\ *', back)
  const { code, out } = await github.pluginVersion(['--push'], first(bin))
  const found = `${code}:${github.mainVersion}:${github.mainFile('first.ts')}:${github.mainFile('second.ts')}`
  cases.say(
    happened() && found === '0:0.21.2:first:',
    'a merge that is taken back during the push does not come back with the raised version',
    () => `a merge taken back during the push (exit:version:first:second): ${found}: ${out}`,
  )
}

// Value: protects=issue 223: a push that GitHub refuses for good ends the run with GitHub's reason, so the failed run of
//   the workflow says why; fails_when=the script ends with 0, tries on without an end, or hides the reason;
//   seam=a bare repository that refuses every push; no_claim=the words GitHub refuses with
async function refusedPush(cases: Cases, github: StandInGitHub): Promise<void> {
  github.mergeFile('hook.ts', 'a hook')
  writeProgram(
    path.join(github.github, 'hooks/pre-receive'),
    '#!/bin/bash\necho "no push is allowed here" >&2\nexit 1\n',
  )
  const { code, out } = await github.pluginVersion(['--push'])
  cases.say(
    code === 1 && github.mainVersion === '0.21.1' && out.includes('no push is allowed here'),
    'a push that is refused ends the run with the reason',
    () => `a refused push (exit ${code}), main at ${github.mainVersion}: ${out}`,
  )
}

// Value: protects=issue 223: a pull request can choose the version (0.22.0), and it stays; the merge after it counts on
//   from there; a revert that lowers the version leads to a version main never had, also when one more merge lands before
//   the run, so no copy in Claude Code's cache is taken for it; fails_when=the chosen version is raised at once, the
//   count goes on from the old one, or a lowered version is taken as new or raised from what main had last (0.21.1)
//   instead of the highest it ever had, to one it had before (0.21.2);
//   seam=a bare repository as GitHub; no_claim=what Claude Code does with a folder of that version
async function versionByHand(cases: Cases, github: StandInGitHub): Promise<void> {
  let last: Outcome | undefined
  const push = async (): Promise<string> => {
    last = await github.pluginVersion(['--push'])
    return `${last.code}:${github.mainVersion}`
  }
  github.mergeFile('hook.ts', 'a hook')
  await push()
  github.mergeVersion('0.22.0')
  const chosen = await push()
  github.mergeFile('next.ts', 'next')
  const after = await push()
  github.mergeVersion('0.21.1')
  github.mergeFile('last.ts', 'last')
  const lowered = await push()
  cases.say(
    chosen === '0:0.22.0' && after === '0:0.22.1' && lowered === '0:0.22.2',
    'a version chosen in a pull request stays, and a lowered one leads to a version main never had',
    () => `a version by hand: ${chosen}, after it ${after}, after a lowered one ${lowered}: ${last?.out}`,
  )
}

// Value: protects=issue 223: the version is the manifest's own field "version", in the manifests before a merge as in the
//   merge itself: a manifest written on one line, and one that holds a version of something else (a dependency's), count
//   as what they are; fails_when=the earlier manifests are read by their lines: 0.30.0 on one line is not found and the
//   next merge passes for a new version, or the dependency's 2.1.0 counts and main jumps to 2.1.1;
//   why_new=the manifests above have the field on a line of its own and no other field of that name;
//   seam=a bare repository as GitHub; no_claim=what Claude Code makes of such a manifest
async function manifestsWrittenOtherwise(cases: Cases, make: (name: string) => StandInGitHub): Promise<void> {
  const oneLine = make('one-line')
  oneLine.mergeManifest('one-line', { version: '0.30.0' }, 'on one line')
  oneLine.mergeFile('next.ts', 'next')
  const ofOneLine = await oneLine.pluginVersion(['--push'])
  const dependency = make('dependency')
  dependency.mergeManifest('dependency', {
    version: '0.30.0',
    dependencies: [{ name: 'other', version: '2.1.0' }],
  })
  dependency.mergeFile('next.ts', 'next')
  const ofDependency = await dependency.pluginVersion(['--push'])
  cases.say(
    `${ofOneLine.code}:${oneLine.mainVersion}` === '0:0.30.1' &&
      `${ofDependency.code}:${dependency.mainVersion}` === '0:0.30.1',
    "the version before a merge is the manifest's own, on one line and beside a dependency's too",
    () =>
      `after 0.30.0 on one line: ${ofOneLine.code}:${oneLine.mainVersion}; after 0.30.0 beside a dependency's 2.1.0: ${ofDependency.code}:${dependency.mainVersion}: ${ofDependency.out}`,
  )
}

/** The command of the workflow plugin-version, run in a clone with what GitHub gives it. */
function onPush(github: StandInGitHub, before: string): Promise<Outcome> {
  const workflow = readFileSync(path.join(ROOT, '.github/workflows/plugin-version.yml'), 'utf8')
  const command = /^ *run: (scripts\/plugin-version .*)$/m.exec(workflow)?.[1] ?? 'exit 1'
  return call('/bin/bash', ['-c', command], {
    cwd: github.work,
    env: { ...process.env, BEFORE: before, GITHUB_REF_NAME: 'main' },
    seconds: 60,
  })
}

// Value: protects=issue 223: a merge that git pull makes in a clone that was behind, pushed to main, gets a version too: main
//   as it was is that merge's second parent, with a version that was raised, or that somebody chose; and a chosen version
//   stays, whoever committed it under whatever title;
//   fails_when=only the way to the first parent is looked at, so the version main had passes for a new one and the clone's
//   own commit never arrives; the versions of a pull request's branch count as main's; or the workflow no longer tells the
//   script where main was;
//   why_new=each merge above has main as its first parent, as a pull request's has; seam=a bare repository as GitHub, and
//   the workflow's own line, run with what GitHub gives it; no_claim=a rebase, which has no merge, and a run by hand, which
//   does not know where main was
async function mergeOfGitPull(cases: Cases, make: (name: string) => StandInGitHub): Promise<void> {
  const wrong: string[] = []
  for (const [kind, expected] of [
    ['raised', '0.21.3'],
    ['chosen', '0.22.1'],
  ] as const) {
    const github = make(`pulled-${kind}`)
    const { other } = github
    const behind = github.commit()
    if (kind === 'raised') {
      github.mergeFile('hook.ts', 'a hook')
      await github.pluginVersion(['--push'])
    } else {
      git(other, 'checkout', '-q', '-b', 'choose')
      github.changeManifest({ version: '0.22.0' })
      const committer = ['-c', 'user.name=GitHub', '-c', 'user.email=noreply@github.com']
      git(other, ...committer, 'commit', '-qam', 'Raise the version to 0.22.0')
      git(other, 'checkout', '-q', 'main')
      git(other, 'merge', '-q', '--no-ff', '-m', 'Merge pull request: choose', 'choose')
      git(other, 'push', '-q', 'origin', 'main')
      const { out } = await onPush(github, behind)
      if (github.mainVersion !== '0.22.0') {
        wrong.push(`0.22.0 did not stay, main at ${github.mainVersion}: ${out}`)
      }
    }
    const was = github.commit()
    git(other, 'fetch', '-q', 'origin')
    git(other, 'checkout', '-q', '-B', 'main', behind)
    writeFileSync(path.join(other, 'mine.ts'), 'mine\n')
    git(other, 'add', 'mine.ts')
    git(other, 'commit', '-qm', 'Add mine.ts')
    git(other, 'pull', '-q', '--no-rebase', '--no-edit', 'origin', 'main')
    git(other, 'push', '-q', 'origin', 'main')
    const { code, out } = await onPush(github, was)
    if (code !== 0 || github.mainVersion !== expected || github.mainFile('mine.ts') !== 'mine') {
      wrong.push(`after main was ${kind} (exit ${code}), main at ${github.mainVersion}: ${out}`)
    }
  }
  cases.say(
    wrong.length === 0,
    'a merge made in a clone that was behind main gets a version too, and a chosen version stays whoever committed it',
    () => `a git pull's merge on main / ${wrong.join(' / ')}`,
  )
}

// Value: protects=pull request 312's review: after somebody has rewritten main, a version it had before is not given a
//   second time: the workflow's clone fetches the commit that main was at; when GitHub has that commit no more, the run ends
//   and raises nothing; the push that makes a branch, which GitHub names with zeros, has nothing before it;
//   fails_when=a history that git cannot read counts as one without a version: 0.21.2 is raised again, and Claude Code keeps
//   the copy of the first 0.21.2; why_new=in the case above main as it was is a parent of the merge, so every clone has it;
//   seam=a bare repository whose main goes back, and a clone over file://, which copies no commit that nothing names;
//   no_claim=how long GitHub keeps such a commit
async function rewrittenMain(cases: Cases, github: StandInGitHub): Promise<void> {
  github.mergeFile('first.ts', 'first')
  const start = github.commit()
  await github.pluginVersion(['--push'])
  github.mergeFile('second.ts', 'second')
  await github.pluginVersion(['--push'])
  const was = github.commit()
  const found = [github.mainVersion]
  let said = ''
  for (const before of ['f'.repeat(40), was]) {
    git(github.github, 'update-ref', 'refs/heads/main', start)
    github.mergeFile(`after-${before.slice(0, 4)}.ts`, 'after')
    rmSync(github.work, { recursive: true })
    git(github.folder, 'clone', '-q', `file://${github.github}`, github.work)
    const { code, out } = await onPush(github, before)
    found.push(`${code}:${github.mainVersion}${out.includes('Fix: git fetch --unshallow') ? ':unread' : ''}`)
    said += out
  }
  const fresh = await onPush(github, '0'.repeat(40))
  found.push(`${fresh.code}:${github.mainVersion}`)
  cases.say(
    found.join(' ') === '0.21.3 1:0.21.1:unread 0:0.21.4 0:0.21.4',
    'a version that main had before it was rewritten is not given again, and a commit that GitHub has no more ends the run',
    () =>
      `a rewritten main (the versions before; a commit that is gone; main as it was; none): ${found.join(' ')}: ${said}`,
  )
}

// Value: protects=issue 223: a clone without main's whole history (a workflow that fetches one commit, or a few) never
//   passes a merge off as a new version, and never raises main to a version it had before;
//   fails_when=the script ends with 0 there, or raises above the versions it can see (0.21.2, while the history it lacks
//   holds 0.22.0 and a pull request that lowered it); seam=clones of depth 1 and 2; no_claim=none beyond protects
async function shallowClone(cases: Cases, github: StandInGitHub): Promise<void> {
  github.mergeVersion('0.22.0')
  github.mergeVersion('0.21.1')
  github.mergeFile('hook.ts', 'a hook')
  const wrong: string[] = []
  for (const depth of ['1', '2']) {
    rmSync(github.work, { recursive: true })
    git(github.folder, 'clone', '-q', '--depth', depth, `file://${github.github}`, github.work)
    const { code, out } = await github.pluginVersion(['--push'])
    if (code !== 1 || github.mainVersion !== '0.21.1' || !out.includes('Fix: git fetch --unshallow')) {
      wrong.push(`depth ${depth} (exit ${code}), main at ${github.mainVersion}: ${out}`)
    }
  }
  cases.say(
    wrong.length === 0,
    "a clone without main's whole history raises nothing and says how to get it",
    () => `a shallow clone / ${wrong.join(' / ')}`,
  )
}

// Value: protects=issue 223: plugin-version, run by hand after a failed run of the workflow, ends within DW_PLUGIN_WAIT
//   when GitHub does not answer the look at main, the fetch or the push, and says which; a value that is no number of seconds is
//   refused; fails_when=a step with GitHub has no limit, or 5m is taken for a number;
//   why_new=GitHub answers in the cases above; seam=a git that waits 40 s at one step, and a limit of 5 s;
//   no_claim=how long GitHub takes, and the limit of the workflow's job
async function noAnswer(cases: Cases, github: StandInGitHub, scratch: string): Promise<void> {
  github.mergeFile('hook.ts', 'a hook')
  const bin = stalledPrograms(path.join(scratch, 'stalled-version'))
  const endless: string[] = []
  for (const step of ['ls-remote', 'fetch', 'push']) {
    const began = Date.now()
    const env = { ...first(bin), STALLED: `${step} -`, DW_PLUGIN_WAIT: '5' }
    const { code, out } = await github.pluginVersion(['--push'], env)
    const seconds = (Date.now() - began) / 1000
    if (code !== 1 || seconds >= 20 || !out.includes(`5 s of this run: git ${step}`)) {
      endless.push(`${step} (exit ${code}, ${seconds} s): ${out}`)
    }
  }
  const refused = await github.pluginVersion([], { DW_PLUGIN_WAIT: '5m' })
  cases.say(
    endless.length === 0 &&
      refused.code === 2 &&
      /DW_PLUGIN_WAIT.*5m/.test(refused.out) &&
      github.mainVersion === '0.21.1',
    'plugin-version ends within its limit when GitHub does not answer, and refuses a limit that is no number',
    () =>
      `plugin-version without an answer: ${endless.join(' / ')}; with DW_PLUGIN_WAIT=5m (exit ${refused.code}), main at ${github.mainVersion}: ${refused.out}`,
  )
}
