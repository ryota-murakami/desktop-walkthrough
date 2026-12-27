import { existsSync, mkdirSync, readFileSync, rmSync, symlinkSync } from 'node:fs'
import path from 'node:path'

import { beforeEach, expect, test } from 'vitest'

import { committedBuilds } from '../../../checks/src/static/builds.ts'
import { prepareAssets } from '../hud/assets.ts'
import { timingLines } from '../session/timing.ts'
import { eventually, type Outcome, standWhile } from '../testing/scratch.ts'
import { readyToStart } from '../testing/walkthrough.ts'
import {
  copy,
  git,
  LIB_COMMIT,
  linkPage,
  makeCodeScratch,
  showsPages,
  useCodeWorld,
  type CodeScratch,
} from './testing.ts'

// What dw explain, its --rebuild and dw resume make of the code links. The commands are started as the agent starts them;
// what the reading itself does is in the other spec files of this folder

const world = useCodeWorld()

let scratch: CodeScratch
/** A copy of acme/app, the folder that dw runs in. The clone of acme/shop is beside it */
let app: string

beforeEach(() => {
  scratch = makeCodeScratch()
  app = copy(world.app, path.join(scratch.folder, 'work/app'))
  copy(world.shop, path.join(scratch.folder, 'work/shop'))
})

const LIB = 'https://github.com/acme/lib/blob/v2.0'

/** The link to src/a.ts at the clone's commit. */
const link = (): string => `${world.base}/src/a.ts#L1`

/** Runs dw in the folder of acme/app. */
const dw = (...args: string[]): Promise<Outcome> => scratch.start(args, { cwd: app }).done

// Value: protects=a page without a problem says no more than that it is shown; fails_when=a resolved link prints a line
test("a page whose links all resolve adds no line to dw explain's output", async () => {
  // Arrange
  showsPages(scratch, scratch.hud())
  scratch.onGithub('acme/lib', 'v2.0', world.files)
  const page = scratch.text(
    linkPage(`${world.base}/src/a.ts#L3-L5`, `${world.base}/README.md`, `${LIB}/lib/Parser.php#L1`),
  )
  // Act
  const { status, stdout } = await dw('explain', page)
  // Assert
  expect([status, stdout]).toEqual([0, 'explainer: page 1 shown (コードの頁; diagrams: 0)\n'])
  expect(scratch.statuses('acme/lib@v2.0:', 'lib/Parser.php')).toEqual(['lib/Parser.php=ok'])
})

// Value: protects=dw explain ends with the status it had without a report, and the report comes last, on each way out
//   fails_when=a report is lost or stands before the command's own line, or changes the status; why_new=the report is held
//   back over five ways out; no_claim=the ways out before a page is built: nothing is read for them
test('dw explain keeps its exit status and prints the code report last on every way out: shown, problem, unconfirmed, rewritten, unkept record', async () => {
  // Arrange
  const gone = linkPage(`${world.base}/src/Gone.tsx#L1`)
  const report = `explainer: page 1: 1 of 1 code link shows no preview\n  - src/Gone.tsx#L1: the path is not in that commit (${world.short})\n`
  const explain = async (one: CodeScratch, ...args: string[]): Promise<[number, string]> => {
    const { status, stdout } = await one.start(['explain', one.text(gone), ...args], { cwd: app }).done
    return [status, stdout]
  }
  const shown = makeCodeScratch()
  showsPages(shown, shown.hud())
  const problem = makeCodeScratch()
  showsPages(problem, problem.hud()).errors = ['boom']
  const unconfirmed = makeCodeScratch()
  // The reader is on page 2 as page 1 is written again
  const rewritten = makeCodeScratch()
  showsPages(rewritten, rewritten.hud())
  await explain(rewritten)
  await explain(rewritten)
  const unkept = makeCodeScratch()
  showsPages(unkept, unkept.hud())
  unkept.record()
  unkept.hold('../config/walkthroughs/demo/pages/.dw-lock')
  unkept.env['DW_LOCK_WAIT'] = '1'
  // Act
  const outcomes = await Promise.all([
    explain(shown),
    explain(problem),
    explain(unconfirmed),
    explain(rewritten, '--page', '1'),
    explain(unkept),
  ])
  // Assert
  const page = unconfirmed.at('explain/pages/001.html')
  expect(outcomes.slice(0, 4)).toEqual([
    [0, `explainer: page 1 shown (コードの頁; diagrams: 0)\n${report}`],
    [
      1,
      `explainer: page 1 shown with 1 problem(s): fix the source, then dw explain <file> --page 1\n  - boom\n${report}`,
    ],
    [
      3,
      `explainer: page 1 written, but the panel did not confirm it rendered (HUD closed?): ${page}\n${report}`,
    ],
    [0, `explainer: page 1 rewritten (コードの頁); the reader sees it when they open it again\n${report}`],
  ])
  const [status, stdout] = outcomes[4]!
  expect(status).toBe(1)
  expect(stdout).toMatch(/^explainer: page 1 is shown, but the record could not keep it /)
  expect(stdout.endsWith(`\n${report}`)).toBe(true)
}, 60_000)

// Value: protects=issue 80: dw timing counts a command from its dw.in to its one dw.out, the code it reads included
//   fails_when=the read of the code writes a dw.out as it ends: the rest of the command counts as other tools
//   seam=git waits until the test has read the log; no_claim=what a read finds
test("a code read inside a command leaves the command's dw.out to the command", async () => {
  // Arrange
  scratch.write('timing/walkthrough', '00000000')
  scratch.git(`touch "$DW_HOME/reads"; ${standWhile('[ ! -e "$DW_HOME/may-read" ]')}`)
  const events = (): string[] =>
    timingLines(scratch.at('timing')).flatMap(({ event }) => (/^dw\.(?:in|out)$/.test(event) ? [event] : []))
  // Act
  const explaining = scratch.start(['explain', scratch.text(linkPage(link())), '--back'], { cwd: app })
  await eventually(() => scratch.read('reads') !== undefined)
  const during = events()
  scratch.write('may-read', '')
  await explaining.done
  // Assert
  expect([during, events()]).toEqual([['dw.in'], ['dw.in', 'dw.out']])
})

/** The text of a page whose marker has no partner: it cannot be built. */
const brokenPage = (): string => `# 三枚目\n\n<!-- hud-only -->\n[x](${world.base}/docs/my%20file.md#L1)\n`

/** Pages 1 to 3 in the Explainer: 1 and 2 with a link that resolves and the one given, 3 that cannot be built. */
function threePages(first: string, second: string): void {
  const pages = ['一枚目', '二枚目', '三枚目'].map((title, at) => ({
    n: at + 1,
    title,
    step: '',
    file: `pages/00${at + 1}.html`,
  }))
  scratch.write('explain/index.json', JSON.stringify({ current: 3, pages }))
  scratch.write('explain/pages/001.md', linkPage(`${world.base}/src/a.ts#L1`, first))
  scratch.write('explain/pages/002.md', linkPage(`${world.base}/src/b.ts`, second))
  scratch.write('explain/pages/003.md', brokenPage())
}

/** The same pages as a Record that dw resume takes up, and what a start needs. */
function recordToResume(first: string, second: string): void {
  readyToStart(scratch)
  scratch.onGithub('acme/lib', 'v2.0', world.files)
  const pages = path.join(scratch.records, 'code-resume/pages')
  scratch.writeAt(path.join(pages, '../journal.md'), '# 記録：code-resume\n')
  scratch.writeAt(path.join(pages, '01-一枚目.md'), linkPage(`${world.base}/src/a.ts#L1`, first))
  scratch.writeAt(path.join(pages, '02-二枚目.md'), linkPage(`${LIB}/lib/Parser.php#L1`, second))
  scratch.writeAt(path.join(pages, '03-三枚目.md'), brokenPage())
  scratch.writeAt(path.join(pages, 'sections.tsv'), '1\t\n2\t\n3\t\n')
}

/** Starts a walkthrough, and ends its HUD with the test. */
async function starts(...args: string[]): Promise<Outcome> {
  const outcome = await dw(...args)
  scratch.write('quit', '')
  await eventually(() => scratch.read('hud.pid') === undefined)
  rmSync(scratch.at('quit'))
  return outcome
}

const goneReport = (page: number, file: string): string =>
  `explainer: page ${page}: 1 of 2 code links shows no preview\n  - src/${file}#L1: the path is not in that commit (${world.short})\n`

const shopKeys = (...files: string[]): string[] =>
  files.map((file) => `acme/shop@${world.commit}:src/${file}`)

// Value: protects=a rebuild fills the cache for every page it built, and reports page by page after its own lines
//   fails_when=a page is skipped, or the code of a page that kept its build is read
test('dw explain --rebuild reads the code of each page it built, not of the page that kept its build, and reports page by page after its own lines', async () => {
  // Arrange
  threePages(`${world.base}/src/Gone.tsx#L1`, `${world.base}/src/Gone2.tsx#L1`)
  // Act
  const { status, stdout } = await dw('explain', '--rebuild')
  // Assert
  expect(status).toBe(0)
  expect(stdout).toBe(
    'explainer: 2 page(s) rebuilt with the current template; the page on screen is loaded again\n' +
      'explainer: 1 page(s) kept their previous build: fix their markers (dw explain <file> --page N)\n' +
      goneReport(1, 'Gone.tsx') +
      goneReport(2, 'Gone2.tsx'),
  )
  expect(Object.keys(scratch.index())).toEqual(shopKeys('a.ts', 'Gone.tsx', 'b.ts', 'Gone2.tsx'))
})

// Value: protects=a resumed walkthrough has the code of its pages; fails_when=the old cache is removed after the read, or
//   the code of the stand-in for a page that cannot be built is read; no_claim=a real HUD that loads the pages
test('dw resume reads the code of each page it restored, not of the stand-in, though it starts by removing the old cache', async () => {
  // Arrange
  recordToResume(`${world.base}/src/Gone.tsx#L1`, `${world.base}/src/Gone2.tsx#L1`)
  scratch.write(
    'explain/code/index.json',
    '{"v":1,"files":{"acme/old@main:a.ts":{"status":"missing","reason":""}}}',
  )
  // Act
  const { status, output } = await starts('resume', 'code-resume')
  // Assert
  expect(status).toBe(0)
  expect(output).toContain(goneReport(1, 'Gone.tsx'))
  expect(output).toContain(goneReport(2, 'Gone2.tsx'))
  expect(output).toContain('page 3 shows a stand-in')
  expect(Object.keys(scratch.index())).toEqual([
    ...shopKeys('a.ts', 'Gone.tsx'),
    'acme/lib@v2.0:lib/Parser.php',
    ...shopKeys('Gone2.tsx'),
  ])
})

/** The status of a command and how many lines of its output are about code links. */
const counted = ({ status, output }: Outcome): [number, number] => [
  status,
  output.split('\n').filter((line) => line.includes('code link')).length,
]

// Value: protects=the reports of a rebuild and a resume change no status, and links that resolve print nothing
//   fails_when=a failed read ends the command with another status
test('dw explain --rebuild and dw resume keep their exit status with and without links that show no preview', async () => {
  // Arrange
  const resolved = [`${world.base}/README.md`, `${world.base}/src/b.ts`] as const
  const unresolved = [`${world.base}/src/Gone.tsx#L1`, `${world.base}/src/Gone2.tsx#L1`] as const
  // Act
  threePages(...resolved)
  const outcomes = [counted(await dw('explain', '--rebuild'))]
  threePages(...unresolved)
  outcomes.push(counted(await dw('explain', '--rebuild')))
  recordToResume(...resolved)
  outcomes.push(counted(await starts('resume', 'code-resume')))
  rmSync(path.join(scratch.folder, 'github'), { recursive: true })
  recordToResume(...unresolved)
  outcomes.push(counted(await starts('resume', 'code-resume')))
  // Assert: one line of the two pages each
  expect(outcomes).toEqual([
    [0, 0],
    [0, 2],
    [0, 0],
    [0, 2],
  ])
})

// Value: protects=the code of pages that are gone goes with them; fails_when=the clear or the start leaves it
test('dw explain --clear and the start of a new walkthrough remove explain/code/', async () => {
  // Arrange
  recordToResume(link(), link())
  const code = scratch.at('explain/code/index.json')
  // Act
  await scratch.code(app, linkPage(link()))
  const read = existsSync(code)
  const cleared = await dw('explain', '--clear')
  const afterTheClear = existsSync(scratch.at('explain/code'))
  await scratch.code(app, linkPage(link()))
  const readAgain = existsSync(code)
  const started = await starts('start', '--name', 'code-fresh')
  // Assert
  expect([read, readAgain]).toEqual([true, true])
  expect([cleared.status, afterTheClear]).toEqual([0, false])
  expect([started.status, existsSync(scratch.at('explain/code'))]).toEqual([0, false])
})

// Value: protects=a gh that hangs holds a rebuild once, not once for each page; fails_when=the next page asks it again
test("after one gh call timed out a rebuild makes no further call: the next page's file is unread, GitHub did not answer", async () => {
  // Arrange
  threePages(
    `https://github.com/acme/ghost/blob/${LIB_COMMIT}/README.md`,
    `https://github.com/acme/other/blob/${LIB_COMMIT}/README.md`,
  )
  scratch.gh('exec sleep 60')
  scratch.env['DW_CODE_WAIT'] = '1'
  // Act
  const { status, stdout } = await dw('explain', '--rebuild')
  // Assert
  const line = '  - README.md: GitHub did not answer (aaaaaaa)'
  expect(status).toBe(0)
  expect(stdout.split('\n').filter((one) => one === line)).toHaveLength(2)
  expect(scratch.calls('gh')).toHaveLength(1)
  expect(scratch.index()[`acme/other@${LIB_COMMIT}:README.md`]?.reason).toBe('GitHub did not answer')
})

// Value: protects=the setting holds for every command that reads code; fails_when=a rebuild or a resume asks git or gh
test('with explain.codePreview off, dw explain, --rebuild and dw resume skip reading code links', async () => {
  // Arrange
  const hud = scratch.hud()
  showsPages(scratch, hud)
  scratch.write('settings.json', '{"explain.codePreview": 0}\n')
  const wasRead = (): boolean =>
    scratch.calls('git').length + scratch.calls('gh').length > 0 || existsSync(scratch.at('explain/code'))
  // Act
  const explained = await dw('explain', scratch.text(linkPage(link(), `${LIB}/lib/Parser.php#L1`)))
  const read = [wasRead()]
  threePages(link(), link())
  const rebuilt = await dw('explain', '--rebuild')
  read.push(wasRead())
  // A resume ends the HUD before it, and this one is the test's own process
  hud.stop()
  recordToResume(link(), link())
  const resumed = await starts('resume', 'code-resume')
  read.push(wasRead())
  // Assert
  expect([explained.status, rebuilt.status, resumed.status]).toEqual([0, 0, 0])
  expect(read).toEqual([false, false, false])
})

// Value: protects=the reader has the HUD and its pages while gh takes its time; fails_when=the code is read first
//   seam=git notes at each call whether the HUD's process has written hud.pid
test("dw resume launches the HUD before reading restored pages' code links", async () => {
  // Arrange
  recordToResume(`${world.base}/README.md`, `${world.base}/src/b.ts`)
  const order = path.join(scratch.folder, 'order')
  scratch.git(`[ -s "$DW_HOME/hud.pid" ] && echo 'HUD up' >> '${order}' || echo 'no HUD' >> '${order}'`)
  // Act
  const { status } = await starts('resume', 'code-resume')
  // Assert
  expect(status).toBe(0)
  expect(new Set(readFileSync(order, 'utf8').trimEnd().split('\n'))).toEqual(new Set(['HUD up']))
  expect(scratch.statuses(`acme/shop@${world.commit}:`, 'src/a.ts')).toEqual(['src/a.ts=ok'])
})

/** Marks the sounds as rendered from this plugin's script: prepareAssets then copies the pages alone. */
function soundsAreThere(): void {
  scratch.program('python3', 'mkdir -p "$3" && echo "{}" > "$3/sounds.json"')
}

// Value: protects=the page the Code preview draws a file in is this version's; fails_when=the copy is dropped, and a HUD
//   opens an empty page; no_claim=the page's contents (packages/codepreview)
test("a start of the HUD copies explainer/code.html to the explainer's folder", async () => {
  // Arrange
  soundsAreThere()
  // Act
  await prepareAssets(scratch.dwCall.dw)
  // Assert
  expect(scratch.read('explain/code.html')).toBe(
    readFileSync(path.join(scratch.plugin, 'explainer/code.html'), 'utf8'),
  )
})

// Value: protects=dw writes no page through a link, and the check of the committed builds is this repository's alone: a copy
//   of the plugin inside another repository has no history of its own
//   fails_when=the file that a link points at is written, or the check compares with the outer repository
test('a start of the HUD never writes through a symlink at code.html, and scripts/check skips the committed builds in an outer git repo', async () => {
  // Arrange
  soundsAreThere()
  const outside = path.join(scratch.folder, 'outside.html')
  symlinkSync(outside, scratch.at('explain/code.html'))
  const inner = path.join(scratch.folder, 'outer/vendor/my-copy')
  mkdirSync(path.join(inner, 'packages/mirror/dist'), { recursive: true })
  git(path.join(scratch.folder, 'outer'), 'init', '-q', '.')
  // Act
  await prepareAssets(scratch.dwCall.dw)
  const said: string[] = []
  const problems = committedBuilds(inner, (line) => said.push(line))
  // Assert
  expect(existsSync(outside)).toBe(false)
  expect(problems).toEqual([])
  expect(said.join('\n')).toContain('skipped')
})
