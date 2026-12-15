// Launches the status HUD.
//
// Usage: StatusHUD <state-dir>   (env: DW_CLAUDE_WINDOW = CGWindowID of the chat terminal, DW_OWNER_PID)
//        StatusHUD --release-modifiers   release the modifiers left set with no key down and exit (ModifierRelease.swift)
//        StatusHUD --mask-secrets-stdin        standard input with its secret-shaped values masked, on standard output (CodePreviewRules.swift)
// Sources: HUD.swift (shared paths, the HUD class, lifecycle), Bar.swift, Mirror.swift and
// AskPrompt.swift (one surface each), Settings.swift (the options), SettingsCard.swift (the settings
// UI), Controls.swift (shared controls, stop shortcut), KeyCast.swift (the keys the walkthrough
// sends, drawn large). Built by `scripts/dw`.
import AppKit

// Before anything else: no window, no state folder and no HUD for it
if CommandLine.arguments.dropFirst().first == "--release-modifiers" { exit(releaseStuckModifiers().status) }
// The flag is longer than 15 bytes on purpose: dw looks for its text in this program before it runs it, and Swift
// keeps a shorter text inside the code, where it is not found
if CommandLine.arguments.dropFirst().first == "--mask-secrets-stdin" { exit(maskSecretsOfInput(from: .standardInput, to: .standardOutput)) }
runEditorModeIfAsked() // dw code's windowless modes end the process here, before any HUD exists (EditorState.swift)
// Kept here for as long as the app runs: the HUD's timers hold it weakly
let hud = startHUD()
NSApplication.shared.run()
