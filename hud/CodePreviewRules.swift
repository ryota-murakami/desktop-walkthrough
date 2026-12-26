// Rules of the code preview as plain functions: which link is a code link, what `dw` kept for it,
// when a preview shows and goes, which rows it opens on, how large it is and where it sits beside
// the explainer.
// Foundation only: scripts/hud-unit compiles this file without the rest of the HUD (hud-tests/unit).
import Foundation

// MARK: code links

/// Where the debugger-style values attached to a code link came from (issue 16, design decision 2).
enum CodeValueSource: String, Equatable {
    case run
    case test
    case example

    /// The label shown in the preview's note row above the code.
    var label: String {
        switch self {
        case .run: return "値：実行時の値"
        case .test: return "値：テストの値"
        case .example: return "値：例の値"
        }
    }
}

/// Limits the HUD holds a page's `codeLink` values to (issue 16, eng decision 2).
enum CodeValueLimits {
    /// Most `[row, text]` entries kept from one `codeLink` message.
    static let maxEntries = 500
    /// Most Unicode characters kept per value text (cut after 199 + "…" when longer).
    static let maxLength = 200
}

/// A link to a file on GitHub at a commit, a tag or a branch, as a page of the explainer writes it:
/// `https://github.com/<owner>/<repo>/blob/<ref>/<path>[?<query>][#L<a>[-L<b>]]`.
///
/// Why it exists: `dw` (`codeLinks`, packages/dw/src/codeLinks/links.ts), the page (explainer/page.html) and the HUD read
/// the same form, and what the page says about a link is data: the HUD takes nothing from it but
/// these parts. Made by {@link parseCodeLink}; fixtures/code-links/links.tsv holds the form for all
/// three readers. `values` and `valueSource` are part of the link's identity so two links to the
/// same lines with different values open separate previews (issue 16, eng decision 3).
struct CodeLink: Equatable {
    /// Owner and repository, in lower case: GitHub compares both without case.
    let owner: String
    let repo: String
    /// A 40-hex commit, a tag, or a branch name without a slash.
    let ref: String
    /// The file's path in the repository, percent-decoded.
    let path: String
    /// The linked lines, 1-based; nil when the link names none.
    let lines: ClosedRange<Int>?
    /// Debugger-style values shown beside the file's rows: 1-based row → text (up to 200 chars). Empty when none.
    let values: [Int: String]
    /// Where `values` came from; nil when `values` is empty.
    let valueSource: CodeValueSource?

    init(owner: String, repo: String, ref: String, path: String, lines: ClosedRange<Int>?,
         values: [Int: String] = [:], valueSource: CodeValueSource? = nil) {
        self.owner = owner
        self.repo = repo
        self.ref = ref
        self.path = path
        self.lines = lines
        self.values = values
        self.valueSource = values.isEmpty ? nil : (valueSource ?? .example)
    }

    /// Return this link carrying validated debugger-style values and their source.
    func withValues(_ values: [Int: String], source: CodeValueSource?) -> CodeLink {
        CodeLink(owner: owner, repo: repo, ref: ref, path: path, lines: lines, values: values, valueSource: source)
    }

    /// The file's key in `explain/code/index.json`: `<owner>/<repo>@<ref>:<path>`.
    var key: String { "\(owner)/\(repo)@\(ref):\(path)" }

    /// The link rebuilt from its parts, for the browser: the only URL a preview opens.
    ///
    /// Why it exists: a page can run any script, so the text it hands over is never opened as it is.
    /// Whatever that text held, this is a file page on github.com, at the linked lines when it names some.
    var url: String {
        let encoded = path.utf8.split(separator: UInt8(ascii: "/"), omittingEmptySubsequences: false)
            .map { segment in segment.map(percentEncoded).joined() }
            .joined(separator: "/")
        var url = "https://github.com/\(owner)/\(repo)/blob/\(ref)/\(encoded)"
        if let lines {
            // "?plain=1": GitHub shows a file it would render (Markdown, a notebook) as source, where lines can be marked
            url += "?plain=1" + (lines.lowerBound == lines.upperBound ? "#L\(lines.lowerBound)" : "#L\(lines.lowerBound)-L\(lines.upperBound)")
        }
        return url
    }
}

/// One byte of a path as a URL holds it: letters, digits and `-._~` as they are, the rest as `%XX`.
private func percentEncoded(_ byte: UInt8) -> String {
    switch byte {
    case UInt8(ascii: "A")...UInt8(ascii: "Z"), UInt8(ascii: "a")...UInt8(ascii: "z"), UInt8(ascii: "0")...UInt8(ascii: "9"),
         UInt8(ascii: "-"), UInt8(ascii: "."), UInt8(ascii: "_"), UInt8(ascii: "~"):
        return String(UnicodeScalar(byte))
    default:
        return "%" + (byte < 16 ? "0" : "") + String(byte, radix: 16, uppercase: true)
    }
}

private func isLetterOrDigit(_ byte: UInt8) -> Bool {
    (byte >= 48 && byte <= 57) || (byte >= 65 && byte <= 90) || (byte >= 97 && byte <= 122)
}

/// The value of a hex digit, or nil for any other byte.
private func hexValue(_ byte: UInt8) -> UInt8? {
    switch byte {
    case 48...57: return byte - 48
    case 65...70: return byte - 55
    case 97...102: return byte - 87
    default: return nil
    }
}

/// The lines a link's fragment names: `L12` is 12 to 12, `L10-L20` is 10 to 20 (swapped when the
/// second is smaller); a column (`L10C5`) is passed over.
///
/// @param fragment - The bytes after the link's `#`.
/// @returns The lines; nil for line 0, a number of more than 9 digits, or any other fragment.
private func codeLines(in fragment: ArraySlice<UInt8>) -> ClosedRange<Int>? {
    var rest = fragment
    // A run of digits: its value, 0 for more than 9 significant digits (leading zeroes do not count)
    func digits() -> Int? {
        let run = rest.prefix { $0 >= 48 && $0 <= 57 }
        guard !run.isEmpty else { return nil }
        rest = rest.dropFirst(run.count)
        let significant = run.drop { $0 == 48 }
        guard !significant.isEmpty, significant.count <= 9 else { return 0 }
        return significant.reduce(0) { $0 * 10 + Int($1 - 48) }
    }
    // "L<digits>" with an optional "C<digits>": the line
    func position() -> Int? {
        guard rest.first == UInt8(ascii: "L") else { return nil }
        rest = rest.dropFirst()
        guard let line = digits() else { return nil }
        if rest.first == UInt8(ascii: "C") {
            rest = rest.dropFirst()
            guard digits() != nil else { return nil }
        }
        return line
    }
    guard let first = position() else { return nil }
    var last = first
    if rest.first == UInt8(ascii: "-") {
        rest = rest.dropFirst()
        guard let second = position() else { return nil }
        last = second
    }
    guard rest.isEmpty, first > 0, last > 0 else { return nil }
    return min(first, last)...max(first, last)
}

/// Read a link as a code link, or refuse it.
///
/// The link is read as text, never by a URL parser: one would resolve `..` or refuse `[`. Refused
/// (nil): another host, `http:`, anything but `/blob/` (a pull request, a commit, a tree), an owner,
/// repository or ref outside its characters, a path whose escapes do not decode as UTF-8, and a path
/// with an empty, `.` or `..` segment or a control character. Called by {@link CodePreviews} for
/// every link the page reports.
///
/// @param href - The link's `href` attribute as the page wrote it.
/// @returns The link's parts, or nil when it is not a code link.
///
/// @example
/// ```swift
/// parseCodeLink("https://github.com/Acme/Shop/blob/v5.9.0/lib/Parser.php#L41-L58")
/// // owner "acme", repo "shop", ref "v5.9.0", path "lib/Parser.php", lines 41...58
/// parseCodeLink("https://github.com/acme/shop/pull/12") // nil
/// ```
func parseCodeLink(_ href: String) -> CodeLink? {
    let bytes = Array(href.utf8)
    let prefix = Array("https://github.com/".utf8)
    guard bytes.starts(with: prefix) else { return nil }
    var rest = bytes[prefix.count...]
    // The fragment starts at the first "#"; a query starts at the first "?" before it and is dropped
    var fragment: ArraySlice<UInt8>?
    if let hash = rest.firstIndex(of: UInt8(ascii: "#")) {
        fragment = rest[(hash + 1)...]
        rest = rest[..<hash]
    }
    if let question = rest.firstIndex(of: UInt8(ascii: "?")) { rest = rest[..<question] }

    let parts = rest.split(separator: UInt8(ascii: "/"), maxSplits: 4, omittingEmptySubsequences: false)
    guard parts.count == 5, parts[2].elementsEqual("blob".utf8) else { return nil }
    let owner = parts[0], repo = parts[1], ref = parts[3]
    guard let ownerStart = owner.first, isLetterOrDigit(ownerStart),
          owner.allSatisfy({ isLetterOrDigit($0) || $0 == UInt8(ascii: "-") }) else { return nil }
    guard !repo.isEmpty, !repo.elementsEqual(".".utf8), !repo.elementsEqual("..".utf8),
          repo.allSatisfy({ isLetterOrDigit($0) || $0 == UInt8(ascii: "_") || $0 == UInt8(ascii: ".") || $0 == UInt8(ascii: "-") })
    else { return nil }
    guard let refStart = ref.first, isLetterOrDigit(refStart),
          ref.allSatisfy({ isLetterOrDigit($0) || $0 == UInt8(ascii: ".") || $0 == UInt8(ascii: "_") || $0 == UInt8(ascii: "-") })
    else { return nil }

    // The path, percent-decoded first: an escaped ".." or "/" is judged as what it stands for
    var decoded: [UInt8] = []
    var index = parts[4].startIndex
    while index < parts[4].endIndex {
        let byte = parts[4][index]
        if byte == UInt8(ascii: "%") {
            guard index + 2 < parts[4].endIndex, let high = hexValue(parts[4][index + 1]), let low = hexValue(parts[4][index + 2]) else { return nil }
            decoded.append(high << 4 | low)
            index += 3
        } else {
            decoded.append(byte)
            index += 1
        }
    }
    // No control character: a path with a line break or a NUL byte names no file a page would link
    guard !decoded.isEmpty, !decoded.contains(where: { $0 < 32 || $0 == 127 }),
          let path = String(bytes: decoded, encoding: .utf8) else { return nil }
    for segment in decoded.split(separator: UInt8(ascii: "/"), omittingEmptySubsequences: false) {
        if segment.isEmpty || segment.elementsEqual(".".utf8) || segment.elementsEqual("..".utf8) { return nil }
    }

    func text(_ slice: ArraySlice<UInt8>) -> String { String(decoding: slice, as: UTF8.self) }
    return CodeLink(owner: text(owner).lowercased(), repo: text(repo).lowercased(), ref: text(ref), path: path,
                    lines: fragment.flatMap(codeLines(in:)))
}

// MARK: Opening the linked file on this Mac

/// One supported running app. The launcher is relative to that app's bundle, so a
/// second install on PATH cannot take a click meant for the running editor.
struct CodeEditor {
    enum Launcher {
        case goto(String)
        case zed
        case jetBrains(String)

        var path: String {
            switch self {
            case .goto(let command): return "Contents/Resources/app/bin/" + command
            case .zed: return "Contents/MacOS/cli"
            case .jetBrains(let command): return "Contents/MacOS/" + command
            }
        }
    }

    let name: String
    let bundleID: String
    let launcher: Launcher

    static let supported = [
        CodeEditor(name: "VS Code", bundleID: "com.microsoft.VSCode", launcher: .goto("code")),
        CodeEditor(name: "Zed", bundleID: "dev.zed.Zed", launcher: .zed),
        CodeEditor(name: "Cursor", bundleID: "com.todesktop.230313mzl4w4u92", launcher: .goto("cursor")),
        CodeEditor(name: "Devin Desktop", bundleID: "com.exafunction.windsurf", launcher: .goto("devin-desktop")),
        CodeEditor(name: "WebStorm", bundleID: "com.jetbrains.WebStorm", launcher: .jetBrains("webstorm")),
        CodeEditor(name: "PhpStorm", bundleID: "com.jetbrains.PhpStorm", launcher: .jetBrains("phpstorm")),
    ]

    /// The supported editors among the running apps, the one used last first. CodePreviews reads the list when
    /// a preview opens, for its buttons, and again at a click on a code link: the first button and the click name
    /// the same editor unless another editor came to the front, or started or quit, while a preview of code stayed
    /// open (pinned, or under a pointer at rest). A preview that shows a notice reads the list at every refresh.
    static func running(_ ids: [String], last: String?) -> [CodeEditor] {
        var editors = supported.filter { ids.contains($0.bundleID) }
        if let index = editors.firstIndex(where: { $0.bundleID == last }) {
            let first = editors.remove(at: index)
            editors.insert(first, at: 0)
        }
        return editors
    }

    /// Whether an open preview takes another list of buttons.
    ///
    /// Why it exists: a button that moves under the pointer gets the wrong press. Under code the same editors keep their
    /// places when another one of them was used last; a notice names the editor a click opens, so its first button is that one.
    /// Called by {@link CodePreviews.askForEditors} when a table of `dw` changed, and for a notice at every refresh.
    ///
    /// @param shown - The bundle ids of the buttons the preview has.
    /// @param now - The bundle ids of the editors that run, as {@link CodeEditor.running} orders them.
    /// @param underCode - True for a preview that shows code, false for a notice.
    static func buttonsChange(from shown: [String], to now: [String], underCode: Bool) -> Bool {
        underCode ? Set(shown) != Set(now) : shown != now
    }

    /// Called for a press on an editor button and for a click on a code link. Pass the absolute path as one
    /// argument even when it contains spaces.
    func arguments(file: String, line: Int) -> [String] {
        switch launcher {
        case .goto: return ["--goto", "\(file):\(line):1"]
        case .zed: return ["\(file):\(line):1"]
        case .jetBrains: return ["--line", String(line), file]
        }
    }
}

/// The editor a click on a code link opens, or nil when the click opens the link in the browser.
///
/// Why it exists: a click on a code link takes the reader to the link's file in the editor whenever that file is
/// on this Mac and an editor runs, at any moment: also before `dw` kept the link's code, and for a file whose code
/// the Code preview does not show (issue 215). The click and the preview's notice, whose second row says what a
/// click does ({@link CodePreviewNotice.second}), both ask this function ({@link CodePreviews.clickEditor}), which
/// does every read: the link, its local file and the running apps.
///
/// The click counts only for the link the page reported under the pointer or at the press, and only when the URL
/// clicked names the same file and lines. WebKit hands over a URL with `..` already resolved, which
/// {@link parseCodeLink} refuses as the page wrote it: without the match, a click on
/// `blob/main/a/../b.ts` would arrive as `blob/main/b.ts`.
///
/// @param url - The URL clicked, as WebKit gives it; for a notice, the link's own ({@link CodeLink.url}).
/// @param link - The code link the page reported; nil when it reported none.
/// @param localFile - That link's file on this Mac ({@link CodeLink.localFile}); nil when it has none.
/// @param ids - The bundle ids of the running apps.
/// @param last - The bundle id of the editor the reader used last ({@link lastCodeEditor}).
/// @returns The first of the editors that run ({@link CodeEditor.running}); nil when the click opens the browser:
///   no such link, no local file, no supported editor running, or a URL that is not that link.
func codeLinkClickEditor(url: String, link: CodeLink?, localFile: String?, running ids: [String], last: String?) -> CodeEditor? {
    guard let link, localFile != nil, let clicked = parseCodeLink(url),
          clicked.key == link.key, clicked.lines == link.lines else { return nil }
    return CodeEditor.running(ids, last: last).first
}

/// The table of `--local` pairs that a Note or an Explainer page gave, under `explain/code/`: `local/<origin>`, for
/// an origin of the form `dw` writes (`note-<id>`, `page-<n>`, issue 176). Nil for any other text, so a name from a
/// page or a file can name no other path.
///
/// @param origin - Where a preview's link was read: `note-` and the Note's id, or `page-` and the page's number.
/// @returns The table's name without `.tsv`, or nil.
///
/// @example
/// ```swift
/// codeLocalTable(origin: "note-1797835068-13063-16893") // "local/note-1797835068-13063-16893"
/// codeLocalTable(origin: "page-3/../x")                 // nil
/// ```
func codeLocalTable(origin: String) -> String? {
    let parts = origin.split(separator: "-", maxSplits: 1, omittingEmptySubsequences: false)
    guard parts.count == 2, !parts[1].isEmpty else { return nil }
    let id = parts[1]
    let isNote = parts[0] == "note" && id.count <= 64 && id.allSatisfy { ($0.isASCII && ($0.isLetter || $0.isNumber)) || $0 == "-" }
    let isPage = parts[0] == "page" && id.count <= 9 && id.allSatisfy { $0.isASCII && $0.isNumber }
    return isNote || isPage ? "local/\(origin)" : nil
}

/// What a folder of git has checked out now, read from git's own files.
///
/// Why it exists: a row of `worktrees.tsv` says what its folder had checked out when `dw` listed it, and the folder can
/// take another branch at any time after that. The HUD runs no git, and each hover asks (issue 216): `.git` and `HEAD`
/// are two small files. Made by {@link CodeLink.localSource} for a row, and by {@link CodeLinkFile.hasCheckedOut}.
struct GitCheckout {
    /// The branch, as `refs/heads/<name>`, or the commit when no branch is checked out: the third field of a row.
    let head: String
    /// The folder of the repository that is this checkout's own: a clone's `.git`, or `.git/worktrees/<name>` of the clone.
    private let gitFolder: URL

    /// @param folder - The checkout's folder.
    /// @returns nil when the folder has none of git's files, or they cannot be read.
    init?(folder: String) {
        let root = URL(fileURLWithPath: folder, isDirectory: true)
        let dot = root.appendingPathComponent(".git")
        // A linked worktree's `.git` is a file that names its folder, by an absolute path or one from the worktree
        if let named = Self.text(dot) {
            guard named.hasPrefix("gitdir: ") else { return nil }
            gitFolder = URL(fileURLWithPath: String(named.dropFirst(8)), isDirectory: true, relativeTo: root)
        } else {
            gitFolder = dot
        }
        guard let head = Self.text(gitFolder.appendingPathComponent("HEAD")) else { return nil }
        self.head = head.hasPrefix("ref: ") ? String(head.dropFirst(5)) : head
    }

    /// The commit that is checked out: the branch's, from a file of its own or from `packed-refs`, or `head` itself.
    var commit: String? {
        guard head.hasPrefix("refs/") else { return head }
        // Every checkout of a repository shares its branches: a linked worktree names the folder they are in
        let shared = Self.text(gitFolder.appendingPathComponent("commondir"))
            .map { URL(fileURLWithPath: $0, isDirectory: true, relativeTo: gitFolder) } ?? gitFolder
        if let commit = Self.text(shared.appendingPathComponent(head)) { return commit }
        let packed = readPlainFile(atPath: shared.appendingPathComponent("packed-refs").path, maxBytes: 16_777_216)
        // "<commit> <branch>", one per line
        return packed.map { String(decoding: $0, as: UTF8.self) }?.split(separator: "\n").first { $0.hasSuffix(" \(head)") }
            .map { String($0.prefix(while: { $0 != " " })) }
    }

    /// A small file of git's without its line break; nil for a folder and for a file that is not there.
    private static func text(_ file: URL) -> String? {
        readPlainFile(atPath: file.path, maxBytes: 65_536).map { String(decoding: $0, as: UTF8.self).trimmingCharacters(in: .newlines) }
    }
}

/// A code link's file on this Mac, and the folder that gave it.
///
/// Why it exists: whether the editor's line can be trusted without the kept code, and whether a whole file is another
/// version than the link's, follow from the folder. Made by {@link CodeLink.localSource}; read by {@link CodePreviews}.
struct CodeLinkFile: Equatable {
    /// The file's absolute path, symlinks resolved.
    let path: String
    /// The checkout it lies in; nil for a `--local` file, which is held to no folder.
    let folder: String?
    /// True when a row of `worktrees.tsv` gave the folder: its branch has the link's commit. False for the clone, which
    /// may be on any branch.
    let isOnTheLinksBranch: Bool

    /// Whether the folder has this commit checked out now: the lines of a link at it are then the file's own lines, unless
    /// the file has edits that are not committed ({@link codeEditorPlace}).
    func hasCheckedOut(_ commit: String) -> Bool { folder.flatMap(GitCheckout.init(folder:))?.commit == commit.lowercased() }
}

extension CodeLink {
    /// This link's commit, in lower case as git prints it. Nil unless the ref is a full commit: a tag or a branch
    /// moves, so no checkout stands for it.
    private var commit: String? {
        ref.utf8.count == 40 && ref.utf8.allSatisfy({ hexValue($0) != nil }) ? ref.lowercased() : nil
    }

    /// The path of this link's file on this Mac, or nil when it has none ({@link CodeLink.localSource}).
    func localFile(clones: String, local: String, worktrees: String = "", own: String = "") -> String? {
        localSource(clones: clones, local: local, worktrees: worktrees, own: own)?.path
    }

    /// Find the local file for the editor buttons when a preview opens, again on press, and on a click.
    ///
    /// A page may name a path inside a checkout. Only dw can name a dependency elsewhere: the Note or
    /// page the link was read from first (`own`, issue 176), then the last pair given for the file (`local`). Such
    /// a row (an explicit working copy for the file) decides alone. Without one, the first folder that
    /// gives the file decides, in this order: the checkouts that have or hold the link's commit, as `dw` ordered them
    /// (`worktrees.tsv`, for a link at a full commit only), then the clone of the repository (`clones.tsv`), which may be
    /// on another branch. A row of a checkout counts while its folder still has what the row names checked out, or the
    /// link's own commit: a worktree that took another branch is passed over (issue 216). A folder gives the file only
    /// when it is a regular file inside the folder, symlinks resolved, that can be read, so a worktree that is gone, that
    /// lacks the file or whose file cannot be read leaves the link the next folder's. A `--local` file is not asked whether
    /// it can be read: its row decides alone, and the editor's launcher is not started for a file that cannot.
    ///
    /// @param clones - The text of `explain/code/clones.tsv`: `<owner>/<repo>`, a tab and the clone's folder.
    /// @param local - The text of `explain/code/local.tsv`: the link's key, a tab and the file.
    /// @param worktrees - The text of `explain/code/worktrees.tsv`: `<owner>/<repo>@<commit>`, a tab, a checkout's folder, a
    ///   tab and what it has checked out ({@link GitCheckout.head}). Empty when no checkout was listed.
    /// @param own - The text of the table of the Note or page the link was read from ({@link codeLocalTable}): the
    ///   link's key, a tab and the file. Empty when that Note or page gave no pair.
    /// @returns The file and its folder; nil when no table has a row, or no folder gives the file.
    func localSource(clones: String, local: String, worktrees: String = "", own: String = "") -> CodeLinkFile? {
        /// The fields after the key of every row with this key whose first one is an absolute path. The last field keeps its
        /// tabs: a `--local` file can lie in a folder with one in its name
        func rows(_ table: String, key: String, fields count: Int = 2) -> [[String]] {
            table.split(separator: "\n").compactMap { row in
                let fields = row.split(separator: "\t", maxSplits: count - 1).map(String.init)
                return fields.count > 1 && fields[0] == key && fields[1].hasPrefix("/") ? Array(fields.dropFirst()) : nil
            }
        }
        /// The path of `target` once symlinks are resolved, when it is a regular file (and, with a `folder`, lies inside it)
        func regularFile(_ target: URL, inside folder: URL? = nil) -> String? {
            let file = target.resolvingSymlinksInPath()
            if let folder, !file.path.hasPrefix(folder.path + "/") { return nil }
            return (try? file.resourceValues(forKeys: [.isRegularFileKey]).isRegularFile) == true ? file.path : nil
        }

        /// The link's file in a checkout, when it can be read
        func file(in folder: String) -> String? {
            let root = URL(fileURLWithPath: folder).resolvingSymlinksInPath()
            return regularFile(root.appendingPathComponent(path), inside: root).flatMap { FileManager.default.isReadableFile(atPath: $0) ? $0 : nil }
        }

        if let dependency = (rows(own, key: key) + rows(local, key: key)).first?[0] {
            return regularFile(URL(fileURLWithPath: dependency)).map { CodeLinkFile(path: $0, folder: nil, isOnTheLinksBranch: false) }
        }
        // A checkout on the link's branch holds the file the page means
        for row in commit.map({ rows(worktrees, key: "\(owner)/\(repo)@\($0)", fields: 3) }) ?? [] where row.count > 1 {
            guard let checkout = GitCheckout(folder: row[0]), checkout.head == row[1] || checkout.commit == commit else { continue }
            if let file = file(in: row[0]) { return CodeLinkFile(path: file, folder: row[0], isOnTheLinksBranch: true) }
        }
        // The clone may be on another branch: asked last
        guard let clone = rows(clones, key: "\(owner)/\(repo)").first?[0], let file = file(in: clone) else { return nil }
        return CodeLinkFile(path: file, folder: clone, isOnTheLinksBranch: false)
    }
}

/// Where an editor opens a link's file, and what the Status bar says when the reader has to know more.
struct CodeEditorPlace: Equatable {
    /// 1-based.
    let line: Int
    /// nil when the place is the link's.
    let notice: String?
}

/// Decide where a press on an editor button or a click opens a link's file.
///
/// Why it exists: the file on this Mac can be another version than the link's. The linked rows are looked for in it, and the
/// Status bar warns when they are not found. Without the code `dw` keeps there is nothing to look for: the link's own line is
/// taken without a word in a folder that has the link's commit checked out, and is a guess in any other (issue 215). Edits of
/// the file that are not committed can move the rows there too, and nothing says so: the HUD runs no git, and git's own files
/// name the commit and not what was edited since. It lasts until `dw` has kept the code, and for good for a file it does not
/// keep (over 1 MB). A link to a whole file names no rows, so another version would open without a word: it is compared whole,
/// and the Status bar says so too when there is nothing to compare, unless its folder is on the link's branch, where a later
/// version is what the reader works on (issue 216). Called by {@link CodePreviews.openEditor}.
///
/// @param kept - The file's text at the link's commit, as `dw` kept it; nil when it kept none.
/// @param lines - The link's own lines; nil when it names none.
/// @param local - The text of the file on this Mac; nil when it is too large to compare or no text.
/// @param isAtTheLinksCommit - True when the folder has the link's commit checked out now ({@link CodeLinkFile.hasCheckedOut}).
/// @param mayBeAnotherBranch - True for a file from the clone, which may be on any branch; false for one from a checkout on
///   the link's branch and for a `--local` file.
/// @returns The line the rows moved to, else the link's own first line, else 1.
func codeEditorPlace(kept: String?, lines: ClosedRange<Int>?, local: String?, isAtTheLinksCommit: Bool, mayBeAnotherBranch: Bool) -> CodeEditorPlace {
    guard let lines else {
        func withoutCarriageReturns(_ text: String) -> String { text.replacingOccurrences(of: "\r\n", with: "\n") }
        guard mayBeAnotherBranch else { return CodeEditorPlace(line: 1, notice: nil) }
        guard let kept, let local else { return CodeEditorPlace(line: 1, notice: isAtTheLinksCommit ? nil : NavigationRule.versionUnconfirmed) }
        return CodeEditorPlace(line: 1, notice: withoutCarriageReturns(kept) == withoutCarriageReturns(local) ? nil : NavigationRule.anotherVersion)
    }
    if let kept, let local, let line = codeEditorLine(text: kept, lines: lines, local: local) { return CodeEditorPlace(line: line, notice: nil) }
    if kept == nil, isAtTheLinksCommit { return CodeEditorPlace(line: lines.lowerBound, notice: nil) }
    return CodeEditorPlace(line: lines.lowerBound, notice: NavigationRule.lineUnconfirmed("\(lines.lowerBound)"))
}

/// The line linked rows have in the file on this Mac: the link's own while they still match there, else the one place where
/// all of them stand in full. Nil when there is none, or more than one. Called by {@link codeEditorPlace}.
func codeEditorLine(text: String, lines: ClosedRange<Int>?, local: String) -> Int? {
    guard let lines else { return 1 }
    guard lines.upperBound <= codeLineCount(text),
          let linked = copyText(text: text, lines: lines, isNotice: false) else { return nil }
    if copyText(text: local, lines: lines, isNotice: false) == linked { return lines.lowerBound }
    // Delimit both ends, including the last row of a file without a trailing newline.
    let normalized = local.replacingOccurrences(of: "\r\n", with: "\n")
    let file = ("\n" + normalized + (normalized.hasSuffix("\n") ? "" : "\n")) as NSString
    let target = "\n" + linked + "\n"
    let found = file.range(of: target, options: .literal)
    guard found.location != NSNotFound else { return nil }
    // Advance only past the leading newline: two matches can overlap.
    let rest = NSRange(location: found.location + 1, length: file.length - found.location - 1)
    guard file.range(of: target, options: .literal, range: rest).location == NSNotFound else { return nil }
    return file.substring(to: found.location).utf8.reduce(1) { $1 == 10 ? $0 + 1 : $0 }
}

/// What a preview's header says about the linked lines: "L289–307", "L12", or nothing.
///
/// @param lines - The linked lines; nil when the link names none.
/// @returns The text beside the path.
func codeLinesLabel(_ lines: ClosedRange<Int>?) -> String {
    guard let lines else { return "" }
    return lines.lowerBound == lines.upperBound ? "L\(lines.lowerBound)" : "L\(lines.lowerBound)–\(lines.upperBound)"
}

/// The furthest a number of a link's box may be from zero, in CSS pixels of the page's view.
///
/// A link's box is where the page draws the link in its view, so its numbers are a few thousand at
/// most. A million is far beyond any page, and far inside what is still a number once the zoom and
/// the web view's place on screen are worked in.
let codeLinkBoxLimit: CGFloat = 1_000_000

/// The box of a link as a page's message gives it, when a page can hold such a box.
///
/// Why it exists: a page of the explainer holds what its author wrote, scripts included, so what a
/// message says about a link is data. Four finite numbers are not yet a box: near the end of
/// CGFloat's range they become infinite once the zoom and the web view's place on screen are
/// worked in, the place computed for the preview is then not a number, and AppKit raises an
/// exception on a window frame that is none. Called by Explainer.screenRect before any arithmetic
/// on the numbers.
///
/// @param value - What the message holds under `rect`: `[left, top, width, height]` in CSS pixels of the page's view.
/// @returns The four numbers; nil unless the value is four numbers no further from zero than
///   {@link codeLinkBoxLimit}, with a width and a height that are not negative.
func codeLinkPageBox(_ value: Any?) -> [CGFloat]? {
    guard let numbers = value as? [NSNumber], numbers.count == 4 else { return nil }
    let box = numbers.map { CGFloat($0.doubleValue) }
    // A value that is not a number fails the comparison too
    guard box.allSatisfy({ abs($0) <= codeLinkBoxLimit }), box[2] >= 0, box[3] >= 0 else { return nil }
    return box
}

/// Cut `text` to at most `CodeValueLimits.maxLength` characters, ending with "…" when cut.
private func cutCodeValue(_ text: String) -> String {
    guard text.count > CodeValueLimits.maxLength else { return text }
    return String(text.prefix(CodeValueLimits.maxLength - 1)) + "…"
}

/// Read and validate debugger-style `values` and `source` from a page's `codeLink` message.
///
/// Why it exists: a page's script message is untrusted data (issue 16, eng decision 2). Invalid
/// pairs (wrong shape, row < 1, non-integer or boolean row, non-string or empty text) are dropped;
/// at most 500 entries are kept; each text is cut to 200 characters (199 + "…"); and an unknown or
/// missing `source` becomes `.example` (`値：例の値`) whenever at least one value is kept.
/// Called by {@link CodePreviews.linkChanged}.
///
/// @param values - What the message holds under `values`: `[[row, text], ...]`.
/// @param source - What the message holds under `source`: `"run"`, `"test"` or `"example"`.
/// @returns Validated row → text map and source (nil when no values were kept).
func parseCodeLinkValues(values rawValues: Any?, source rawSource: Any?) -> (values: [Int: String], source: CodeValueSource?) {
    guard let list = rawValues as? [Any] else { return ([:], nil) }
    var kept: [Int: String] = [:]
    var accepted = 0
    for item in list {
        guard accepted < CodeValueLimits.maxEntries else { break }
        guard let pair = item as? [Any], pair.count >= 2,
              let rowNum = pair[0] as? NSNumber,
              CFGetTypeID(rowNum) != CFBooleanGetTypeID(),
              let rawText = pair[1] as? String, !rawText.isEmpty else { continue }
        // Only whole positive line numbers fit a file's rows; Int(exactly:) rejects 2^63 without trapping
        guard let row = Int(exactly: rowNum.doubleValue), row >= 1 else { continue }
        accepted += 1
        if let existing = kept[row] {
            kept[row] = cutCodeValue("\(existing)  \(rawText)")
        } else {
            kept[row] = cutCodeValue(rawText)
        }
    }
    guard !kept.isEmpty else { return ([:], nil) }
    let source = (rawSource as? String).flatMap(CodeValueSource.init(rawValue:)) ?? .example
    return (kept, source)
}

/// The note row above a preview's code, and whether it is the values' source label or a past-end warning.
///
/// Why it exists: a preview with in-range values shows its source label in the note row (`値：…`),
/// adding one row to the panel's height; when linked lines lie past the file's end, that warning
/// stands instead and no values are drawn (issue 16, design decision 2). Called by
/// {@link CodePreviews.content}.
///
/// @param lines - The link's own lines; nil when it names none.
/// @param fileLines - The file's number of lines ({@link codeLineCount}).
/// @param values - The link's validated values.
/// @param source - The link's validated value source.
/// @returns `(text, isValues)` when a note row shows; nil when neither warning nor in-range values apply.
func codePreviewNote(lines: ClosedRange<Int>?, fileLines: Int, values: [Int: String], source: CodeValueSource?) -> (text: String, isValues: Bool)? {
    if let lines, lines.lowerBound > fileLines {
        return (CodePreviewNotice.pastEnd(fileLines: fileLines), false)
    }
    guard values.keys.contains(where: { $0 >= 1 && $0 <= fileLines }) else { return nil }
    return ((source ?? .example).label, true)
}

/// Rows the preview panel is tall enough for: the rows it opens on (or 2 for a notice), plus 1 when
/// a note row sits above the code (past-end warning or values source label).
func codePreviewTotalRows(open: ClosedRange<Int>, isNotice: Bool, hasNote: Bool) -> Int {
    (isNotice ? 2 : open.count) + (hasNote ? 1 : 0)
}

// MARK: what dw kept

/// What `explain/code/index.json` holds for a file.
enum CodeEntry: Equatable {
    /// The file was read: its name under `explain/code/files/`.
    case ok(file: String)
    /// It was not: `missing`, `not-a-file`, `too-large`, `empty`, `binary`, `not-utf8` or `unread`.
    case unreadable(status: String)
    /// The index has no entry for the file (or there is no index yet).
    case absent
}

/// Look a file up in the index `dw explain` keeps.
///
/// Why it exists: the index is a file anyone who can write the state folder can change, and its
/// `file` becomes a path the HUD reads. Only a name of four digits and `.txt` is taken, so nothing
/// outside `explain/code/files/` is ever read. Called by {@link CodePreviews} each time a preview
/// shows, and again while a preview waits for its entry.
///
/// @param key - The file's key ({@link CodeLink.key}).
/// @param index - The bytes of `index.json`; nil when the file is not there.
/// @returns The entry. An `ok` entry whose file name is not of that form is `unreadable("unread")`.
///
/// @example
/// ```swift
/// codeEntry(key: link.key, index: FileManager.default.contents(atPath: codeIndexPath))
/// ```
func codeEntry(key: String, index: Data?) -> CodeEntry {
    guard let index, let object = try? JSONSerialization.jsonObject(with: index) as? [String: Any],
          let files = object["files"] as? [String: Any], let entry = files[key] as? [String: Any],
          let status = entry["status"] as? String else { return .absent }
    guard status == "ok" else { return .unreadable(status: status) }
    guard let file = entry["file"] as? String, isCodeFileName(file) else { return .unreadable(status: "unread") }
    return .ok(file: file)
}

/// True for the names `dw` gives the files it keeps: four digits and `.txt`.
func isCodeFileName(_ name: String) -> Bool {
    let bytes = Array(name.utf8)
    return bytes.count == 8 && bytes[0..<4].allSatisfy { $0 >= 48 && $0 <= 57 } && bytes[4...].elementsEqual(".txt".utf8)
}

/// The number of lines of a file, counted as the preview's page cuts rows: at every line feed, a last
/// line without one counts, and a file is never less than one line.
///
/// Why it exists: the rows a preview opens on and the rows its page draws must be counted the same
/// way. Bytes are counted: Swift takes a carriage return with its line feed as one character.
///
/// @param text - The file's text.
/// @returns Its number of lines, at least 1.
func codeLineCount(_ text: String) -> Int {
    var feeds = 0
    var last: UInt8 = 10
    for byte in text.utf8 {
        if byte == 10 { feeds += 1 }
        last = byte
    }
    return max(1, last == 10 ? feeds : feeds + 1)
}

/// The two rows a preview shows in place of code it cannot show, and the row over code whose linked
/// lines are not in the file.
enum CodePreviewNotice {
    /// The second row of every notice: what a click on the link does now.
    ///
    /// @param editor - The editor the click opens ({@link codeLinkClickEditor}); nil when it opens GitHub.
    static func second(editor: CodeEditor?) -> String { "リンクをクリックすると \(editor?.name ?? "GitHub") で開きます" }

    /// The first row.
    ///
    /// @param status - The entry's status in the index; nil when the index has no entry for the file.
    /// @returns What is said about the file. A status this version does not know reads as `unread`.
    static func first(status: String?) -> String {
        switch status {
        case nil: return "このリンクのコードは、まだ取り込まれていません"
        case "missing": return "このコミットに、このファイルはありません"
        case "not-a-file": return "このリンクが指しているのはファイルではありません"
        case "too-large": return "ファイルが大きいため表示しません（1 MB 超）"
        case "empty": return "このファイルは空です"
        case "binary", "not-utf8": return "テキストとして読めないファイルのため表示しません"
        // The commit's code: the clone can have the file at another commit, and the second row then names the editor that opens it
        default: return "このコミットのコードを読み込めませんでした（手元のクローンからも GitHub からも）"
        }
    }

    /// The row over the code when the linked lines are past the end of the file.
    ///
    /// @param fileLines - The file's number of lines.
    static func pastEnd(fileLines: Int) -> String { "この行はファイルにありません（全 \(fileLines) 行）" }

    /// The first notice row when a file has more lines than the preview draws ({@link CodePreviewLayout.maxRows}).
    ///
    /// @param fileLines - The file's number of lines.
    static func tooManyRows(fileLines: Int) -> String {
        "行数が多いため表示しません（全 \(fileLines) 行・上限 \(CodePreviewLayout.maxRows) 行）"
    }
}

// MARK: when a preview shows and goes

/// The times and limits of the code preview.
enum CodePreviewTiming {
    /// Seconds on one link before its preview shows: a pointer that only crosses a link shows nothing.
    static let dwell = 0.3
    /// Seconds still, outside the link and the preview, before the preview closes.
    static let rest = 0.4
    /// Points between two ticks under which the pointer is still.
    static let stillDistance = 1.0
    /// The most previews that stay pinned: pinning one more closes the oldest.
    static let pinLimit = 4
    /// Seconds the primary button is up while a page still reports a selection drag before the HUD ends
    /// that drag: its release never reached the page ({@link dragReleaseLost}).
    static let lostRelease = 0.3
    /// Seconds after a selection drag let go outside its preview during which that selection owns
    /// Command-C without the pointer on the preview ({@link ownsCopyAfterRelease}).
    static let copyAfterRelease = 10.0

    /// Whole milliseconds between two readings of the clock.
    ///
    /// Why it exists: in floating point 100.3 − 100 is just under 0.3, so a rule written in seconds
    /// showed a preview one tick late. The rules count in these whole numbers.
    static func milliseconds(from start: TimeInterval, to end: TimeInterval) -> Int {
        Int(((end - start) * 1000).rounded())
    }
}

/// What one tick of the pointer asks of the previews.
enum CodePreviewStep: Equatable {
    case none
    /// Show this link's code in the unpinned preview, in place of what it showed.
    case show(CodeLink, anchor: CGRect)
    /// Close the unpinned preview.
    case closeUnpinned
}

/// Decides, tick by tick, when the unpinned preview shows and when it closes.
///
/// Why it exists: the preview follows where the pointer rests, and that must be answerable without
/// a screen or a clock ("the pointer left 0.37 s ago: is it still there?"). A link's preview shows
/// once per stay on the link, so a preview the reader closed does not come back under a pointer
/// that never left, and none comes after the reader pressed the link. Owned by {@link CodePreviews}, which calls
/// {@link CodePreviewHover.step} on the HUD's fast timer; hud-tests/unit holds each row of the table in the spec.
struct CodePreviewHover {
    /// The code link the pointer is on, and since when (nil: it is on none).
    private var candidate: CodeLink?
    private var candidateSince: TimeInterval = 0
    /// True once the candidate's preview was asked for: not again until the pointer left the link.
    private var hasShown = false
    /// The link the reader pressed, until a tick finds the pointer off it: it shows no preview.
    private var pressed: CodeLink?
    /// Where the pointer was at the previous tick.
    private var lastPoint: CGPoint?
    /// Since when the pointer has been still outside the link and the preview (nil: it is on one of them).
    private var stillSince: TimeInterval?

    /// The reader pressed this link: they are on their way to its file, so its preview stays away until the pointer
    /// has left the link and comes back, whether or not the pointer rested on the link before (issue 218). A preview of
    /// the link closes at the next tick: it can have opened between the mouse-down, which closes the one that is open
    /// ({@link CodePreviews.mouseDown}), and the page's message. Called by {@link CodePreviews.linkChanged} for a press the
    /// page reports.
    mutating func press(_ link: CodeLink) { pressed = link }

    /// One tick.
    ///
    /// @param now - The clock, in seconds.
    /// @param point - Where the pointer is on screen.
    /// @param link - The code link the page last said is under the pointer, with its place on screen.
    /// @param unpinned - The frame and the link of the unpinned preview, when there is one. The frame
    ///   is null while that preview is not on screen yet.
    /// @param pinned - The links of the pinned previews.
    /// @param held - True while a selection drag that began in any preview (unpinned or pinned) is
    ///   still down (a primary press on a row, right of its number, which its page reported). Nothing
    ///   shows and nothing closes meanwhile: the reader drags the pointer out of the preview to make
    ///   its code scroll (issue 12).
    /// @returns What to do now.
    mutating func step(now: TimeInterval, point: CGPoint, link: (CodeLink, CGRect)?,
                       unpinned: (CGRect, CodeLink)?, pinned: [CodeLink], held: Bool = false,
                       isCovered: Bool = false) -> CodePreviewStep {
        defer { lastPoint = point }
        // A held drag: the rest and the link waited on are forgotten, and count again from the release
        if held {
            stillSince = nil
            candidate = nil
            return .none
        }
        if let pressed, unpinned?.1 == pressed { return .closeUnpinned }
        if link?.0 != pressed { pressed = nil }
        if let (onLink, anchor) = link {
            // Another link (or the same one again after the pointer left it): its wait starts over
            if candidate != onLink {
                candidate = onLink
                candidateSince = now
                hasShown = false
            }
            // A preview that shows this file with these lines is there already: no second copy
            let isShown = unpinned?.1 == onLink || pinned.contains(onLink)
            if !hasShown, !isShown, onLink != pressed, CodePreviewTiming.milliseconds(from: candidateSince, to: now) >= Int(CodePreviewTiming.dwell * 1000) {
                hasShown = true
                stillSince = nil
                return .show(onLink, anchor: anchor)
            }
        } else {
            candidate = nil
        }

        guard let (frame, shown) = unpinned else {
            stillSince = nil
            return .none
        }
        // On the link or on the uncovered preview: it stays; a covered preview does not count as under the pointer
        if link?.0 == shown || (!isCovered && frame.contains(point)) {
            stillSince = nil
            return .none
        }
        // Off both: it stays while the pointer moves, and goes once the pointer has rested
        let moved = lastPoint.map { hypot(point.x - $0.x, point.y - $0.y) >= CodePreviewTiming.stillDistance } ?? true
        guard let since = stillSince, !moved else {
            stillSince = now
            return .none
        }
        guard CodePreviewTiming.milliseconds(from: since, to: now) >= Int(CodePreviewTiming.rest * 1000) else { return .none }
        stillSince = nil
        return .closeUnpinned
    }
}

/// Whether the release of a selection drag keeps the selection for Command-C: it pins the preview
/// when that preview follows the pointer, and the selection owns Command-C for a while
/// ({@link ownsCopyAfterRelease}), in a preview pinned before as well.
///
/// Why it exists: a reader who drags a selection out of a preview to make it scroll lets the button
/// go outside it. A preview that follows the pointer would close 0.4 s later and take the selection
/// with it before Command-C could copy it, so such a release keeps the preview, as a press on its pin
/// does (issue 12, design decision 1); and Command-C, which needs the pointer on the panel, would go to
/// the app in front of any preview. Called by {@link CodePreviews} when the page reports that a drag
/// ended with a release of the button (`reason: "up"`).
///
/// @param inside - True when the pointer is on the preview's frame at the release.
/// @param selectionEmpty - True when nothing is selected in its page at the release.
/// @returns True to keep the selection: a release outside the preview with text selected.
///
/// @example
/// ```swift
/// pinsOnRelease(inside: false, selectionEmpty: false) // true
/// pinsOnRelease(inside: true, selectionEmpty: false)  // false: the reader is still on the preview
/// ```
func pinsOnRelease(inside: Bool, selectionEmpty: Bool) -> Bool {
    !inside && !selectionEmpty
}

/// Where the button was let go at the release of a selection drag, as the page's end message says it.
///
/// Why it exists: the HUD decides whether a release outside a preview keeps its selection from where
/// the button was let go; the place of the pointer when the message arrives may lie across the
/// panel's edge from it (issue 12, decision from the review of the pull request). What the page says
/// is data, as for a code link's box ({@link codeLinkPageBox}). Called by {@link CodePreviewPanel}
/// for a release's end message (`reason: "up"`).
///
/// @param x - What the message holds under `x`: CSS px from the view's left edge.
/// @param y - The same under `y`, downwards from the view's top edge.
/// @returns The place in CSS px of the view (it may lie outside the view); nil unless both are
///   numbers no farther from zero than {@link codeLinkBoxLimit}. The caller then reads the pointer.
///
/// @example
/// ```swift
/// codePreviewReleasePlace(x: NSNumber(value: -100), y: NSNumber(value: 47)) // (-100, 47)
/// codePreviewReleasePlace(x: nil, y: NSNumber(value: 47))                   // nil
/// ```
func codePreviewReleasePlace(x: Any?, y: Any?) -> CGPoint? {
    guard let x = x as? NSNumber, let y = y as? NSNumber else { return nil }
    let place = CGPoint(x: x.doubleValue, y: y.doubleValue)
    // A value that is not a number fails the comparison too
    guard abs(place.x) <= codeLinkBoxLimit, abs(place.y) <= codeLinkBoxLimit else { return nil }
    return place
}

/// The request id a preview page echoes back in its `shown` and `drag` messages, or nil when the
/// value is not an integer.
///
/// Why it exists: what the page posts is data, and Swift's `NSNumber` bridges booleans (`true` has
/// `intValue == 1`), so a boolean or fractional value must not match a request id. Called by
/// {@link CodePreviewPanel} to drop messages queued from a file drawn before the current one.
///
/// @param value - What the message holds under `id`.
/// @returns The integer request id, or nil unless `value` is a finite whole number (not a boolean).
func codePreviewMessageID(_ value: Any?) -> Int? {
    guard let number = value as? NSNumber, CFGetTypeID(number) != CFBooleanGetTypeID() else { return nil }
    let double = number.doubleValue
    guard double.isFinite, double.rounded() == double else { return nil }
    return Int(exactly: double)
}

/// Whether a selection drag that a preview's page still reports is over, its release lost.
///
/// Why it exists: a release the page never hears (the button let go over another app) would leave the
/// page's drag open, scrolling toward the edge the pointer was last near unless a move with no button
/// held stopped it (such a move comes just before a release too, so it does not end the drag).
/// WebKit's own selection autoscroll, which runs outside the view (and over the scroll bars' strips
/// when they show always), never got the release either and would scroll on as well. The HUD sees the
/// button itself, so once it has been up this long it ends the drag in the page
/// (`dwEndDrag('nobutton')`) and hands the web view a release, which ends the press WebKit still holds
/// as the reader's own release would have (the selection stays as dragged); neither pins anything.
/// The wait lets a release that is still on its way from the page's process end the drag the reader's
/// way. Called by {@link CodePreviews} on every tick while a page reports a drag and the primary
/// button is up.
///
/// @param buttonUpSince - When the HUD first saw the primary button up during the drag, on the
///   previews' clock.
/// @param now - The previews' clock now.
/// @returns True from 0.3 s after the button was first seen up.
///
/// @example
/// ```swift
/// dragReleaseLost(buttonUpSince: 100.0, now: 100.29) // false
/// dragReleaseLost(buttonUpSince: 100.0, now: 100.3)  // true
/// ```
func dragReleaseLost(buttonUpSince: TimeInterval, now: TimeInterval) -> Bool {
    CodePreviewTiming.milliseconds(from: buttonUpSince, to: now) >= Int(CodePreviewTiming.lostRelease * 1000)
}

/// Advance the lost-release clock of a single preview's drag and say whether that drag is now over.
///
/// Why it exists: once the primary button has been seen up during a drag, that drag cannot continue.
/// A second press elsewhere inside 0.3 s is a new press, not the same drag, so it must not reset the
/// wait; keeping the first-seen-up time ends the old drag 0.3 s later even while the second press is
/// held. Called by {@link CodePreviewPanel.isDragLost} on every tick while the panel reports a drag.
///
/// @param buttonUpSince - When the primary button was first seen up during this drag, on the
///   previews' clock; nil until the button is first seen up. Updated in place and cleared on expiry.
/// @param buttonDown - True while the primary mouse button is held down now.
/// @param now - The previews' clock now.
/// @returns True once 0.3 s have passed since the button was first seen up for this drag.
func stepLostDrag(buttonUpSince: inout TimeInterval?, buttonDown: Bool, now: TimeInterval) -> Bool {
    if buttonUpSince == nil {
        // Button has stayed down since this drag began: wait starts only once it is seen up
        guard !buttonDown else { return false }
        buttonUpSince = now
    }
    guard let since = buttonUpSince, dragReleaseLost(buttonUpSince: since, now: now) else { return false }
    buttonUpSince = nil
    return true
}

/// Whether a release outside a preview may give its selection Command-C.
///
/// Why it exists: another app may come to the front, or a click may land outside the panel, after the
/// press and before the page's release message reaches the HUD. Such an activation finds no release
/// to end yet, and the release would then give the preview's selection Command-C in the app the reader
/// went to, for up to 10 s. A release takes the key only when nothing took the reader elsewhere since
/// the drag began; the preview is still pinned, the selection stays to be read (issue 12, decision
/// from the review of the pull request). Called by {@link PageSelection.ownCopyAfterRelease}.
///
/// @param dragBeganAt - When the page reported the drag's start, on the previews' clock; nil when the
///   selection heard of no start.
/// @param wentElsewhereAt - When another app last came to the front or a click last landed outside the
///   panel, on the same clock; nil when neither has happened.
/// @returns True when nothing took the reader elsewhere at or after the drag began.
///
/// @example
/// ```swift
/// releaseTakesCopy(dragBeganAt: 100.0, wentElsewhereAt: 99.5)  // true
/// releaseTakesCopy(dragBeganAt: 100.0, wentElsewhereAt: 100.4) // false
/// ```
func releaseTakesCopy(dragBeganAt: TimeInterval?, wentElsewhereAt: TimeInterval?) -> Bool {
    guard let wentElsewhereAt else { return true }
    // The reader went elsewhere, and no start of a drag tells whether before it: the key stays where they went
    guard let dragBeganAt else { return false }
    return wentElsewhereAt < dragBeganAt
}

/// Whether a selection let go outside its code preview still owns Command-C, with the pointer off the preview.
///
/// Why it exists: a release outside a preview with code selected keeps the selection to be copied
/// (it pins a preview that follows the pointer: {@link pinsOnRelease}), but Command-C goes to the HUD
/// only while the pointer is on the panel ({@link PageSelection.canCopy}), and right after such a
/// release it is not: Command-C went to the app in front. For 10 s after the release the selection
/// owns the key wherever the pointer is; a click anywhere, another app coming to the front, another
/// file and a copy end that sooner ({@link PageSelection}). Called by {@link PageSelection.canCopy},
/// and on the previews' tick to end the ownership.
///
/// @param releasedAt - When the selection was let go outside its preview, on the previews' clock; nil
///   when no such release makes the selection own Command-C (none happened, or something ended that).
/// @param now - The previews' clock now.
/// @returns True from the release until 10 s after it.
///
/// @example
/// ```swift
/// ownsCopyAfterRelease(releasedAt: 100.0, now: 109.99) // true
/// ownsCopyAfterRelease(releasedAt: 100.0, now: 110.0)  // false
/// ```
func ownsCopyAfterRelease(releasedAt: TimeInterval?, now: TimeInterval) -> Bool {
    guard let releasedAt else { return false }
    return CodePreviewTiming.milliseconds(from: releasedAt, to: now) < Int(CodePreviewTiming.copyAfterRelease * 1000)
}

// MARK: copying

/// The text the copy button of a preview puts on the clipboard, or nil when there is none to copy.
///
/// Why it exists: a reader takes the code a link points at somewhere else (a chat, an editor, a note)
/// without dragging over it (issue 13). The button copies what the link names, as plain text with no
/// row number. Called by {@link CodePreviewPanel.present}, which hides the button for nil, and copies
/// what it gave when the button is pressed.
///
/// @param text - The file's text; "" for a notice.
/// @param lines - The link's own lines (`CodePreviewContent.link.lines`), not `marked`: `marked` is nil
///   both for a link without lines and for lines past the file's end, and those two differ here.
/// @param isNotice - True when the preview shows a notice in place of code.
/// @returns For lines: those rows of the file that exist, cut as the page cuts them, joined by "\n",
///   with no line break after the last; a row ended by a line feed never carries the "\r" of a CRLF
///   line end, while a lone "\r" at the end of a last row with no line feed stays, as the page keeps
///   it. Spaces and line breaks in it stay as they are. For no lines: the whole file, byte for byte.
///   nil for a notice, an empty file, lines that all lie past the end of the file, and rows whose
///   text is empty (a link to one blank row).
///
/// @example
/// ```swift
/// copyText(text: "a\nb\nc\n", lines: 2...3, isNotice: false) // "b\nc"
/// copyText(text: "a\nb\nc\n", lines: 9...12, isNotice: false) // nil
/// copyText(text: "a\n\nc\n", lines: 2...2, isNotice: false)  // nil
/// ```
func copyText(text: String, lines: ClosedRange<Int>?, isNotice: Bool) -> String? {
    guard !isNotice, !text.isEmpty else { return nil }
    guard let lines else { return text }
    // Bytes, as codeLineCount counts: Swift takes a carriage return with its line feed as one character
    var rows = text.utf8.split(separator: 10, omittingEmptySubsequences: false)
    let endsWithLineFeed = text.utf8.last == 10
    // The last line feed ends the last row and starts none
    if endsWithLineFeed { rows.removeLast() }
    guard lines.lowerBound <= rows.count else { return nil }
    let copied = ((lines.lowerBound - 1)..<min(lines.upperBound, rows.count)).map { index in
        let row = rows[index]
        // Strip "\r" only from a row ended by "\n": a lone "\r" at EOF stays, as the page keeps it
        let hasLineFeed = endsWithLineFeed || index < rows.count - 1
        return String(decoding: hasLineFeed && row.last == 13 ? row.dropLast() : row, as: UTF8.self)
    }.joined(separator: "\n")
    // One blank row: a press would put nothing on the clipboard and still say it copied
    return copied.isEmpty ? nil : copied
}

/// Replace a clipboard's contents without leaving it empty if the write fails.
///
/// Why it exists: AppKit's `NSPasteboard` clears before writing (`clearContents`, then
/// `writeObjects`), so a write that fails after the clear would leave the clipboard empty (issue 20).
/// Building the new payload first avoids clearing on a build failure, and snapshotting the previous
/// contents before clearing lets a failed write restore them. Called by
/// {@link CodePreviews.copyToClipboard}.
///
/// @param prepare - Build the new payload before touching the clipboard; nil aborts without clearing.
/// @param snapshot - Capture the current clipboard contents before clearing; nil when empty.
/// @param clear - Clear the clipboard.
/// @param write - Write a payload to the clipboard; returns true on success.
/// @returns True when the new payload was prepared and written.
func replaceClipboard<Payload>(
    prepare: () -> Payload?,
    snapshot: () -> Payload?,
    clear: () -> Void,
    write: (Payload) -> Bool
) -> Bool {
    guard let payload = prepare() else { return false }
    let previous = snapshot()
    clear()
    if write(payload) { return true }
    if let previous {
        clear()
        _ = write(previous)
    }
    return false
}

/// The tooltip and accessibility label of a preview's copy button: what a press copies. The label
/// stays during a press's feedback, which shows in the tooltip only ({@link CopyFeedback}).
///
/// Why it exists: the button says which rows it puts on the clipboard, in the words of the header's
/// lines (issue 13, design decision 1), so a reader of a link cut at the file's end knows that the
/// rows past it are not copied. Called by {@link CodePreviewPanel.present}.
///
/// @param lines - The link's own lines; nil when it names none.
/// @param fileLines - The file's number of lines ({@link codeLineCount}).
/// @returns "L68–83 をコピー" for rows 68 to 83, the rows that exist for lines cut at the file's end
///   ("L95–100 をコピー" for 95 to 120 in a file of 100), "ファイル全体をコピー" for a link without lines.
func copyLabel(lines: ClosedRange<Int>?, fileLines: Int) -> String {
    guard let lines else { return "ファイル全体をコピー" }
    // Lines that all lie past the end have no button: their own label then stands
    return codeLinesLabel(codePreviewMarked(lines: lines, fileLines: fileLines) ?? lines) + " をコピー"
}

/// What the copy button of a preview shows and says for 1.2 s after a press.
///
/// Why it exists: the reader sees, and VoiceOver says once, whether the code is on the clipboard: a
/// checkmark shows only for a copy that happened, and a failed one shows a warning triangle (issue 13,
/// design decision 2). Made by {@link CodePreviewPanel} from what the clipboard's write reported; the
/// button shows its symbol and tooltip.
enum CopyFeedback: Equatable {
    /// The write to the clipboard reported success.
    case copied
    /// It did not.
    case failed

    /// Seconds the feedback shows; a second press starts them over.
    static let seconds = 1.2

    /// @param wrote - True when the write to the clipboard reported success.
    init(wrote: Bool) { self = wrote ? .copied : .failed }

    /// The symbol shown in place of the button's own: a checkmark for a copy, a warning triangle for a
    /// write the clipboard refused (the panel draws it in the system's yellow).
    var symbol: String { self == .copied ? "checkmark" : "exclamationmark.triangle" }
    /// The tooltip meanwhile, and what VoiceOver is told once. The accessibility label stays what a
    /// press does ({@link copyLabel}).
    var label: String { self == .copied ? "コピーしました" : "コピーできませんでした" }
}

// MARK: rows, size and place

/// The measures of a preview: its header in points, its page in CSS pixels (explainer/code.html).
enum CodePreviewLayout {
    /// Height of the header, in points.
    static let header: CGFloat = 32
    /// Height of one row of code, in CSS pixels: `row × zoom` points.
    static let row: CGFloat = 20
    /// The space over the first row and under the last together, in CSS pixels.
    static let padding: CGFloat = 12
    /// Points between a preview and the explainer, another preview or the edge of the screen.
    static let gap: CGFloat = 10
    /// Points between a preview that lies over the explainer and the row of its link.
    static let rowGap: CGFloat = 6
    static let minWidth: CGFloat = 360
    static let maxWidth: CGFloat = 720
    /// The most of the screen's visible height a preview takes (the note's limit).
    static let heightShare: CGFloat = 0.62
    /// The fewest rows a preview of code is tall enough for.
    static let minRows = 3
    /// Rows before and after the linked lines.
    static let context = 3
    /// Rows a link without lines opens on.
    static let rowsWithoutLines = 20
    /// Rows shown when the linked lines are past the end of the file: the file's last ones.
    static let rowsPastEnd = 7
    /// Maximum rows drawn in one preview: prevents dense 1 MiB files from exhausting WebKit memory.
    static let maxRows = 20_000
}

/// The rows a preview opens on: the linked lines with three before and after.
///
/// @param lines - The linked lines; nil when the link names none.
/// @param fileLines - The file's number of lines.
/// @returns The rows in view when the preview opens: the first 20 for a link without lines, the
///   file's last 7 when the linked lines start past its end.
///
/// @example
/// ```swift
/// codePreviewRows(lines: 289...307, fileLines: 581) // 286...310
/// ```
func codePreviewRows(lines: ClosedRange<Int>?, fileLines: Int) -> ClosedRange<Int> {
    let total = max(1, fileLines)
    guard let lines else { return 1...min(total, CodePreviewLayout.rowsWithoutLines) }
    if lines.lowerBound > total { return max(1, total - CodePreviewLayout.rowsPastEnd + 1)...total }
    return max(1, lines.lowerBound - CodePreviewLayout.context)...min(total, lines.upperBound + CodePreviewLayout.context)
}

/// The rows a preview marks as linked: the linked lines that are in the file.
///
/// @param lines - The linked lines; nil when the link names none.
/// @param fileLines - The file's number of lines.
/// @returns The rows to mark; nil when there are none (no lines, or they start past the end).
func codePreviewMarked(lines: ClosedRange<Int>?, fileLines: Int) -> ClosedRange<Int>? {
    guard let lines, lines.lowerBound <= fileLines else { return nil }
    return lines.lowerBound...min(lines.upperBound, fileLines)
}

/// Height of a preview that shows `rows` rows, in points.
///
/// @param rows - Rows of the page in view (a row over the code counts as one).
/// @param zoom - The page zoom of the reading surfaces (the "explain.zoom" setting).
func codePreviewHeight(rows: Int, zoom: CGFloat) -> CGFloat {
    CodePreviewLayout.header + (CGFloat(rows) * CodePreviewLayout.row + CodePreviewLayout.padding) * zoom
}

/// Distance from a preview's top edge to the middle of one of its rows, in points.
///
/// Why it exists: a preview sits where its first linked row is level with the link, so the eye
/// goes straight from the link to the lines it names. Called by {@link CodePreviews} for the
/// `firstLinkedRowOffset` of {@link codePreviewFrame}.
///
/// @param rowsAbove - Rows of the page above that row when the preview opens.
/// @param zoom - The page zoom of the reading surfaces.
func codePreviewRowOffset(rowsAbove: Int, zoom: CGFloat) -> CGFloat {
    CodePreviewLayout.header + (CodePreviewLayout.padding / 2 + (CGFloat(rowsAbove) + 0.5) * CodePreviewLayout.row) * zoom
}

/// Size of a preview.
///
/// @param rows - Rows it opens on.
/// @param zoom - The page zoom of the reading surfaces.
/// @param visible - The visible frame of the screen the explainer is on.
/// @param room - The width it may take ({@link codePreviewRoom}).
/// @param minRows - The fewest rows it is tall enough for: 3 for code, 2 for a notice.
/// @returns Its size in points: as tall as its rows, at most 0.62 of the visible height; as wide as
///   the room, at most 720 and never under 360. Longer ranges and longer rows scroll.
func codePreviewSize(rows: Int, zoom: CGFloat, visible: CGRect, room: CGFloat, minRows: Int = CodePreviewLayout.minRows) -> CGSize {
    let least = codePreviewHeight(rows: minRows, zoom: zoom)
    let wanted = codePreviewHeight(rows: rows, zoom: zoom)
    return CGSize(width: max(CodePreviewLayout.minWidth, min(CodePreviewLayout.maxWidth, room)),
                  height: max(least, min(wanted, CodePreviewLayout.heightShare * visible.height)))
}

/// A side of the explainer a preview can sit on.
enum CodePreviewSide { case left, right }

/// The side of the explainer a preview sits on, and the width it may take there.
///
/// "Outside the explainer as far as possible": the room on a side is the width between the
/// explainer's edge and the edge of the screen's visible frame, less 10 pt on either side of the
/// preview. The side with more room is taken when it has room for the narrowest preview; a tie goes
/// to the left.
///
/// @param explainer - The explainer's frame on screen.
/// @param visible - The visible frame of the screen the explainer is on.
/// @returns The side and its room; side nil when neither has room: the preview then lies over the
///   explainer, as wide as the explainer less 10 pt on either side.
func codePreviewRoom(explainer: CGRect, visible: CGRect) -> (side: CodePreviewSide?, room: CGFloat) {
    let left = explainer.minX - visible.minX - 2 * CodePreviewLayout.gap
    let right = visible.maxX - explainer.maxX - 2 * CodePreviewLayout.gap
    if max(left, right) >= CodePreviewLayout.minWidth { return left >= right ? (.left, left) : (.right, right) }
    return (nil, explainer.width - 2 * CodePreviewLayout.gap)
}

/// Where a preview sits on screen (bottom-left origin).
///
/// 1. Beside the explainer, on the side {@link codePreviewRoom} gives, 10 pt from its edge.
/// 2. At the height where its first linked row is level with the link, moved up or down to lie
///    inside the visible frame with 10 pt to spare.
/// 3. Clear of the other previews: straight down to 10 pt under the lowest it meets; when that
///    leaves the visible frame, straight up to 10 pt over the highest; when that leaves it too, one
///    column further from the explainer at the height of rule 2, if that column is on screen and
///    free; otherwise the frame of rule 2 stands and the new preview lies in front.
/// 4. No side has room: over the explainer, under the row of the link or over it ({@link popupFrame}),
///    so the row itself stays readable.
///
/// Called by {@link CodePreviews} each time the unpinned preview shows.
///
/// @param size - Its size ({@link codePreviewSize} for the room of {@link codePreviewRoom}).
/// @param link - The link's rectangle on screen.
/// @param firstLinkedRowOffset - Distance from the preview's top edge to the middle of its first linked row.
/// @param explainer - The explainer's frame on screen.
/// @param visible - The visible frame of the screen the explainer is on.
/// @param taken - The frames of the other previews on screen.
/// @param minHeight - The least height it is cut to when it lies over the explainer (3 rows).
/// @returns Its frame.
func codePreviewFrame(size: CGSize, link: CGRect, firstLinkedRowOffset: CGFloat, explainer: CGRect,
                      visible: CGRect, taken: [CGRect], minHeight: CGFloat) -> CGRect {
    let gap = CodePreviewLayout.gap
    guard let side = codePreviewRoom(explainer: explainer, visible: visible).side else {
        // The link's row, from 10 pt inside the explainer's left edge to 10 pt inside its right edge
        let row = CGRect(x: explainer.minX + gap, y: link.minY, width: max(0, explainer.width - 2 * gap), height: link.height)
        let fallback = popupFrame(size: size, anchor: row, visible: visible, sides: [.below, .above], gap: CodePreviewLayout.rowGap, minHeight: minHeight)
        guard !taken.isEmpty, taken.contains(where: { $0.intersects(fallback) }) else { return fallback }
        // Try to clear pinned previews over the explainer while keeping the link's row unobstructed
        let inset = visible.insetBy(dx: 8, dy: 8)
        let width = min(size.width, inset.width)
        let x = min(max(row.minX, inset.minX), max(inset.minX, inset.maxX - width))
        for placement in [PopupSide.below, PopupSide.above] {
            let halfMinY = placement == .below ? inset.minY : row.maxY + CodePreviewLayout.rowGap
            let halfMaxY = placement == .below ? row.minY - CodePreviewLayout.rowGap : inset.maxY
            let halfHeight = halfMaxY - halfMinY
            guard halfHeight >= minHeight else { continue }
            let initialHeight = min(size.height, halfHeight)
            var candidate = CGRect(x: x, y: placement == .below ? halfMaxY - initialHeight : halfMinY, width: width, height: initialHeight)
            for _ in 0...taken.count {
                let met = taken.filter { $0.intersects(candidate) }
                if met.isEmpty { return candidate }
                if placement == .below {
                    let topBound = (met.map(\.minY).min() ?? candidate.minY) - gap
                    let available = topBound - halfMinY
                    if available < minHeight { break }
                    let h = min(candidate.height, available)
                    candidate = CGRect(x: x, y: topBound - h, width: width, height: h)
                } else {
                    let bottomBound = (met.map(\.maxY).max() ?? candidate.maxY) + gap
                    let available = halfMaxY - bottomBound
                    if available < minHeight { break }
                    let h = min(candidate.height, available)
                    candidate = CGRect(x: x, y: bottomBound, width: width, height: h)
                }
            }
        }
        return fallback
    }
    let area = visible.insetBy(dx: gap, dy: gap)
    var beside = CGRect(origin: .zero, size: size)
    beside.origin.x = side == .left ? explainer.minX - gap - size.width : explainer.maxX + gap
    beside.origin.y = link.midY + firstLinkedRowOffset - size.height
    beside.origin.y = min(max(beside.origin.y, area.minY), max(area.minY, area.maxY - size.height))

    func isInside(_ frame: CGRect) -> Bool {
        frame.minX >= area.minX && frame.maxX <= area.maxX && frame.minY >= area.minY && frame.maxY <= area.maxY
    }
    // Step past every preview in the way, one after the other; nil when that leaves the screen
    func cleared(_ start: CGRect, down: Bool) -> CGRect? {
        var frame = start
        for _ in 0...taken.count {
            let met = taken.filter { $0.intersects(frame) }
            if met.isEmpty { return frame }
            frame.origin.y = down ? (met.map(\.minY).min() ?? frame.minY) - gap - frame.height
                                  : (met.map(\.maxY).max() ?? frame.maxY) + gap
            if !isInside(frame) { return nil }
        }
        return nil
    }
    if let frame = cleared(beside, down: true) ?? cleared(beside, down: false) { return frame }
    var column = beside
    column.origin.x += (side == .left ? -1 : 1) * (size.width + gap)
    if isInside(column), !taken.contains(where: { $0.intersects(column) }) { return column }
    return beside
}

/// A preview's frame after its size changed: the same top-left corner, moved to lie on the screen.
///
/// Why it exists: a preview the reader pinned or dragged stays where they put it. When its rows
/// change height (the zoom changed, or a notice became code) it grows downwards from its header,
/// which is what the reader holds it by. Called by {@link CodePreviews} for those two changes.
///
/// @param frame - The frame it has (bottom-left origin).
/// @param size - Its new size.
/// @param visible - The visible frame of its screen.
/// @returns The new frame. One that would leave the visible frame is moved in; one larger than the
///   visible frame keeps its left and its bottom edge on it.
///
/// @example
/// ```swift
/// // A notice 84 pt high whose code arrived, 184 pt high: its top edge stays at 684
/// codePreviewResized(CGRect(x: 272, y: 600, width: 720, height: 84), to: CGSize(width: 720, height: 184),
///                    visible: CGRect(x: 0, y: 0, width: 1728, height: 1079))
/// // (272, 500, 720, 184)
/// ```
func codePreviewResized(_ frame: CGRect, to size: CGSize, visible: CGRect) -> CGRect {
    var next = CGRect(x: frame.minX, y: frame.maxY - size.height, width: size.width, height: size.height)
    next.origin.x = min(max(next.minX, visible.minX), max(visible.minX, visible.maxX - next.width))
    next.origin.y = min(max(next.minY, visible.minY), max(visible.minY, visible.maxY - next.height))
    return next
}

/// The frame of a preview while the reader drags an edge or a corner of it.
///
/// Why it exists: a side that is not dragged must not move, also when the drag goes past the least size or the edge of the
/// screen. Called by {@link CodePreviews} at every step of such a drag (issue 317).
///
/// An edge counts as dragged when `proposed` differs from `current` there. Each dragged edge is held inside `usable`, then
/// moved back until the preview is at least `least` large: where the two limits meet, the least size wins.
///
/// @param proposed - The frame the pointer asks for ({@link EdgeResizeHandle}).
/// @param current - The frame the preview has.
/// @param least - The least size.
/// @param usable - The part of the screen the HUD's surfaces may take.
/// @returns The new frame.
///
/// @example
/// ```swift
/// // The right edge dragged 500 pt to the left: the preview stops at 360 pt, its left edge where it was
/// codePreviewDragged(CGRect(x: 272, y: 500, width: 220, height: 184), from: CGRect(x: 272, y: 500, width: 720, height: 184),
///                    least: CGSize(width: 360, height: 104), usable: CGRect(x: 0, y: 0, width: 1728, height: 1079))
/// // (272, 500, 360, 184)
/// ```
func codePreviewDragged(_ proposed: CGRect, from current: CGRect, least: CGSize, usable: CGRect) -> CGRect {
    // Read off the origin and the size: past the side across the size is negative, and minX would give the other edge
    let asked = (left: proposed.origin.x, right: proposed.origin.x + proposed.size.width,
                 bottom: proposed.origin.y, top: proposed.origin.y + proposed.size.height)
    // A left or a bottom edge moves the origin and the size: their sum comes back a hair off
    func isDragged(_ edge: CGFloat, from: CGFloat) -> Bool { abs(edge - from) > 0.01 }
    var (left, right, bottom, top) = (current.minX, current.maxX, current.minY, current.maxY)
    if isDragged(asked.left, from: left) { left = min(max(asked.left, usable.minX), usable.maxX, right - least.width) }
    if isDragged(asked.right, from: right) { right = max(min(asked.right, usable.maxX), usable.minX, left + least.width) }
    if isDragged(asked.bottom, from: bottom) { bottom = min(max(asked.bottom, usable.minY), usable.maxY, top - least.height) }
    if isDragged(asked.top, from: top) { top = max(min(asked.top, usable.maxY), usable.minY, bottom + least.height) }
    return CGRect(x: left, y: bottom, width: right - left, height: top - bottom)
}

/// The size a preview of code has when the reader chose one by a drag: the chosen size, cut to what there is room for.
///
/// Called by {@link CodePreviews} for the frame of a preview with a chosen size, in place of {@link codePreviewSize}.
///
/// @param chosen - The size of the last drag, header and editor buttons included.
/// @param most - The room there is: beside the page for a preview that follows a link, the screen for a pinned one.
/// @param minHeight - The least height: 3 rows, and the row of editor buttons when there is one.
/// @returns The size, never under 360 pt wide or `minHeight` tall, also where the room is smaller.
func codePreviewChosenSize(_ chosen: CGSize, most: CGSize, minHeight: CGFloat) -> CGSize {
    CGSize(width: max(CodePreviewLayout.minWidth, min(chosen.width, most.width)), height: max(minHeight, min(chosen.height, most.height)))
}

/// The rows a preview of a chosen height opens on: fewer rows over the linked ones when the height has no room for all.
///
/// Why it exists: a page opens with three rows over the linked lines, and a preview the reader made three rows high would
/// show those alone. Called by {@link CodePreviews} for a preview with a chosen size.
///
/// @param open - The rows it would open on ({@link codePreviewRows}).
/// @param marked - The linked rows; nil when there are none, which leaves `open` as it is.
/// @param height - The height of the page in points, a note's row left out.
/// @param zoom - The page zoom of the reading surfaces.
///
/// @example
/// ```swift
/// codePreviewOpened(286...310, marked: 289...307, height: 72, zoom: 1) // 289...310: three rows, all of them linked
/// ```
func codePreviewOpened(_ open: ClosedRange<Int>, marked: ClosedRange<Int>?, height: CGFloat, zoom: CGFloat) -> ClosedRange<Int> {
    guard let marked else { return open }
    let rows = Int(((height / zoom - CodePreviewLayout.padding) / CodePreviewLayout.row).rounded(.down))
    // Lines that do not fit anyway leave a quarter of the rows to what stands over them
    let room = marked.count <= rows ? rows - marked.count : max(0, rows / 4)
    return (marked.lowerBound - min(marked.lowerBound - open.lowerBound, room))...open.upperBound
}

/// Reads the size the reader chose last, as `code-preview-size` holds it: `<width>,<height>` in points.
///
/// @param text - The file's text.
/// @returns The size; nil unless there are two finite numbers above 0 and at most {@link codeLinkBoxLimit}.
func codePreviewSavedSize(_ text: String) -> CGSize? {
    let numbers = text.split(separator: ",", omittingEmptySubsequences: false).map { Double($0.trimmingCharacters(in: .whitespacesAndNewlines)) }
    guard numbers.count == 2, let width = numbers[0], let height = numbers[1],
          [width, height].allSatisfy({ $0.isFinite && $0 > 0 && $0 <= Double(codeLinkBoxLimit) }) else { return nil }
    return CGSize(width: width, height: height)
}

// MARK: guards, pinning, copy tooltips, secrets, and safe I/O

/// Whether `frame` is safe to pass to `NSWindow.setFrame(_:display:)`: finite, positive size, and
/// within `codeLinkBoxLimit` so AppKit never raises an Objective-C exception.
func isValidPanelFrame(_ frame: CGRect) -> Bool {
    guard frame.origin.x.isFinite, frame.origin.y.isFinite, frame.size.width.isFinite, frame.size.height.isFinite,
          frame.size.width > 0, frame.size.height > 0 else { return false }
    return abs(frame.origin.x) <= codeLinkBoxLimit && abs(frame.origin.y) <= codeLinkBoxLimit
        && frame.size.width <= codeLinkBoxLimit && frame.size.height <= codeLinkBoxLimit
}

/// Whether a preview web view may navigate to `url`: only the exact `code.html` file in the state folder.
func isAllowedCodePreviewURL(_ url: URL, codePagePath: String) -> Bool {
    guard url.isFileURL else { return false }
    return url.standardizedFileURL.path == URL(fileURLWithPath: codePagePath).standardizedFileURL.path
}

/// Schemes an explainer page may open externally in a browser or IDE.
func isAllowedExplainerExternalScheme(_ scheme: String?) -> Bool {
    guard let scheme = scheme?.lowercased() else { return false }
    return ["http", "https", "phpstorm", "jetbrains", "vscode", "cursor"].contains(scheme)
}

/// Whether the preview should reload after its web content process terminated `count` times for the current request.
func shouldReloadAfterTermination(count: Int, limit: Int = 2) -> Bool {
    count > 0 && count <= limit
}

/// Whether pinning another preview should evict the oldest pinned preview.
///
/// A selection release outside an unpinned preview keeps the selection without closing a file the
/// reader explicitly pinned; an explicit pin press or drag still caps at `limit`.
func shouldEvictOldestPin(pinnedCount: Int, limit: Int = CodePreviewTiming.pinLimit, fromRelease: Bool) -> Bool {
    !fromRelease && pinnedCount > limit
}

/// Tooltip for the copy button: clarifies when text is selected that the button still copies the link range.
func copyToolTip(baseLabel: String, hasSelection: Bool) -> String {
    guard !baseLabel.isEmpty else { return "" }
    return hasSelection ? "\(baseLabel)（選択部分ではなくリンク範囲）" : baseLabel
}

/// Whether a debounced selection report makes the selection current for Command-C.
///
/// A late report arriving after the user clicked outside the panel must not reclaim Command-C.
func selectionUpdateIsCurrent(reported: String, previous: String, wasCurrent: Bool, clickedOutsideSinceInteraction: Bool) -> Bool {
    guard !reported.isEmpty else { return false }
    if clickedOutsideSinceInteraction { return false }
    return true
}

/// Serialize only the JSON-safe fields `dw explain` reads from a page's `rendered` message.
///
/// Guards against non-JSON values (`NaN`, `Infinity`, `Date`) in a page script message that would
/// otherwise raise an uncatchable Objective-C `NSInvalidArgumentException` in `JSONSerialization`.
func sanitizeRenderedReport(_ body: [String: Any]) -> Data? {
    func safeInt(_ raw: Any?) -> Int {
        // Reject bridged booleans (CFBoolean) and convert without trapping on out-of-Int-range doubles
        guard let num = raw as? NSNumber, CFGetTypeID(num) != CFBooleanGetTypeID() else { return 0 }
        let value = num.doubleValue
        guard value.isFinite else { return 0 }
        return Int(exactly: value.rounded(.towardZero)) ?? 0
    }
    var clean: [String: Any] = [
        "type": "rendered",
        "page": safeInt(body["page"]),
        "diagrams": safeInt(body["diagrams"]),
    ]
    if let rawErrors = body["errors"] as? [Any] {
        clean["errors"] = rawErrors.compactMap { $0 as? String }
    } else {
        clean["errors"] = [String]()
    }
    if let buildId = body["buildId"] as? String {
        clean["buildId"] = buildId
    }
    guard JSONSerialization.isValidJSONObject(clean) else { return nil }
    return try? JSONSerialization.data(withJSONObject: clean)
}

/// Read a regular file without following symlinks and without blocking on FIFOs or special files.
///
/// Why it exists: the HUD reads `explain/code/index.json` and `explain/code/files/NNNN.txt` from
/// the state folder; opening with `O_NONBLOCK | O_NOFOLLOW` and verifying `S_ISREG` guarantees a
/// symlink, FIFO, or directory placed there is neither followed nor hung on.
///
/// @param path - Absolute path to the file.
/// @param maxBytes - Maximum bytes accepted; files larger than this return nil.
/// @returns The file's bytes, or nil if absent, non-regular, unreadable, or larger than `maxBytes`.
func readPlainFile(atPath path: String, maxBytes: Int) -> Data? {
    guard maxBytes >= 0 else { return nil }
    let fd = open(path, O_RDONLY | O_NONBLOCK | O_NOFOLLOW)
    guard fd >= 0 else { return nil }
    defer { close(fd) }
    var st = stat()
    guard fstat(fd, &st) == 0, (st.st_mode & S_IFMT) == S_IFREG, st.st_size >= 0, st.st_size <= Int64(maxBytes) else {
        return nil
    }
    var result = Data()
    result.reserveCapacity(Int(st.st_size))
    var buffer = [UInt8](repeating: 0, count: 65_536)
    while true {
        let count = read(fd, &buffer, buffer.count)
        if count < 0 {
            if errno == EINTR { continue }
            return nil
        }
        if count == 0 { break }
        if result.count + count > maxBytes { return nil }
        result.append(contentsOf: buffer[0..<count])
    }
    return result
}
