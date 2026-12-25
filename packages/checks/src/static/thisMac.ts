/** The checks that hold the plugin to the one Mac it runs on (issue 80; references/this-mac.md). */
import { existsSync, readdirSync } from 'node:fs'
import path from 'node:path'

import { filesOf, isTest, type Line, lineAsFound, lineAt, linesOf, readIn, textOf } from '../lib/files.ts'
import { trackedFiles } from '../lib/git.ts'
import { isShellFile } from './shell.ts'
import { codeLines, sourceWithImports, withoutShellComment } from './source.ts'

/** The programs that run others from the paths of scripts/tools: the file each one begins with. */
const LAUNCHERS = ['scripts/dw', 'packages/dw/src/cli.ts', 'scripts/dw-bench']

/** The sources of scripts/dw-bench, which measures dw with dw's own programs. */
const BENCH = 'packages/checks/src/bench'

/** The one test of a path: scripts/dw ends the call and names the Node that is not there. */
const NO_NODE =
  '[[ -f $NODE_BIN && -x $NODE_BIN ]] || { echo "dw: missing $NODE_BIN (NODE_BIN in scripts/tools)" >&2; exit 3; }'

/** A lookup, in code: these words, or env run by its path. */
const LOOKUP = /(?:^|[^A-Za-z0-9_])(?:command\s+-[vV]|type\s+-[pP])(?:\s|$)|\/usr\/bin\/env\b/

/**
 * Finds code that looks a program up, or that tests a fixed path to pick another way.
 *
 * Why: a program runs from its path in scripts/tools, also when a GUI app strips the PATH of the shell; `scripts/dw`,
 * `dw go` and `dw doctor` stop at a missing path and name it. Read are scripts/dw, hooks/, hud/, handout/, explainer/,
 * packages/<name>/src, and of packages/checks, which runs in CI and in the VM with their own programs, the bench alone:
 * scripts/dw-bench and packages/checks/src/bench. Not the tests, and no package.json (CI's Ubuntu jobs have no swiftc). A
 * line of prose that names such a lookup in a comment is none.
 */
export function fixedTools(root: string): string[] {
  for (const file of LAUNCHERS) {
    const source = readIn(root, file)
    if (source === undefined) continue
    const reads = isShellFile(source)
      ? /source ".*scripts\/tools"/.test(source)
      : sourceWithImports(root, file).includes('scripts/tools')
    if (!reads) return [`${file} must read scripts/tools`]
  }
  const listed = sourcesIn(root, [
    'scripts/dw',
    'scripts/dw-bench',
    'hooks',
    'hud',
    'handout',
    'explainer',
    BENCH,
    ...packageSources(root, ['checks']),
  ])
  if (typeof listed === 'string') return linesOf(listed)
  const files = listed.filter((file) => !isTest(file) && !file.endsWith('/package.json'))
  const found: string[] = []
  readEach(root, files, found, (file, text) => {
    const code = isShellFile(text) ? linesOf(text).map(withoutShellComment) : codeLines(text)
    return linesOf(text).flatMap((line, at) =>
      LOOKUP.test(code[at]!) ? [{ file, number: at + 1, text: line }] : [],
    )
  })
  const names = [...textOf(root, 'scripts/tools').matchAll(/^([A-Z_]*_BIN)=/gm)].map(([, name]) => name)
  readEach(root, files, found, (file, text) => pathTests(file, text, names.join('|')))
  if (found.length === 0) return []
  return [
    ...found,
    'Run each program from its path in scripts/tools: never look one up, and test none to pick another way (scripts/dw, dw go and dw doctor name a missing path)',
  ]
}

/** The lines of scripts/dw, scripts/dw-bench, packages/dw and the bench that test a path of scripts/tools. */
function pathTests(file: string, text: string, names: string): Line[] {
  if (names === '') return []
  const lines = linesOf(text)
  if (isShellFile(text)) {
    return lines.flatMap((line, at) =>
      line !== NO_NODE && shellTestsPath(withoutShellComment(line), names)
        ? [{ file, number: at + 1, text: line }]
        : [],
    )
  }
  if (!file.startsWith('packages/dw/src/') && !file.startsWith(`${BENCH}/`)) return []
  // A question about the file at dw.tools.<NAME>. A function that is given the path (doctor's list) asks about any program
  const asked = new RegExp(
    `\\b(?:existsSync|(?:access|stat|lstat|readlink|realpath)Sync|is[A-Z]\\w*)\\(\\s*(?:\\w+\\.)*tools(?:\\.|\\[['"])(?:${names})\\b`,
  )
  const code = codeLines(text)
  return lines.flatMap((line, at) => (asked.test(code[at]!) ? [{ file, number: at + 1, text: line }] : []))
}

/**
 * Whether a line of bash tests a path of scripts/tools with a file test (-x, -f, bash's -a and the others).
 *
 * The test stands inside a [, [[ or test that begins a word, wherever a command starts (after elif, time, {, a case
 * pattern, a backtick or an assignment too), up to that test's end or a command substitution in it: ], ;, &, |, $( or a
 * backtick for [ ], ]], $( or a backtick for [[ ]], and ;, &, |, (, ) or a backtick for test. pgrep -f and readlink -f are
 * no tests, in a $( ) inside a test too. bash's -a also joins two tests in [ ] and test: it tests a file only where a test
 * starts.
 */
function shellTestsPath(code: string, names: string): boolean {
  const fileTest = new RegExp(`(?:^|[\\s!])-([abcdefghkprsuwxGLNOS])\\s+"?\\$\\{?(?:${names})\\b`, 'g')
  for (const match of code.matchAll(fileTest)) {
    const before = code.slice(0, match.index + 1)
    if (match[1] === 'a' && !/(?:^|\s)(?:\[\[?|test|!|\\?\(|&&|\|\||-[ao])\s*$/.test(before)) continue
    if (
      /(?:^|[\s;&|()`])(?:\[\[\s(?:(?!\]\]|\$\()[^`])*|\[\s(?:(?!\$\()[^\];&|`])*|test\s[^;&|()`]*)$/.test(
        before,
      )
    ) {
      return true
    }
  }
  return false
}

/** Finds a read of any screen but the main one: the built-in display is the only target. */
export function oneDisplay(root: string): string[] {
  const found = filesOf(root, 'hud', '.swift').flatMap((file) =>
    linesOf(textOf(root, file)).flatMap((text, at) =>
      text.includes('NSScreen.screens') ? [lineAsFound({ file, number: at + 1, text })] : [],
    ),
  )
  return found.length === 0 ? [] : [...found, "Use NSScreen.main for this Mac's built-in display"]
}

/** What reads the macOS version, Light Mode, Reduce motion or Increase contrast, in a line of any file. */
const SETTINGS = [
  /#(?:un)?available\(|isOperatingSystemAtLeast|NSClassFromString\("NSGlassEffectView"\)/,
  /accessibilityDisplayShould(?:ReduceMotion|IncreaseContrast)|[Aa]ccessibilityHighContrast|[Vv]ibrantLight/,
  /(?:NSApp|NSApplication\.shared)\.appearance\s*=\s*nil\b/,
  /AppleInterfaceStyle|NSAppearanceNameAqua\b|prefers-(?:reduced-motion|contrast|color-scheme)/,
  /\b(?:reduceMotion|increaseContrast)\b|light-dark\(|color-scheme\s*:[^;]*\blight\b/,
]

/**
 * Finds product code that checks the macOS version or reads Light Mode, Reduce motion or Increase contrast.
 *
 * Why: the HUD and the Handout renderer are built for macOS 26, and the HUD is drawn for this Mac alone. A comment counts
 * too: it names a setting in words, not by these spellings. Left out are packages/handout (a Handout is read on other
 * machines, so it keeps its readers' settings), packages/checks (it draws nothing) and the tests (issue 186).
 */
export function macos26DarkModeOnly(root: string): string[] {
  const listed = sourcesIn(root, [
    'scripts/dw',
    'hooks',
    'hud',
    'handout',
    'explainer',
    ...packageSources(root, ['checks', 'handout']),
  ])
  if (typeof listed === 'string') return linesOf(listed)
  const found: string[] = []
  readEach(
    root,
    listed.filter((file) => !isTest(file)),
    found,
    (file, text) => {
      const lines = linesOf(text)
      const hits = new Set<number>()
      lines.forEach((line, at) => {
        if (SETTINGS.some((setting) => setting.test(line))) hits.add(at + 1)
        // Light Mode's appearance, in Swift alone: a name in TypeScript or CSS can end in it (palette.aqua)
        if (file.endsWith('.swift') && /\.aqua\b/.test(line)) hits.add(at + 1)
      })
      // A <meta> is read whole, over several lines too, and named by the line it starts on
      for (const { 0: tag, index } of text.matchAll(/<meta\b[^>]*>/gi)) {
        if (/color-scheme/i.test(tag) && /\blight\b/i.test(tag)) hits.add(lineAt(text, index))
      }
      return [...hits]
        .toSorted((one, other) => one - other)
        .map((number) => ({ file, number, text: lines[number - 1]! }))
    },
  )
  if (found.length === 0) return []
  return [
    ...found,
    'The HUD is built for macOS 26 and drawn for this Mac: Dark Mode, Reduce motion and Increase contrast off (references/this-mac.md)',
  ]
}

/** The files git tracks there, or why they cannot be read: also when there is none, as a check would pass over nothing. */
function sourcesIn(root: string, places: readonly string[]): string[] | string {
  const listed = trackedFiles(root, places)
  return listed.length > 0 ? listed : `git tracks no file under ${places.join(', ')}: nothing was read`
}

/** `packages/<name>/src` of each package but those left out. */
function packageSources(root: string, leftOut: readonly string[]): string[] {
  const packages = path.join(root, 'packages')
  if (!existsSync(packages)) return []
  return readdirSync(packages)
    .filter((name) => !leftOut.includes(name) && existsSync(path.join(packages, name, 'src')))
    .map((name) => `packages/${name}/src`)
}

/**
 * Reads each file and adds the lines that FIND gives to FOUND. A file that git lists and that is gone from the tree holds
 * no code; one that is there and cannot be read is named, once.
 */
function readEach(
  root: string,
  files: readonly string[],
  found: string[],
  find: (file: string, text: string) => Line[],
): void {
  for (const file of files) {
    let text: string | undefined
    try {
      text = readIn(root, file)
    } catch (error) {
      const unread = String((error as Error).message)
      if (!found.includes(unread)) found.push(unread)
    }
    if (text !== undefined) found.push(...find(file, text).map(lineAsFound))
  }
}
