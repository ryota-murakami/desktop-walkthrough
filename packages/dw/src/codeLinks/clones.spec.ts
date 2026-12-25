import { mkdirSync, rmSync, symlinkSync } from 'node:fs'
import path from 'node:path'

import { expect, test } from 'vitest'

import { isRemoteOf } from './clones.ts'
import type { Reading } from './reading.ts'
import {
  commit,
  copy,
  FAR_COMMIT,
  git,
  LIB_COMMIT,
  linkPage,
  makeCodeScratch,
  useCodeWorld,
} from './testing.ts'

const world = useCodeWorld()

// Value: protects=the file a link names is read from the clone beside the current repository, with no gh call and no fetch,
//   and kept byte for byte with its status, source, size and lines; the clone is the one whose origin names acme/shop
//   fails_when=the bytes go through a text conversion (CRLF, no last line break, a multibyte character), or the folder
//   remembered is the decoy that sorts first; seam=readCode in the folder of acme/app; git keeps its calls
//   no_claim=what the HUD does with the index
test("dw explain reads a link's file from the clone beside the current repository and keeps it byte for byte", async () => {
  // Arrange
  const scratch = makeCodeScratch()
  // Act
  const report = await scratch.code(world.app, linkPage(`${world.base}/src/a.ts#L3-L5`))
  // Assert
  const key = `acme/shop@${world.commit}:src/a.ts`
  expect(report).toBe('')
  expect(JSON.parse(scratch.read('explain/code/index.json')!)).toEqual({
    v: 1,
    files: { [key]: { status: 'ok', file: '0001.txt', lines: 5, bytes: 71, source: 'clone' } },
  })
  expect(scratch.kept(key)?.toString('utf8')).toBe(
    'line one\r\nline two ✓\r\n\tline three\r\nline four\r\nlast line without break',
  )
  expect(scratch.read('explain/code/clones.tsv')).toBe(`acme/shop\t${world.shop}\n`)
  expect(scratch.calls('gh')).toEqual([])
})

// Value: protects=the clone is found whichever way its origin is written, from the repository itself and from a linked
//   worktree whose folder is elsewhere; fails_when=an origin form is not matched, or the main working tree is not taken
//   from the common git folder; no_claim=clones in places other than beside the current repository
test('the clone is found by an SSH alias, a differently cased URL, a URL without .git, one with a trailing slash, and from a linked worktree', async () => {
  // Arrange
  const scratch = makeCodeScratch()
  const workspace = (name: string, origin: string): { app: string; shop: string } => {
    const app = copy(world.app, path.join(scratch.folder, name, 'app'))
    const shop = copy(world.shop, path.join(scratch.folder, name, 'shop'))
    git(shop, 'remote', 'set-url', 'origin', origin)
    return { app, shop }
  }
  const linked = workspace('linked', 'git@work:acme/shop.git')
  const worktree = path.join(scratch.folder, 'elsewhere/app-worktree')
  git(linked.app, 'worktree', 'add', '-q', worktree, '-b', 'other')
  const arrangements = [
    workspace('alias', 'git@work:acme/shop.git'),
    workspace('case', 'https://github.com/Acme/Shop.git'),
    workspace('bare', 'ssh://git@github.com/acme/shop'),
    workspace('slash', 'https://github.com/acme/shop/'),
    { app: worktree, shop: linked.shop },
  ]
  // Act
  const found: unknown[] = []
  for (const { app } of arrangements) {
    rmSync(scratch.at('explain/code'), { recursive: true, force: true })
    await scratch.code(app, linkPage(`${world.base}/src/a.ts#L1`))
    const entry = scratch.index()[`acme/shop@${world.commit}:src/a.ts`]
    found.push([entry?.status, entry?.source, scratch.read('explain/code/clones.tsv')])
  }
  // Assert
  expect(found).toEqual(arrangements.map(({ shop }) => ['ok', 'clone', `acme/shop\t${shop}\n`]))
})

// Value: protects=a folder in clones.tsv is the first one tried (a clone far from everything is found from a folder that is
//   no repository), one that is gone is replaced, and the row of another repository stays
//   fails_when=clones.tsv is read after the other folders, or is not written again when its folder is gone
test('a remembered clone is tried first, and a remembered folder that is gone is replaced by the one found beside the repository', async () => {
  // Arrange
  const scratch = makeCodeScratch()
  const moved = copy(world.shop, path.join(scratch.folder, 'elsewhere/shop-moved'))
  const text = linkPage(`${world.base}/src/a.ts#L1`)
  const key = `acme/shop@${world.commit}:src/a.ts`
  // Act
  scratch.write('explain/code/clones.tsv', `acme/other\t/nowhere\nacme/shop\t${moved}\n`)
  await scratch.code(world.empty, text)
  const remembered = [scratch.index()[key]?.source, scratch.read('explain/code/clones.tsv')]
  rmSync(scratch.at('explain/code'), { recursive: true })
  scratch.write('explain/code/clones.tsv', `acme/other\t/nowhere\nacme/shop\t${scratch.folder}/gone\n`)
  await scratch.code(world.app, text)
  const replaced = [scratch.index()[key]?.source, scratch.read('explain/code/clones.tsv')]
  // Assert
  expect(remembered).toEqual(['clone', `acme/other\t/nowhere\nacme/shop\t${moved}\n`])
  expect(replaced).toEqual(['clone', `acme/other\t/nowhere\nacme/shop\t${world.shop}\n`])
})

// Value: protects=a remote is GitHub's only by its host, or by a Host of ~/.ssh/config in the case it is written, and only
//   with the exact path; fails_when=another host or a longer path passes, or a host that begins with - reaches ssh
test('clone remote matching requires github.com (or case-exact SSH alias resolving to it) and exact owner/repo path', async () => {
  // Arrange
  const { dw } = makeCodeScratch().call()
  const reading = { dw } as Reading
  const urls = [
    'https://github.com/acme/shop.git',
    'git@github.com:acme/shop.git',
    'git@work:acme/shop.git',
    'git@Work-GH:Acme/Shop.git',
    'ssh://git@Work-GH/acme/shop',
    'git@work-gh:acme/shop.git',
    'https://gitlab.com/acme/shop.git',
    'https://github.com/extra/acme/shop.git',
    'git@evil:acme/shop.git',
    'git@-oProxyCommand=bad:acme/shop.git',
  ]
  // Act
  const matches = await Promise.all(urls.map((url) => isRemoteOf(reading, url, 'acme', 'shop')))
  // Assert
  expect(matches).toEqual([true, true, true, true, true, false, false, false, false, false])
})

// Value: protects=a clone gives files alone, and a branch as origin has it; fails_when=git's text of a link is shown as the
//   file, a submodule reads as missing, or a commit nobody pushed stands for GitHub's branch
test('clones mark symlinks (120000) and submodules (160000) as not-a-file and prefer origin/<branch> over unpushed local commits', async () => {
  // Arrange
  const scratch = makeCodeScratch()
  const app = copy(world.app, path.join(scratch.folder, 'work/app'))
  const shop = path.join(scratch.folder, 'work/shop')
  mkdirSync(shop)
  git(shop, 'init', '-q', '.')
  git(shop, 'remote', 'add', 'origin', 'https://github.com/acme/shop.git')
  symlinkSync('branch.txt', path.join(shop, 'link.txt'))
  git(shop, 'add', 'link.txt')
  git(shop, 'update-index', '--add', '--cacheinfo', `160000,${'1'.repeat(40)},submod`)
  const pushed = commit(shop, { 'branch.txt': 'from-origin\n' })
  git(shop, 'update-ref', 'refs/remotes/origin/main', 'HEAD')
  commit(shop, { 'branch.txt': 'unpushed-local\n' })
  // Act
  await scratch.code(
    app,
    linkPage(
      `https://github.com/acme/shop/blob/${pushed}/link.txt`,
      `https://github.com/acme/shop/blob/${pushed}/submod`,
      'https://github.com/acme/shop/blob/main/branch.txt',
    ),
  )
  // Assert
  expect(scratch.statuses(`acme/shop@${pushed}:`, 'link.txt', 'submod')).toEqual([
    'link.txt=not-a-file',
    'submod=not-a-file',
  ])
  expect(scratch.kept('acme/shop@main:branch.txt')?.toString()).toBe('from-origin\n')
})

// Value: protects=each kind of file is told from the others: the limit of 1,048,576 bytes, a NUL in the first 8,000 bytes,
//   bytes that are not UTF-8 (a Latin-1 byte, an encoded surrogate, a value over U+10FFFF) and a 4-byte character
//   fails_when=a boundary moves, UTF-8 is judged more loosely or strictly, or one file's status leaks into the next
test("a clone's files are told apart: missing, not a file, too large, empty, binary, not UTF-8, and the byte limits hold", async () => {
  // Arrange
  const scratch = makeCodeScratch()
  const { app, base } = world
  const files = [
    ...['missing.ts', 'src/dir', 'big.txt', 'exact.txt', 'empty.txt', 'bin.dat', 'nul-at-7999.dat'],
    ...['nul-at-8000.dat', 'latin1.txt', 'surrogate.txt', 'above-10ffff.txt', 'emoji.txt', 'linked.txt'],
  ]
  // Act
  await scratch.code(app, linkPage(...files.map((file) => `${base}/${file}`)))
  // Assert
  const prefix = `acme/shop@${world.commit}:`
  expect(scratch.statuses(prefix, ...files)).toEqual([
    'missing.ts=missing',
    'src/dir=not-a-file',
    'big.txt=too-large',
    'exact.txt=ok',
    'empty.txt=empty',
    'bin.dat=binary',
    'nul-at-7999.dat=binary',
    'nul-at-8000.dat=ok',
    'latin1.txt=not-utf8',
    'surrogate.txt=not-utf8',
    'above-10ffff.txt=not-utf8',
    'emoji.txt=ok',
    'linked.txt=ok',
  ])
  expect(scratch.index()[`${prefix}exact.txt`]).toMatchObject({ bytes: 1_048_576, lines: 1 })
  expect(scratch.index()[`${prefix}nul-at-8000.dat`]?.lines).toBe(1)
  expect(scratch.index()[`${prefix}missing.ts`]?.reason).toBe('the path is not in that commit')
})

// Value: protects=a clone made with a filter holds a commit without all its files, and dw never makes it fetch one: what it
//   lacks comes through gh, what it holds from it, a folder from its own listing
//   fails_when=git brings the file from the clone's remote, with no limit, or a file the clone lacks is said to be missing
//   why_new=every other clone here holds all its files; seam=a remote on this disk that git can fetch from (the arrangement
//   fetches one file that way and counts it); no_claim=a git before 2.44, and a clone made with a tree filter
test('a clone made with a filter is not made to fetch: what it lacks is read through gh, what it holds from it, and nothing arrives in it', async () => {
  // Arrange
  const scratch = makeCodeScratch()
  const { commit: head, base } = world
  const folder = path.join(scratch.folder, 'filtered')
  const app = copy(world.app, path.join(folder, 'app'))
  const shop = path.join(folder, 'shop')
  const remote = path.join(folder, 'remote/acme/shop.git')
  git(folder, 'clone', '-q', '--bare', world.shop, remote)
  git(remote, 'config', 'uploadpack.allowFilter', 'true')
  git(remote, 'config', 'uploadpack.allowAnySHA1InWant', 'true')
  git(folder, 'clone', '-q', '--filter=blob:none', '--no-checkout', `file://${remote}`, shop)
  // GitHub's URL, which git still finds on this disk
  git(shop, 'remote', 'set-url', 'origin', 'https://github.com/acme/shop.git')
  git(shop, 'config', `url.file://${folder}/remote/.insteadOf`, 'https://github.com/')
  const lacks = (): number =>
    git(shop, 'rev-list', '--objects', '--missing=print', head)
      .split('\n')
      .filter((line) => line.startsWith('?')).length
  const atFirst = lacks()
  git(shop, 'cat-file', 'blob', `${head}:src/b.ts`)
  const before = lacks()
  scratch.onGithub('acme/shop', head, world.files)
  // Act
  await scratch.code(
    app,
    linkPage(`${base}/src/a.ts#L1`, `${base}/src/b.ts#L1`, `${base}/missing.ts#L1`, `${base}/src/dir`),
  )
  // Assert
  expect(before).toBe(atFirst - 1)
  expect(lacks()).toBe(before)
  expect(scratch.statuses(`acme/shop@${head}:`, 'src/a.ts', 'src/b.ts', 'missing.ts', 'src/dir')).toEqual([
    'src/a.ts=ok',
    'src/b.ts=ok',
    'missing.ts=missing',
    'src/dir=not-a-file',
  ])
  expect(scratch.index()[`acme/shop@${head}:src/a.ts`]?.source).toBe('gh')
  expect(scratch.index()[`acme/shop@${head}:src/b.ts`]?.source).toBe('clone')
  expect(scratch.endpoints()).toEqual([
    `repos/acme/shop/contents/src/a.ts?ref=${head}`,
    `repos/acme/shop/contents/missing.ts?ref=${head}`,
    `repos/acme/shop/commits/${head}`,
  ])
})

// Value: protects=a clone that lacks a link's commit leaves the file to gh; fails_when=the clone is read anyway
test('a clone that lacks the commit leaves the file to gh and its bytes are never asked of the clone', async () => {
  // Arrange
  const scratch = makeCodeScratch()
  scratch.onGithub('acme/shop', FAR_COMMIT, world.files)
  // Act
  await scratch.code(world.app, linkPage(`https://github.com/acme/shop/blob/${FAR_COMMIT}/src/b.ts#L1`))
  // Assert
  expect(scratch.index()[`acme/shop@${FAR_COMMIT}:src/b.ts`]).toMatchObject({ status: 'ok', source: 'gh' })
  expect(scratch.gitCalls('rev-parse --verify')).toEqual([
    `rev-parse --verify --quiet ${FAR_COMMIT}^{commit}`,
  ])
  expect(scratch.gitCalls('cat-file')).toEqual([])
  expect(scratch.endpoints()).toEqual([`repos/acme/shop/contents/src/b.ts?ref=${FAR_COMMIT}`])
})

// Value: protects=a second read of a text reads nothing it has: no blob from git and no gh call for a file at a full
//   commit; git is asked for nothing but what reading needs, never under the code lock, and lists the worktrees once
//   fails_when=every run reads every file, git fetches, or a call is made with the lock held
test('a second dw explain of a page whose files are ok at 40-hex commits runs git cat-file blob and gh zero times', async () => {
  // Arrange
  const scratch = makeCodeScratch()
  scratch.onGithub('acme/lib', LIB_COMMIT, world.files)
  const text = linkPage(
    `${world.base}/src/a.ts#L3-L5`,
    `${world.base}/src/b.ts`,
    `https://github.com/acme/lib/blob/${LIB_COMMIT}/lib/Parser.php#L1`,
  )
  // Act
  await scratch.code(world.app, text)
  const blobs = scratch.gitCalls('cat-file blob').length
  const endpoints = scratch.endpoints().length
  const commands = new Set(scratch.gitCalls().map((call) => call.split(' ')[0]))
  const listings = scratch.gitCalls('worktree')
  scratch.forgetCalls()
  await scratch.code(world.app, text)
  // Assert
  expect([blobs, endpoints]).toEqual([2, 1])
  expect([...commands].toSorted()).toEqual(['cat-file', 'config', 'ls-tree', 'rev-parse', 'worktree'])
  expect(listings).toEqual(['worktree list --porcelain -z'])
  expect(scratch.locks()).toEqual(['free'])
  expect([scratch.gitCalls(), scratch.endpoints()]).toEqual([[], []])
})

// Value: protects=an unread file and one at a tag are read again, as either can change, and a file GitHub can now give is
//   kept; fails_when=a tag or an unread entry is final, or an ok file is read again; no_claim=a tag that moves
test('an unread entry and a file at a tag are read again; an unread file that gh can now answer is read once more, then kept', async () => {
  // Arrange
  const scratch = makeCodeScratch()
  const ghost = `https://github.com/acme/ghost/blob/${LIB_COMMIT}/README.md`
  const text = linkPage(ghost, 'https://github.com/acme/shop/blob/v1.0/src/b.ts', `${world.base}/src/a.ts#L1`)
  const readAgain = async (): Promise<[number, number]> => {
    scratch.forgetCalls()
    await scratch.code(world.app, text)
    return [scratch.gitCalls('cat-file blob').length, scratch.endpoints().length]
  }
  await scratch.code(world.app, linkPage(`${world.base}/src/a.ts#L1`))
  // Act
  const unknown = [await readAgain(), await readAgain()]
  scratch.onGithub('acme/ghost', LIB_COMMIT, world.files)
  const known = [await readAgain(), await readAgain()]
  // Assert: the tag each time; the unread file with its commit's probe, then once, then never
  expect(unknown).toEqual([
    [1, 2],
    [1, 2],
  ])
  expect(known).toEqual([
    [1, 1],
    [1, 0],
  ])
  expect(scratch.statuses(`acme/ghost@${LIB_COMMIT}:`, 'README.md')).toEqual(['README.md=ok'])
})
