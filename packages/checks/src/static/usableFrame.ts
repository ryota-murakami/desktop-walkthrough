import { filesIn, linesOf, readIn } from '../lib/files.ts'

/**
 * Finds a read of a screen's visible frame outside the definition of `HUD.usableFrame(of:)` in hud/HUD.swift.
 *
 * Why: every surface of the HUD is placed inside that frame, which keeps it clear of the Status bar in Default Layout
 * (issue 14). A function of the same name in another file is no way around it (issue 22). A comment is no read.
 */
export function usableFrameOnly(root: string): string[] {
  const found = filesIn(root, 'hud', '.swift').flatMap((file) => {
    let inside = false
    let opened = false
    let depth = 0
    return linesOf(readIn(root, file) ?? '').flatMap((line, at) => {
      const code = line.replace(/\/\/.*/, '')
      if (file === 'hud/HUD.swift' && !inside && /func usableFrame\(of screen: NSScreen/.test(code)) {
        inside = true
        opened = false
        depth = 0
      }
      if (!inside) return code.includes('visibleFrame') ? [`${file}:${at + 1}: ${line}`] : []
      // The definition ends where its braces close
      const opens = code.split('{').length - 1
      depth += opens - (code.split('}').length - 1)
      opened ||= opens > 0
      if (opened && depth <= 0) inside = false
      return []
    })
  })
  if (found.length === 0) return []
  return [...found, 'read a screen through HUD.usableFrame(of:): in Default Layout it ends at the Status bar']
}
