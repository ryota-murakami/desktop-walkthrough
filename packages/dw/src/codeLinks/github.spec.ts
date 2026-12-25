import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'

import { expect, test } from 'vitest'

import { eventually } from '../testing/scratch.ts'
import { githubLimit } from './limits.ts'
import {
  isGone,
  LIB_COMMIT,
  linkPage,
  makeCodeScratch,
  said,
  showsNotes,
  showsPages,
  useCodeWorld,
  type CodeScratch,
} from './testing.ts'

const world = useCodeWorld()

const LIB = 'https://github.com/acme/lib/blob/v2.0'
const GHOST = `https://github.com/acme/ghost/blob/${LIB_COMMIT}`

/** A scratch folder in which GitHub has acme/lib at the tag v2.0. */
function makeWithLib(): CodeScratch {
  const scratch = makeCodeScratch()
  scratch.onGithub('acme/lib', 'v2.0', world.files)
  return scratch
}

// Value: protects=a file with no clone on this Mac comes from GitHub's contents API; fails_when=gh is not asked, may prompt,
//   is asked without the ref, or runs while dw holds the code lock; no_claim=GitHub's real answers, and gh's own sign-in
test('a file with no clone is read with gh: prompts off, the ref in the endpoint, the code lock not held, the bytes kept', async () => {
  // Arrange
  const scratch = makeWithLib()
  // Act
  await scratch.code(world.empty, linkPage(`${LIB}/lib/Parser.php#L1-L2`))
  // Assert
  const key = 'acme/lib@v2.0:lib/Parser.php'
  expect(scratch.index()[key]).toEqual({ status: 'ok', file: '0001.txt', lines: 2, bytes: 22, source: 'gh' })
  expect(scratch.kept(key)?.toString()).toBe('<?php\nclass Parser {}\n')
  expect(scratch.calls('gh')).toEqual([['api', 'repos/acme/lib/contents/lib/Parser.php?ref=v2.0']])
  expect(readFileSync(path.join(scratch.folder, 'gh-prompts'), 'utf8')).toBe('1\n')
  expect(scratch.locks()).toEqual(['free'])
})

/** What `dw explain` leaves when gh's fixed path is GH: its entry, its report and the list of pages. */
async function explainWithGh(gh: string): Promise<{ entry: unknown; report: string; pages: number[] }> {
  const scratch = makeWithLib()
  showsPages(scratch, scratch.hud())
  scratch.env['DW_TOOLS'] = scratch.writeAt(
    path.join(scratch.folder, 'tools'),
    `GIT_BIN=${scratch.bin}/git\nGH_BIN=${gh}\nNODE_BIN=${process.execPath}\n`,
  )
  const page = scratch.text(linkPage(`${LIB}/lib/Parser.php#L1-L2`))
  const { stdout } = await scratch.start(['explain', page], { cwd: world.empty }).done
  const { pages } = JSON.parse(scratch.read('explain/index.json')!) as { pages: { n: number }[] }
  return {
    entry: scratch.index()['acme/lib@v2.0:lib/Parser.php'],
    report: stdout,
    pages: pages.map(({ n }) => n),
  }
}

// Value: protects=issue 80: a program that is not at its fixed path names itself, and the page is shown all the same
//   fails_when=the entry speaks of gh's sign-in or the network, or the page is not listed
test("with no clone and nothing at gh's fixed path the entry is unread and names the path, and the page is built and listed as before", async () => {
  // Arrange
  const gh = path.join(world.empty, 'no-gh')
  // Act
  const { entry, report, pages } = await explainWithGh(gh)
  // Assert
  const reason = `missing ${gh} (GH_BIN in scripts/tools)`
  expect(entry).toEqual({ status: 'unread', reason })
  expect(report).toBe(
    `explainer: page 1 shown (コードの頁; diagrams: 0)\nexplainer: page 1: 1 of 1 code link shows no preview\n  - lib/Parser.php#L1-L2: ${reason}\n`,
  )
  expect(pages).toEqual([1])
})

// Value: protects=as above, for a file there that has no execute bit; fails_when=it is sent to gh's sign-in
test("with no clone and a file at gh's fixed path that cannot run the entry is unread and names the path, and the page is built and listed as before", async () => {
  // Arrange: a file of the repositories, which no one may run
  const gh = path.join(world.files, 'README.md')
  // Act
  const { entry, report, pages } = await explainWithGh(gh)
  // Assert
  const reason = `cannot run ${gh} (GH_BIN in scripts/tools)`
  expect(entry).toEqual({ status: 'unread', reason })
  expect(report).toContain(`  - lib/Parser.php#L1-L2: ${reason}\n`)
  expect(pages).toEqual([1])
})

// Value: protects=the same two reasons where the reading itself gives them; fails_when=the status of a program that did not
//   start is taken for gh's own
test.each([
  ['is not there', '/nonexistent/gh', 'missing /nonexistent/gh (GH_BIN in scripts/tools)'],
  ['has no path', '', 'missing  (GH_BIN in scripts/tools)'],
  ['is a folder', '/usr', 'cannot run /usr (GH_BIN in scripts/tools)'],
])('a gh that %s is named by its path', async (_what, gh, reason) => {
  // Arrange
  const scratch = makeWithLib()
  scratch.dwCall.dw.tools = { ...scratch.dwCall.dw.tools, GIT_BIN: `${scratch.bin}/git`, GH_BIN: gh }
  // Act
  const report = await scratch.code(world.empty, linkPage(`${LIB}/lib/Parser.php`))
  // Assert
  expect(report).toBe(`explainer: page 1: 1 of 1 code link shows no preview\n  - lib/Parser.php: ${reason}\n`)
})

// Value: protects=GitHub's answers name the same kinds of file as a clone does; fails_when=a boundary differs, a folder (an
//   array) or a link reads as a file, or a 404 of a commit that is there is unread
test("gh's files are told apart the same way as a clone's, including missing when the commit exists", async () => {
  // Arrange
  const scratch = makeWithLib()
  const files =
    'missing.ts src/dir big.txt exact.txt empty.txt bin.dat nul-at-7999.dat nul-at-8000.dat latin1.txt surrogate.txt above-10ffff.txt emoji.txt linked.txt'.split(
      ' ',
    )
  // Act
  await scratch.code(world.empty, linkPage(...files.map((file) => `${LIB}/${file}`)))
  // Assert
  expect(scratch.statuses('acme/lib@v2.0:', ...files)).toEqual([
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
    'linked.txt=not-a-file',
  ])
  expect(scratch.index()['acme/lib@v2.0:exact.txt']).toMatchObject({ bytes: 1_048_576, source: 'gh' })
  expect(scratch.index()['acme/lib@v2.0:missing.ts']?.reason).toBe('the path is not in that commit')
})

// Value: protects=a path written with escapes reads the file of the decoded name, and gh gets every other character as %XX
//   fails_when=percent signs reach git, a space or a bracket reaches gh, or a raw and an escaped link of a file are read
//   twice; no_claim=GitHub's own decoding
test('an escaped path reads the file with the decoded name, and gh is asked with every segment and the ref escaped, once per file', async () => {
  // Arrange
  const scratch = makeWithLib()
  const escaped = ['pages/%5Bid%5D.tsx', 'docs/%E8%A8%AD%E8%A8%88.md', 'docs/my%20file.md']
  const files = ['pages/[id].tsx', 'docs/設計.md', 'docs/my file.md']
  const links = [world.base, LIB].flatMap((base) => escaped.map((one) => `${base}/${one}#L1`))
  // Act
  await scratch.code(world.app, linkPage(...links, `${LIB}/pages/[id].tsx`))
  // Assert
  const ok = files.map((file) => `${file}=ok`)
  expect(scratch.statuses(`acme/shop@${world.commit}:`, ...files)).toEqual(ok)
  expect(scratch.statuses('acme/lib@v2.0:', ...files)).toEqual(ok)
  expect(scratch.kept('acme/lib@v2.0:docs/設計.md')?.toString()).toBe('# 設計\n')
  expect(scratch.endpoints()).toEqual([
    'repos/acme/lib/contents/pages/%5Bid%5D.tsx?ref=v2.0',
    'repos/acme/lib/contents/docs/%E8%A8%AD%E8%A8%88.md?ref=v2.0',
    'repos/acme/lib/contents/docs/my%20file.md?ref=v2.0',
  ])
})

// Value: protects=GitHub's 403 for a file over 1 MiB, and an answer whose content is broken
//   fails_when=the 403 reads as a sign-in problem, or bytes that are not the file's are kept
test('gh 403 too_large is too-large, and bad or short base64 is unread rather than kept', async () => {
  // Arrange
  const scratch = makeWithLib()
  const statusWith = async (answer: string): Promise<string | undefined> => {
    scratch.gh(answer)
    await scratch.code(world.empty, linkPage(`${LIB}/big.txt`))
    return scratch.index()['acme/lib@v2.0:big.txt']?.status
  }
  // Act
  const statuses = [
    await statusWith(
      `echo '{"errors":[{"resource":"Blob","code":"too_large"}]}'; echo 'gh: too large (HTTP 403)' >&2; exit 1`,
    ),
    await statusWith(
      `echo '{"type":"file","size":10,"encoding":"base64","content":"!!!bad-base64!!!"}'; exit 0`,
    ),
    await statusWith(`echo '{"type":"file","size":100,"encoding":"base64","content":"aGVsbG8="}'; exit 0`),
  ]
  // Assert
  expect(statuses).toEqual(['too-large', 'unread', 'unread'])
})

// Value: protects=what gh says on its error output can hold a token: it is never printed or kept, and a 404 is still told
//   from the other failures by its words; fails_when=that output is shown, or reaches the index or a scratch file
//   no_claim=what gh itself writes, and the words of a real gh
test('a gh that fails with a token on its error output leaves it in no printed line, no state file and no scratch file', async () => {
  // Arrange
  const scratch = makeCodeScratch()
  const token = 'ghp_0123456789abcdefghijklmnopqrstuvwxyzAB'
  const failures = [
    `echo 'gh: HTTP 401: Bad credentials (token ${token})' >&2; exit 1`,
    `echo 'gh: Not Found (HTTP 404), sent with token ${token}' >&2; exit 1`,
    `echo 'token ${token}' >&2; echo 'this is not JSON'; exit 0`,
  ]
  // Act
  const reports: string[] = []
  for (const failure of failures) {
    scratch.gh(failure)
    reports.push(await scratch.code(world.empty, linkPage(`${GHOST}/README.md#L1`)))
  }
  // Assert
  const why = [
    'gh could not read it: check gh auth status and the network',
    'GitHub answered 404: the path or the commit is not there, or the account gh uses cannot read the repository',
    'gh could not read it: check gh auth status and the network',
  ]
  expect(reports).toEqual(
    why.map(
      (reason) =>
        `explainer: page 1: 1 of 1 code link shows no preview\n  - README.md#L1: ${reason} (aaaaaaa)\n`,
    ),
  )
  expect(scratch.dwCall.printed()).toBe('')
  const files = readdirSync(scratch.state, { recursive: true, withFileTypes: true }).filter((one) =>
    one.isFile(),
  )
  const texts = files.map((one) => readFileSync(path.join(one.parentPath, one.name), 'utf8'))
  expect(files.length).toBeGreaterThan(0)
  expect(texts.filter((text) => text.includes(token))).toEqual([])
  expect(readdirSync(path.join(scratch.folder, 'tmp'))).toEqual([])
})

/** A gh that never answers and does not hear TERM or ALRM, with a child that does not either. Their ids go to `pids`. */
const hangs = (scratch: CodeScratch, deafTo: string): void =>
  scratch.gh(`trap '' ${deafTo}
cp "$DW_HOME/explain/index.json" '${scratch.folder}/index-at-call' 2>/dev/null
( trap '' ${deafTo}; exec sleep 60 ) &
printf '%s\\n' "$$" "$!" >> '${scratch.folder}/pids'
wait`)

const pidsOf = (scratch: CodeScratch): number[] =>
  readFileSync(path.join(scratch.folder, 'pids'), 'utf8').trimEnd().split('\n').map(Number)

// Value: protects=a gh that does not answer is ended at DW_CODE_WAIT with what it started, once the page is listed; that run
//   asks it no second time, and dw explain ends as usual; fails_when=the wait holds dw for the minute gh takes, gh runs
//   before the page is listed, a process of it is left, or each file waits again
//   seam=a gh that ignores ALRM, as a Go program does; no_claim=a real gh on a network that never answers
test('a gh that does not answer is ended at DW_CODE_WAIT, with its child, after the page was listed; the other files are unread and gh is called once', async () => {
  // Arrange
  const scratch = makeCodeScratch()
  showsPages(scratch, scratch.hud())
  hangs(scratch, 'ALRM')
  scratch.env['DW_CODE_WAIT'] = '1'
  const page = scratch.text(
    linkPage(
      `${GHOST}/README.md`,
      `${GHOST}/docs/設計.md`,
      `https://github.com/acme/other/blob/${LIB_COMMIT}/README.md`,
    ),
  )
  // Act
  const { status, stdout } = await scratch.start(['explain', page], { cwd: world.empty }).done
  // Assert
  const listed = JSON.parse(readFileSync(path.join(scratch.folder, 'index-at-call'), 'utf8')) as {
    pages: { n: number }[]
  }
  expect(status).toBe(0)
  expect(said(stdout)).toBe(`explainer: page 1 shown (コードの頁; diagrams: 0)
explainer: page 1: 3 of 3 code links show no preview
  - README.md: GitHub did not answer (aaaaaaa)
  - docs/設計.md: GitHub did not answer (aaaaaaa)
  - README.md: GitHub did not answer (aaaaaaa)
`)
  expect(listed.pages.map(({ n }) => n)).toEqual([1])
  expect(scratch.calls('gh')).toHaveLength(1)
  expect(scratch.locks()).toEqual(['free'])
  expect(await Promise.all(pidsOf(scratch).map(isGone))).toEqual([true, true])
})

// Value: protects=the end of a gh that does not hear TERM, with its child; fails_when=TERM alone is sent, or the child is
//   left once the parent is gone
test('a gh that ignores SIGTERM (with a child ignoring SIGTERM) is SIGKILLed cleanly', async () => {
  // Arrange
  const scratch = makeCodeScratch()
  hangs(scratch, 'ALRM TERM')
  scratch.env['DW_CODE_WAIT'] = '1'
  // Act
  const report = await scratch.code(world.empty, linkPage(`${GHOST}/README.md`))
  // Assert
  expect(report).toContain('  - README.md: GitHub did not answer (aaaaaaa)\n')
  expect(await Promise.all(pidsOf(scratch).map(isGone))).toEqual([true, true])
})

// Value: protects=one gh call at its limit is the last one of the command, also for its next text (dw explain --rebuild, dw
//   resume); fails_when=every page of a rebuild waits out the limit; why_new=the test through the command below runs dw as
//   it is called today, this one the reading itself
test('after one gh call timed out the next text of the same command asks gh for nothing', async () => {
  // Arrange
  const scratch = makeCodeScratch()
  hangs(scratch, 'ALRM')
  scratch.env['DW_CODE_WAIT'] = '1'
  await scratch.code(world.empty, linkPage(`${GHOST}/README.md`))
  // Act
  const report = await scratch.code(world.empty, linkPage(`${GHOST}/src/a.ts`), { text: 2 })
  // Assert
  expect(report).toBe(
    'explainer: page 2: 1 of 1 code link shows no preview\n  - src/a.ts: GitHub did not answer (aaaaaaa)\n',
  )
  expect(scratch.calls('gh')).toHaveLength(1)
})

// Value: protects=a wait of 0 would end every gh call before it began; fails_when=a value that is no time above 0 is taken
test('invalid DW_CODE_WAIT values (0, negative, non-numeric, huge) fall back to 10 seconds', () => {
  // Arrange
  const scratch = makeCodeScratch()
  const limitWith = (value: string): number =>
    githubLimit({ ...scratch.dwCall.dw, env: { DW_CODE_WAIT: value } })
  // Act
  const limits = ['0', '-5', 'abc', '9999', '7'].map(limitWith)
  // Assert
  expect(limits).toEqual([10_000, 10_000, 10_000, 10_000, 7000])
})

// Value: protects=a dw that is ended says and keeps nothing of code it could not finish reading
//   fails_when=the end of gh is taken for its answer: the HUD is told that the code cannot be read, and gh is asked for more
test('a dw note that is ended while gh reads asks for no further file, and reports and keeps no result', async () => {
  // Arrange
  const scratch = makeWithLib()
  showsNotes(scratch, scratch.hud())
  scratch.gh(`touch '${scratch.at('reads')}'; sleep 30 & wait`)
  const links = [1, 2, 3].map((line) => `[L${line}](${LIB}/lib/File${line}.php#L${line})`).join(' ')
  const noting = scratch.start(['note', links], { cwd: world.empty, ownGroup: true })
  await eventually(() => scratch.read('reads') !== undefined)
  // Act
  process.kill(-noting.pid, 'SIGTERM')
  const { status, output } = await noting.done
  // Assert: the Note was there before the code of its links is read
  expect(status).toBe(143)
  expect(output).toContain('note: shown')
  expect(output).not.toMatch(/no preview|gh could not/)
  expect(scratch.calls('gh')).toHaveLength(1)
  expect(Object.keys(scratch.index())).toEqual([])
})
