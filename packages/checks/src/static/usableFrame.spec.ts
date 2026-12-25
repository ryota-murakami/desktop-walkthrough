import { expect, test } from 'vitest'

import { stepOfCheck, tree } from '../testing/tree.ts'
import { usableFrameOnly } from './usableFrame.ts'

const RULE = 'read a screen through HUD.usableFrame(of:): in Default Layout it ends at the Status bar'

/** HUD.swift as it should be: its definition of usableFrame reads the visible frame, and a comment names it. */
const HUD = [
  'final class HUD {',
  '    // usableFrame is the one reader of screen.visibleFrame',
  '    func usableFrame(of screen: NSScreen, ignoringBar: Bool = false) -> NSRect {',
  '        let visible = screen.visibleFrame',
  '        guard !ignoringBar else { return visible }',
  '        return visible',
  '    }',
  '}',
]

// Value: protects=issue 14 and issue 22: the definition of HUD.usableFrame(of:) in hud/HUD.swift alone reads a screen's
//   visible frame; a read in another file, behind the definition or in a function of the same name elsewhere fails
//   fails_when=the guard for the file, the count of braces or the cut of the comments breaks
//   why_new=issue 22: func usableFrame(of screen: NSScreen) of any file was let through
test("scripts/check's reader of a screen's visible frame exempts hud/HUD.swift's usableFrame alone, rejecting other files and same-named fakes", () => {
  // Arrange
  const clean = tree({
    'hud/HUD.swift': HUD,
    'hud/Other.swift': [
      'final class Other {',
      '    // The area is not screen.visibleFrame: it is asked of HUD.usableFrame',
      '    func place(_ screen: NSScreen) -> NSRect { hud.usableFrame(of: screen) } // not screen.visibleFrame',
      '}',
    ],
  })
  const stray = tree({
    'hud/HUD.swift': HUD,
    'hud/Other.swift': [
      'final class Other {',
      '    func place(_ screen: NSScreen) -> NSRect {',
      '        let area = screen.visibleFrame',
      '        return area',
      '    }',
      '}',
    ],
  })
  const after = tree({
    'hud/HUD.swift': [
      'final class HUD {',
      '    func usableFrame(of screen: NSScreen, ignoringBar: Bool = false) -> NSRect {',
      '        let visible = screen.visibleFrame',
      '        return visible',
      '    }',
      '    func later(_ screen: NSScreen) -> NSRect {',
      '        return screen.visibleFrame',
      '    }',
      '}',
    ],
  })
  const fake = tree({
    'hud/HUD.swift': HUD,
    'hud/Other.swift': [
      'final class Other {',
      '    func usableFrame(of screen: NSScreen) -> NSRect {',
      '        return screen.visibleFrame',
      '    }',
      '}',
    ],
  })
  // Act and assert
  expect(usableFrameOnly(clean)).toEqual([])
  expect(usableFrameOnly(stray)).toEqual(['hud/Other.swift:3:         let area = screen.visibleFrame', RULE])
  expect(usableFrameOnly(after)).toEqual(['hud/HUD.swift:7:         return screen.visibleFrame', RULE])
  expect(usableFrameOnly(fake)).toEqual(['hud/Other.swift:3:         return screen.visibleFrame', RULE])
  expect(
    stepOfCheck("HUD: surfaces keep to HUD.usableFrame, which is the one reader of a screen's visible frame"),
  ).toBe(usableFrameOnly)
})
