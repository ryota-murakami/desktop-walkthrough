import AppKit
// A window over the whole screen that takes clicks and no keyboard, for some seconds
let app = NSApplication.shared
app.setActivationPolicy(.accessory)
let frame = NSScreen.main?.frame ?? .zero
let panel = NSPanel(contentRect: frame, styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
panel.level = .screenSaver
panel.backgroundColor = NSColor(white: 0.5, alpha: 0.3)
panel.orderFrontRegardless()
DispatchQueue.main.asyncAfter(deadline: .now() + (Double(CommandLine.arguments.last ?? "") ?? 2)) { exit(0) }
app.run()
