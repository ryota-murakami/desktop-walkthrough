import { mkdirSync } from 'node:fs'
import path from 'node:path'

import { expect, test } from 'vitest'

import { DebugIde } from '../debug/testing.ts'
import { demonstration } from '../windows/standIns.ts'
import { moveKeyboardOut } from './keyboard.ts'

// Value: protects=issue 93: the user's keyboard, when the IDE takes its time to answer
//   fails_when=dw moves the focus over MCP or through accessibility after its own demonstration has ended
//   seam=the function; the demonstration ends as the IDE is asked for a session, and the HUD's program notes a call
test.each([
  ['Stop', 130],
  ['another demonstration', 75],
] as const)(
  '%s while the IDE connects prevents both ways of moving focus to the Project tool window',
  async (reason, status) => {
    // Arrange
    const { scratch } = demonstration()
    const { dw } = scratch.call()
    dw.call.demonstration = scratch.read('bridge/demonstration')!
    const ide = await DebugIde.start(path.join(scratch.folder, 'ide'))
    dw.env['DW_DEBUG_MCP_URL'] = ide.url
    ide.onInitialize = () => {
      if (reason === 'Stop') scratch.write('bridge/stop', 'on')
      else scratch.write('bridge/demonstration', dw.call.demonstration.replace('act-1', 'act-2'))
    }
    mkdirSync(path.join(scratch.folder, 'app/.idea'), { recursive: true })
    const file = path.join(scratch.folder, 'app/demo.php')
    scratch.program('hud', 'exit 0')
    const lines = {
      file,
      from: 3,
      to: 3,
      window: 'w-21',
      pid: 1,
      ide: { launcher: '', bundle: 'com.jetbrains.PhpStorm' },
      text: '',
      digest: '',
    }
    // Act
    const moved = await moveKeyboardOut(dw, lines, {
      hud: path.join(scratch.bin, 'hud'),
      pid: 1,
      title: 'app',
    })
    // Assert
    expect(moved).toEqual({ kind: 'interrupted', status })
    expect(ide.requests().map(({ method }) => method)).toContain('initialize')
    expect([ide.tools(), scratch.calls('hud')]).toEqual([[], []])
  },
)
