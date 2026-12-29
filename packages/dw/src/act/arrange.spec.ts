import { rmSync } from 'node:fs'

import { expect, test } from 'vitest'

import { eventually } from '../testing/scratch.ts'
import { walkthrough } from '../windows/standIns.ts'
import { screenSeen } from './seen.ts'
import { act, EDITOR, FILM, pretendMac, SHOP, type PretendMac, type PretendWindow } from './standIns.ts'

// These start the whole dw act

/** The windows on the desktop the user sees, front to back: `w-1 0,60 864x1040`. */
const inView = ({ windows }: PretendMac): string[] =>
  windows()
    .filter(({ visible }) => visible)
    .map(({ id, bounds: { x, y, width, height } }) => `${id} ${x},${y} ${width}x${height}`)

const keyboardOf = ({ windows }: PretendMac): string | undefined =>
  windows().find(({ is_focused }) => is_focused)?.id

/** The calls that changed something on the pretended Mac. */
const moves = ({ scratch }: PretendMac): string[] => scratch.read('moves')?.trimEnd().split('\n') ?? []

const HALVES = ['注文を見せます', '--left', 'w-1', '--right', 'w-2']
const CARD = '{"id":"1-1","text":"続けますか"}'
const SIDE_BY_SIDE = ['w-1 0,60 864x1040', 'w-2 864,60 864x1040']

test('dw act asks for the windows again before it calls one closed', async () => {
  // Arrange: one list leaves the window out
  const { scratch } = pretendMac()
  scratch.write('leaves-out', 'w-1\n')
  // Act
  const { status, output } = await act(scratch, ['注文を見せます', '--full', 'w-1'])
  // Assert
  expect([status, output]).toEqual([0, expect.stringContaining('demonstration started: w-1')])
})

// Value: protects=issue 244: no demonstration starts without the screen it starts from, and what can never come is said before
//   anything of the user's screen changes
//   fails_when=dw act ends the demonstration that runs, takes the open Dialog or the bar's line, or moves a window for one of these
test('dw act without a screen that can come is refused: nothing moved, the running demonstration, the open Dialog and the line on the bar stay', async () => {
  // Arrange
  const text = '注文を見せます'
  const calls: [string, string[]][] = [
    ['name the screen', [text]],
    ['takes --left with --right', [text, '--left', 'w-1']],
    ['takes --left with --right', [text, '--full', 'w-1', '--as-is', 'both']],
    ['needs a value', [text, '--full']],
    ['name the same window', [text, '--left', 'w-1', '--right', 'w-1']],
    ['is no window id', [text, '--full', 'Shop']],
    ['is no window id', [text, '--full', 'w-1 w-2']],
    ['no such option', [text, '--top', 'w-1']],
    ['usage: dw act', ['--full', 'w-1']],
    ['takes one text', ['注文を', '見せます', '--full', 'w-1']],
    // A shell variable that was empty
    ['a value is missing', ['「」の注文を見せます', '--full', 'w-1']],
    ['w-77 is not open', [text, '--left', 'w-1', '--right', 'w-77']],
    ['the Explainer has no page', [text, '--left', 'w-1', '--right', 'explainer']],
    // A HUD's program from before the modes of dw act, as after /reload-plugins
    ['older than this dw: nothing was changed. Run dw go', [text, '--full', 'w-1']],
  ]
  // Act
  const results = await Promise.all(
    calls.map(async ([, args], at) => {
      const mac = pretendMac()
      mac.hud.demonstrate('one')
      mac.scratch.write('ask.json', CARD)
      mac.scratch.write('status.txt', '在庫を確保します')
      if (at === calls.length - 1) mac.scratch.placeHud()
      const { status, output } = await mac.scratch.dw('act', ...args)
      const stays = mac.scratch.read('bridge/demonstration') !== undefined
      const [card, line] = [mac.scratch.read('ask.json'), mac.scratch.read('status.txt')]
      return { status, output, card, line, moves: moves(mac), stays }
    }),
  )
  // Assert
  for (const [at, { output, ...left }] of results.entries()) {
    expect(output).toContain(calls[at]![0])
    expect(left).toEqual({ status: 1, card: CARD, line: '在庫を確保します', moves: [], stays: true })
  }
})

// Value: protects=issue 244: over another app in full screen the two windows come, and nothing moves before the border shows who
//   has the Mac; the agent reads which page or file each window shows, as the user may have gone to another one
//   fails_when=dw act moves a window before the HUD shows the demonstration, returns before the last one stands, or leaves a
//   title out; no_claim=a real desktop (the VM)
test('dw act brings the two windows from behind a full-screen app and puts them side by side once the border shows, and names the title of each', async () => {
  // Arrange: the HUD takes half a second for its border
  const mac = pretendMac()
  mac.hud.showsDemonstrations = false
  let before: string[] = ['not looked at']
  // Act
  const acting = act(mac.scratch, HALVES)
  await eventually(() => mac.scratch.read('bridge/demonstration') !== undefined)
  await new Promise((resolve) => setTimeout(resolve, 500))
  before = moves(mac)
  mac.hud.showsDemonstrations = true
  const { status, output } = await acting
  // Assert
  expect(before).toEqual([])
  expect([status, inView(mac)]).toEqual([0, SIDE_BY_SIDE])
  expect(output).toContain(
    'demonstration started: w-1 「Acme Shop」 on the left, w-2 「Order.php」 on the right, in front, nothing of another app over it. Run dw act --end after the last action\n',
  )
})

// Value: protects=issue 244: no other command acts until the windows stand
//   fails_when=a click of another call gets through while dw act places a window
test('a click waits until the screen is arranged, and goes through after it', async () => {
  // Arrange: another call clicks in the middle of the placement
  const mac = pretendMac()
  const { scratch } = mac
  mac.on(
    'on-move',
    '[ "$1" = move-window ] && [ ! -e early ] || exit 0\n"$DW_SKILL_DIR/scripts/dw" ad click @e2 > early 2>&1',
  )
  await act(scratch, HALVES)
  const whileArranging = moves(mac)
  // Act
  const { status } = await scratch.dw('ad', 'click', '@e2')
  // Assert
  expect(scratch.read('early')).toContain('dw act still arranges the screen')
  expect(whileArranging).not.toContain('click @e2')
  expect([status, moves(mac).at(-1)]).toEqual([0, 'click @e2'])
})

// Value: protects=issue 244: a placement that takes long does not run into the 30 s of the idle limit
//   fails_when=the request goes without a renewal from one move to the next
//   seam=25 s seem to pass at each move; each move notes how old the request was
test('dw act renews the request between its moves, so a slow placement does not run into the 30 s limit', async () => {
  // Arrange
  const mac = pretendMac()
  // Act
  await act(mac.scratch, HALVES)
  // Assert
  const ages = mac.scratch.read('request-ages')!.trimEnd().split('\n').map(Number)
  expect(ages.length).toBeGreaterThan(3)
  expect(Math.max(...ages)).toBeLessThan(10)
})

// Value: protects=issue 244: the window is found when the user watches something in another window of the same app, on a
//   desktop of its own, or in a second process of that app, as the user's Chrome beside the demonstration's
//   fails_when=dw act clicks the Dock's icon once and stays on the film's desktop, or goes by the app's name alone
//   seam=the Dock's icon of the app in front goes on to its next desktop, as macOS 26 does; no_claim=an app without a Window
//   menu
test('dw act finds the window when another window or process of its app fills a desktop of its own, and takes a window it names out of full screen', async () => {
  // Arrange: the film is another window of the shop's process, with the same title; a second process of that app
  const film = { ...FILM, app_name: 'Shop', is_focused: false }
  const [sameProcess, secondProcess, itself] = [pretendMac(), pretendMac(), pretendMac()]
  sameProcess.put({ ...film, pid: SHOP.pid, title: SHOP.title }, SHOP, EDITOR)
  secondProcess.put(film, SHOP, EDITOR)
  // The film's own window is one of the two, and the other one is in the Dock: on this desktop, and seen by nobody
  itself.put({ ...FILM, fills: true }, { ...SHOP, desk: FILM.desk }, EDITOR)
  const full = ['注文を見せます', '--full', 'w-1']
  // Act
  const results = await Promise.all([
    act(sameProcess.scratch, full),
    act(secondProcess.scratch, full),
    act(itself.scratch, ['映像を見せます', '--left', 'w-9', '--right', 'w-1']),
  ])
  // Assert
  expect(results.map(({ status }) => status)).toEqual([0, 0, 0])
  expect([sameProcess, secondProcess].map((mac) => inView(mac)[0])).toEqual([
    'w-1 0,60 1728x1040',
    'w-1 0,60 1728x1040',
  ])
  expect(inView(itself)).toEqual(['w-9 0,60 864x1040', 'w-1 864,60 864x1040'])
})

test('dw act says that two windows on two desktops cannot stand side by side, and ends the demonstration', async () => {
  // Arrange
  const mac = pretendMac()
  mac.put(FILM, SHOP, { ...EDITOR, desk: 3 })
  // Act
  const { status, output } = await act(mac.scratch, HALVES)
  // Assert
  expect(status).toBe(1)
  expect(output).toContain(
    'dw: w-2 is on another desktop than w-1: the two cannot stand side by side. Open both on one desktop, or show one with --full\n',
  )
  expect(mac.scratch.read('bridge/demonstration')).toBeUndefined()
})

/** Another window of the shop's process. */
const SECOND: PretendWindow = {
  ...SHOP,
  id: 'w-3',
  title: 'Second',
  bounds: { x: 500, y: 100, width: 900, height: 700 },
}

// Value: protects=issue 244: another window of the left one's app does not end up over the right one
//   fails_when=the left app comes to the front last, and its windows stay there
//   seam=bringing an app to the front brings all of its windows, as macOS 26 does; no_claim=a dialog of the app
test("another window of the left window's app goes behind the right window, and the left one keeps the keyboard", async () => {
  // Arrange
  const mac = pretendMac()
  mac.put(FILM, SHOP, EDITOR, SECOND)
  // Act
  const { status } = await act(mac.scratch, HALVES)
  // Assert
  expect([status, inView(mac)]).toEqual([0, [...SIDE_BY_SIDE, 'w-3 500,100 900x700']])
  expect(keyboardOf(mac)).toBe('w-1')
})

test('of two windows of one process the left one has the keyboard too', async () => {
  // Arrange: both are windows of the shop's process, which has a third one
  const mac = pretendMac()
  mac.put(FILM, SHOP, { ...EDITOR, app_name: 'Shop', pid: SHOP.pid }, SECOND)
  // Act
  const { status } = await act(mac.scratch, HALVES)
  // Assert
  expect([status, inView(mac)]).toEqual([0, [...SIDE_BY_SIDE, 'w-3 500,100 900x700']])
  expect(keyboardOf(mac)).toBe('w-1')
})

// Value: protects=issue 244: one window over the whole width, and a screen that is left alone when the agent says why
//   fails_when=--full keeps the window's size, or --as-is moves one
test('dw act --full gives one window the whole width, and --as-is moves nothing', async () => {
  // Arrange
  const [full, asIs] = [pretendMac(), pretendMac()]
  // Act
  const alone = await act(full.scratch, ['一覧を見せます', '--full', 'w-2'])
  const untouched = await act(asIs.scratch, [
    'アプリを開くところから見せます',
    '--as-is',
    'アプリはまだ開いていない',
  ])
  const movedByAct = moves(asIs)
  const click = await asIs.scratch.dw('ad', 'click', '@e2')
  // Assert
  expect([alone.status, inView(full)[0]]).toEqual([0, 'w-2 0,60 1728x1040'])
  expect(alone.output).toContain('demonstration started: w-2 「Order.php」 alone, in front')
  expect([untouched.status, movedByAct, click.status]).toEqual([0, [], 0])
  expect(untouched.output).toContain(
    'demonstration started, the screen as it is (アプリはまだ開いていない). Run dw act --end after the last action\n',
  )
})

/** dw act with the shop on the left and the Explainer on the right. */
const beside = (mac: PretendMac, right: string): ReturnType<typeof act> =>
  act(mac.scratch, ['一覧を見せます', '--left', 'w-1', '--right', right])

// Value: protects=issue 244: the Explainer takes the right half in front, or the width that a Diff Walkthrough gives it
//   fails_when=the panel is placed alone and stays behind the app, or the percent is lost
//   seam=a HUD that shows the panel once it was asked for both; no_claim=the HUD moving it
test('dw act --right explainer puts the Explainer beside the window and in front, half the screen or the percent given', async () => {
  // Arrange
  const [half, quarter] = [pretendMac(), pretendMac()]
  for (const { scratch } of [half, quarter])
    scratch.write('explain/index.json', '{"current":1,"pages":[{"n":1}]}')
  // Act
  const results = await Promise.all([beside(half, 'explainer'), beside(quarter, 'explainer:25')])
  // Assert
  expect(results.map(({ status }) => status)).toEqual([0, 0])
  expect(results[0]!.output).toContain('w-1 「Acme Shop」 on the left, the Explainer on the right, in front')
  const left = [half, quarter].map((mac) => [
    inView(mac)[0],
    (JSON.parse(mac.scratch.read('place.json')!) as { explain: number[] }).explain,
    mac.scratch.read('explain/visibility-request')?.trim(),
  ])
  expect(left).toEqual([
    ['w-1 0,60 864x1040', [864, 17, 864, 1040], 'show'],
    ['w-1 0,60 1296x1040', [1296, 17, 432, 1040], 'show'],
  ])
})

/** A window over another one, as the HUD's program lists it. */
const over = (id: string, app: string, pid: number, layer: number, share: number): object => ({
  id,
  app,
  pid,
  layer,
  share,
})

// Value: protects=issue 244: the agent hears of what floats over its window and of the app's own dialog, and of nothing that is
//   the user's HUD or a tooltip, while the Explainer or another app over it is wrong
//   fails_when=a video in a small window ends the demonstration or goes unsaid, or the bar is told at each start
//   seam=the answer of the HUD's program; no_claim=what macOS calls floating
test("dw act tells a floating window and the app's own dialog as a note, leaves out the HUD and a tooltip, and refuses the Explainer or another app over the window", async () => {
  // Arrange: w-1 of process 11, and a HUD of process 500
  const { scratch } = walkthrough()
  scratch.write('hud.pid', '500')
  const placed = [{ id: 'w-1', frame: { x: 0, y: 60, width: 864, height: 1040 } }]
  const look = async (...covers: object[]): Promise<unknown> => {
    const window = { id: 'w-1', onScreen: true, pid: 11, x: 0, y: 60, width: 864, height: 1040, over: covers }
    scratch.program('hud', `echo '${JSON.stringify(window)}'`)
    const seen = await screenSeen(scratch.call().dw, `${scratch.bin}/hud`, placed)
    return [seen?.wrong, seen?.notes]
  }
  // Act
  const told = await look(
    over('w-5', 'Player', 80, 3, 12),
    over('w-6', 'Shop', 11, 0, 30),
    over('w-7', 'Shop', 11, 0, 1),
    over('w-8', 'StatusHUD', 500, 25, 40),
    over('w-9', 'StatusHUD', 500, 3, 50),
  )
  const dialogs = await look(over('w-6', 'Shop', 11, 0, 42), over('w-7', 'Shop', 11, 0, 42))
  const others = await look(over('w-8', 'StatusHUD', 500, 0, 40), over('w-4', 'Video', 80, 0, 3))
  // Assert
  expect(told).toEqual([
    [],
    [
      'note: Player w-5 lies over 12% of w-1 and stays there',
      'note: Shop w-6 lies over 30% of w-1 and stays there',
    ],
  ])
  expect(dialogs).toEqual([['Shop w-6, Shop w-7 lies over w-1'], []])
  expect(others).toEqual([['the Explainer, Video w-4 lies over w-1'], []])
})

const rewrite = (change: string): string =>
  `jq -c '${change}' windows.json > changed && mv changed windows.json`
/** The film comes back over everything, with CHANGES to it. */
const comesBack = (changes: string): string =>
  rewrite(`([.[] | select(.id == "w-9") | .visible = true ${changes}] + [.[] | select(.id != "w-9")])`)

const TROUBLES: [string, string, (mac: PretendMac) => void][] = [
  ['wide', 'w-2 is 1100x1040', (mac) => mac.put(FILM, SHOP, { ...EDITOR, takes: 1100 })],
  ['covered', 'Video w-9 lies over w-1', (mac) => mac.on('on-move', comesBack(''))],
  // Another window of its own app that comes back over most of it is no dialog
  ['hidden', 'Video w-9 lies over w-1', (mac) => mac.on('on-move', comesBack('| .pid = 11 | .share = 90'))],
  // After the screen was looked over: a window closes, the user goes to another desktop, another app takes the keyboard
  ['late', 'w-2 is not open', (mac) => mac.on('on-titles', rewrite('map(select(.id != "w-2"))'))],
  ['away', 'w-1 went out of view', (mac) => mac.on('on-titles', rewrite('map(.visible = false)'))],
  [
    'keyboard',
    'w-1 did not keep the keyboard',
    (mac) => mac.on('on-titles', rewrite('map(.is_focused = (.id == "w-2"))')),
  ],
]

// Value: protects=issue 244: a screen that does not come ends the demonstration with its reason, and nothing acts after it
//   fails_when=dw act goes on beside a window that keeps another size, or an app that comes back over it
//   no_claim=which apps do that
test.each(TROUBLES)(
  'dw act ends the demonstration and says why when the screen does not come (%s: %s)',
  async (_trouble, wanted, arrange) => {
    // Arrange
    const mac = pretendMac()
    arrange(mac)
    // Act
    const { status, output } = await act(mac.scratch, HALVES)
    // Assert
    expect(status).toBe(1)
    expect(output).toContain(wanted)
    expect(output).toContain('The demonstration ended before the first action.')
    expect([
      mac.scratch.read('bridge/demonstration'),
      mac.scratch.read('bridge/demonstration-ready'),
    ]).toEqual([undefined, undefined])
  },
)

test('dw act ends the demonstration and says why when the screen does not come (closed: w-2 is not open)', async () => {
  // Arrange
  const mac = pretendMac()
  // The user closes the window as the border comes up
  mac.hud.also(() => {
    if (mac.scratch.read('bridge/demonstration') !== undefined) mac.put(FILM, SHOP)
  })
  // Act
  const { status, output } = await act(mac.scratch, HALVES)
  // Assert
  expect(status).toBe(1)
  expect(output).toContain('dw act: w-2 is not open (dw windows lists the windows): nothing was moved')
  expect(output).toContain('The demonstration ended before the first action.')
  expect([mac.scratch.read('bridge/demonstration'), moves(mac)]).toEqual([undefined, []])
})

// Value: protects=issue 244: with the Status bar out of Default Layout a window that drops its first resize gets another
//   fails_when=dw act looks eight times at a window it asked once
//   seam=the first resize is dropped, as PhpStorm drops one right after a move; no_claim=how often it does
test('dw act places a window again that dropped its first resize, also with the Status bar out of Default Layout', async () => {
  // Arrange
  const mac = pretendMac()
  rmSync(mac.scratch.at('layout.json'))
  mac.on(
    'on-move',
    `[ "$1" = resize-window ] && [ ! -e dropped ] || exit 0\ntouch dropped\n${rewrite('map(if .id == "w-1" then .bounds.width = 900 else . end)')}`,
  )
  // Act
  const { status } = await act(mac.scratch, ['注文を見せます', '--full', 'w-1'])
  // Assert
  expect([status, inView(mac)[0]]).toEqual([0, 'w-1 0,33 1728x1084'])
})

// Value: protects=issue 244: Stop and typing while the windows move end dw act there, with their own status
//   fails_when=dw act goes on to the next window, or ends with 1 as for a window that refused; no_claim=the button
test('Stop (130) and typing (75) end dw act at the window it was moving, and the demonstration with it', async () => {
  // Arrange: Stop while a window leaves full screen, Stop and typing at the first move, Stop while the titles are read
  const macs = [pretendMac(), pretendMac(), pretendMac(), pretendMac()] as const
  const [leaving, stopped, typed, reading] = macs
  leaving.put({ ...FILM, fills: true }, { ...SHOP, desk: FILM.desk }, EDITOR)
  leaving.on('on-move', '[ "$1 $2" != "--leave-full-screen w-9" ] || echo on > bridge/stop')
  stopped.on('on-move', '[ "$1" != move-window ] || echo on > bridge/stop')
  typed.on('on-move', '[ "$1" != move-window ] || touch typing')
  reading.on('on-titles', 'echo on > bridge/stop')
  // Act
  const results = await Promise.all([
    act(leaving.scratch, ['映像を見せます', '--left', 'w-9', '--right', 'w-1']),
    act(stopped.scratch, HALVES),
    act(typed.scratch, HALVES),
    act(reading.scratch, HALVES),
  ])
  // Assert
  expect(results.map(({ status }) => status)).toEqual([130, 130, 75, 130])
  expect(moves(leaving).at(-1)).toMatch(/^--leave-full-screen w-9 /)
  const placed = (mac: PretendMac): number =>
    moves(mac).filter((call) => call.startsWith('move-window')).length
  expect([placed(stopped), placed(typed)]).toEqual([1, 1])
  for (const { scratch } of macs) {
    expect(scratch.read('bridge/demonstration')).toBeUndefined()
    expect(scratch.read('bridge/demonstration-ready')).toBeUndefined()
  }
})

// Value: protects=issue 244: a dw act that gives up takes its own demonstration away alone
//   fails_when=the first dw act, whose request a second one replaced while it placed a window, removes the second one's
//   seam=the second call's file comes inside the first one's move; no_claim=why two ran
test('a dw act whose request another one replaced leaves the demonstration of that one alone', async () => {
  // Arrange
  const mac = pretendMac()
  mac.on(
    'on-move',
    `[ "$1" = move-window ] && [ ! -e second ] || exit 0
touch second
echo another/act-2 > bridge/demonstration`,
  )
  // Act
  const { status } = await act(mac.scratch, HALVES)
  // Assert
  expect(status).toBe(75)
  expect(mac.scratch.read('bridge/demonstration')).toBe('another/act-2\n')
})
