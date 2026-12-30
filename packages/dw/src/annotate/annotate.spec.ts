import { readdirSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'

import { expect, test } from 'vitest'

import type { StandInHud } from '../testing/hud.ts'
import { eventually, makeScratch, type Scratch } from '../testing/scratch.ts'
import { readyToStart, succeeds } from '../testing/walkthrough.ts'
import { list } from '../windows/standIns.ts'
import { annotate } from './command.ts'

/** What this HUD answers a request with, by its text; undefined: nothing yet. */
type Answer = (text: string) => Record<string, unknown> | undefined

interface Annotating {
  scratch: Scratch
  hud: StandInHud
  /** The requests it took, in their order. */
  requests: Record<string, unknown>[]
}

const filesOf = (folder: string): string[] => {
  try {
    return readdirSync(folder).toSorted()
  } catch {
    return []
  }
}

/** A walkthrough whose HUD takes the requests of dw annotate and answers each with a receipt, as the real one does. */
function hudAnnotates(answer: Answer = () => ({ state: 'done', drawn: 1, written: 1 })): Annotating {
  const scratch = makeScratch()
  scratch.own()
  const requests: Record<string, unknown>[] = []
  const open = new Set<Record<string, unknown>>()
  const hud = scratch.hud().also(() => {
    for (const name of filesOf(scratch.at('bridge/annotate')).filter((one) => one.endsWith('.json'))) {
      const request = JSON.parse(scratch.read(`bridge/annotate/${name}`) || '{}')
      requests.push(request)
      open.add(request)
      // Taken: the HUD removes the file, and answers in the receipt alone from here on
      rmSync(scratch.at('bridge/annotate', name))
    }
    for (const request of open) {
      const receipt = answer(String(request['text']))
      if (!receipt) continue
      const whole = { id: request['id'], drawn: 0, written: 0, missing: [], state: 'writing', ...receipt }
      scratch.write(`bridge/annotate-shown/${String(request['id'])}.json`, JSON.stringify(whole))
      if (whole.state !== 'writing') open.delete(request)
    }
  })
  return { scratch, hud, requests }
}

const TWO = '@"Save"\n保存はここです\n\n@300,400,84,26\nこの列で\n並べ替えます\n'

// Value: protects=issue 319: the agent hands over several places in one call and hears when the last one was read
//   fails_when=a line is lost on the way, the command ends before the words were read, or its receipt stays behind
//   seam=a stand-in HUD; no_claim=what is drawn (W374 to W385)
test('dw annotate hands a script to the HUD and ends when the last words were read', async () => {
  // Arrange
  const { scratch, requests } = hudAnnotates()
  scratch.record()
  const file = scratch.write('places.md', TWO)
  // Act
  const { status, output } = await scratch.dw('annotate', '--in', 'w-42', file)
  // Assert
  expect([status, output]).toEqual([0, ''])
  expect(requests).toEqual([{ v: 1, id: expect.any(String), text: TWO, window: 42 }])
  expect(filesOf(scratch.at('bridge/annotate-shown'))).toEqual([])
  expect(scratch.journal()).toContain('✎ 2 個の Annotation：保存はここです')
})

// Value: protects=a short answer to "where is it?" is one command; fails_when=the rectangle or a word is lost
test('dw annotate --near shows one beside a rectangle, and standard input gives a script', async () => {
  // Arrange
  const { scratch, requests } = hudAnnotates()
  // Act
  const near = await scratch.dw('annotate', '--near', '300,400,84,26', 'この列で', '並べ替えます')
  const piped = await scratch.start(['annotate', '-'], { input: TWO }).done
  // Assert
  expect([near.status, piped.status]).toEqual([0, 0])
  expect(requests.map(({ text }) => text)).toEqual(['@300,400,84,26\nこの列で 並べ替えます', TWO])
})

// Value: protects=a script that cannot be shown costs one round: every mistake is named and nothing is shown
//   fails_when=the HUD gets half a script, or only the first mistake is named
test('dw annotate names every line that cannot be shown, and shows nothing', async () => {
  // Arrange
  const { scratch, requests } = hudAnnotates()
  const script = [
    '@over there',
    'ここです',
    '@e13',
    'ここです',
    '@x10,20',
    'ここです',
    '@300,400,0,26',
    'ここです',
    '@"Save"',
    '@"Run"',
    'この行は、全角で二十八文字という一行の長さを、はっきりと超えています',
    '一',
    '二',
    '三',
    '四',
    '@"Close"',
    'ここを押すと、',
    '「」を閉じます',
    'は閉じます',
  ].join('\n')
  // Act
  const wrong = await scratch.start(['annotate', '-'], { input: script }).done
  const many = await scratch.start(['annotate', '-'], { input: '@"Save"\nここ\n'.repeat(13) }).done
  const usage = await Promise.all(
    [
      ['annotate'],
      ['annotate', '--near', '1,2,3,4'],
      ['annotate', '--in', 'Sheet', '-'],
      ['annotate', '--in', 'w-1', '--shot', 'a.png', '-'],
      ['annotate', '--fast', '-'],
    ].map((args) => scratch.dw(...args)),
  )
  // Assert
  expect([wrong.status, wrong.stderr]).toEqual([
    2,
    `dw annotate: nothing was shown:
  Annotation 1 (@over there): a target is @"<name>", @X,Y,W,H, @p<page>.b<block> or, with --shot, @xX,Y
  Annotation 2 (@e13): e and m numbers are for a Side question; name the element: @"<name>"
  Annotation 3 (@x10,20): a pixel needs --shot <png>
  Annotation 4 (@300,400,0,26): its width and height have to be positive
  Annotation 5 (@"Save"): it has no words
  Annotation 6 (@"Run"): 5 lines, 4 at most
  Annotation 6 (@"Run"): a line is 34 full-width characters wide, 28 at most: この行は、全角で二十八文字という一行の長さを、はっきりと超えています
  Annotation 7 (@"Close"): a value is missing (empty 「」)
`,
  ])
  expect([many.status, many.stderr]).toEqual([
    2,
    'dw annotate: nothing was shown:\n  13 Annotations: 12 at most\n',
  ])
  expect(usage.map(({ status }) => status)).toEqual([2, 2, 2, 2, 2])
  expect(usage[0]?.stderr).toContain('usage: dw annotate')
  expect(requests).toEqual([])
})

// Value: protects=the agent can correct a wrong name at once, and does not change a right one because its app has just started
//   (issue 342); fails_when=a target that was not shown is not said, the reason or the names like it are lost, or the HUD's
//   `asleep` reads as "not found"; no_claim=when the HUD says `asleep` (U686 to U689, the VM)
test('dw annotate ends with 1 and names each target that was not shown, with names like it', async () => {
  // Arrange
  const missing = [
    { line: '@"Split"', why: 'notFound', near: ['Split Editor Right', 'Split Editor Down'] },
    { line: '@"Go to Shipping"', why: 'asleep', near: [] },
    { line: '@"Total"', why: 'outOfView', near: [] },
    { line: '@9000,2,3,4', why: 'outOfView', near: [] },
    { line: '@1,2,3,4', why: 'noPlace', near: [] },
    { line: '@"Run"', why: 'covered', near: [] },
    { line: '@"Close"', why: 'gone', near: [] },
  ]
  const { scratch } = hudAnnotates(() => ({ state: 'done', drawn: 1, written: 1, missing }))
  // Act
  const { status, stderr } = await scratch.dw('annotate', '--near', '1,2,3,4', 'ここです')
  // Assert
  expect([status, stderr]).toEqual([
    1,
    `dw annotate: 7 not shown:
  @"Split": not found. Names like it: @"Split Editor Right", @"Split Editor Down"
  @"Go to Shipping": its app does not say yet what is on its page: try again in a few seconds
  @"Total": out of view, and outside a demonstration no other app is scrolled
  @9000,2,3,4: it lies outside the display, or under the menu bar, the Status bar or the Dock
  @1,2,3,4: no free place for its words beside it
  @"Run": another window or a surface of the HUD lies over it
  @"Close": it left the screen before its words were written
`,
  ])
})

// Value: protects=the main agent and another command can both ask; fails_when=one writes over the other's request, or takes
//   its receipt and ends too early
test('two calls at once each have a request and a receipt of their own', async () => {
  // Arrange: the second one is done, the first one is still written
  let isOver = false
  const { scratch, requests } = hudAnnotates((text) =>
    text.includes('一つ目') && !isOver ? { drawn: 1 } : { state: 'done', drawn: 1, written: 1 },
  )
  // Act
  const first = scratch.start(['annotate', '--near', '1,2,3,4', '一つ目'])
  const second = await scratch.dw('annotate', '--near', '5,6,7,8', '二つ目')
  const hasEnded = await Promise.race([
    first.done.then(() => true),
    new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 300)),
  ])
  isOver = true
  const { status } = await first.done
  // Assert
  expect([second.status, hasEnded, status]).toEqual([0, false, 0])
  expect(new Set(requests.map(({ id }) => id)).size).toBe(2)
})

// Value: protects=the agent goes on with its work while the words are read; fails_when=--no-wait waits, or ends before the
//   first words are there and hides that they never came
test('dw annotate --no-wait ends once the first Annotation began or was found missing', async () => {
  // Arrange
  let hasBegun = false
  const begun = hudAnnotates(() => ({ state: 'writing', drawn: hasBegun ? 1 : 0 }))
  const missing = hudAnnotates(() => ({
    state: 'writing',
    missing: [{ line: '@"X"', why: 'notFound', near: [] }],
  }))
  // Act
  const waiting = begun.scratch.start(['annotate', '--no-wait', '--near', '1,2,3,4', 'ここです'])
  await eventually(() => begun.requests[0])
  const hasEnded = await Promise.race([
    waiting.done.then(() => true),
    new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 300)),
  ])
  hasBegun = true
  const one = await waiting.done
  const other = await missing.scratch.dw('annotate', '--no-wait', '--near', '1,2,3,4', 'ここです')
  // Assert
  expect([hasEnded, one.status, other.status]).toEqual([false, 0, 1])
  expect(filesOf(begun.scratch.at('bridge/annotate')).filter((name) => name.endsWith('.cancel'))).toEqual([])
})

/** One gray pixel. */
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGNoAAAAggCBd81ytgAAAABJRU5ErkJggg==',
  'base64',
)

// Value: protects=the agent points at what it sees in a picture, also after the window was moved
//   fails_when=the pixel is counted from where the window was, or a window of another size is taken
test('dw annotate --shot counts pixels in the picture, from where its window is now', async () => {
  // Arrange: the window was moved by 40 pt since the picture
  const { scratch, requests } = hudAnnotates()
  const windowAt = (x: number, width: number): string =>
    list({
      id: 'w-1928',
      app_name: 'Sheet',
      pid: 71,
      visible: true,
      is_focused: false,
      bounds: { x, y: 60, width, height: 801 },
    })
  const png = scratch.at('window.png')
  writeFileSync(png, PNG)
  const kept = {
    id: 'w-1928',
    pid: 71,
    bounds: { x: 100, y: 60, width: 1600, height: 801 },
    pixels: [1, 1],
  }
  writeFileSync(`${png}.json`, JSON.stringify(kept))
  const script = scratch.write('places.md', '@x0,0\nここです\n')
  // Act
  scratch.program('agent-desktop', `echo '${windowAt(140, 1600)}'`)
  const moved = await scratch.dw('annotate', '--shot', png, script)
  scratch.program('agent-desktop', `echo '${windowAt(140, 900)}'`)
  const resized = await scratch.dw('annotate', '--shot', png, script)
  // Assert
  expect(moved).toMatchObject({ status: 0, output: '' })
  expect(requests).toEqual([
    expect.objectContaining({
      window: 1928,
      shot: { width: 1, height: 1, frame: [140, 60, 1600, 801] },
    }),
  ])
  expect(resized.status).toBe(1)
  expect(resized.stderr).toContain('the window or the picture changed')
})

// Value: protects=the user comes first: a message or Stop ends the wait, and the rest of the script does not go on
//   fails_when=the agent reads the message only after the whole script, or words come after Stop
test('a message of the user ends dw annotate with 76 and Stop with 130, and the rest is given up', async () => {
  // Arrange
  const message = hudAnnotates(() => ({ drawn: 1 }))
  const stop = hudAnnotates(() => ({ drawn: 1 }))
  // Act
  const reading = message.scratch.start(['annotate', '-'], { input: TWO })
  await eventually(() => message.requests[0])
  message.scratch.write('bridge/inbox.jsonl', '{"text":"そこは?"}\n')
  const read = await reading.done
  const stopping = stop.scratch.start(['annotate', '-'], { input: TWO })
  await eventually(() => stop.requests[0])
  stop.scratch.write('bridge/stop', 'on\n')
  const stopped = await stopping.done
  // Assert
  expect([read.status, stopped.status]).toEqual([76, 130])
  expect(read.stderr).toContain('after 1 of 2 Annotations')
  for (const { scratch, requests } of [message, stop])
    expect(filesOf(scratch.at('bridge/annotate'))).toContain(`${String(requests[0]?.['id'])}.cancel`)
})

// Value: protects=every call ends: a newer one, a hidden HUD and a HUD that is gone are said
//   fails_when=the command waits for ever, or ends with 0 though the words were never read
test('dw annotate ends when a newer one took its place, when the HUD is hidden and when it is closed', async () => {
  // Arrange
  const newer = hudAnnotates(() => ({ state: 'ended', why: 'replaced' }))
  const hidden = hudAnnotates(() => ({ state: 'ended', why: 'hidden' }))
  const gone = hudAnnotates(() => ({ drawn: 1 }))
  // Act
  const near = ['annotate', '--near', '1,2,3,4', 'ここです']
  const [replaced, unseen] = await Promise.all([newer.scratch.dw(...near), hidden.scratch.dw(...near)])
  const waiting = gone.scratch.start(near)
  await eventually(() => gone.requests[0])
  gone.hud.stop()
  const closed = await waiting.done
  // Assert
  expect([replaced.status, unseen.status, closed.status]).toEqual([77, 1, 3])
  expect(unseen.stderr).toContain('the user has hidden the HUD')
})

// Value: protects=the HUD scrolls an app only in the demonstration that is on, which lasts as long as the script
//   fails_when=the demonstration is not named, one is named that is none, or the HUD ends it after 30 s in the middle
test('inside a demonstration dw annotate names it and keeps it alive', async () => {
  // Arrange
  let isOver = false
  const { scratch, hud, requests } = hudAnnotates(() =>
    isOver ? { state: 'done', drawn: 1, written: 1 } : { drawn: 1 },
  )
  await scratch.dw('annotate', '--no-wait', '--near', '1,2,3,4', 'ここです')
  const request = hud.demonstrate()
  const file = scratch.at('bridge/demonstration')
  // Act: a clock that goes 100 times as fast, so that the 5 s come at once
  const began = Date.now()
  const { dw } = scratch.call({ now: () => began + (Date.now() - began) * 100 })
  dw.call.demonstration = request
  const annotating = annotate(dw, ['--near', '1,2,3,4', 'ここです'])
  await eventually(() => requests[1])
  const old = new Date(Date.now() - 20_000)
  utimesSync(file, old, old)
  await eventually(() => (Date.now() - statSync(file).mtimeMs < 5_000 ? 'renewed' : undefined))
  isOver = true
  const status = await annotating
  // Assert
  expect(status).toBe(0)
  expect(requests.map((one) => one['demonstration'])).toEqual([undefined, request])
})

// Value: protects=the words of one section never stand beside the next one's screen; fails_when=dw step leaves them there,
//   or dw annotate --clear waits for a HUD that is not there
test('dw annotate --clear and dw step take the Annotations away', async () => {
  // Arrange
  const { scratch, hud, requests } = hudAnnotates()
  // Act
  const cleared = await scratch.dw('annotate', '--clear')
  const stepped = await scratch.dw('step', '並べ替え')
  await eventually(() => requests[1])
  hud.stop()
  const without = await scratch.dw('annotate', '--clear')
  // Assert
  expect([cleared.status, stepped.status, without.status]).toEqual([0, 0, 0])
  expect(requests.map(({ text }) => text)).toEqual(['', ''])
})

// Value: protects=the next walkthrough begins with no request of the last one; fails_when=dw end leaves a file, and the next
//   HUD shows words about another screen
test('the requests and receipts belong to one walkthrough', async () => {
  // Arrange
  const scratch = makeScratch()
  readyToStart(scratch)
  await succeeds(scratch, 'start', '--name', 'first')
  scratch.write('bridge/annotate/1-a.json', '{}')
  scratch.write('bridge/annotate-shown/a.json', '{}')
  // Act
  await succeeds(scratch, 'end')
  // Assert
  expect(scratch.read('bridge/annotate/1-a.json')).toBeUndefined()
  expect(scratch.read('bridge/annotate-shown/a.json')).toBeUndefined()
})

// Value: protects=issue 354: words for a block of an Explainer page say that the user switched the Explainer off
//   fails_when=the agent reads "not found" and looks for another name
//   seam=a HUD whose Explainer is off finds no block
test('dw annotate says that the Explainer is off for a target on one of its pages', async () => {
  // Arrange
  const missing = [{ line: '@p2.b3', why: 'notFound', near: [] }]
  const { scratch } = hudAnnotates(() => ({ state: 'done', missing }))
  scratch.write('settings.json', '{"explain.on": 0}')
  // Act
  const script = scratch.writeAt(`${scratch.folder}/words.md`, '@p2.b3\nここが合計\n')
  const { status, stderr } = await scratch.dw('annotate', script)
  // Assert
  expect(status).toBe(1)
  expect(stderr).toContain(
    "@p2.b3: the Explainer is OFF in the user's settings: name a place in an app, or none",
  )
})

const REPLY =
  'write it in your reply, which the Mirror shows, with one line of dw say that says where to look'

// Value: protects=issue 380: with the Annotations switched off no form of dw annotate shows, asks for or keeps anything, and the
//   agent hears at once where to write instead
//   fails_when=a form is looked at before the switch, a HUD is started for it, or a request, the journal or the Record gets words
//   that nobody saw; no_claim=the HUD's own look at the switch (hud-tests/acting)
test.each([
  ['a file', ['words.md']],
  ['standard input', ['-']],
  ['--near', ['--near', '1,2,3,4', 'ここです']],
  ['--in', ['--in', 'w-7', 'words.md']],
  ['--shot', ['--shot', 'picture.png', 'words.md']],
  ['--no-wait', ['--no-wait', 'words.md']],
])(
  'with Annotation OFF dw annotate with %s shows and keeps nothing, and ends with 78',
  async (_form, words) => {
    // Arrange
    const { scratch, hud, requests } = hudAnnotates()
    scratch.record('annotations')
    scratch.writeAt(`${scratch.folder}/words.md`, TWO)
    scratch.write('settings.json', '{"annotation.on": 0}')
    hud.stop()
    // Act
    const args = words.map((word) => (word === 'words.md' ? `${scratch.folder}/words.md` : word))
    const { status, stdout, stderr } = await scratch.dw('annotate', ...args)
    // Assert
    expect([status, stdout]).toEqual([78, ''])
    expect(stderr).toBe(
      `dw annotate: Annotation is OFF in the user's settings: nothing was shown or saved. Fix: write it on a page with dw explain if the user chose pages, else ${REPLY.slice('write it '.length)}, and go on. Do not ask the user to switch it on.\n`,
    )
    expect([requests, filesOf(scratch.at('bridge/annotate')), scratch.hudStarts()]).toEqual([[], [], []])
    expect(scratch.journal('annotations')).not.toContain('Annotation')
  },
)

// Value: protects=the Stop button ends the agent's work whatever the switches say, as it does for dw note and dw explain
//   fails_when=the switch is looked at first, and the agent reads 78 "and go on" after the user pressed Stop
test('with Annotation OFF and Stop pressed dw annotate ends with 130, in a demonstration too', async () => {
  // Arrange
  const [outside, inside] = [hudAnnotates(), hudAnnotates()].map(({ scratch }) => scratch)
  for (const scratch of [outside!, inside!]) {
    scratch.write('settings.json', '{"annotation.on": 0}')
    scratch.write('bridge/stop', 'on\n')
  }
  inside!.write('bridge/demonstration', 'act-1\n')
  // Act
  const near = ['annotate', '--near', '1,2,3,4', 'ここです']
  const ended = await Promise.all([outside!, inside!].map((scratch) => scratch.dw(...near)))
  // Assert
  expect(ended.map(({ status }) => status)).toEqual([130, 130])
  for (const { stderr } of ended) expect(stderr).not.toContain('go on')
})

// Value: protects=issue 380: what stands on the screen can be taken away at any time; fails_when=--clear is refused with the rest
test('with Annotation OFF dw annotate --clear still takes them away', async () => {
  // Arrange
  const { scratch, requests } = hudAnnotates()
  scratch.write('settings.json', '{"annotation.on": 0}')
  // Act
  const { status } = await scratch.dw('annotate', '--clear')
  // Assert
  expect([status, requests.map(({ text }) => text)]).toEqual([0, ['']])
})

// Value: protects=issue 380: an agent whose words are switched off in the middle knows how far they came, and goes on at once
//   fails_when=it waits its 15 s for a HUD that says nothing more, hears that all were shown, or that none were
//   seam=a HUD that ends the script as the switch goes off, and one that says nothing; no_claim=how soon the real one does (W529)
test('dw annotate ends with 78 when the user switches the Annotations off in the middle, and says how many were shown', async () => {
  // Arrange
  const off = { value: false }
  const says = hudAnnotates(() =>
    off.value ? { state: 'ended', why: 'off', drawn: 1, written: 0 } : { drawn: 1 },
  )
  const silent = hudAnnotates(() => ({ drawn: 1 }))
  const read = hudAnnotates(() => ({ state: 'done', drawn: 2, written: 2 }))
  const scripts = [says, silent].map(({ scratch }) =>
    scratch.start(['annotate', scratch.writeAt(`${scratch.folder}/words.md`, TWO)]),
  )
  await Promise.all(
    [says, silent].map(({ requests, scratch }) =>
      eventually(() => requests[0] && filesOf(scratch.at('bridge/annotate-shown')).length > 0),
    ),
  )
  // Act
  const pressedAt = Date.now()
  off.value = true
  for (const { scratch } of [says, silent]) scratch.write('settings.json', '{"annotation.on": 0}')
  const ended = await Promise.all(scripts.map(({ done }) => done))
  const took = Date.now() - pressedAt
  const whole = await read.scratch.dw(
    'annotate',
    read.scratch.writeAt(`${read.scratch.folder}/words.md`, TWO),
  )
  // Assert
  for (const { status, stderr } of ended) {
    expect(status).toBe(78)
    expect(stderr).toContain("Annotation is OFF in the user's settings: 1 of 2 Annotations were shown.")
  }
  expect(took).toBeLessThan(5000)
  expect(whole.status).toBe(0)
})

// Value: protects=issue 380: a command that only waits for the first words has what it asked for once they are there
//   fails_when=--no-wait fails for a press that came after them, or succeeds though nothing was shown
test('dw annotate --no-wait ends with 78 only when the switch went off before the first Annotation', async () => {
  // Arrange
  const [before, after] = [0, 1].map((drawn) => hudAnnotates(() => ({ state: 'ended', why: 'off', drawn })))
  const near = ['annotate', '--no-wait', '--near', '1,2,3,4', 'ここです']
  // Act
  const [none, one] = await Promise.all([before!, after!].map(({ scratch }) => scratch.dw(...near)))
  // Assert
  expect([none?.status, one?.status]).toEqual([78, 0])
})
