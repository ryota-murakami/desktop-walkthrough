// What a view of the HUD says of itself (issue 356): its name in GLOSSARY.md and what a press on it does. The names are in
// UITermRules.swift, the label that shows both in UITermLabel.swift.
import AppKit

private var uiTermKey: UInt8 = 0
private var uiTermAreaKey: UInt8 = 0
private var helpTextKey: UInt8 = 0

/// Boxes a value for an associated object.
private final class Box<Value> { let value: Value; init(_ value: Value) { self.value = value } }

extension NSView {
    /// The name of this part, or of the surface whose root it is. Written where the part is made; read by {@link UITermFinder}.
    var uiTerm: UITerm? {
        get { (objc_getAssociatedObject(self, &uiTermKey) as? Box<UITerm>)?.value }
        set { objc_setAssociatedObject(self, &uiTermKey, newValue.map(Box.init), .OBJC_ASSOCIATION_RETAIN_NONATOMIC) }
    }

    /// Where in this view its name holds, in the view's own coordinates; nil for all of it. For a view that covers the whole
    /// display and draws on some of it, and for a handle that leaves a place to the button under it.
    var uiTermArea: ((NSPoint) -> Bool)? {
        get { (objc_getAssociatedObject(self, &uiTermAreaKey) as? Box<(NSPoint) -> Bool>)?.value }
        set { objc_setAssociatedObject(self, &uiTermAreaKey, newValue.map(Box.init), .OBJC_ASSOCIATION_RETAIN_NONATOMIC) }
    }

    /// What a press here does, in the user's words: the view's tooltip, or the second line of the UI term label while that
    /// setting is on.
    ///
    /// Why it exists: two tips for one button lie over each other, and a tip taken away and put back is lost to the code that
    /// writes it anew at every refresh. So this is the one writer of `toolTip` in hud/ (`scripts/check` holds that).
    var helpText: String? {
        get { objc_getAssociatedObject(self, &helpTextKey) as? String }
        set {
            objc_setAssociatedObject(self, &helpTextKey, newValue, .OBJC_ASSOCIATION_COPY_NONATOMIC)
            HelpTexts.views.add(self)
            HelpTexts.apply(to: self)
        }
    }
}

/// Who shows the help texts now: macOS as tooltips, or the UI term label.
enum HelpTexts {
    /// Every view that was given one. Weak: a card's buttons come and go.
    fileprivate static let views = NSHashTable<NSView>.weakObjects()
    /// True while the UI term label says them.
    static var areInLabel = false {
        didSet {
            guard areInLabel != oldValue else { return }
            for view in views.allObjects { apply(to: view) }
        }
    }

    fileprivate static func apply(to view: NSView) {
        view.toolTip = areInLabel ? nil : view.helpText
        // AppKit takes the help of accessibility from the tooltip, which can be gone here
        view.setAccessibilityHelp(view.helpText)
    }
}
