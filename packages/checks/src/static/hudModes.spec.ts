import { expect, test } from 'vitest'

import { tree } from '../testing/tree.ts'
import { hudModesFound } from './hudModes.ts'

const editor = (usage: string): string[] => [
  '    case "--windows-over":',
  '    case "--element-at":',
  `    write("usage: StatusHUD --element-at <x> <y> | ${usage}")`,
]
const main = [
  'if CommandLine.arguments.dropFirst().first == "--release-modifiers" { exit(0) }',
  'if CommandLine.arguments.dropFirst().first == "--microphone" { exit(0) }',
]

// Value: protects=issue 323: dw doctor's line about the microphone, and every other question that dw asks of the built HUD;
//   fails_when=a mode is added whose short name stands nowhere else, so that dw takes the HUD for an older one and says nothing;
//   seam=broken samples; no_claim=that a longer name is in the program (looked at by hand in a built one)
test('scripts/check names a mode of the HUD whose name dw could not find in the built program', () => {
  // Arrange
  const clean = tree({
    'hud/main.swift': main,
    'hud/EditorState.swift': editor('StatusHUD --windows-over <w-ID> | StatusHUD --microphone'),
  })
  const broken = tree({
    'hud/main.swift': main,
    'hud/EditorState.swift': editor('StatusHUD --windows-over <w-ID>'),
  })
  // Act and assert
  expect(hudModesFound(clean)).toEqual([])
  expect(hudModesFound(broken)).toEqual([
    '--microphone',
    'dw does not find a mode this short in the built HUD: name it in the usage text of hud/EditorState.swift',
  ])
})
