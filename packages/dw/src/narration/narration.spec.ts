import { spawnSync } from 'node:child_process'
import { existsSync, linkSync, mkdirSync, readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'

import { expect, test } from 'vitest'

import { eventually, makeScratch, type Scratch } from '../testing/scratch.ts'
import { step } from './step.ts'

/** A section that is on: its name, its flow, its line on the bar and the first Note of its run of steps. */
function sectionIsOn(scratch: Scratch): Record<string, string> {
  scratch.write('step', 'kept')
  scratch.write('flow.txt', 'kept-flow\n')
  scratch.write('status.txt', 'A\n')
  scratch.write('activity-narration', '')
  scratch.write('explain/steps/1.md', 'first')
  for (const name of ['step', 'flow.txt', 'status.txt', 'activity-narration']) scratch.age(name, 3600)
  return section(scratch)
}

const section = (scratch: Scratch): Record<string, string> =>
  scratch.stamps('step', 'flow.txt', 'status.txt', 'activity-narration', 'explain/steps/1.md')

/** `chflags uchg`: macOS refuses to rename or remove the file. */
const lockFile = (file: string): void => void spawnSync('/usr/bin/chflags', ['uchg', file])

test('dw say puts the line on the status bar', async () => {
  // Arrange
  const scratch = makeScratch()
  // Act
  const { status } = await scratch.dw('say', '準備ができました')
  // Assert
  expect(status).toBe(0)
  expect(scratch.read('status.txt')).toBe('準備ができました\n')
})

// Value: protects=the Whole line warning for Japanese text in a C locale (#94)
//   fails_when=dw counts UTF-8 bytes, warns at 70 characters or truncates the line
//   no_claim=the width of a particular glyph on the Status bar
test.each([
  [70, ''],
  [71, 'dw say: this line has 71 characters and the bar shows about 70. The user can open the whole line.\n'],
])('dw say keeps %i Japanese characters and warns only above 70 in the C locale', async (length, warning) => {
  // Arrange
  const scratch = makeScratch()
  const sentence = '口'.repeat(length)
  // Act
  const { status, output } = await scratch.start(['say', sentence], { env: { LANG: 'C', LC_ALL: 'C' } }).done
  // Assert
  expect(status).toBe(0)
  expect(output).toBe(warning)
  expect(scratch.read('status.txt')).toBe(`${sentence}\n`)
})

const answer = (detail: string): string =>
  `dw: the line was not shown: a value is missing (${detail}). Say it again with the value in it\n`

// Value: protects=issue 127: dw say and dw step refuse a sentence with a missing value, say why, and leave the bar, the
//   section and the narration stamp as they were
//   fails_when=one line of the list is shown, the reason is a different rule's, or the section changes for dw step 行目
//   no_claim=the bar drawing a sentence it was given
test('dw say and dw step refuse a line with a missing value and leave the bar, the section and the narration stamp', async () => {
  // Arrange
  const scratch = makeScratch()
  const before = sectionIsOn(scratch)
  const refused = [
    ['empty 「」', '行目の材質に「」'],
    ['empty 「」', '3 行目の材質に「」'],
    ['starts with 行目', '行目の材質に「鉄」'],
    ['starts with つ目', 'つ目のタブを開きます'],
    ['starts with を', 'を開きます'],
    ['starts with a particle', 'の材質を変えます'],
    ['starts with a particle', 'に「鉄」を入れます'],
    ['starts with a particle', 'は次の画面です'],
    ['starts with a particle', 'も確認します'],
    ['starts with a particle', 'で開きます'],
    ['starts with a particle', 'と入力します'],
    ['starts with a particle', 'が表示されます'],
    ['starts with a particle', 'へ移動します'],
    ['empty 「」', '材質に「　」'],
    ['empty 「」', '「」は空欄を表します'],
    ['empty 「」', '材質に「\n」'],
  ]
  // Act
  const said = await Promise.all(refused.map(([, line]) => scratch.dw('say', line!)))
  const stepped = await scratch.dw('step', '行目')
  // Assert
  expect(said.map(({ status, output }) => [status, output])).toEqual(
    refused.map(([detail]) => [1, answer(detail!)]),
  )
  expect([stepped.status, stepped.output]).toEqual([1, answer('starts with 行目')])
  expect(section(scratch)).toEqual(before)
})

// Value: protects=the number of arguments of --flow; fails_when=invalid arguments change files or omit guidance
//   no_claim=the HUD's drawing
test.each([
  ['missing', ['C', '--flow']],
  ['surplus', ['C', '--flow', 'x → y', 'extra']],
])('dw step refuses a %s --flow argument without changing files', async (_kind, args) => {
  // Arrange
  const scratch = makeScratch()
  const before = sectionIsOn(scratch)
  // Act
  const { status, output } = await scratch.dw('step', ...args)
  // Assert
  expect([status, output]).toEqual([1, 'dw: step --flow needs the section and the flow\n'])
  expect(section(scratch)).toEqual(before)
})

// Value: protects=dw step with no section or a blank flow keeps the current run
//   fails_when=an omitted section becomes the flag, or a blank line clears the Notes before it
//   no_claim=the drawing of the steps
test.each([
  ['no arguments', []],
  ['empty section', ['']],
  ['blank section', [' \t\n']],
  ['empty section before --flow', ['', '--flow', 'x → y']],
  ['blank section before --flow', ['　', '--flow', 'x → y']],
  ['empty flow', ['B', '--flow', '']],
  ['blank flow', ['B', '--flow', ' \t　\n']],
  ['no section before --flow', ['--flow', 'x → y']],
])('dw step with %s leaves the previous section, flow and Note text alone', async (_missing, args) => {
  // Arrange
  const scratch = makeScratch()
  const before = sectionIsOn(scratch)
  // Act
  const { status, output } = await scratch.dw('step', ...args)
  // Assert
  expect(status).toBe(1)
  expect(output).not.toBe('')
  expect(section(scratch)).toEqual(before)
})

// Value: protects=Stop while dw step waits for the Notes' lock leaves the old run on screen
//   fails_when=only dw say checks Stop, after the section changed; seam=Stop is pressed while another dw holds the lock
test("Stop while dw step waits for the Notes' lock keeps the section, flow and first Note", async () => {
  // Arrange
  const scratch = makeScratch()
  const before = sectionIsOn(scratch)
  const release = scratch.hold('explain/.note-lock')
  const stepping = scratch.start(['step', 'B', '--flow', 'y → z'])
  await eventually(() => scratch.isHeld('bridge/bridge.lock'))
  // Act
  scratch.write('bridge/stop', 'on\n')
  release()
  const { status } = await stepping.done
  // Assert
  expect(status).toBe(130)
  expect(section(scratch)).toEqual(before)
})

// Value: protects=the section, flow and first Note stay together when the old flow cannot move
//   fails_when=the new name is published before the old flow has gone; seam=macOS's user immutable flag
//   no_claim=a volume that is not there
test('dw step leaves the section, flow and Note together when macOS locks flow.txt', async () => {
  // Arrange
  const scratch = makeScratch()
  const before = sectionIsOn(scratch)
  lockFile(scratch.at('flow.txt'))
  // Act
  const { status } = await scratch.dw('step', 'B', '--flow', 'y → z')
  // Assert
  expect(status).toBe(1)
  expect(section(scratch)).toEqual(before)
})

// Value: protects=issue 131, the section's flow stays, and issue 132, a sentence is marked old
//   fails_when=flow.txt differs from the bar's sentence, a step without --flow leaves the file, or a refused flow changes
//   the section
//   no_claim=the bar showing the flow after two minutes (U372, W183)
test("dw step --flow writes the section's flow and the bar's sentence, and a later step removes the flow", async () => {
  // Arrange
  const scratch = makeScratch()
  sectionIsOn(scratch)
  // Act
  const refused = await scratch.dw('step', 'C', '--flow', '行目')
  const kept = [scratch.read('step'), scratch.read('flow.txt')]
  const withFlow = await scratch.dw('step', 'A', '--flow', 'x → y')
  const written = [scratch.read('step'), scratch.read('flow.txt'), scratch.read('status.txt')]
  const without = await scratch.dw('step', 'B')
  // Assert
  expect([refused.status, ...kept]).toEqual([1, 'kept', 'kept-flow\n'])
  expect([withFlow.status, ...written]).toEqual([0, 'A', '【A】 x → y\n', '【A】 x → y\n'])
  expect([without.status, scratch.read('step'), scratch.read('flow.txt')]).toEqual([0, 'B', undefined])
})

// Value: protects=dw step reports a line that could not be written
//   fails_when=a line nobody saw enters narration.log, or the step succeeds; no_claim=the HUD's drawing
test('dw step reports the failed status write without changing the section, flow, Notes or log', async () => {
  // Arrange: a folder refuses the write whatever the account may do
  const scratch = makeScratch()
  scratch.write('step', 'B')
  scratch.write('flow.txt', 'old flow\n')
  scratch.write('explain/steps/kept', 'previous step\n')
  scratch.write('narration.log', '10:00:00 A\n')
  mkdirSync(scratch.at('status.txt'))
  // Act
  const { status, output } = await scratch.dw('step', 'C', '--flow', 'unseen line')
  // Assert
  expect(status).toBe(1)
  expect(output).toContain('status.txt could not be written')
  expect(scratch.read('narration.log')).toBe('10:00:00 A\n')
  expect([scratch.read('step'), scratch.read('flow.txt')]).toEqual(['B', 'old flow\n'])
  expect(scratch.read('explain/steps/kept')).toBe('previous step\n')
})

// Value: protects=the previous section when the finished line cannot take its place
//   fails_when=the refused section keeps its name, or loses the old flow or the run of Notes
//   seam=macOS's user immutable flag on status.txt; no_claim=another writer that replaces the same file
test('dw step restores the section and flow when the completed sentence cannot be published', async () => {
  // Arrange
  const scratch = makeScratch()
  const before = sectionIsOn(scratch)
  lockFile(scratch.at('status.txt'))
  // Act
  const { status, output } = await scratch.dw('step', 'C', '--flow', 'unseen line')
  // Assert
  expect(status).toBe(1)
  expect(output).toContain('status.txt could not be written')
  const { 'activity-narration': _stamp, ...sectionBefore } = before
  expect(section(scratch)).toMatchObject(sectionBefore)
})

// Value: protects=dw step reports a flow that could not be written and keeps the new sentence
//   fails_when=the old flow survives, or the caller sees success
//   seam=a locked file that comes to flow.txt while the step waits for a HUD; no_claim=real disk errors
test('dw step reports a failed flow write and keeps the new sentence without the old flow', async () => {
  // Arrange: the step stands still after it took the old flow away, as it waits for a launch of the HUD
  const scratch = makeScratch()
  scratch.own()
  scratch.write('flow.txt', 'old flow\n')
  const release = scratch.hold('build.lock')
  const stepping = scratch.start(['step', 'D', '--flow', 'x → y'])
  await eventually(() => scratch.read('step') === 'D')
  // Act
  lockFile(scratch.write('flow.txt', ''))
  scratch.hud()
  release()
  const { status, output } = await stepping.done
  // Assert
  expect(status).toBe(1)
  expect(output).toContain('flow.txt could not be written')
  expect([scratch.read('step'), scratch.read('status.txt')]).toEqual(['D', '【D】 x → y\n'])
})

// Value: protects=the section's flow belongs to that section even as other calls arrive
//   fails_when=a dw start or dw end changes the section or the flow while dw step is at work
//   seam=dw step holds bridge.lock while it waits for the Notes' lock
test.each(['start', 'end'])(
  'dw %s leaves the section and flow intact while dw step publishes the flow',
  async (lifecycle) => {
    // Arrange
    const scratch = makeScratch()
    // The start looks for its programs before it asks for the lock
    scratch.program('agent-desktop', 'exit 0')
    const before = sectionIsOn(scratch)
    const release = scratch.hold('explain/.note-lock')
    const stepping = scratch.start(['step', 'A', '--flow', 'x → y'])
    await eventually(() => scratch.isHeld('bridge/bridge.lock'))
    // Act
    const { status, output } = await scratch.start([lifecycle], { env: { DW_LOCK_WAIT: '0' } }).done
    const meanwhile = section(scratch)
    release()
    await stepping.done
    // Assert
    expect(status).toBe(1)
    expect(output).toContain('being changed by another dw')
    expect(meanwhile).toEqual(before)
  },
)

// Value: protects=the section's flow belongs to that section even as other calls arrive
//   fails_when=the latest dw say becomes the flow, or a second dw step can change the section before the first is done
test('another line changes the sentence while a second section waits for the first flow', async () => {
  // Arrange
  const scratch = makeScratch()
  const release = scratch.hold('explain/.note-lock')
  const stepping = scratch.start(['step', 'A', '--flow', 'x → y'])
  await eventually(() => scratch.isHeld('bridge/bridge.lock'))
  // Act
  const second = await scratch.start(['step', 'B'], { env: { DW_LOCK_WAIT: '0' } }).done
  release()
  const first = await stepping.done
  const said = await scratch.dw('say', 'later')
  // Assert
  expect(second.status).toBe(1)
  expect(second.output).toContain('being changed by another dw')
  expect([first.status, said.status]).toEqual([0, 0])
  expect([scratch.read('status.txt'), scratch.read('flow.txt')]).toEqual(['【A】 later\n', '【A】 x → y\n'])
})

// Value: protects=the flow of a section when another line comes right behind the section's own
//   fails_when=the line on the bar becomes the flow; why_new=the case above says its line after the step has ended
//   seam=the step reads the clock once its own sentence is on the bar, and the other dw say runs at that moment
test('a line that another dw say writes while dw step publishes its flow does not become the flow', async () => {
  // Arrange
  const scratch = makeScratch()
  let between: string | undefined
  const { dw } = scratch.call({
    now: () => {
      if (between === undefined && scratch.read('status.txt') === '【A】 x → y\n') {
        const say = [path.join(scratch.plugin, 'scripts/dw'), 'say', 'later']
        spawnSync('/bin/bash', say, { env: scratch.env as NodeJS.ProcessEnv })
        between = scratch.read('status.txt')
      }
      return Date.now()
    },
  })
  // Act
  const status = await step(dw, ['A', '--flow', 'x → y'])
  // Assert
  expect([status, between]).toEqual([0, '【A】 later\n'])
  expect([scratch.read('status.txt'), scratch.read('flow.txt')]).toEqual(['【A】 later\n', '【A】 x → y\n'])
})

test('the next section without a flow clears the previous flow once publication finishes', async () => {
  // Arrange
  const scratch = makeScratch()
  await scratch.dw('step', 'A', '--flow', 'x → y')
  // Act
  const { status } = await scratch.dw('step', 'B')
  // Assert
  expect(status).toBe(0)
  expect(scratch.read('flow.txt')).toBeUndefined()
})

// Value: protects=a flow that has nowhere to go fails before any write; fails_when=a folder receives the file
//   no_claim=other disk errors
test('dw step refuses a directory at flow.txt without writing inside it or changing the section or Status bar', async () => {
  // Arrange
  const scratch = makeScratch()
  scratch.write('step', 'B')
  scratch.write('status.txt', 'A\n')
  mkdirSync(scratch.at('flow.txt'))
  const before = scratch.stamps('step', 'status.txt')
  // Act
  const { status } = await scratch.dw('step', 'C', '--flow', 'x → y')
  // Assert
  expect(status).toBe(1)
  expect(scratch.stamps('step', 'status.txt')).toEqual(before)
  expect(readdirSync(scratch.at('flow.txt'))).toEqual([])
})

// Value: protects=issue 127: a sentence that has its value is shown, one that starts with a hiragana word, a price or an
//   unexpanded $ too
//   fails_when=the rules grow to refuse one of these; no_claim=the bar's drawing
test('dw say shows a line that has its value', async () => {
  // Arrange
  const lines = [
    '3 行目の材質に「鉄」',
    '表が全部見えるよう、表示を 75% にします（View → Zoom…）',
    'Safari を開きます',
    '次の場所を開きます',
    '材質に「ステンレス」',
    '「続ける」で進みます',
    'では、次に進みます',
    'について説明します',
    'はじめて開きます',
    'は行の文字を確認します',
    'もちろん確認します',
    'もう一度開きます',
    'とりあえず保存します',
    'できあがった表を確認します',
    'で、次の画面に移ります',
    'はーい、開きます',
    '図面の一括編集',
    '表示を $DW で行います',
    '値は $2 のまま',
    '料金は $20 です',
    'にします',
  ]
  // Act
  const shown = await Promise.all(
    lines.map(async (line) => {
      const scratch = makeScratch()
      const { status } = await scratch.dw('say', line)
      return [status, scratch.read('status.txt')]
    }),
  )
  // Assert
  expect(shown).toEqual(lines.map((line) => [0, `${line}\n`]))
})

// Value: protects=a heard Japanese word that begins with a kana which is a particle too
//   fails_when=dw step takes the name of a kana row for a missing value; no_claim=parsing Japanese grammar
test('dw step accepts a flow beginning with は行', async () => {
  // Arrange
  const scratch = makeScratch()
  // Act
  const { status } = await scratch.dw('step', '文字', '--flow', 'は行の文字を確認します')
  // Assert
  expect(status).toBe(0)
  expect(scratch.read('flow.txt')).toBe('【文字】 は行の文字を確認します\n')
})

/** A walkthrough whose demonstration is on, in the section 並べ替え. */
function demonstrationIsOn(): { scratch: Scratch; hud: ReturnType<Scratch['hud']> } {
  const scratch = makeScratch()
  scratch.own()
  const hud = scratch.hud()
  hud.demonstrate()
  scratch.write('step', '並べ替え')
  scratch.write('status.txt', '前の説明\n')
  return { scratch, hud }
}

// Value: protects=issue 130, the Caption is visible at this target before the next click
//   fails_when=dw accepts an old acknowledgment, or loses the sentence; no_claim=the panel's place (the acting check)
test('dw say --near waits for this Caption and keeps only the sentence beside the target', async () => {
  // Arrange: a reader has the earlier line open
  const { scratch, hud } = demonstrationIsOn()
  hud.showsCaptions = false
  const reader = scratch.at('status-reader')
  linkSync(scratch.at('status.txt'), reader)
  scratch.write('bridge/caption-shown', 'old')
  // Act
  const saying = scratch.start(['say', '--near', '-40.5,82,36,21', '金額で並べ替えます'])
  const request = JSON.parse(await eventually(() => scratch.read('bridge/caption.json'))) as Record<
    string,
    unknown
  >
  await new Promise((resolve) => setTimeout(resolve, 200))
  const waits = saying.output()
  hud.showsCaptions = true
  const { status } = await saying.done
  // Assert
  expect(waits).toBe('')
  expect(status).toBe(0)
  expect(request).toMatchObject({
    demonstration: scratch.read('bridge/demonstration'),
    anchor: [-40.5, 82, 36, 21],
    text: '金額で並べ替えます',
  })
  expect(scratch.read('bridge/caption-shown')).toBe(request['id'])
  expect(scratch.read('status.txt')).toBe('【並べ替え】 金額で並べ替えます\n')
  expect(readFileSync(reader, 'utf8')).toBe('前の説明\n')
})

// Value: protects=issue 130: a bad target or a missing sentence replaces neither the line nor the Caption on screen
//   fails_when=a refused call writes or removes caption.json, or the line
//   why_new=the rows compared the line alone (issue 173); no_claim=the panel on screen (the acting check)
test.each(['1,2,3', '1,2,-1,4', '1,2,3,0', '1,2,bad,4'])(
  'dw say --near refuses %s before changing the line or the Caption',
  async (rectangle) => {
    // Arrange
    const { scratch } = demonstrationIsOn()
    await scratch.dw('say', '--near', '1,2,3,4', '金額で並べ替えます')
    const before = scratch.stamps('status.txt', 'bridge/caption.json')
    // Act
    const { status, output } = await scratch.dw('say', '--near', rectangle, '次の操作です')
    // Assert
    expect(status).toBe(1)
    expect(output).toContain('X,Y,W,H')
    expect(scratch.stamps('status.txt', 'bridge/caption.json')).toEqual(before)
  },
)

// Value: protects=issue 130, a Caption needs a visible sentence also when it holds full-width blanks
//   fails_when=a blank sentence becomes a Caption or takes the one before away
test('dw say --near refuses a blank sentence without replacing the Caption or the Status bar', async () => {
  // Arrange
  const { scratch } = demonstrationIsOn()
  await scratch.dw('say', '--near', '1,2,3,4', '金額で並べ替えます')
  const before = scratch.stamps('status.txt', 'bridge/caption.json')
  // Act
  const { status, output } = await scratch.dw('say', '--near', '1,2,3,4', ' \t　 ')
  // Assert
  expect(status).toBe(1)
  expect(output).toContain('X,Y,W,H')
  expect(scratch.stamps('status.txt', 'bridge/caption.json')).toEqual(before)
})

test('dw say --near with no sentence is refused and leaves the Caption and the line', async () => {
  // Arrange
  const { scratch } = demonstrationIsOn()
  await scratch.dw('say', '--near', '1,2,3,4', '金額で並べ替えます')
  const before = scratch.stamps('status.txt', 'bridge/caption.json')
  // Act
  const { status } = await scratch.dw('say', '--near', '1,2,3,4')
  // Assert
  expect(status).toBe(1)
  expect(scratch.stamps('status.txt', 'bridge/caption.json')).toEqual(before)
})

// Value: protects=issue 130: an ordinary dw say takes the Caption of the step before away
//   fails_when=caption.json stays, so the old sentence stays beside its target; no_claim=the HUD hiding the panel
test('ordinary dw say clears the previous Caption', async () => {
  // Arrange
  const { scratch } = demonstrationIsOn()
  await scratch.dw('say', '--near', '1,2,3,4', '金額で並べ替えます')
  // Act
  const { status } = await scratch.dw('say', '取り込みます')
  // Assert
  expect(status).toBe(0)
  expect(scratch.read('bridge/caption.json')).toBeUndefined()
  expect(scratch.read('status.txt')).toBe('【並べ替え】 取り込みます\n')
})

// Value: protects=issue 130, a Caption must fit beside its target, while the Whole line can open
//   fails_when=the length counts UTF-8 bytes or the section, or a refusal replaces the Caption; no_claim=the panel's size
test('dw say --near accepts 70 Japanese characters and leaves the previous Caption in place at 71', async () => {
  // Arrange
  const { scratch } = demonstrationIsOn()
  const longest = '口'.repeat(70)
  // Act
  const fits = await scratch.dw('say', '--near', '1,2,3,4', longest)
  const before = scratch.stamps('bridge/caption.json')
  const tooLong = await scratch.dw('say', '--near', '1,2,3,4', `${longest}外`)
  // Assert
  expect([fits.status, tooLong.status]).toEqual([0, 1])
  expect(tooLong.output).toContain('70 characters')
  expect(scratch.read('status.txt')).toBe(`【並べ替え】 ${longest}\n`)
  expect(scratch.stamps('bridge/caption.json')).toEqual(before)
})

test('ordinary dw say warns at 71 characters and keeps the Whole line', async () => {
  // Arrange
  const { scratch } = demonstrationIsOn()
  const line = `${'口'.repeat(70)}外`
  // Act
  const { status, output } = await scratch.dw('say', line)
  // Assert
  expect(status).toBe(0)
  expect(output).toContain('71 characters')
  expect(scratch.read('status.txt')).toBe(`【並べ替え】 ${line}\n`)
})

test('dw say --near reports and withdraws a Caption the HUD could not show', async () => {
  // Arrange
  const { scratch, hud } = demonstrationIsOn()
  hud.showsCaptions = false
  // Act
  const { status, output } = await scratch.dw('say', '--near', '1,2,3,4', '金額を確認します')
  // Assert
  expect(status).toBe(1)
  expect(output).toContain('the HUD could not show the Caption')
  expect(scratch.read('bridge/caption.json')).toBeUndefined()
})

// Value: protects=a Caption that is written out one character at a time is waited for, and without the setting a bad place is
// said as soon as before; fails_when=the click is refused while the sentence is being written, or every bad place costs a
// second more; no_claim=how long the HUD writes (W372)
test('dw say --near waits a second longer while the HUD writes its text out', async () => {
  // Arrange
  const { scratch, hud } = demonstrationIsOn()
  hud.showsCaptions = false
  const timed = async () => {
    const began = Date.now()
    await scratch.dw('say', '--near', '1,2,3,4', '金額を確認します')
    return Date.now() - began
  }
  // Act
  const usual = await timed()
  scratch.write('settings.json', '{"text.stream":1}')
  const writing = await timed()
  // Assert
  expect(usual).toBeGreaterThanOrEqual(1500)
  expect(writing - usual).toBeGreaterThan(500)
})

test('Stop interrupts dw say --near while it waits for the Caption', async () => {
  // Arrange
  const { scratch, hud } = demonstrationIsOn()
  hud.showsCaptions = false
  const saying = scratch.start(['say', '--near', '1,2,3,4', '金額を確認します'])
  await eventually(() => scratch.read('bridge/caption.json'))
  // Act
  scratch.write('bridge/stop', 'on\n')
  const { status } = await saying.done
  // Assert
  expect(status).toBe(130)
})

// Value: protects=issue 80: a command that has to start the HUD again stops when the HUD cannot be built
//   fails_when=dw say ends with 0 and no HUD, and each later command compiles again
//   no_claim=what the real Swift compiler says
test('dw say stops with 3 when the HUD it has to relaunch cannot be built', async () => {
  // Arrange
  const scratch = makeScratch()
  scratch.own()
  scratch.program('swiftc', "echo 'error: bad source' >&2; exit 1")
  scratch.program('python3', 'mkdir -p "$3" && echo "{}" > "$3/sounds.json"')
  // Act
  const { status, output } = await scratch.dw('say', '次の手順へ進みます')
  // Assert
  expect(status).toBe(3)
  expect(output).toContain('error: bad source')
  expect(output).toContain('Fix:')
  expect(existsSync(scratch.at('hud.pid'))).toBe(false)
})

/** A walkthrough in a section with its flow, whose HUD is gone and cannot be built. */
function hudIsBroken(): Scratch {
  const scratch = makeScratch()
  scratch.own()
  scratch.program('swiftc', "echo 'error: bad source' >&2; exit 1")
  scratch.program('python3', 'mkdir -p "$3" && echo "{}" > "$3/sounds.json"')
  scratch.write('step', '前の章')
  scratch.write('flow.txt', '前の流れ')
  return scratch
}

const stages = (scratch: Scratch): string[] =>
  readdirSync(scratch.state).filter((name) => name.startsWith('.section.'))

// Value: protects=a section, its run of steps and its flow stay together (issues 81, 131) when dw step has to start a HUD
//   that cannot be built
//   fails_when=dw step never puts back what it staged: the new section stands without its flow, and its folder is left
//   no_claim=a change of section with a HUD that runs
test('dw step with a HUD that cannot be rebuilt ends with 3 and leaves the section and its flow as they were', async () => {
  // Arrange
  const scratch = hudIsBroken()
  // Act
  const { status } = await scratch.dw('step', '次の章', '--flow', '一→二')
  // Assert
  expect(status).toBe(3)
  expect([scratch.read('step'), scratch.read('flow.txt')]).toEqual(['前の章', '前の流れ'])
  expect(stages(scratch)).toEqual([])
})

// Value: protects=the same when Stop ends the dw say inside dw step
//   fails_when=its Stop check ends dw step with the section staged
//   seam=Stop is pressed after dw step's own two looks and before the one of its dw say, which no program can time
test('dw step that Stop ends inside its dw say ends with 130 and leaves the section and its flow as they were', async () => {
  // Arrange
  const scratch = makeScratch()
  scratch.write('step', '前の章')
  scratch.write('flow.txt', '前の流れ')
  const { dw } = scratch.call()
  mkdirSync(dw.paths.bridge, { recursive: true })
  let looks = 0
  Object.defineProperty(dw.env, 'DW_WAIT_OWNER', {
    // Every look at Stop asks for the waiter first
    get: () => {
      looks++
      if (looks === 3) scratch.write('bridge/stop', 'on\n')
      return undefined
    },
  })
  // Act
  const status = await step(dw, ['次の章', '--flow', '一→二'])
  // Assert
  expect([looks, status]).toEqual([3, 130])
  expect([scratch.read('step'), scratch.read('flow.txt')]).toEqual(['前の章', '前の流れ'])
  expect(stages(scratch)).toEqual([])
})

test('dw step starts a section: the status bar prefix and a journal heading', async () => {
  // Arrange
  const scratch = makeScratch()
  scratch.record('steps')
  // Act
  const { status } = await scratch.dw('step', '設定')
  // Assert
  expect(status).toBe(0)
  expect(scratch.read('status.txt')).toBe('【設定】 設定\n')
  expect(scratch.journal('steps').split('\n')).toContain('## 設定')
})

// Value: protects=issue 96: what only shows something on the HUD is shown also while the user types a message, and Stop still
//   ends each of the four before it writes anything
//   fails_when=one of them waits at the typing check (the answer to a question waited 100 s there and was dropped when the
//   user's next message was sent), Stop no longer ends one, or one writes what it was given although Stop is on
//   no_claim=the HUD drawing them while its Mirror has the keyboard (the acting check), and dw note --code, which waits
test('dw say, dw step, dw note and dw explain show what they were given while the user types a message, and stop still ends them', async () => {
  // Arrange: the HUD does not report the Note and the page, so that these two end with 3 once they are written
  const scratch = makeScratch()
  scratch.own()
  scratch.hud().typing(true)
  scratch.program('curl', 'exit 22')
  const page = scratch.writeAt(`${scratch.folder}/page.md`, '# 答え\n\n本文\n')
  const show = async (): Promise<[number, boolean | string | undefined][]> => {
    const said = await scratch.dw('say', '答えを右のページに出しました')
    const line = scratch.read('status.txt')
    const stepped = await scratch.dw('step', '答えの節')
    const [noted, explained] = await Promise.all([
      scratch.dw('note', 'メモの本文', '--title', '答え'),
      scratch.dw('explain', page),
    ])
    return [
      [said.status, line],
      [stepped.status, scratch.read('step')],
      [noted.status, noted.stdout.includes('note: written')],
      [explained.status, existsSync(scratch.at('explain/pages/001.html'))],
    ]
  }
  // Act
  const typing = await show()
  const before = scratch.stamps(
    'status.txt',
    'step',
    'narration.log',
    'explain/note.json',
    'explain/index.json',
  )
  scratch.write('bridge/stop', 'on\n')
  const stopped = await show()
  // Assert
  expect(typing).toEqual([
    [0, '答えを右のページに出しました\n'],
    [0, '答えの節'],
    [3, true],
    [3, true],
  ])
  expect(stopped.map(([status]) => status)).toEqual([130, 130, 130, 130])
  expect(
    scratch.stamps('status.txt', 'step', 'narration.log', 'explain/note.json', 'explain/index.json'),
  ).toEqual(before)
})
