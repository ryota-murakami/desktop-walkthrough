import { expect, test } from 'vitest'

import { contained } from '../exit.ts'
import { inboxSize } from '../session/state.ts'
import { actArguments } from './arguments.ts'
import { readyDemonstration } from './arrange.ts'
import { screenBefore } from './command.ts'
import { EDITOR, FILM, pretendMac, SHOP, type PretendMac } from './standIns.ts'

/**
 * What dw act does with the screen, as calls of the functions: the look before anything changes, and the windows after it.
 *
 * Why beside arrange.spec.ts, which starts the whole dw act: here a fault is one of the screen, never of the request.
 */
async function arranged(
  mac: PretendMac,
  args: string[],
): Promise<{ status: number; printed: string; ready: string | undefined }> {
  const { scratch, hud } = mac
  const { dw, printed } = scratch.call()
  const status = await contained(async () => {
    const { arrangement } = actArguments(args)
    await screenBefore(dw, arrangement)
    hud.demonstrate('one')
    scratch.write('bridge/demonstration-ready', '')
    dw.call.inboxAtGate = inboxSize(dw)
    dw.call.demonstration = scratch.read('bridge/demonstration')!
    await readyDemonstration(dw, arrangement)
    return 0
  }, dw.err)
  return { status, printed: printed(), ready: scratch.read('bridge/demonstration-ready')?.trim() }
}

const HALVES = ['注文を見せます', '--left', 'w-1', '--right', 'w-2']

test('readyDemonstration places the windows, says what each one shows, and names its request as ready', async () => {
  // Arrange: a title of two lines, and a window without one
  const mac = pretendMac()
  mac.put(FILM, { ...SHOP, title: '注文\n一覧' }, { ...EDITOR, title: '' })
  // Act
  const { status, printed, ready } = await arranged(mac, HALVES)
  // Assert
  expect([status, printed]).toEqual([
    0,
    'demonstration started: w-1 「注文 一覧」 on the left, w-2 (no title) on the right, in front, nothing of another app over it. Run dw act --end after the last action\n',
  ])
  expect(ready).toBe(mac.scratch.read('bridge/demonstration'))
  expect(mac.windows().map(({ id, bounds: { x, y, width, height } }) => [id, x, y, width, height])).toEqual([
    ['w-1', 0, 60, 864, 1040],
    ['w-2', 864, 60, 864, 1040],
    ['w-9', 0, 0, 1728, 1117],
  ])
})

test('readyDemonstration ends with 1 for a window that keeps another size, and with 130 for Stop, and lets nothing act', async () => {
  // Arrange
  const [wide, stopped] = [pretendMac(), pretendMac()]
  wide.put(FILM, SHOP, { ...EDITOR, takes: 1100 })
  stopped.on('on-move', '[ "$1" != move-window ] || echo on > bridge/stop')
  // Act
  const results = [await arranged(wide, HALVES), await arranged(stopped, HALVES)]
  // Assert
  expect(results.map(({ status, ready }) => [status, ready])).toEqual([
    [1, ''],
    [130, ''],
  ])
  expect(results[0]!.printed).toContain('w-2 is 1100x1040 at 864,60, not 864x1040 at 864,60')
  expect(results[0]!.printed).toContain('The demonstration ended before the first action.')
})

test('the look before anything changes refuses a window that is closed and an Explainer without a page', async () => {
  // Arrange
  const mac = pretendMac()
  // Act
  const closed = await arranged(mac, ['注文を見せます', '--full', 'w-77'])
  const empty = await arranged(mac, ['注文を見せます', '--left', 'w-1', '--right', 'explainer:25'])
  // Assert
  expect([closed.status, closed.printed]).toEqual([
    1,
    'dw: dw act: w-77 is not open (dw windows lists the windows): nothing was changed\n',
  ])
  expect([empty.status, empty.printed]).toEqual([
    1,
    'dw: dw act: the Explainer has no page to show on the right: nothing was changed. Run dw explain <file.md> first\n',
  ])
  expect(mac.scratch.read('moves')).toBeUndefined()
})

// Value: protects=a message the user sends while the screen is arranged is named, so that the agent reads it
//   fails_when=the agent hears that the demonstration ended and starts a new one instead
test('readyDemonstration names a message that the user sends while the windows move (75)', async () => {
  // Arrange
  const mac = pretendMac()
  mac.on('on-move', `[ "$1" != move-window ] || echo '{"text":"待って"}' >> bridge/inbox.jsonl`)
  // Act
  const { status, printed } = await arranged(mac, HALVES)
  // Assert
  expect(status).toBe(75)
  expect(printed).toContain('the user sent a message in the HUD, so this ends here: read their message')
})
