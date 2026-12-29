import { chmodSync, existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'

import { expect, test } from 'vitest'

import { filterMarkdown } from '../explain/filter.ts'
import { pageData, runOf } from '../note/testing.ts'
import { eventually, type Outcome } from '../testing/scratch.ts'
import { DebugWalkthrough, TOKEN } from './testing.ts'

/** Shows the Pause of `s` with the meaning of the test's. */
const show = (debugging: DebugWalkthrough, title: string, ...more: string[]): Promise<Outcome> =>
  debugging.debug('show', 's', '--title', title, '--meaning', debugging.meaning, ...more)

/** `s` paused at a.ts:3, and the Chrome with the window w-7 recorded as the Debug browser. */
async function pausedWithBrowser(): Promise<DebugWalkthrough> {
  const debugging = await DebugWalkthrough.paused()
  const profile = debugging.profile()
  debugging.openChrome({ pid: debugging.chrome, port: 9222, profile })
  const browser = { pid: debugging.chrome, port: 9222, profile, url: 'http://localhost:3457/' }
  debugging.scratch.write('debug/browser.json', JSON.stringify(browser))
  return debugging
}

const linesIn = (text: string): string[] => text.split('\n')

const noteText = ({ scratch }: DebugWalkthrough): string => scratch.read('explain/note.md') ?? ''

// Value: protects=issue 50: the page holds the paused line's values on its row of the code and a picture of the browser, the Note
//   the same values; issue 113: the user sees a value as it is, and what a Handout reads of the page holds the token as •••
//   fails_when=the values sit on another row, the fence has no `source: run`, the user's form is masked, or the token is in the
//   text that a Handout reads
//   seam=screencapture writes a file; no_claim=that the picture shows the browser
test("dw debug show writes the Pause's page, picture, Note and journal line: a value as it is for the HUD, masked for a Handout", async () => {
  // Arrange
  const debugging = await pausedWithBrowser()
  // Act
  const { status, stdout } = await show(debugging, '送信')
  // Assert
  expect(status).toBe(0)
  expect(linesIn(stdout)).toContain('debug show: pause 1 a.ts:3')
  const page = debugging.newestPage()
  const forHandout = filterMarkdown(page, 'handout').text
  const forHud = filterMarkdown(page, 'hud').text
  expect(linesIn(forHud)).toEqual(
    expect.arrayContaining(['source: run', '3: count = 3', `3: apiKey = "${TOKEN}"`]),
  )
  expect(linesIn(forHandout)).toEqual(
    expect.arrayContaining(['source: run', '3: count = 3', '3: apiKey = •••']),
  )
  expect(forHandout).not.toContain('ghp_')
  expect(noteText(debugging)).toContain(`apiKey = "${TOKEN}"`)
  expect(noteText(debugging)).toContain('`count = 3`')
  const [picture] = debugging.kept('images')
  expect(picture).toMatch(/^pause-[0-9]{8}-[0-9]{6}-1\.png$/)
  expect(page).toContain(`<img src="../images/${picture}"`)
  expect(debugging.scratch.read(`explain/images/${picture}`)).toBe('png')
  const captures = debugging.scratch.calls('screencapture').map((args) => args.slice(0, 4))
  expect(captures).toEqual([['-x', '-o', '-l', '7']])
  expect(debugging.scratch.journal('debug-check')).toContain('⏸ 停止 1「送信」 a.ts:3（s）\n')
})

// Value: protects=issue 81: a Pause is a step of the run, its name the title and its place the paused line, on its page and its
//   Note alike; its key names the session, the number and the second it began, as the numbers start over
//   fails_when=the Note has no Stepper, page and Note disagree, showing a Pause twice counts it twice, or --no-step adds a step
//   no_claim=how the Explainer and the Note draw the steps
test('dw debug show makes the Pause a step of the run on its page and its Note, once however often it is shown, and --no-step leaves it out', async () => {
  // Arrange
  const debugging = await DebugWalkthrough.paused()
  const { scratch } = debugging
  const key = `pause:s:1:${debugging.sessions()['s']!.pause!.since}`
  const steps = (): unknown => runOf(scratch).steps.map((one) => ({ ...one, checked: undefined }))
  // Act
  await show(debugging, '送信', '--no-shot')
  const first = steps()
  const stepper = pageData(scratch).steps
  const [firstLine] = linesIn(filterMarkdown(debugging.newestPage(), 'hud').text).filter(
    (line) => line !== '',
  )
  await show(debugging, '送信（直した）', '--no-page')
  const second = steps()
  await show(debugging, '脇道', '--no-page', '--no-step')
  // Assert
  expect(key).toMatch(/^pause:s:1:[0-9]{9,}$/)
  expect(first).toEqual([{ n: 1, name: '送信', place: 'a.ts:3', key }])
  expect(firstLine).toBe('**ステップ 1**')
  expect(stepper).toMatchObject({
    current: 1,
    view: 1,
    rows: [{ n: 1, name: '送信', place: 'a.ts:3', state: 'current' }],
  })
  expect(second).toEqual([{ n: 1, name: '送信（直した）', place: 'a.ts:3', key }])
  expect(steps()).toEqual(second)
  expect(pageData(scratch).steps).toBeUndefined()
})

// Value: protects=issue 113: a meaning that ends inside a code fence takes the markers of the two readers for code: the page is
//   then the Handout's form alone, and dw says so
//   fails_when=the page of two forms is shown unchecked, and a Handout made from the Record holds the token
//   no_claim=every text that does not divide (pausePage.spec.ts)
test("dw debug show writes the Handout's form alone when the page does not divide for the two readers, and says so", async () => {
  // Arrange
  const debugging = await DebugWalkthrough.paused()
  writeFileSync(debugging.meaning, 'カートを送る。\n\n~~~text\n閉じていないフェンス\n')
  // Act
  const { status, stderr } = await show(debugging, 'フェンス', '--no-shot', '--no-note')
  // Assert
  expect(status).toBe(0)
  expect(stderr).toContain('the page shows the values masked, as a Handout reads them')
  const page = debugging.newestPage()
  expect(page).toContain('閉じていないフェンス')
  expect(linesIn(page)).toContain('3: apiKey = •••')
  expect(page).not.toMatch(/ghp_|hud-only|handout-only/)
})

// Value: protects=a page lists its step only when the Note can add it: with an earlier step's text missing, the Note's page could
//   not be made
//   fails_when=the page and the Record list a step that the run never got, with no Note beside it
//   seam=the text of the first step is removed by hand; no_claim=why a text would be missing
test('a Pause whose step the run cannot take is shown without a step: no list on its page, no Stepper, the run as it was', async () => {
  // Arrange: the session runs on to a second Pause
  const debugging = await DebugWalkthrough.paused()
  const { scratch } = debugging
  await show(debugging, '送信', '--no-shot', '--no-page')
  await scratch.dw('note', '--clear')

  rmSync(scratch.at('explain/steps/1.md'))
  const runBefore = scratch.read('explain/steps/run.json')
  await debugging.succeeds('resume', 's')
  debugging.pauses()
  await debugging.succeeds('wait', 's')
  // Act
  const { stderr } = await show(debugging, '二つ目の停止', '--no-shot')
  // Assert
  expect(stderr).toContain('debug show: this Pause is shown without a step (see the line above)\n')
  expect(debugging.kept('pages').filter((name) => name.endsWith('.md'))).toHaveLength(1)
  expect(debugging.newestPage()).not.toContain('ステップ')
  expect(scratch.read('explain/steps/run.json')).toBe(runBefore)
  expect(pageData(scratch).steps).toBeUndefined()
})

/** The Note of dw debug show fails: another dw holds the Notes' lock. dw waits for a lock 1 s. */
const noteFails = ({ scratch }: DebugWalkthrough): void => {
  scratch.env['DW_LOCK_WAIT'] = '1'
  scratch.hold('explain/.note-lock')
}

/** Another dw explain, which waits for the page's lock as long as dw does by itself. */
const explainNow = ({ scratch }: DebugWalkthrough, ...args: string[]): Promise<Outcome> =>
  scratch.start(['explain', ...args], { env: { DW_LOCK_WAIT: undefined } }).done

const otherPage = ({ scratch }: DebugWalkthrough): string =>
  scratch.writeAt(path.join(scratch.folder, 'other.md'), '別の説明です。\n')

const pageSource = ({ scratch }: DebugWalkthrough, page: number): string =>
  scratch.read(`explain/pages/00${page}.md`) ?? ''

const requested = ({ scratch }: DebugWalkthrough): string | undefined =>
  scratch.read('explain/visibility-request')

const keptPage = ({ record }: DebugWalkthrough, name: string): string | undefined => {
  const file = path.join(record, 'pages', name)
  return existsSync(file) ? readFileSync(file, 'utf8') : undefined
}

// Value: protects=issue 116: a Note that cannot join the run takes the list from the Pause's page alone, also when another command
//   has shown a newer page meanwhile
//   fails_when=the second try writes over the newer page, lowers its number or hides it
//   seam=the other page is shown between the HUD's drawing of the Pause and its report; no_claim=WebKit's drawing of the pages
test("dw debug show takes back only its own list and keeps the newer page and the reader's place", async () => {
  // Arrange
  const debugging = await DebugWalkthrough.paused()
  const { scratch } = debugging
  const other = otherPage(debugging)
  noteFails(debugging)
  debugging.whenDrawn = async () => {
    debugging.whenDrawn = undefined
    await explainNow(debugging, other, '--title', '別のページ')
    await scratch.dw('explain', '--show')
  }
  // Act
  const { status, stderr } = await show(debugging, '停止の説明', '--no-shot')
  // Assert
  expect(status).toBe(1)
  expect(stderr).toContain('its page is shown again without the step list\n')
  expect(pageSource(debugging, 1)).toContain('source: run')
  expect(pageSource(debugging, 1)).not.toContain('ステップ')
  expect(pageSource(debugging, 2)).toBe('別の説明です。\n')
  expect(keptPage(debugging, '01-停止の説明.md')).toBe(pageSource(debugging, 1))
  expect(keptPage(debugging, '02-別のページ.md')).toBe('別の説明です。\n')
  expect([requested(debugging), debugging.currentPage()]).toEqual(['show', 2])
})

// Value: protects=a correction that the user asked for on the Pause's own page stays while its Note fails
//   fails_when=the second try looks at the page's number alone and loses the newer build
//   seam=the page is written again between the HUD's drawing of the Pause and its report
test('dw debug show keeps a later correction to the same Pause after its Note fails', async () => {
  // Arrange
  const debugging = await DebugWalkthrough.paused()
  const { scratch } = debugging
  const other = otherPage(debugging)
  noteFails(debugging)
  debugging.whenDrawn = async (page) => {
    debugging.whenDrawn = undefined
    await explainNow(debugging, other, '--page', String(page), '--title', '訂正')
    await scratch.dw('explain', '--show')
  }
  // Act
  const { status, stderr } = await show(debugging, '停止の説明', '--no-shot')
  // Assert
  expect(status).toBe(1)
  expect(stderr).toContain('page 1 no longer holds this Pause: leaving the page as it is\n')
  expect(stderr).not.toContain('shown again without the step list')
  expect([requested(debugging), debugging.currentPage()]).toEqual(['show', 1])
  expect(pageSource(debugging, 1)).toBe('別の説明です。\n')
  expect(scratch.read('explain/pages/001.html')).toContain('別の説明です')
  expect(debugging.kept('pages').filter((name) => name.endsWith('.md'))).toEqual(['01-訂正.md'])
})

/** The id of the build that page N holds. */
const buildOf = ({ scratch }: DebugWalkthrough, page: number): string | undefined =>
  /"buildId":"([^"]+)"/.exec(scratch.read(`explain/pages/00${page}.html`) ?? '')?.[1]

// Value: protects=the IDE and the browser stay in view: the Explainer closes for the Pause's own page
//   fails_when=what keeps a newer build in front also keeps the Pause itself there; no_claim=the HUD taking the request
test('dw debug show asks to hide only the Pause and build the HUD acknowledged', async () => {
  // Arrange
  const debugging = await DebugWalkthrough.paused()
  // Act
  const { status } = await show(debugging, '停止の説明', '--no-shot', '--no-note')
  // Assert
  expect(status).toBe(0)
  expect(buildOf(debugging, 1)).toBeDefined()
  expect(requested(debugging)).toBe(`hide-pause 1 ${buildOf(debugging, 1)}\n`)
})

// Value: protects=issues 116 and 159: the page that is hidden, and the one that is corrected when the Note fails, are the very page
//   and build that dw explain made
//   fails_when=the correction adds a page or names another one, or the hide names the build of the correction
test('dw debug show reads the exact page and build for a hide or Note correction', async () => {
  // Arrange: a page is there before
  const debugging = await DebugWalkthrough.paused()
  await debugging.scratch.dw('explain', otherPage(debugging), '--title', '前のページ')
  noteFails(debugging)
  let drawn: string | undefined
  debugging.whenDrawn = (page) => void (drawn ??= buildOf(debugging, page))
  // Act
  const { stderr } = await show(debugging, '停止の説明', '--no-shot')
  // Assert
  expect(requested(debugging)).toBe(`hide-pause 2 ${drawn}\n`)
  expect(stderr).toContain('its page is shown again without the step list\n')
  expect(buildOf(debugging, 2)).not.toBe(drawn)
  expect(pageSource(debugging, 2)).not.toContain('ステップ')
  expect(debugging.kept('pages').filter((name) => name.endsWith('.md'))).toEqual([
    '01-前のページ.md',
    '02-停止の説明.md',
  ])
})

// Value: protects=a page lock that is held says why the Explainer stays open
//   fails_when=the failure is taken for leaving another page alone
//   seam=another dw takes the page's lock between the drawing and the hide; no_claim=the HUD reading the request
test('dw debug show reports the busy page lock and leaves the rendered Pause visible', async () => {
  // Arrange
  const debugging = await DebugWalkthrough.paused()
  debugging.scratch.env['DW_LOCK_WAIT'] = '1'
  debugging.whenDrawn = async () => {
    // dw explain still has it while it saves the page in the Record
    await eventually(() => !debugging.scratch.isHeld('explain/.dw-lock'))
    debugging.scratch.hold('explain/.dw-lock')
  }
  // Act
  const { status, stderr } = await show(debugging, '停止の説明', '--no-shot', '--no-note')
  // Assert
  expect(status).toBe(1)
  expect(stderr).toContain('debug show: skipped hiding the Explainer because the page lock was unavailable\n')
  expect(requested(debugging)).toBe('back')
})

// Value: protects=only a window that is on screen is pictured, by a real window id
//   fails_when=whatever is on screen at the place of a window of another desktop is pictured, a made-up id reaches
//   screencapture, or a picture that no page holds lies in the Record; no_claim=the picture itself
test('dw debug show pictures no window that is off screen, none for a --shot that is no window id, and none without a page', async () => {
  // Arrange
  const debugging = await DebugWalkthrough.paused()
  // Act
  const offScreen = await show(debugging, '送信', '--shot', 'w-6', '--no-note')
  const noId = await show(debugging, '送信', '--shot', 'w-1;x', '--no-note')
  await show(debugging, '送信', '--no-page')
  // Assert
  expect(offScreen.stderr).toContain('debug show: no picture (window w-6 is not on screen)\n')
  expect(noId.stderr).toContain('debug show: no picture (w-1;x is no window id)\n')
  expect(debugging.scratch.calls('screencapture')).toEqual([])
})

// Value: protects=issue 50: a Pause is shown only while the session is paused
//   fails_when=a page or a Note is written with values that nothing holds
test('dw debug show on a running session fails with DEBUG_STATE and writes no page and no note', async () => {
  // Arrange
  const debugging = await DebugWalkthrough.attached()
  // Act
  const { status, stderr } = await show(debugging, '送信')
  // Assert
  expect(status).toBe(1)
  expect(stderr).toMatch(/^dw: DEBUG_STATE s is running, not paused/)
  expect([debugging.kept('pages'), debugging.kept('notes'), debugging.noteIsThere()]).toEqual([[], [], false])
})

// Value: protects=a dw debug show that gives way to the user stops there
//   fails_when=the Note comes after the user wrote, and the Record has a journal line for a Pause whose page was never made
//   seam=the user's message arrives while the picture is taken
test("dw debug show ended by the gate shows no Note, journals no Pause, keeps no picture and ends with the gate's status", async () => {
  // Arrange
  const debugging = await pausedWithBrowser()
  const { scratch } = debugging
  scratch.program(
    'screencapture',
    `printf png > "\${!#}"; echo '{"text":"ちょっと待って"}' >> "$DW_HOME/bridge/inbox.jsonl"`,
  )
  // Act
  const { status, stdout } = await show(debugging, '送信')
  // Assert
  expect(status).toBe(75)
  expect(scratch.calls('screencapture')).toHaveLength(1)
  expect([debugging.noteIsThere(), debugging.kept('notes'), debugging.kept('pages')]).toEqual([false, [], []])
  expect([debugging.kept('images'), readdirSync(scratch.at('explain/images'))]).toEqual([[], []])
  expect(scratch.journal('debug-check')).not.toContain('⏸')
  expect(stdout).not.toContain('debug show: pause')
})

// Value: protects=a Pause whose texts cannot be made is not in the journal as one that was shown
//   fails_when=dw goes on after packages/debug has failed, or the picture that was taken stays in the Record
//   why_new=the gate's own statuses end the command in the test above, and no other failure of the texts had a case
//   seam=the meaning is a file that cannot be read
test('dw debug show whose texts cannot be written shows nothing, journals no Pause and keeps no picture', async () => {
  // Arrange
  const debugging = await pausedWithBrowser()
  chmodSync(debugging.meaning, 0o000)
  // Act
  const { status, stdout } = await show(debugging, '送信')
  // Assert
  expect([status, stdout]).toEqual([1, ''])
  expect(debugging.scratch.calls('screencapture')).toHaveLength(1)
  expect([debugging.noteIsThere(), debugging.kept('pages'), debugging.kept('images')]).toEqual([
    false,
    [],
    [],
  ])
  expect(debugging.scratch.journal('debug-check')).not.toContain('⏸')
})

/** What the Note's file says of it. */
const noteJson = ({ scratch }: DebugWalkthrough): Record<string, unknown> =>
  JSON.parse(scratch.read('explain/note.json') ?? '{}') as Record<string, unknown>

// Value: protects=issue 50: the Note goes into the strip under the browser
//   fails_when=it covers the browser or the IDE although a layout was made, or an old anchor is used without one
//   no_claim=where the HUD puts a Note beside that anchor
test('dw debug show puts the Note at the place dw debug layout left for it, and nowhere in particular without a layout', async () => {
  // Arrange
  const debugging = await DebugWalkthrough.paused()
  const { scratch } = debugging
  scratch.write(
    'debug/layout.json',
    '{"browser":[0,33,725,694],"ide":[725,33,1003,1084],"note":{"anchor":[0,735,1,1],"width":703}}',
  )
  // Act
  await show(debugging, '送信', '--no-shot', '--no-page')
  const withLayout = noteJson(debugging)
  scratch.write('debug/layout.json', '')
  await show(debugging, '送信', '--no-shot', '--no-page')
  // Assert
  expect(withLayout).toMatchObject({ anchor: [0, 735, 1, 1], width: 703 })
  expect(noteJson(debugging)).toMatchObject({ anchor: null, noAnchor: true })
})

// Value: protects=the user hears how long the request that the Pause holds still has
//   fails_when=the line is missing, or names seconds that are left after the limit has passed
//   seam=the Pause's recorded start is moved back; no_claim=what the held request really did
test('dw debug show says the seconds left of the Hold limit, and that it is over once it has passed', async () => {
  // Arrange
  const debugging = await DebugWalkthrough.paused('--hold-limit', '600')
  // Act
  const within = await show(debugging, '送信', '--no-shot', '--no-page')
  const { pause } = debugging.sessions()['s']!
  debugging.editSession('s', { pause: { ...pause, since: pause!.since - 1000 } })
  const over = await show(debugging, '送信', '--no-shot', '--no-page')
  // Assert
  expect(within.stdout).toMatch(/^hold: resume s within [0-9]+ s$/m)
  expect(over.stdout).toMatch(/^hold: the Hold limit of s is over: resume it now/m)
})

// Value: protects=the code of a Pause's page comes from the session's project alone
//   fails_when=whatever file the debugger names is copied into the Record's page
//   no_claim=files that a source map names inside the project
test("dw debug show copies no code from a file outside the session's project, and still lists the values", async () => {
  // Arrange
  const debugging = await DebugWalkthrough.attached()
  const { scratch } = debugging
  const text = 'outside-line-1\noutside-line-2\noutside-line-3\n'
  debugging.pauses('sess-1', {
    file: scratch.writeAt(path.join(scratch.folder, 'outside.ts'), text),
    line: 2,
  })
  await debugging.succeeds('wait')
  // Act
  await show(debugging, '外', '--no-shot', '--no-note')
  // Assert
  const page = debugging.newestPage()
  expect(page).toContain('outside.ts:2')
  expect(page).toContain('count = 3')
  expect(page).not.toContain('outside-line')
})

// Value: protects=issue 55: the page shows the code as it was when its values were read
//   fails_when=the file is read a second time: a line that was put in above moves the code, and the values stand on another
//   statement
//   seam=the file changes while the picture is taken; no_claim=how often a file changes during a Pause
test("dw debug show's page shows the code as show read it, though the file changed before the page was made", async () => {
  // Arrange
  const debugging = await pausedWithBrowser()
  const file = path.join(debugging.project, 'a.ts')
  const before = readFileSync(file, 'utf8')
  const changed = debugging.scratch.writeAt(
    path.join(debugging.scratch.folder, 'changed.ts'),
    `// a line put in above while the picture is taken\n${before}`,
  )
  debugging.scratch.program('screencapture', `printf png > "\${!#}"; cat '${changed}' > '${file}'`)
  // Act
  await show(debugging, '送信', '--no-note')
  // Assert
  const page = debugging.newestPage()
  const [, code = ''] = /^```ts\n([^]*?)^```$/m.exec(page) ?? []
  expect(readFileSync(file, 'utf8')).toContain('a line put in above')
  expect(code.split('\n')[2]).toBe('  send(count, apiKey)')
  expect(linesIn(page)).toContain('3: count = 3')
  expect(page).not.toContain('a line put in above')
})

// Value: protects=issue 59: the scratch folder of dw debug show, which holds the paused file's text, goes with the command
//   however that ends
//   fails_when=a tool call whose time ran out leaves a copy of a file of the user's project for good
//   seam=the process group is ended with TERM, as such a tool call is; no_claim=a process ended with KILL
test("dw debug show ended by a signal leaves no scratch folder with the paused file's text behind", async () => {
  // Arrange: the command stands in the middle of its picture, with the paused file read
  const debugging = await pausedWithBrowser()
  const { scratch } = debugging
  scratch.program('screencapture', 'sleep 20')
  scratch.program('node', `exec '${process.execPath}' "$@"`)
  debugging.hud.demonstrate()
  const args = ['debug', 'show', 's', '--title', '送信', '--meaning', debugging.meaning]
  const showing = scratch.start(args, { ownGroup: true })
  await eventually(() => scratch.calls('screencapture').length === 1, 15_000)
  const read = scratch.calls('node').find((call) => call.includes('--scratch')) ?? []
  const folder = read[read.indexOf('--scratch') + 1]!
  const hadPause = existsSync(path.join(folder, 'pause.json'))
  // Act
  process.kill(-showing.pid, 'SIGTERM')
  const { status } = await showing.done
  // Assert
  expect([hadPause, status, existsSync(folder)]).toEqual([true, 143, false])
  expect(debugging.kept('images')).toEqual([])
})

// Value: protects=what the agent wrote about the Pause, given as a heredoc: the page, the Note and their copies hold it
//   fails_when=only the values are shown, with status 0 and no word about the missing text
//   seam=a file as standard input, which is what a heredoc is; the step is refused, so the texts are written twice
test('dw debug show shows the meaning that comes on standard input, also when it writes the texts a second time', async () => {
  // Arrange
  const debugging = await DebugWalkthrough.paused()
  const { scratch } = debugging
  const file = scratch.writeAt(path.join(scratch.folder, 'heredoc.md'), 'カートを送る所です。\n')
  scratch.write('explain/run.json', 'not JSON')
  const args = ['show', 's', '--title', '送信', '--meaning', '/dev/stdin', '--no-shot']
  // Act
  const { status } = await debugging.start(args, { inputFrom: { file } }).done
  // Assert
  expect(debugging.newestPage()).toContain('カートを送る所です。')
  expect(noteText(debugging)).toContain('カートを送る所です。')
  expect(status).toBe(0)
})

// Value: protects=the picture of a page that was shown: the page in the archive of the Record still names it
//   fails_when=a dw explain --clear between the drawing and the end of dw debug show takes the picture out of the Record
test('dw debug show keeps the picture of a page that dw explain --clear archives before the command ends', async () => {
  // Arrange
  const debugging = await pausedWithBrowser()
  debugging.whenDrawn = async () => {
    debugging.whenDrawn = undefined
    await debugging.scratch.dw('explain', '--clear')
  }
  // Act
  const { status } = await show(debugging, '送信', '--no-note')
  // Assert
  expect(status).toBe(0)
  expect(debugging.kept('images')).toHaveLength(1)
})

/** Shows the Pause of a.ts:3 after the user chose the two switches, and gives what the agent and the reader got. */
async function shownWith(switches: Record<string, number>, ...more: string[]) {
  const debugging = await DebugWalkthrough.paused()
  const { scratch, meaning } = debugging
  scratch.write('settings.json', JSON.stringify(switches))
  const { status, output } = await debugging.debug(
    'show',
    's',
    '--title',
    '送信',
    '--meaning',
    meaning,
    ...more,
  )
  return {
    status,
    output,
    pages: debugging.kept('pages').filter((name) => name.endsWith('.md')).length,
    hasNote: debugging.noteIsThere(),
    // What the panel was asked last: `hide-pause …` puts the page behind the Explainer button
    asked: scratch.read('explain/visibility-request')?.split(' ')[0],
  }
}

// Value: protects=issue 354: a Pause is explained on what the user left switched on, and the page is in front when it is alone
//   fails_when=the banner comes while it is off, a page alone is hidden behind the Explainer button, or a page is made for an
//   Explainer that is off
//   no_claim=how the HUD draws them
test('dw debug show explains a Pause on the page alone, in front, while the banner is off, and on the banner alone while the Explainer is off', async () => {
  // Act
  const [asInstalled, both, bannerAlone] = await Promise.all([
    shownWith({}),
    shownWith({ 'note.on': 1 }),
    shownWith({ 'note.on': 1, 'explain.on': 0 }),
  ])
  // Assert
  expect(asInstalled).toMatchObject({ status: 0, pages: 1, hasNote: false, asked: undefined })
  expect(both).toMatchObject({ status: 0, pages: 1, hasNote: true, asked: 'hide-pause' })
  expect(bannerAlone).toMatchObject({ status: 0, pages: 0, hasNote: true })
})

// Value: protects=issue 354: with nothing to show a Pause on, the agent gets the place, the meaning and the values to write itself
//   fails_when=the command ends with 0 and nothing is on the screen, or the values are lost
test('dw debug show hands the agent the place, meaning and values of a Pause while every surface it asked for is off', async () => {
  // Act
  const [bothOff, noPage] = await Promise.all([shownWith({ 'explain.on': 0 }), shownWith({}, '--no-page')])
  // Assert
  for (const { status, output, pages, hasNote } of [bothOff, noPage]) {
    expect([status, pages, hasNote]).toEqual([78, 0, false])
    expect(output).toContain('paused: a.ts:3\nカートの中身をサーバーに送る行。')
    expect(output).toContain('count = 3')
  }
  expect(bothOff.output).toContain("dw debug show: Explainer and 説明バナー are OFF in the user's settings")
  expect(noPage.output).toContain("dw debug show: 説明バナー is OFF in the user's settings")
})

// Value: protects=issue 354: a banner switched off while the Pause is being shown leaves the user the page, in front
//   fails_when=the switches count as they were at the start: the page goes behind the Explainer button for a Note that is refused,
//   and nothing is on the screen
//   seam=the HUD switches the banner off as it draws the page; no_claim=the panel itself
test('dw debug show brings the page in front when the banner is switched off while the Pause comes up', async () => {
  // Arrange
  const debugging = await DebugWalkthrough.paused()
  const { scratch, meaning } = debugging
  scratch.write('settings.json', '{"note.on": 1}')
  debugging.whenDrawn = () => void scratch.write('settings.json', '{"note.on": 0}')
  // Act
  const { status } = await debugging.debug('show', 's', '--title', '送信', '--meaning', meaning)
  // Assert
  expect([status, debugging.noteIsThere()]).toEqual([0, false])
  expect(scratch.read('explain/visibility-request')).toBe('show')
  // The run never got the step, so neither the page nor the Record lists it
  expect(debugging.newestPage()).not.toContain('ステップ 1')
})

// Value: protects=issue 354: with the banner alone, one switched off during the read of the IDE still gets the agent the Pause
//   fails_when=the agent hears that the banner is off and has neither the place nor the values
//   seam=the HUD switches both off as it draws the page
test('dw debug show prints the Pause when the last surface is switched off while it comes up', async () => {
  // Arrange
  const debugging = await DebugWalkthrough.paused()
  const { scratch, meaning } = debugging
  scratch.write('settings.json', '{"note.on": 0}')
  debugging.whenDrawn = () => void scratch.write('settings.json', '{"note.on": 0, "explain.on": 0}')
  // Act
  const { status, output } = await debugging.debug('show', 's', '--title', '送信', '--meaning', meaning)
  // Assert
  expect(status).toBe(78)
  expect(output).toContain('paused: a.ts:3\nカートの中身をサーバーに送る行。')
  expect(output).toContain('Explainer and 説明バナー are OFF')
})
