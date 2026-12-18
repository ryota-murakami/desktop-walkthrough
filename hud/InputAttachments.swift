// Pictures and file URLs in the Mirror's Input box (issue 98). The Bridge only needs ordinary
// text paths. A file supplied by the user stays where it is. Only a pasted picture needs a copy.
import AppKit
import UniformTypeIdentifiers

/// Reads the pasteboard for InputTextView and manages the HUD's own PNG files on paste, send and startup.
enum InputAttachments {
    static let folder = "\(stateDir)/attachments"
    /// Prefer PNG on a screenshot pasteboard that also offers other image formats.
    static let pictureTypes: [NSPasteboard.PasteboardType] = [.png, .tiff] + NSImage.imageTypes.compactMap {
        guard let type = UTType($0), type.conforms(to: .image), type != .png, type != .tiff else { return nil }
        return NSPasteboard.PasteboardType($0)
    }

    /// Read the files as paths even when the pasteboard offers a picture preview too.
    /// @param date - The instant of the paste, used for the new PNG's name.
    /// @returns The text to insert as one edit. Only a saved screenshot gets a trailing space.
    /// @throws An attachment failure for the hint row. No path is returned on a write failure.
    static func text(from board: NSPasteboard, type: NSPasteboard.PasteboardType, at date: Date = Date()) throws -> String {
        if type == .fileURL || board.types?.contains(.fileURL) == true {
            let urls = board.readObjects(forClasses: [NSURL.self], options: [.urlReadingFileURLsOnly: true]) as? [URL]
            guard let urls, !urls.isEmpty else { throw AttachmentRule.Failure.notSaved }
            return AttachmentRule.textFor(paths: urls.map(\.path))
        }
        guard let data = board.data(forType: type) else { throw AttachmentRule.Failure.notSaved }
        let png: Data
        if type == .png {
            // Count the original bytes before decoding. Keep the screenshot's PNG unchanged.
            guard data.count <= AttachmentRule.maxBytes else { throw AttachmentRule.Failure.tooLarge }
            guard data.starts(with: [137, 80, 78, 71, 13, 10, 26, 10]), NSBitmapImageRep(data: data) != nil
            else { throw AttachmentRule.Failure.notSaved }
            png = data
        } else {
            guard let bytes = NSBitmapImageRep(data: data)?.representation(using: .png, properties: [:])
            else { throw AttachmentRule.Failure.notSaved }
            png = bytes
        }
        guard png.count <= AttachmentRule.maxBytes else { throw AttachmentRule.Failure.tooLarge }
        let path = try save(png, at: date)
        return AttachmentRule.textFor(paths: [path]) + " "
    }

    /// The folder belongs to the HUD. Never write, expire or touch files through a folder link.
    private static var hasFolder: Bool {
        (try? FileManager.default.attributesOfItem(atPath: folder)[.type]) as? FileAttributeType == .typeDirectory
    }

    /// Save clipboard pixels privately under the first free name in this second.
    /// @throws The write error when the folder or file cannot be created.
    private static func save(_ png: Data, at date: Date) throws -> String {
        let permissions: [FileAttributeKey: Any] = [.posixPermissions: 0o700]
        try FileManager.default.createDirectory(atPath: folder, withIntermediateDirectories: true, attributes: permissions)
        guard hasFolder else { throw AttachmentRule.Failure.notSaved }
        // An earlier HUD may already have created this folder with broader permissions.
        try FileManager.default.setAttributes(permissions, ofItemAtPath: folder)
        var index = 1
        while true {
            let path = "\(folder)/\(AttachmentRule.fileName(at: date, index: index))"
            let fd = open(path, O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW | O_CLOEXEC, 0o600)
            if fd < 0 {
                guard errno == EEXIST else { throw AttachmentRule.Failure.notSaved }
                index += 1
                continue
            }
            let handle = FileHandle(fileDescriptor: fd, closeOnDealloc: true)
            do {
                try handle.write(contentsOf: png)
                try handle.close()
                return path
            } catch {
                unlink(path)
                throw error
            }
        }
    }

    /// An old picture can spend a week in a Draft. Give the agent seven days from the actual send.
    static func sent(_ prompt: String) {
        guard prompt.contains(folder + "/") else { return }
        let now = Date()
        for path in pictures() where prompt.contains(path) {
            try? FileManager.default.setAttributes([.modificationDate: now], ofItemAtPath: path)
        }
    }

    /// Keep even an old picture while it belongs to the Draft. Called only after checking the Draft
    /// at launch, when the HUD owns the state folder and no other HUD can be writing a picture.
    static func removeExpired(keeping draft: String) {
        let now = Date()
        for path in pictures() where !draft.contains(path) {
            guard let modified = mtime(path), AttachmentRule.isExpired(modified: modified, now: now) else { continue }
            unlink(path)
        }
    }

    /// Only regular PNG files directly in the attachment folder participate in expiry.
    private static func pictures() -> [String] {
        let files = FileManager.default
        guard hasFolder, let names = try? files.contentsOfDirectory(atPath: folder) else { return [] }
        return names.compactMap { name in
            let path = "\(folder)/\(name)"
            guard name.hasSuffix(".png"), (try? files.attributesOfItem(atPath: path)[.type]) as? FileAttributeType == .typeRegular else { return nil }
            return path
        }
    }
}
