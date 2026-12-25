import { chmodSync } from 'node:fs'
import path from 'node:path'

import { expect, test } from 'vitest'

import { ROOT } from '../lib/root.ts'
import { type Files, gitIn, repository, stepOfCheck, tree, write } from '../testing/tree.ts'
import { fixedTools, macos26DarkModeOnly, oneDisplay } from './thisMac.ts'

/** A repository with the files of a tree and the lines behind them. */
function withLines(
  files: Record<string, readonly string[]>,
  more: Record<string, readonly string[]>,
): string {
  const all: Files = { ...files }
  for (const [name, lines] of Object.entries(more)) all[name] = [...(files[name] ?? []), ...lines]
  return repository(all)
}

/** A repository with a file that git lists and nobody can read. */
function withUnreadable(files: Files, name: string, lines: readonly string[]): string {
  const root = repository({ ...files, [name]: lines })
  chmodSync(path.join(root, name), 0o000)
  return root
}

/**
 * A tree drawn for this Mac: Dark Aqua by name, the settings named in a comment, the Handout's own media features, tests
 * that read media features, a log of turbo's that git ignores, a name in TypeScript that ends in .aqua.
 */
const DARK: Record<string, readonly string[]> = {
  '.gitignore': ['.turbo/'],
  'scripts/dw': ['#!/bin/bash', 'echo dw'],
  'hooks/mirror.ts': ['// The Mirror page is drawn in Dark Mode', "export const scheme = 'dark'"],
  'hud/Appearance.swift': [
    '// Dark Aqua alone: Reduce motion and Increase contrast stay off on this Mac',
    'app.appearance = NSAppearance(named: .darkAqua)',
  ],
  'hud/.turbo/turbo-typecheck.log': ['Appearance.swift:3:7: note: if #available(macOS 27, *) {'],
  'handout/main.swift': ['// The Handout renderer: WebKit off screen', 'let renderer = HandoutRenderer()'],
  'explainer/page.html': ['<style>', '  :root { color-scheme: dark; }', '</style>'],
  'packages/mirror/src/answers.css': ['.answers { border-top: 1px solid var(--subtle); }'],
  'packages/mirror/src/colors.ts': [
    "export const palette = { aqua: '#00c8c8' }",
    'export const accent = palette.aqua',
  ],
  'packages/handout/src/handout.css': [
    '@media (prefers-contrast: more) { .panel { border-color: #fff; } }',
    '@media (prefers-reduced-motion: reduce) { .progress > i { transition: none; } }',
  ],
  'packages/mirror/src/answers.spec.ts': ['const readers = /@media \\(prefers-contrast: more\\)/'],
  'packages/mirror/src/answers.test.ts': ["expect(css).not.toContain('prefers-reduced-motion')"],
  'packages/mirror/src/Answers.spec.tsx': ["expect(html).not.toContain('prefers-color-scheme')"],
}

// Value: protects=issue 80: no product code checks the macOS version or reads Light Mode, Reduce motion or Increase contrast
//   fails_when=a tree with one of these passes: #available( and #unavailable( (in a comment too), isOperatingSystemAtLeast,
//   NSGlassEffectView by name, the AppKit name, the user default or the CSS of a setting, NSApp's appearance set back to
//   nil, light-dark(), a color-scheme that names light in CSS or a <meta> (in capitals, over two lines), in files named in
//   Japanese and with a quote; a tree git cannot list or a file nobody can read passes; or the step fails on the clean tree
//   (issue 186)
//   no_claim=how the HUD looks in Dark Mode (scripts/hud-unit, the acting check), and the forms the step does not name
test("scripts/check passes a tree drawn for Dark Mode alone with the Handout's media features, four tests, a log git ignores, .aqua in TS, a window's own appearance and .highlight beside color-scheme: dark, and names each line that checks the macOS version (in a comment too), looks Liquid Glass up by name or reads Light Mode, Reduce motion or Increase contrast, a file it cannot read and a tree git cannot list, and scripts/check runs the step", () => {
  // Arrange
  const clean = withLines(DARK, {
    'packages/mirror/src/scheme.css': [':root { color-scheme: dark } .highlight, .lightbox { color: #fff }'],
    'hud/Window.swift': ['window.appearance = nil'],
    // A <meta> over two lines that names dark, and a class named light behind its end
    'explainer/scheme.html': ['<meta name="color-scheme"', '      content="dark"> <p class="light">page</p>'],
    'packages/mirror/src/Row.test.tsx': ["expect(html).not.toContain('prefers-color-scheme')"],
  })
  const version = withLines(DARK, {
    'hud/Appearance.swift': [
      'if #available(macOS 26, *) { useGlass() }',
      'if ProcessInfo.processInfo.isOperatingSystemAtLeast(version) { glass() }',
    ],
    'hud/Comment.swift': ['// #available(macOS 26, *) is never needed here: the HUD is built for macOS 26'],
    'hud/Bar.swift': ['let glass = NSClassFromString("NSGlassEffectView") as? NSView.Type'],
    'handout/main.swift': ['if #unavailable(macOS 26) { exit(1) }'],
    'hud/表示.swift': ['if #available(macOS 27, *) { glass() }'],
    'hud/表示"例.swift': ['if #available(macOS 25, *) { glass() }'],
  })
  const motion = withLines(DARK, {
    'hud/Appearance.swift': ['let still = NSWorkspace.shared.accessibilityDisplayShouldReduceMotion'],
    'packages/mirror/src/answers.css': [
      '@media (prefers-reduced-motion: reduce) { .answers { animation: none; } }',
    ],
    'hooks/mirror.ts': ["const still = matchMedia('(prefers-reduced-motion: reduce)').matches"],
    'scripts/dw': [
      "css='@media (prefers-reduced-motion: reduce) { * { animation: none; } }'",
      'still=$(defaults read com.apple.universalaccess reduceMotion 2>/dev/null)',
    ],
  })
  const contrast = withLines(DARK, {
    'hud/Appearance.swift': [
      'let strong = NSWorkspace.shared.accessibilityDisplayShouldIncreaseContrast',
      'let high = NSAppearance(named: .accessibilityHighContrastDarkAqua)',
    ],
    'explainer/page.html': ['  @media (prefers-contrast: more) { body { color: #fff; } }'],
    'hud/Bar.swift': [
      'let name = NSAppearance.Name("NSAppearanceNameAccessibilityHighContrastAqua")',
      'let strongToo = CFPreferencesCopyAppValue("increaseContrast" as CFString, "com.apple.universalaccess" as CFString)',
    ],
  })
  const light = withLines(DARK, {
    'hud/Appearance.swift': ['let dark = NSApp.effectiveAppearance.bestMatch(from: [.darkAqua, .aqua])'],
    'explainer/page.html': ['  @media (prefers-color-scheme: light) { body { color: #000; } }'],
    'hud/Bar.swift': [
      'let light = NSAppearance(named: NSAppearance.Name("NSAppearanceNameAqua"))',
      'NSApp.appearance = nil',
      'let vibrant = NSAppearance(named: .vibrantLight)',
    ],
    'scripts/dw': ['style=$(defaults read -g AppleInterfaceStyle 2>/dev/null)'],
    'explainer/note.html': [
      '<style>',
      '  #more { background: linear-gradient(transparent, light-dark(#fff9eb, #282522) 42%); }',
      '</style>',
    ],
    'packages/mirror/src/answers.css': [':root { color-scheme: light dark; }'],
    'hooks/mirror.ts': ["const dark = matchMedia('(prefers-color-scheme: dark)').matches"],
    'explainer/meta.html': [
      '<meta name="color-scheme" content="light dark">',
      '<meta content="light dark" name="color-scheme">',
      '<META NAME="COLOR-SCHEME" CONTENT="LIGHT DARK">',
      '<meta name="color-scheme"',
      '      content="light dark">',
    ],
  })
  const unreadable = withUnreadable(DARK, 'hud/Locked.swift', ['if #available(macOS 27, *) { glass() }'])
  const rule =
    'The HUD is built for macOS 26 and drawn for this Mac: Dark Mode, Reduce motion and Increase contrast off (references/this-mac.md)'
  // Act and assert
  expect(macos26DarkModeOnly(clean)).toEqual([])
  expect(macos26DarkModeOnly(version)).toEqual([
    'handout/main.swift:3:if #unavailable(macOS 26) { exit(1) }',
    'hud/Appearance.swift:3:if #available(macOS 26, *) { useGlass() }',
    'hud/Appearance.swift:4:if ProcessInfo.processInfo.isOperatingSystemAtLeast(version) { glass() }',
    'hud/Bar.swift:1:let glass = NSClassFromString("NSGlassEffectView") as? NSView.Type',
    'hud/Comment.swift:1:// #available(macOS 26, *) is never needed here: the HUD is built for macOS 26',
    'hud/表示"例.swift:1:if #available(macOS 25, *) { glass() }',
    'hud/表示.swift:1:if #available(macOS 27, *) { glass() }',
    rule,
  ])
  expect(macos26DarkModeOnly(motion)).toEqual([
    "hooks/mirror.ts:3:const still = matchMedia('(prefers-reduced-motion: reduce)').matches",
    'hud/Appearance.swift:3:let still = NSWorkspace.shared.accessibilityDisplayShouldReduceMotion',
    'packages/mirror/src/answers.css:2:@media (prefers-reduced-motion: reduce) { .answers { animation: none; } }',
    "scripts/dw:3:css='@media (prefers-reduced-motion: reduce) { * { animation: none; } }'",
    'scripts/dw:4:still=$(defaults read com.apple.universalaccess reduceMotion 2>/dev/null)',
    rule,
  ])
  expect(macos26DarkModeOnly(contrast)).toEqual([
    'explainer/page.html:4:  @media (prefers-contrast: more) { body { color: #fff; } }',
    'hud/Appearance.swift:3:let strong = NSWorkspace.shared.accessibilityDisplayShouldIncreaseContrast',
    'hud/Appearance.swift:4:let high = NSAppearance(named: .accessibilityHighContrastDarkAqua)',
    'hud/Bar.swift:1:let name = NSAppearance.Name("NSAppearanceNameAccessibilityHighContrastAqua")',
    'hud/Bar.swift:2:let strongToo = CFPreferencesCopyAppValue("increaseContrast" as CFString, "com.apple.universalaccess" as CFString)',
    rule,
  ])
  expect(macos26DarkModeOnly(light)).toEqual([
    'explainer/meta.html:1:<meta name="color-scheme" content="light dark">',
    'explainer/meta.html:2:<meta content="light dark" name="color-scheme">',
    'explainer/meta.html:3:<META NAME="COLOR-SCHEME" CONTENT="LIGHT DARK">',
    'explainer/meta.html:4:<meta name="color-scheme"',
    'explainer/note.html:2:  #more { background: linear-gradient(transparent, light-dark(#fff9eb, #282522) 42%); }',
    'explainer/page.html:4:  @media (prefers-color-scheme: light) { body { color: #000; } }',
    "hooks/mirror.ts:3:const dark = matchMedia('(prefers-color-scheme: dark)').matches",
    'hud/Appearance.swift:3:let dark = NSApp.effectiveAppearance.bestMatch(from: [.darkAqua, .aqua])',
    'hud/Bar.swift:1:let light = NSAppearance(named: NSAppearance.Name("NSAppearanceNameAqua"))',
    'hud/Bar.swift:2:NSApp.appearance = nil',
    'hud/Bar.swift:3:let vibrant = NSAppearance(named: .vibrantLight)',
    'packages/mirror/src/answers.css:2::root { color-scheme: light dark; }',
    'scripts/dw:3:style=$(defaults read -g AppleInterfaceStyle 2>/dev/null)',
    rule,
  ])
  expect(macos26DarkModeOnly(unreadable)).toEqual(['hud/Locked.swift: cannot be read', rule])
  expect(macos26DarkModeOnly(tree(DARK))).toEqual([expect.stringContaining('not a git repository')])
  expect(macos26DarkModeOnly(ROOT)).toEqual([])
  expect(stepOfCheck('only this Mac: macOS 26 and Dark Mode only')).toBe(macos26DarkModeOnly)
})

/**
 * A tree as the rule of scripts/tools wants it: each kind of comment that names a lookup (the one in scripts/dw names a
 * test of a fixed path too), tests that hold one, two workspace tasks that run one, a test of the HUD's own program, and
 * options before a fixed path that test nothing.
 */
const TOOLS: Record<string, readonly string[]> = {
  'scripts/tools': [
    'JQ_BIN=/opt/homebrew/bin/jq',
    'GH_BIN=/opt/homebrew/bin/gh',
    'PHPSTORM_BIN=/usr/local/bin/phpstorm',
    'AGENT_DESKTOP_BIN=/opt/tools/agent-desktop',
    'CLAUDE_BIN=/opt/tools/claude',
    'NODE_BIN=/opt/tools/node',
  ],
  'scripts/dw': [
    '#!/bin/bash',
    'source "$SKILL_DIR/scripts/tools"',
    '# Every program from its path: no command -v here, no [ -x "$JQ_BIN" ] either',
    'jq() { "$JQ_BIN" "$@"; }',
    `[ -x "$HUD_BIN" ] || echo "the HUD's own program is built, not fixed"`,
    'pgrep -f "$PHPSTORM_BIN" > /dev/null || echo "PhpStorm is not running"',
    'real=$(readlink -f "$AGENT_DESKTOP_BIN")',
    '[ -n "$JQ_BIN" ] || exit 2',
    // The launcher's own look at Node, which ends the call
    '[[ -f $NODE_BIN && -x $NODE_BIN ]] || { echo "dw: missing $NODE_BIN (NODE_BIN in scripts/tools)" >&2; exit 3; }',
  ],
  'scripts/dw-bench': [
    '#!/bin/bash',
    'source "$repo/scripts/tools" || exit 1',
    'for tool in "$JQ_BIN" "$CLAUDE_BIN"; do [ -x "$tool" ] || exit 3; done',
  ],
  'packages/mirror/src/block.ts': [
    '/*',
    '  command -v is a lookup, never run here',
    '*/',
    'export const block = 1',
  ],
  'packages/mirror/src/terminal.ts': [
    "/* command -v is a shell's lookup: the page runs none */",
    '/**',
    ' * command -v is never run here',
    ' */',
    "export const shell = 'zsh'",
  ],
  'packages/mirror/src/Row.test.tsx': ["const lookup = 'command -v node'"],
  'packages/mirror/src/Row.spec.tsx': ["const lookup = 'command -v node'"],
  'packages/mirror/src/terminal.spec.ts': ["expect(text).not.toContain('command -v jq')"],
  'packages/mirror/src/terminal.test.ts': ["const found = 'command -v node'"],
  'explainer/note.html': ['<!--', '  command -v jq: none on this page', '-->', '<p>note</p>'],
  'explainer/page.html': ['<!-- No command -v jq: the page runs no program -->', '<p>page</p>'],
  'handout/main.swift': ['// The Handout renderer runs no program', 'let renderer = 1'],
  'hooks/commands.ts': [
    '// `command -v agent-desktop` asks where a program is: it runs nothing',
    "if (wrapper === 'command' && firstArg === '-v') return cmd",
    'const limit = 5 // not a command -v',
  ],
  'hooks/package.json': [
    `{ "scripts": { "test": "sh -c 'if command -v claude; then claude plugin test ..; fi'" } }`,
  ],
  'hooks/rules.test.ts': ["const lookup = 'command -v agent-desktop'"],
  'hud/package.json': [
    `{ "scripts": { "typecheck": "sh -c 'command -v swiftc && swiftc -typecheck *.swift'" } }`,
  ],
  'hud/HUD.swift': [
    '/// Each program runs from its path; a `command -v jq` would look one up',
    'let jq = "/opt/homebrew/bin/jq"',
  ],
}

const TOOLS_RULE =
  'Run each program from its path in scripts/tools: never look one up, and test none to pick another way (scripts/dw, dw go and dw doctor name a missing path)'

// Value: protects=issue 80: a program runs from its path in scripts/tools: no product code looks one up, and none tests such
//   a path to pick another way (scripts/dw, dw go and dw doctor name a missing one)
//   fails_when=a lookup put back as code passes, behind a # or // that opens no comment or a closed block comment too, in a
//   file named in Japanese, with a quote or with a space at its end (issue 189); a test of a fixed path passes, wherever its
//   command starts, bash's -a too; a launcher that reads no scripts/tools, a tree git cannot list or a file nobody can read
//   passes; or the step fails on the clean tree, each of whose lines names a lookup as code does
//   no_claim=that the programs exist (dw doctor), which, a test split over lines, a file test behind a string or a $( ) that
//   holds the end of its test, and a // or /* inside a string
test('scripts/check passes a tree whose comments, tests, workspace tasks, options and loops name command -v or a fixed path, and names each line that looks a program up in scripts/dw, scripts/dw-bench, hooks/, hud/, handout/, explainer/ or packages/*/src (after a # or // that opens no comment, and after a closed block comment, too), each test of a fixed path in scripts/dw and scripts/dw-bench, either launcher that reads no scripts/tools, a file it cannot read and a tree git cannot list, and scripts/check runs the step', () => {
  // Arrange
  const clean = withLines(TOOLS, {
    'scripts/dw': [
      // An option before a fixed path in a command substitution inside a test: it tests no path
      'if [ -n "$(pgrep -f "$PHPSTORM_BIN")" ]; then :; fi',
      '[[ "$(readlink -f "$AGENT_DESKTOP_BIN")" == /opt/* ]]',
      'while [ -z "`pgrep -f "$PHPSTORM_BIN"`" ]; do sleep 1; done',
      'test -n "`readlink -f "$AGENT_DESKTOP_BIN"`" && echo linked',
      // The -a that joins two tests: the path behind it is a string, as after -n
      '[ -n "$JQ_BIN" -a "$GH_BIN" ] || exit 2',
    ],
  })
  const lookup = withLines(TOOLS, {
    'scripts/dw': [
      'jq_path=$(command -v jq)',
      'echo $# ; command -v jq',
      'echo ${#x} ; command -v jq',
      'curl https://a.example/b#c; command -v jq',
      'command -V jq',
      'gh_path=$(type -P gh)',
    ],
    'scripts/dw-bench': ['command -v claude > /dev/null || exit 2'],
    'hooks/url.ts': ["const u = 'https://a.example/x'; run('command -v jq')"],
    'hooks/register.ts': ["const found = execSync('command -v agent-desktop')"],
    'hooks/hooks.json': ['{ "command": "command -v swiftc >/dev/null && scripts/dw build --background" }'],
    'packages/mirror/src/after.ts': ["/* the lookup */ run('command -v jq')"],
    'packages/mirror/src/terminal.ts': ["const which = 'command -v node'"],
    'hud/Env.swift': ['task.executableURL = URL(fileURLWithPath: "/usr/bin/env")'],
    'hud/Trailing.swift ': ['let found = shell("command -v jq")'],
    'hud/表示"例.swift': ['let found = shell("command -v jq")'],
    'handout/main.swift': ['let found = shell("command -v jq")'],
    'explainer/page.html': ["<script>run('command -v jq') // looks it up</script>"],
  })
  const tests = [
    '[ -x "$GH_BIN" ] || return 1',
    'if [ ! -f "${JQ_BIN}" ]; then exit 1; fi',
    '[ -e "$JQ_BIN" ] && echo there',
    '[ -s "$JQ_BIN" ] || exit 1',
    '[[ -L $JQ_BIN ]] && echo link',
    'if test -r "$GH_BIN"; then :; fi',
    // Where else a command starts: elif, a brace group, a case pattern, time, backticks, an assignment
    'if false; then :; elif [ -x "$JQ_BIN" ]; then echo jq; fi',
    '{ [ -x "$GH_BIN" ] || exit 1; }',
    'case "$ide" in (phpstorm) [ -x "$PHPSTORM_BIN" ] && echo ide ;; esac',
    'time [ -x "$JQ_BIN" ]',
    'found=`[ -x "$GH_BIN" ] && echo yes`',
    'LC_ALL=C [ -x "$JQ_BIN" ] && echo jq',
    '[[ -n "$JQ_BIN" && -x "$JQ_BIN" ]] && echo jq',
    '[ \\( -x "$GH_BIN" \\) ] && echo gh',
    'case "$ide" in (zed)[ -x "$JQ_BIN" ] && echo zed ;; esac',
    // bash's -a, which asks whether a file exists
    '[[ -a "$JQ_BIN" ]] && echo there',
    // Node too, but for the one line that ends the call
    '[[ -x $NODE_BIN ]] || NODE_BIN=/usr/bin/node',
    'if [ ! -a "$GH_BIN" ]; then exit 1; fi',
    'test -a "$PHPSTORM_BIN" || exit 1',
  ]
  const tested = withLines(TOOLS, {
    'scripts/dw': tests,
    'scripts/dw-bench': ['[ -x "$CLAUDE_BIN" ] || exit 3'],
  })
  const ownPath = ['#!/bin/bash', 'jq() { /opt/homebrew/bin/jq "$@"; }']
  // Act and assert
  expect(fixedTools(clean)).toEqual([])
  expect(fixedTools(lookup)).toEqual([
    "explainer/page.html:3:<script>run('command -v jq') // looks it up</script>",
    'handout/main.swift:3:let found = shell("command -v jq")',
    'hooks/hooks.json:1:{ "command": "command -v swiftc >/dev/null && scripts/dw build --background" }',
    "hooks/register.ts:1:const found = execSync('command -v agent-desktop')",
    "hooks/url.ts:1:const u = 'https://a.example/x'; run('command -v jq')",
    'hud/Env.swift:1:task.executableURL = URL(fileURLWithPath: "/usr/bin/env")',
    'hud/Trailing.swift :1:let found = shell("command -v jq")',
    'hud/表示"例.swift:1:let found = shell("command -v jq")',
    "packages/mirror/src/after.ts:1:/* the lookup */ run('command -v jq')",
    "packages/mirror/src/terminal.ts:6:const which = 'command -v node'",
    'scripts/dw:10:jq_path=$(command -v jq)',
    'scripts/dw:11:echo $# ; command -v jq',
    'scripts/dw:12:echo ${#x} ; command -v jq',
    'scripts/dw:13:curl https://a.example/b#c; command -v jq',
    'scripts/dw:14:command -V jq',
    'scripts/dw:15:gh_path=$(type -P gh)',
    'scripts/dw-bench:4:command -v claude > /dev/null || exit 2',
    TOOLS_RULE,
  ])
  expect(fixedTools(tested)).toEqual([
    ...tests.map((line, at) => `scripts/dw:${at + 10}:${line}`),
    'scripts/dw-bench:4:[ -x "$CLAUDE_BIN" ] || exit 3',
    TOOLS_RULE,
  ])
  expect(fixedTools(repository({ ...TOOLS, 'scripts/dw': ownPath }))).toEqual([
    'scripts/dw must read scripts/tools',
  ])
  expect(fixedTools(repository({ ...TOOLS, 'scripts/dw-bench': ownPath }))).toEqual([
    'scripts/dw-bench must read scripts/tools',
  ])
  expect(
    fixedTools(withUnreadable(TOOLS, 'hud/Locked.swift', ['let found = shell("command -v jq")'])),
  ).toEqual(['hud/Locked.swift: cannot be read', TOOLS_RULE])
  expect(fixedTools(tree(TOOLS))).toEqual([expect.stringContaining('not a git repository')])
  expect(fixedTools(ROOT)).toEqual([])
  expect(stepOfCheck('only this Mac: use the fixed paths in scripts/tools')).toBe(fixedTools)
})

// Value: protects=the same rule for dw and dw-bench in TypeScript (issue 309): what they import counts, and a question about
//   the file at dw.tools.<NAME> picks another way as [ -x "$GH_BIN" ] does in bash
//   fails_when=a module of packages/dw looks a program up or tests a fixed path, or a launcher reads no scripts/tools in any
//   of its modules, and the step passes; or it fails on a list of paths that the doctor asks about
test('scripts/check names a lookup and a test of a fixed path in packages/dw, and a launcher in TypeScript that reads no scripts/tools', () => {
  // Arrange
  const files = {
    ...TOOLS,
    'scripts/dw-bench': ['#!/usr/bin/env node', "import '../packages/checks/src/dw-bench.ts'"],
    'packages/checks/src/dw-bench.ts': ["import { tools } from './lib/tools.ts'"],
    'packages/checks/src/lib/tools.ts': ["export const tools = read('scripts/tools')"],
    'packages/dw/src/cli.ts': ["import { readTools } from './os/tools.ts'"],
    'packages/dw/src/os/tools.ts': ["export const readTools = () => read('scripts/tools')"],
    'packages/dw/src/doctor.ts': [
      '// Not isProgram(dw.tools.GH_BIN)',
      'for (const file of Object.values(dw.tools)) if (!isProgram(file)) dw.err(file)',
    ],
  }
  const picked = repository({
    ...files,
    'packages/dw/src/code/read.ts': [
      'const gh = isProgram(dw.tools.GH_BIN) ? await dw.run(dw.tools.GH_BIN, []) : undefined',
      "const jq = existsSync(tools['JQ_BIN'])",
      "await dw.run('/bin/sh', ['-c', 'command -v gh'])",
    ],
  })
  const unread = repository({
    ...files,
    'packages/dw/src/os/tools.ts': ['export const readTools = () => ({})'],
  })
  // Act and assert
  expect(fixedTools(repository(files))).toEqual([])
  expect(fixedTools(picked)).toEqual([
    "packages/dw/src/code/read.ts:3:await dw.run('/bin/sh', ['-c', 'command -v gh'])",
    'packages/dw/src/code/read.ts:1:const gh = isProgram(dw.tools.GH_BIN) ? await dw.run(dw.tools.GH_BIN, []) : undefined',
    "packages/dw/src/code/read.ts:2:const jq = existsSync(tools['JQ_BIN'])",
    TOOLS_RULE,
  ])
  expect(fixedTools(unread)).toEqual(['packages/dw/src/cli.ts must read scripts/tools'])
})

// Value: protects=pull request 312's review: the bench runs dw's own programs from scripts/tools, and stays under the rule
//   since its code left scripts/dw-bench (issue 309); the other checks of packages/checks are CI's and may look around
//   fails_when=the bench looks a program up, or tests a path of scripts/tools to pick another way, and the step passes: it
//   then measures another jq or claude than the walkthrough runs
//   why_new=the tree above holds the bench's code in scripts/dw-bench
test('scripts/check names a lookup and a test of a fixed path in the sources of scripts/dw-bench, and none in another check', () => {
  // Arrange
  const bench = 'packages/checks/src/bench/bench.ts'
  const root = repository({
    ...TOOLS,
    [bench]: [
      'for (const program of [tools.JQ_BIN, tools.CLAUDE_BIN]) if (!isProgram(program)) notRun(program)',
      "const claude = isProgram(tools.CLAUDE_BIN) ? tools.CLAUDE_BIN : onPath('claude')",
      "spawnSync('/bin/sh', ['-c', 'command -v jq'])",
    ],
    'packages/checks/src/check/machine.ts': ["spawnSync('/bin/sh', ['-c', 'command -v swiftc'])"],
  })
  // Act and assert
  expect(fixedTools(root)).toEqual([
    `${bench}:3:spawnSync('/bin/sh', ['-c', 'command -v jq'])`,
    `${bench}:2:const claude = isProgram(tools.CLAUDE_BIN) ? tools.CLAUDE_BIN : onPath('claude')`,
    TOOLS_RULE,
  ])
})

// Value: protects=issue 80: the built-in display is the only target
//   fails_when=a file of hud/ goes through all screens and the step passes; no_claim=the place of any one surface
//   why_new=nothing ran this step on a broken tree
test('scripts/check names a line of hud/ that reads every screen', () => {
  // Arrange
  const root = repository({ 'hud/Bar.swift': ['let one = NSScreen.main'] })
  // Act and assert
  expect(oneDisplay(root)).toEqual([])
  write(root, { 'hud/Bar.swift': ['let one = NSScreen.main', 'for screen in NSScreen.screens {}'] })
  gitIn(root, 'add', '-A')
  expect(oneDisplay(root)).toEqual([
    'hud/Bar.swift:2:for screen in NSScreen.screens {}',
    "Use NSScreen.main for this Mac's built-in display",
  ])
  expect(stepOfCheck('only this Mac: one display')).toBe(oneDisplay)
})
