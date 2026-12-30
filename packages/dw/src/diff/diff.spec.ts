import { statSync } from 'node:fs'
import path from 'node:path'

import { expect, test } from 'vitest'

import { eventually, type Outcome, type Scratch } from '../testing/scratch.ts'
import { endHud, readyToStart } from '../testing/walkthrough.ts'
import {
  ACTIONS,
  breakPages,
  changePullRequest,
  diffOf,
  HEAD,
  openPullRequest,
  pageOf,
  pagesAreShown,
  PULL_REQUEST,
  pullRequestIsOpen,
  pullRequestIsThere,
  recordedPage,
  WITHOUT_SPECS,
  writeDiff,
  writeMap,
} from './testing.ts'

const countLine = ({ stdout }: Outcome): string | undefined => /^diff: .*$/m.exec(stdout)?.[0]

const showQuickly = (scratch: Scratch, n: number): Promise<Outcome> =>
  scratch.dw('diff', 'show', String(n), '--pace', '0.5')

// Value: protects=issue 228: what the pull request holds is kept in the Record before anything is shown
//   fails_when=a file of GitHub's second page is lost, an excluded file stays in the count, or a glob that begins with two
//   stars and a slash misses a file at the top; no_claim=GitHub's API itself (tried by hand on a public pull request)
test('dw diff open keeps every file of the pull request, what is excluded and the actions in the record', async () => {
  // Arrange
  const { scratch, map } = pullRequestIsThere()
  // Act
  const { status, stdout } = await scratch.dw(
    'diff',
    'open',
    `${PULL_REQUEST}/files`,
    '--map',
    map,
    ...WITHOUT_SPECS,
  )
  // Assert
  expect([status, stdout]).toEqual([
    0,
    `diff: ${PULL_REQUEST} at 012345678: 5 files in 3 actions, 1 excluded, 0 shown so far\n  excluded: ItemForm.spec.tsx\n`,
  ])
  const kept = diffOf(scratch)
  expect(kept).toMatchObject({
    pr: { url: PULL_REQUEST, owner: 'acme', repo: 'shop', number: 42, head: HEAD },
    pace: 2,
    excluded: ['ItemForm.spec.tsx'],
    steps: ACTIONS,
    shown: [],
  })
  expect(kept?.files.map((file) => file.path)).toEqual([
    'src/ItemForm.tsx',
    'src/new/ItemModal.tsx',
    'src/gone.ts',
    'src/long.ts',
    'public/item.png',
  ])
})

// Value: protects=no file of the Diff is passed over in silence, and a mistake costs one round
//   fails_when=only the first misplaced file is named, open goes on, or the kept diff.json changes
test('dw diff open names every file that does not fit and changes nothing', async () => {
  // Arrange: one file in no action, one that is not in the Diff, one that is excluded
  const { scratch } = await pullRequestIsOpen()
  const before = diffOf(scratch)
  const files = ['src/gone.ts', 'src/nowhere.ts', 'ItemForm.spec.tsx'].map((name) => ({
    path: name,
    role: 'r',
  }))
  const map = writeMap(scratch, { steps: [ACTIONS[0], ACTIONS[1], { ...ACTIONS[2], files }] })
  // Act
  const { status, stderr } = await openPullRequest(scratch, map)
  // Assert
  expect([status, stderr]).toEqual([
    1,
    `dw diff open: the actions and the Diff do not fit: nothing changed
in the Diff, in no action:
  public/item.png
in an action, not in the Diff:
  src/nowhere.ts
in an action, but excluded:
  ItemForm.spec.tsx
`,
  ])
  expect(diffOf(scratch)).toEqual(before)
})

/** A file of an action, and a file of actions with one action, each right but for what OVER changes. */
const fileWith = (over: object): object => ({ path: 'a', role: 'r', ...over })
const actionsWith = (over: object): object => ({
  steps: [{ title: 't', spec: 's', files: [fileWith({})], ...over }],
})

// Value: protects=the agent learns which part of its actions is wrong
//   fails_when=a missing text, an empty list or a text that is no JSON is taken, or the message does not say where
test('dw diff open says where the actions are wrong', async () => {
  // Arrange
  const { scratch } = await pullRequestIsOpen()
  const before = diffOf(scratch)
  const wrong: [unknown, string[]][] = [
    [{ steps: [] }, ['steps: a list with at least one action']],
    [
      actionsWith({ title: ' ', files: [{ path: 'a', at: '' }] }),
      [
        'steps[0].title: a text on one line',
        'steps[0].files[0].role: a text',
        'steps[0].files[0].at: a text, or left out',
      ],
    ],
    [actionsWith({ files: [fileWith({}), fileWith({})] }), ['steps[0].files: a is there twice']],
    ['steps', ['not JSON']],
    [actionsWith({ files: [fileWith({ path: 'a\nb' })] }), ['steps[0].files[0].path: a text on one line']],
    ['{"steps":[]} {"steps":[]}', ['one JSON object, not 2']],
  ]
  // Act
  const said: string[] = []
  for (const [actions] of wrong) {
    const map = writeMap(scratch, actions)
    const { status, stderr } = await scratch.dw('diff', 'open', PULL_REQUEST, '--map', map)
    said.push(`${status} ${stderr}`)
  }
  // Assert
  const map = path.join(scratch.folder, 'map.json')
  expect(said).toEqual(
    wrong.map(
      ([, problems]) =>
        `1 dw: dw diff open: ${map} cannot be used: nothing changed\n${problems.join('\n')}\n`,
    ),
  )
  expect(diffOf(scratch)).toEqual(before)
})

// Value: protects=a pull request the account cannot read is said as that
//   fails_when=an empty or half answer is kept, or the reason is lost; no_claim=the words of the real gh
test('dw diff open keeps nothing of a pull request it could not read whole', async () => {
  // Arrange
  const { scratch, map } = await pullRequestIsOpen()
  const before = diffOf(scratch)
  // Act: one that is not there, then a push while the files are read, then fewer files than the pull request says
  const missing = await scratch.dw('diff', 'open', 'https://github.com/acme/shop/pull/7', '--map', map)
  changePullRequest(scratch, { head: { sha: '89abcdef0123456789abcdef0123456789abcdef' } }, 'next.json')
  const pushed = await openPullRequest(scratch, map)
  changePullRequest(scratch, { changed_files: 7 })
  const short = await openPullRequest(scratch, map)
  // Assert
  expect([missing.status, pushed.status, short.status]).toEqual([1, 1, 1])
  expect(missing.stderr).toMatch(/^dw diff open: GitHub answered 404: .*nothing changed/)
  expect(pushed.stderr).toContain('the pull request changed while it was read')
  expect(short.stderr).toContain('GitHub listed 6 of the 7 changed files')
  expect(diffOf(scratch)).toEqual(before)
})

// Value: protects=issue 228: an action's files count once they are shown, and one of an earlier action counts no second time
//   fails_when=the count jumps to every file, a repeated file counts twice, or the page's own numbers differ from dw's
//   no_claim=that the page draws (packages/codepreview) and the HUD shows it (the VM)
test('dw diff show adds a page for each action, and each file of the pull request counts once', async () => {
  // Arrange
  const { scratch } = await pullRequestIsOpen()
  // Act
  const first = await showQuickly(scratch, 1)
  const second = await showQuickly(scratch, 2)
  const progress = await scratch.dw('diff', 'progress')
  const third = await showQuickly(scratch, 3)
  // Assert
  expect([first.status, second.status, third.status]).toEqual([0, 0, 0])
  expect([first, second, third].map(countLine)).toEqual([
    'diff: action 1/3, 2/5 files',
    'diff: action 2/3, 3/5 files',
    'diff: action 3/3, 5/5 files',
  ])
  expect(progress.stdout).toBe(
    `diff: 3/5 files, 1 excluded, ${PULL_REQUEST} at 012345678\n  action 3 画面に出ないもの: src/gone.ts, public/item.png\n`,
  )
  const pages = [1, 2, 3].map((n) => pageOf(scratch, n))
  expect(pages.map(({ before, total, excluded, pace }) => [before, total, excluded, pace])).toEqual([
    [0, 5, 1, 0.5],
    [2, 5, 1, 0.5],
    [3, 5, 1, 0.5],
  ])
  expect(pages.map(({ files }) => files.map(({ again }) => again))).toEqual([
    [false, false],
    [true, false],
    [false, false],
  ])
})

// Value: protects=a page holds what it needs and no more, whatever the diff says: a long diff is cut around the line the agent
//   named, a text that looks like the end of the block stays text, and dw reads no code of a link inside a diff
//   fails_when=1,700 lines go into the page, the block ends early, the cut misses the line, or a removed file gets a code link
//   no_claim=how it is drawn
test('a Diff page holds 400 lines around the named one, every text as it is, and links only its own files', async () => {
  // Arrange
  const { scratch } = await pullRequestIsOpen()
  // Act
  for (const n of [1, 2, 3]) await showQuickly(scratch, n)
  // Assert
  const [form, modal] = pageOf(scratch, 1).files
  const long = pageOf(scratch, 2).files[1]!
  const gone = pageOf(scratch, 3).files
  expect([long.lines?.length, long.above, long.below, long.lines?.[long.focus]]).toEqual([
    400,
    700,
    600,
    '+\tline 900;',
  ])
  expect(recordedPage(scratch, 1).split('\n')).toHaveLength(4)
  expect(form?.lines).toEqual([
    '@@ -0,0 +1,4 @@',
    '+const form = 1',
    '+</script><!-- hud-only -->',
    '+```',
    '+// https://github.com/acme/other/blob/main/a.ts#L1',
  ])
  // Every link that a reader of the Markdown finds, the ones inside the diffs' texts among them if there were any
  const links = [1, 2, 3].flatMap(
    (n) => recordedPage(scratch, n).match(/https:\/\/github\.com\/[^"]*\/blob\/[^"]*/g) ?? [],
  )
  const blob = `https://github.com/acme/shop/blob/${HEAD}`
  expect([...new Set(links)].toSorted()).toEqual([
    `${blob}/src/ItemForm.tsx`,
    `${blob}/src/long.ts`,
    `${blob}/src/new/ItemModal.tsx`,
  ])
  expect([modal?.previous, modal?.lines]).toEqual(['src/old/ItemModal.tsx', null])
  expect(gone.map(({ lines, link }) => [lines === null, link])).toEqual([
    [false, null],
    [true, null],
  ])
})

// Value: protects=issue 228: a resumed walkthrough goes on where it stopped
//   fails_when=the pages or the count start over, or the same action shown again counts again; no_claim=dw go around it
test('a resumed walkthrough has its Diff pages and its count back', async () => {
  // Arrange: the walkthrough has ended, and its Record is taken up again
  const { scratch, hud } = await pullRequestIsOpen()
  for (const n of [1, 2, 3]) await showQuickly(scratch, n)
  hud.stop()
  readyToStart(scratch)
  await scratch.dw('end')
  const resumed = await scratch.dw('resume', 'diff')
  const index = JSON.parse(scratch.read('explain/index.json') ?? '{}') as { pages: { title: string }[] }
  // The program that stands in for the HUD draws no page: another one takes its place
  await endHud(scratch)
  pagesAreShown(scratch)
  // Act
  const again = await showQuickly(scratch, 1)
  // Assert
  expect([resumed.status, again.status]).toEqual([0, 0])
  expect(index.pages.map(({ title }) => title)).toEqual(ACTIONS.map(({ title }) => title))
  expect(countLine(again)).toBe('diff: action 1/3, 5/5 files')
  const page = pageOf(scratch, 4)
  expect([page.before, ...page.files.map((file) => file.again)]).toEqual([5, true, true])
})

// Value: protects=corrected actions and new commits keep what was seen
//   fails_when=opening the same pull request again starts the count over, or a file that left the Diff stays in it
test('opening the same pull request again keeps the files that were shown', async () => {
  // Arrange: all five were shown. The picture is excluded now, and the address is written with other capitals
  const { scratch } = await pullRequestIsOpen()
  writeDiff(scratch, { shown: diffOf(scratch)!.files.map((file) => file.path) })
  const files = [{ path: 'src/gone.ts', role: '使わなくなった' }]
  const map = writeMap(scratch, { steps: [ACTIONS[0], ACTIONS[1], { ...ACTIONS[2], files }] })
  // Act
  const address = 'https://github.com/Acme/Shop/pull/42'
  const globs = [...WITHOUT_SPECS, '--exclude', '**/*.png']
  const { status, stdout } = await scratch.dw('diff', 'open', address, '--map', map, ...globs)
  // Assert
  expect(status).toBe(0)
  expect(stdout).toContain('4 files in 3 actions, 2 excluded, 4 shown so far\n')
})

// Value: protects=a long action keeps the demonstration it is part of, and a page outside one needs none
//   fails_when=dw diff show leaves the request to the HUD's 30 s limit, so that the next dw say --near is refused, or asks for
//   dw act; no_claim=the HUD's own limit (hud/Bar.swift)
test('dw diff show keeps the demonstration it is part of, and needs none', async () => {
  // Arrange
  const { scratch, hud } = await pullRequestIsOpen()
  // Act
  const without = await showQuickly(scratch, 1)
  hud.demonstrate()
  const release = scratch.hold('.diff-lock')
  const showing = scratch.start(['diff', 'show', '1', '--pace', '0.5'])
  await eventually(() => showing.output().includes('explainer: page 2 shown'), 15_000)
  // The page is on screen and the count waits for its lock: only the wait for the files can renew the request now
  scratch.age('bridge/demonstration', 25)
  release()
  const { status } = await showing.done
  // Assert
  expect([without.status, status]).toEqual([0, 0])
  expect(Date.now() - statSync(scratch.at('bridge/demonstration')).mtimeMs).toBeLessThan(10_000)
})

/** Starts dw diff show and waits until its page is on screen and its files are counted. */
async function countedPage(scratch: Scratch, n: number): Promise<ReturnType<Scratch['start']>> {
  const showing = scratch.start(['diff', 'show', String(n), '--pace', '30'])
  await eventually(() => showing.output().includes('diff: action'), 15_000)
  return showing
}

// Value: protects=a user who begins to type gets no second page of the same action
//   fails_when=dw tells the agent to run the command again after the page is on screen; no_claim=the HUD's flag
test('typing during dw diff show ends the wait without asking for the page a second time', async () => {
  // Arrange
  const { scratch, hud } = await pullRequestIsOpen()
  const showing = await countedPage(scratch, 1)
  // Act
  hud.typing(true)
  const { status, stderr } = await showing.done
  // Assert
  expect(status).toBe(75)
  expect(stderr).toContain('go on with the next action')
  expect(stderr).toContain(
    'dw diff show: action 1 is on screen and its files are counted: do not show it again\n',
  )
  expect(stderr).not.toContain('run this command again')
})

// Value: protects=Stop ends the wait at once, and the count agrees with the page, which plays to its end by its own clock
//   fails_when=show goes on waiting, ends with 0, or leaves the action's files uncounted; no_claim=the real Stop button
test("Stop ends the wait of dw diff show, and the action's files stay counted", async () => {
  // Arrange
  const { scratch } = await pullRequestIsOpen()
  const showing = await countedPage(scratch, 2)
  // Act
  const pressed = Date.now()
  scratch.write('bridge/stop', 'on\n')
  const { status } = await showing.done
  // Assert
  expect(status).toBe(130)
  expect(Date.now() - pressed).toBeLessThan(3000)
  expect(diffOf(scratch)?.shown).toEqual(['src/ItemForm.tsx', 'src/long.ts'])
})

// Value: protects=Stop counts also when the files are out before the wait begins
//   fails_when=a short page ends with 0 after Stop, and the agent goes on
//   seam=Stop is pressed, and the page's files run out, while the count waits for its lock
test('Stop while a short Diff page is made ends dw diff show too', async () => {
  // Arrange
  const { scratch } = await pullRequestIsOpen()
  const release = scratch.hold('.diff-lock')
  const showing = scratch.start(['diff', 'show', '1', '--pace', '0.5'])
  await eventually(() => showing.output().includes('explainer: page 1 shown'), 15_000)
  // Act
  scratch.write('bridge/stop', 'on\n')
  await new Promise((resolve) => setTimeout(resolve, 1200))
  release()
  const { status, stdout, stderr } = await showing.done
  // Assert
  expect(status).toBe(130)
  expect(stdout).toContain('diff: action 1/3, 2/5 files\n')
  expect(stderr).toContain('stopped by the user')
})

// Value: protects=a page that failed counts nothing
//   fails_when=the count moves although the panel reported a problem, or an action that is not there shows a page
test('a Diff page with a problem counts no file, and an action that is not there shows none', async () => {
  // Arrange
  const { scratch, hud } = await pullRequestIsOpen()
  breakPages(hud, 'diff-page: broken')
  // Act
  const broken = await showQuickly(scratch, 3)
  const none = await scratch.dw('diff', 'show', '4')
  // Assert
  expect(broken.status).toBe(1)
  expect(broken.stdout).toContain('diff-page: broken')
  expect(diffOf(scratch)?.shown).toEqual([])
  expect([none.status, none.stderr]).toEqual([1, 'dw: dw diff show: there are 3 actions, no 4\n'])
})

// Value: protects=issue 354: the agent does not take files for seen that play on a panel the user has switched off
//   fails_when=dw diff show waits its two seconds a file and ends with 0; no_claim=the panel itself
test('the Explainer switched off during dw diff show ends its wait with 78', async () => {
  // Arrange
  const { scratch } = await pullRequestIsOpen()
  const showing = await countedPage(scratch, 2)
  // Act
  const pressed = Date.now()
  scratch.write('settings.json', '{"explain.on": 0}')
  const { status, stderr } = await showing.done
  // Assert
  expect(status).toBe(78)
  expect(stderr).toContain('the page of action 2 is kept and its files are counted')
  expect(Date.now() - pressed).toBeLessThan(3000)
})
