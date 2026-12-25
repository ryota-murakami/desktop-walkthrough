import { mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync } from 'node:fs'
import path from 'node:path'

import { beforeEach, expect, test } from 'vitest'

import {
  commit,
  copy,
  FAR_COMMIT,
  git,
  LIB_COMMIT,
  linkPage,
  makeCodeScratch,
  modeOf,
  useCodeWorld,
  type CodeScratch,
} from './testing.ts'

const world = useCodeWorld()

/** acme/app and the clone of acme/shop beside it, for a test that changes them. */
interface Workspace {
  scratch: CodeScratch
  app: string
  shop: string
  /** The path of a worktree, in a folder that is beside neither */
  elsewhere: (name: string) => string
}

let workspace: Workspace

beforeEach(() => {
  const scratch = makeCodeScratch()
  workspace = {
    scratch,
    app: copy(world.app, path.join(scratch.folder, 'work/app')),
    shop: copy(world.shop, path.join(scratch.folder, 'work/shop')),
    elsewhere: (name) => path.join(scratch.folder, 'elsewhere', name),
  }
})

/** A link to src/a.ts of acme/shop at a commit. */
const linkAt = (ref: string): string => linkPage(`https://github.com/acme/shop/blob/${ref}/src/a.ts#L1`)

/** The rows of worktrees.tsv for a commit: the name of the folder and what it has checked out. */
function rowsFor(scratch: CodeScratch, at: string): string[] {
  const rows = (scratch.read('explain/code/worktrees.tsv') ?? '').trimEnd().split('\n')
  return rows
    .map((row) => row.split('\t'))
    .filter(([key]) => key === `acme/shop@${at}`)
    .map(([, folder, head]) => `${path.basename(folder!)} ${head}`)
}

/** Reads the code of a text from an empty cache. */
async function readAnew(scratch: CodeScratch, cwd: string, text: string): Promise<string> {
  rmSync(scratch.at('explain/code'), { recursive: true, force: true })
  return await scratch.code(cwd, text)
}

/**
 * The clone with five worktrees: `task` a commit ahead, `same` at the clone's commit, `gone` whose folder was removed, and
 * two a commit ahead whose folder names hold a tab and a line break. The text links a file that only `task` has, one that
 * both commits have, and one at the clone's commit.
 */
function fiveWorktrees({ shop, elsewhere }: Workspace): {
  second: string
  notRows: string[]
  text: string
  /** The rows of worktrees.tsv for the clone and its worktrees */
  rows: string[]
} {
  const ahead = (name: string, branch: string): string => {
    git(shop, 'worktree', 'add', '-q', elsewhere(name), '-b', branch)
    return commit(elsewhere(name), { [`src/${branch}.ts`]: `${branch}\n` })
  }
  const second = ahead('task', 'task')
  git(shop, 'worktree', 'add', '-q', '--detach', elsewhere('same'), world.commit)
  const notRows = [ahead('gone', 'gone'), ahead('with\ttab', 'tabbed'), ahead('with\nbreak', 'broken')]
  rmSync(elsewhere('gone'), { recursive: true })
  return {
    second,
    notRows,
    text: linkPage(
      `https://github.com/acme/shop/blob/${second}/src/task.ts#L1`,
      `https://github.com/acme/shop/blob/${second}/src/a.ts#L1`,
      `${world.base}/src/b.ts#L1`,
    ),
    rows: [
      `acme/shop@${world.commit}\t${shop}\trefs/heads/main`,
      `acme/shop@${world.commit}\t${elsewhere('same')}\t${world.commit}`,
      `acme/shop@${second}\t${elsewhere('task')}\trefs/heads/task`,
    ],
  }
}

const OTHER_ROW = `acme/lib@${LIB_COMMIT}\t/elsewhere/lib-tree\trefs/heads/lib`

// Value: protects=a link at a commit that a worktree has checked out gets its row, so that the HUD opens the worktree's file
//   and not the clone's; a row says what its folder has checked out; the clone stands before a worktree at its commit; rows
//   of another repository stay, an old one of this repository goes; git lists once, and not under the code lock
//   fails_when=a row is missing or in another order, a removed worktree has one, git is asked for each link, or a worktree
//   goes into local.tsv; no_claim=what the HUD does with the rows (U482, U502 and W74)
test("dw explain writes a row of worktrees.tsv for each checkout of the clone, with the branch or commit it has checked out: the clone, then a worktree at the clone's commit, then one a commit ahead; none for a removed one, listed once", async () => {
  // Arrange
  const { scratch, app } = workspace
  const { second, text, rows } = fiveWorktrees(workspace)
  scratch.write(
    'explain/code/worktrees.tsv',
    `${OTHER_ROW}\nacme/shop@${FAR_COMMIT}\t/elsewhere/old-tree\trefs/heads/task\n`,
  )
  const given = path.join(world.files, 'src/dir/inner.ts')
  // Act
  await scratch.code(app, text, { locals: [{ key: `acme/shop@${world.commit}:src/b.ts`, file: given }] })
  // Assert
  expect(scratch.read('explain/code/worktrees.tsv')).toBe([OTHER_ROW, ...rows, ''].join('\n'))
  expect(scratch.gitCalls('worktree')).toEqual(['worktree list --porcelain -z'])
  expect(scratch.locks()).toEqual(['free'])
  expect(scratch.read('explain/code/local.tsv')).toBe(`acme/shop@${world.commit}:src/b.ts\t${given}\n`)
  expect(modeOf(scratch.at('explain/code/worktrees.tsv'))).toBe('600')
  expect(scratch.statuses(`acme/shop@${second}:`, 'src/task.ts')).toEqual(['src/task.ts=ok'])
})

// Value: protects=the table's form: a tab or a line break in a folder's name cannot be a field of it
//   fails_when=such a worktree has a row or adds a line
test('dw explain writes no row for a worktree whose folder name holds a tab or a line break, and adds no line to worktrees.tsv', async () => {
  // Arrange
  const { scratch, app } = workspace
  const { notRows, text } = fiveWorktrees(workspace)
  // Act
  await scratch.code(app, text)
  // Assert
  const table = scratch.read('explain/code/worktrees.tsv')!
  expect(table.trimEnd().split('\n')).toHaveLength(3)
  expect(notRows.filter((one) => table.includes(one))).toEqual([])
})

// Value: protects=a text whose files are all kept costs no git call; fails_when=the rows are looked for at every read
test('a second dw explain of the page asks git nothing and leaves worktrees.tsv as it was', async () => {
  // Arrange
  const { scratch, app } = workspace
  const { text, rows } = fiveWorktrees(workspace)
  await scratch.code(app, text)
  scratch.forgetCalls()
  // Act
  await scratch.code(app, text)
  // Assert
  expect(scratch.gitCalls()).toEqual([])
  expect(scratch.read('explain/code/worktrees.tsv')).toBe([...rows, ''].join('\n'))
})

// Value: protects=the clear takes the table with the rest; fails_when=a table outlives its cache
//   seam=the cache is made by readCode, the command is dw explain --clear-code
test('dw explain --clear-code removes worktrees.tsv with the rest of explain/code/', async () => {
  // Arrange
  const { scratch, app } = workspace
  await scratch.code(app, linkAt(world.commit))
  const before = scratch.read('explain/code/worktrees.tsv')
  // Act
  const { status, output } = await scratch.dw('explain', '--clear-code')
  // Assert
  expect(before).toContain(`acme/shop@${world.commit}`)
  expect([status, output]).toEqual([0, 'explainer: code cache removed\n'])
  expect(scratch.read('explain/code/worktrees.tsv')).toBeUndefined()
  expect(scratch.read('explain/code/index.json')).toBeUndefined()
})

// Value: protects=the first listing makes the table: every walkthrough starts with none; fails_when=rows go only into a
//   table that is there already, or others can read it
test("the first listing of a walkthrough makes worktrees.tsv with the checkouts' rows, for its owner alone", async () => {
  // Arrange
  const { scratch, app } = workspace
  const { text, rows } = fiveWorktrees(workspace)
  // Act
  await scratch.code(app, text)
  // Assert
  expect(scratch.read('explain/code/worktrees.tsv')).toBe([...rows, ''].join('\n'))
  expect(modeOf(scratch.at('explain/code/worktrees.tsv'))).toBe('600')
})

// Value: protects=a row goes once its folder is no checkout; fails_when=the row stays, or another repository's goes
test('the listing of a run drops the row of a folder that is no checkout any more and keeps the rows of another repository', async () => {
  // Arrange
  const { scratch, app, shop, elsewhere } = workspace
  const { text, rows } = fiveWorktrees(workspace)
  scratch.write('explain/code/worktrees.tsv', `${OTHER_ROW}\n${rows[2]}\n`)
  git(shop, 'worktree', 'remove', '--force', elsewhere('task'))
  // Act
  await scratch.code(app, text)
  // Assert
  expect(scratch.read('explain/code/worktrees.tsv')).toBe([OTHER_ROW, rows[0], rows[1], ''].join('\n'))
})

// Value: protects=a tag moves, so no checkout stands for it; fails_when=git lists for it, or an empty table is made
test('a link at a tag asks git for no list of worktrees and makes no worktrees.tsv', async () => {
  // Arrange
  const { scratch, app } = workspace
  // Act
  await scratch.code(app, linkAt('v1.0'))
  // Assert
  expect(scratch.statuses('acme/shop@v1.0:', 'src/a.ts')).toEqual(['src/a.ts=ok'])
  expect(scratch.gitCalls('worktree')).toEqual([])
  expect(scratch.read('explain/code/worktrees.tsv')).toBeUndefined()
})

/** The worktree co-task on the branch task, two commits past main, and co-stacked on a branch one commit past task. */
function stackedWorktrees({ shop, elsewhere }: Workspace): { first: string; second: string; top: string } {
  git(shop, 'worktree', 'add', '-q', elsewhere('co-task'), '-b', 'task')
  const first = commit(elsewhere('co-task'), { 'src/first.ts': 'first\n' })
  const second = commit(elsewhere('co-task'), { 'src/second.ts': 'second\n' })
  git(elsewhere('co-task'), 'worktree', 'add', '-q', elsewhere('co-stacked'), '-b', 'stacked')
  return { first, second, top: commit(elsewhere('co-stacked'), { 'src/top.ts': 'top\n' }) }
}

// Value: protects=issue 216: a link at an earlier commit of a worktree's branch gets that worktree's row, the branch with
//   fewer commits past it first, unless dw runs in the other; a commit of the clone's own branch opens no task's worktree; a
//   commit written in capitals has its rows under the lower case the HUD looks up
//   fails_when=rows are written for checked-out commits only, in another order, or under the link's own letters
//   no_claim=a branch checked out nowhere, a clone with a detached HEAD, and the HUD's choice (U502)
test("a link at an earlier commit gets the worktrees whose branch holds it, the nearest first or the one dw runs in; a commit of the clone's branch is the clone's alone", async () => {
  // Arrange
  const { scratch, app, shop, elsewhere } = workspace
  const { first } = stackedWorktrees(workspace)
  // Act
  await readAnew(scratch, app, linkAt(first))
  const nearest = rowsFor(scratch, first)
  const asked = scratch.gitCalls('for-each-ref').length
  await readAnew(scratch, elsewhere('co-stacked'), linkAt(first))
  const where = rowsFor(scratch, first)
  await readAnew(scratch, app, linkAt(first.toUpperCase()))
  const inCapitals = rowsFor(scratch, first)
  commit(shop, { 'src/onmain.ts': 'onmain\n' })
  await readAnew(scratch, app, linkAt(world.commit))
  const ofMain = rowsFor(scratch, world.commit)
  // Assert
  expect(nearest).toEqual(['co-task refs/heads/task', 'co-stacked refs/heads/stacked'])
  expect(asked).toBe(1)
  expect(where).toEqual(['co-stacked refs/heads/stacked', 'co-task refs/heads/task'])
  expect(inCapitals).toEqual(nearest)
  expect(ofMain).toEqual(['shop refs/heads/main'])
})

// Value: protects=issue 216, the two sequences it measured: the first Note's link keeps its worktree once the branch has
//   more commits, also after an amend; the row goes with the branch, and comes back with it though the code is kept already;
//   nothing is asked for it past the deadline, and no row is written twice
//   fails_when=each listing leaves rows for the commits checked out then, a row stays when its folder has another branch, or
//   dw lists only when it reads code; no_claim=what the HUD does between two listings (U502 and W74)
test("a commit's row stays while its folder is on the branch the row names, also after an amend, goes once the folder has another branch, and is back with the branch", async () => {
  // Arrange
  const { scratch, app, shop, elsewhere } = workspace
  const { second } = stackedWorktrees(workspace)
  const task = elsewhere('co-task')
  const onTask = ['co-task refs/heads/task']
  // Act and assert: the branch goes on, and its last commit is amended away
  await scratch.code(app, linkAt(second))
  expect(rowsFor(scratch, second)).toEqual(onTask)
  const third = commit(task, { 'src/third.ts': 'third\n' })
  scratch.forgetCalls()
  await scratch.code(app, linkAt(third))
  expect([rowsFor(scratch, second), rowsFor(scratch, third)]).toEqual([onTask, onTask])
  expect(scratch.gitCalls('for-each-ref')).toEqual([])
  git(task, 'commit', '-q', '--amend', '-m', 'third, again')
  const fourth = git(task, 'rev-parse', 'HEAD')
  await scratch.code(app, linkAt(fourth))
  expect(rowsFor(scratch, third)).toEqual(onTask)
  // Act and assert: the folder has another branch
  git(task, 'checkout', '-q', '-b', 'elsewhere', world.commit)
  await scratch.code(app, linkAt(commit(shop, { 'src/onmain.ts': 'onmain\n' })))
  expect([second, third, fourth].flatMap((one) => rowsFor(scratch, one))).toEqual([])
  const rows = scratch.read('explain/code/worktrees.tsv')!.trimEnd().split('\n')
  expect(new Set(rows).size).toBe(rows.length)
  // Act and assert: it is on its branch again. The code of the second commit is kept since the first read
  git(task, 'checkout', '-q', 'task')
  scratch.forgetCalls()
  await scratch.code(app, linkAt(second), { deadline: 1000 })
  expect([rowsFor(scratch, second), scratch.gitCalls()]).toEqual([[], []])
  await scratch.code(app, linkAt(second))
  expect(rowsFor(scratch, second)).toEqual(['co-stacked refs/heads/stacked', ...onTask])
})

// Value: protects=issue 216: a link whose code GitHub gave, as dw knew no clone then, gets its row in the run that finds the
//   clone for another link, wherever that one stands; fails_when=the kept links are looked at before the files are read
test('a link whose code came from GitHub gets its worktrees in the run that finds the clone', async () => {
  // Arrange
  const { scratch, app } = workspace
  const { second, top } = stackedWorktrees(workspace)
  scratch.onGithub('acme/shop', second, world.files)
  await scratch.code(world.empty, linkAt(second))
  const before = [scratch.index()[`acme/shop@${second}:src/a.ts`]?.source, rowsFor(scratch, second)]
  // Act
  const links = [`${second}/src/a.ts#L1`, `${top}/src/top.ts#L1`]
  await scratch.code(app, linkPage(...links.map((one) => `https://github.com/acme/shop/blob/${one}`)))
  // Assert
  expect(before).toEqual(['gh', []])
  expect(rowsFor(scratch, second)).toEqual(['co-task refs/heads/task'])
})

// Value: protects=issues 216 and 217: of worktrees at one commit each has a row, the one dw runs in first, so two sessions
//   that work from one commit open their own files; the clone comes before the others; a worktree inside the clone, where
//   Claude Code puts its own, is the one dw runs in there
//   fails_when=the second worktree has no row, or the first listed one or the clone wins for a dw that runs in another
test('worktrees at one commit each have a row, the one dw runs in first, and the clone before the others', async () => {
  // Arrange
  const { scratch, app, shop, elsewhere } = workspace
  const { top } = stackedWorktrees(workspace)
  const twin = elsewhere('co-twin')
  git(shop, 'worktree', 'add', '-q', '--detach', twin, top)
  // Act
  await readAnew(scratch, app, linkAt(top))
  const fromApp = rowsFor(scratch, top)
  await readAnew(scratch, path.join(twin, 'src'), linkAt(top))
  const fromTwin = rowsFor(scratch, top)
  git(twin, 'checkout', '-q', '--detach', world.commit)
  await readAnew(scratch, app, linkAt(world.commit))
  const ofClone = rowsFor(scratch, world.commit)
  const nested = path.join(shop, '.claude/worktrees/co-nested')
  git(shop, 'worktree', 'add', '-q', '--detach', nested, world.commit)
  await readAnew(scratch, nested, linkAt(world.commit))
  const fromNested = rowsFor(scratch, world.commit)
  // Assert
  expect(fromApp).toEqual(['co-stacked refs/heads/stacked', `co-twin ${top}`])
  expect(fromTwin).toEqual([`co-twin ${top}`, 'co-stacked refs/heads/stacked'])
  expect(ofClone).toEqual(['shop refs/heads/main', `co-twin ${world.commit}`])
  expect(fromNested).toEqual([`co-nested ${world.commit}`, 'shop refs/heads/main', `co-twin ${world.commit}`])
})

// Value: protects=issue 217: a bare repository has no files, and a branch without a commit has none to link: neither has a
//   row, and the others keep theirs; fails_when=a row names a bare folder or the commit of zeros
//   seam=core.bare set in the clone; no_claim=a repository cloned with --bare, which has no .git beside the current one
test('a bare repository and a worktree on a branch with no commit have no row', async () => {
  // Arrange
  const { scratch, app, shop, elsewhere } = workspace
  const { second, top } = stackedWorktrees(workspace)
  git(shop, 'worktree', 'add', '-q', '--orphan', '-b', 'unborn', elsewhere('co-unborn'))
  git(shop, 'config', 'core.bare', 'true')
  // Act
  await scratch.code(app, linkAt(top))
  // Assert
  expect(git(shop, 'worktree', 'list', '--porcelain')).toContain(`HEAD ${'0'.repeat(40)}`)
  expect(scratch.read('explain/code/worktrees.tsv')).toBe(
    `acme/shop@${top}\t${elsewhere('co-stacked')}\trefs/heads/stacked\n` +
      `acme/shop@${second}\t${elsewhere('co-task')}\trefs/heads/task\n`,
  )
})

// Value: protects=issue 217: when git cannot list, or takes longer than it may, the table stays and the file is kept
//   fails_when=an empty listing drops every row of the repository, or the failure ends the read
//   no_claim=a git that prints a part of a listing and then fails
test('a listing that fails or takes too long leaves worktrees.tsv as it was, and dw explain goes on', async () => {
  // Arrange
  const { scratch, app } = workspace
  const earlier = `acme/shop@${FAR_COMMIT}\t/elsewhere/earlier\trefs/heads/task\n`
  scratch.env['DW_CODE_GIT_WAIT'] = '1'
  const readWith = async (body: string): Promise<unknown[]> => {
    rmSync(scratch.at('explain/code'), { recursive: true, force: true })
    scratch.write('explain/code/worktrees.tsv', earlier)
    scratch.git(`case "$*" in *" worktree list "*) ${body} ;; esac`)
    const report = await scratch.code(app, linkAt(world.commit))
    const [status] = scratch.statuses(`acme/shop@${world.commit}:`, 'src/a.ts')
    return [report, status, scratch.read('explain/code/worktrees.tsv')]
  }
  // Act
  const failed = await readWith('exit 128')
  const tookTooLong = await readWith('sleep 20')
  // Assert
  expect(failed).toEqual(['', 'src/a.ts=ok', earlier])
  expect(tookTooLong).toEqual(['', 'src/a.ts=ok', earlier])
})

// Value: protects=issue 217, the guards of the table; fails_when=the file that a link points at takes the rows, a file comes
//   into the folder that a link points at, or the rows of a cleared cache come back
//   seam=git clears the cache while it lists, as dw explain --clear-code in another terminal does
//   no_claim=a link made between the look and the write
test('no row is written through a link, nor into a cache cleared while git listed', async () => {
  // Arrange
  const { scratch, app } = workspace
  const theirs = scratch.writeAt(path.join(scratch.folder, 'outside/table'), 'theirs\n')
  const outside = path.join(scratch.folder, 'outside/folder')
  mkdirSync(outside)
  // Act
  mkdirSync(scratch.at('explain/code'))
  symlinkSync(theirs, scratch.at('explain/code/worktrees.tsv'))
  await scratch.code(app, linkAt(world.commit))
  rmSync(scratch.at('explain/code'), { recursive: true })
  symlinkSync(outside, scratch.at('explain/code'))
  await scratch.code(app, linkAt(world.commit))
  rmSync(scratch.at('explain/code'))
  scratch.git(
    'case "$*" in *" worktree list "*) rm -rf "$DW_HOME/explain/code"; echo cleared > "$DW_HOME/explain/.dw-code-gen" ;; esac',
  )
  await scratch.code(app, linkAt(world.commit))
  // Assert
  expect(readFileSync(theirs, 'utf8')).toBe('theirs\n')
  expect(readdirSync(outside)).toEqual([])
  expect(scratch.read('explain/.dw-code-gen')).toBe('cleared\n')
  expect(scratch.read('explain/code/worktrees.tsv')).toBeUndefined()
})

// Value: protects=issue 216: a commit whose worktree cannot be opened is asked for like one that is checked out nowhere
//   fails_when=the record git still keeps of such a worktree counts as a checkout, and the link opens another version until
//   git worktree prune; no_claim=a folder on a drive that is not mounted
test('a commit whose own worktree is gone, or has a tab in its folder name, gets the worktree whose branch holds it', async () => {
  // Arrange: three worktrees, each on a branch one commit past the one before
  const { scratch, app, shop, elsewhere } = workspace
  git(shop, 'worktree', 'add', '-q', elsewhere('co-lost'), '-b', 'lost')
  const lost = commit(elsewhere('co-lost'), { 'src/lost.ts': 'lost\n' })
  git(shop, 'worktree', 'add', '-q', elsewhere('co\ttab'), '-b', 'tabbed', 'lost')
  const tabbed = commit(elsewhere('co\ttab'), { 'src/tabbed.ts': 'tabbed\n' })
  git(shop, 'worktree', 'add', '-q', elsewhere('co-kept'), '-b', 'kept', 'tabbed')
  commit(elsewhere('co-kept'), { 'src/kept.ts': 'kept\n' })
  rmSync(elsewhere('co-lost'), { recursive: true })
  // Act
  await readAnew(scratch, app, linkAt(lost))
  const ofLost = rowsFor(scratch, lost)
  // git calls a locked one never prunable (Claude Code locks the worktrees of its agents)
  git(shop, 'worktree', 'lock', elsewhere('co-lost'))
  await readAnew(scratch, app, linkAt(lost))
  const ofLocked = rowsFor(scratch, lost)
  await readAnew(scratch, app, linkAt(tabbed))
  const ofTabbed = rowsFor(scratch, tabbed)
  // Assert
  expect([ofLost, ofLocked, ofTabbed]).toEqual([
    ['co-kept refs/heads/kept'],
    ['co-kept refs/heads/kept'],
    ['co-kept refs/heads/kept'],
  ])
})
