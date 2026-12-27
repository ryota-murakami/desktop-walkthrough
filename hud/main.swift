// Launches the status HUD.
//
// Usage: StatusHUD <state-dir>   (env: DW_CLAUDE_WINDOW = CGWindowID of the chat terminal, DW_OWNER_PID)
//        (env: DW_HUD_VERSION = the plugin's version and the digest of the sources, for the About window)
//        StatusHUD --release-modifiers   release the modifiers left set with no key down and exit (ModifierRelease.swift)
//        StatusHUD --microphone   print whether the microphone is allowed, and the app it counts to (VoiceBar.swift)
// Sources: HUD.swift (shared paths, the HUD class, lifecycle), Bar.swift, Mirror.swift and
// AskPrompt.swift (one surface each), Settings.swift (the options), SettingsCard.swift (the settings
// UI), Controls.swift (shared controls, stop shortcut), KeyCast.swift (the keys the walkthrough
// sends, drawn large). Built by `dw` (packages/dw/src/hud/program.ts).
import AppKit

// Before anything else: no window, no state folder and no HUD for it
if CommandLine.arguments.dropFirst().first == "--release-modifiers" { exit(releaseStuckModifiers().status) }
if CommandLine.arguments.dropFirst().first == "--microphone" { print(microphonePermission()); exit(0) }
// macOS starts the app by itself for a press on a notification that an ended HUD left: no walkthrough runs then
if CommandLine.arguments.count == 1 { exit(0) }
runEditorModeIfAsked() // dw code's windowless modes end the process here, before any HUD exists (EditorState.swift)
// Kept here for as long as the app runs: the HUD's timers hold it weakly
let hud = startHUD()
NSApplication.shared.run()
