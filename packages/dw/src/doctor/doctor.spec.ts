import { chmodSync, mkdirSync, readFileSync, rmSync, symlinkSync } from 'node:fs'
import path from 'node:path'

import { expect, onTestFinished, test } from 'vitest'

import { hudProgram } from '../hud/program.ts'
import { makeScratch, type Outcome, type Scratch } from '../testing/scratch.ts'
import { debuggerProgram, readyToStart } from '../testing/walkthrough.ts'

/** What the user's home holds of the rule files. */
const HOME_RULES = {
  '.config/desktop-walkthrough/notes.md': '# Notes\n',
  '.claude/skills/agent-desktop/SKILL.md': '# agent-desktop\n',
  '.claude/skills/agent-desktop-macos/SKILL.md': '# agent-desktop on macOS\n',
}

/** Puts a program that is no script in agent-desktop's place: macOS's own `true`, which answers nothing. */
function nativeDesktop(scratch: Scratch): void {
  rmSync(path.join(scratch.bin, 'agent-desktop'), { force: true })
  symlinkSync('/usr/bin/true', path.join(scratch.bin, 'agent-desktop'))
}

/** A Mac on which dw doctor finds everything: the programs, the rule files, and the plugin installed. */
function healthy(): Scratch {
  const scratch = makeScratch()
  readyToStart(scratch)
  debuggerProgram(scratch, 'echo "• PhpStorm debugger: not reachable"')
  nativeDesktop(scratch)
  for (const [file, text] of Object.entries(HOME_RULES)) scratch.writeAt(path.join(scratch.home, file), text)
  installs(scratch, { installPath: scratch.plugin })
  return scratch
}

/** What `claude plugin list --json` says of the plugin, in the form of Claude Code 2.1.354, beside a session's own entry. */
function installs(scratch: Scratch, entry: object, after = ''): void {
  const plugins = [
    { id: 'desktop-walkthrough@inline', enabled: true, installPath: '/a/session/of/its/own' },
    { id: 'desktop-walkthrough@desktop-walkthrough', enabled: true, ...entry },
  ]
  scratch.program(
    'claude',
    `[ "$*" = "plugin list --json" ] || exit 1\necho '${JSON.stringify(plugins)}'\n${after}`,
  )
}

const linesWith = ({ stdout }: Outcome, words: RegExp): string[] =>
  stdout.split('\n').filter((line) => words.test(line))
const versionOf = (folder: string): string =>
  (JSON.parse(readFileSync(path.join(folder, '.claude-plugin/plugin.json'), 'utf8')) as { version: string })
    .version

test('dw doctor ends with 0 when everything is there', async () => {
  // Act
  const { status, stdout } = await healthy().dw('doctor')
  // Assert
  expect(stdout).not.toContain('✗')
  expect(status).toBe(0)
})

// Value: protects=the copies that dw keeps and never deletes are said, instead of piling up unseen with drafts in them
//   fails_when=one kind is not counted, or a Mac without any gets a line
test('dw doctor says how many cleared copies the panel and the records keep, and nothing when there is none', async () => {
  // Arrange
  const [some, none] = [healthy(), healthy()]
  some.write('explain/cleared/pages-20261201-101500-1/001.md', '# 一枚目\n')
  for (const time of ['cleared-20261201-101500', 'cleared-20261202-101500'])
    mkdirSync(path.join(some.records, 'demo/pages', time), { recursive: true })
  // Act
  const outcomes = await Promise.all([some, none].map((scratch) => scratch.dw('doctor')))
  // Assert
  const [kept, nothing] = outcomes.map((outcome) => linesWith(outcome, /cleared (?:panel )?pages/))
  expect(kept!.map((line) => line.replace(/\([0-9]+ KB\)/, '(N KB)'))).toEqual([
    `• 1 folder(s) of cleared panel pages (N KB) in ${some.at('explain/cleared')}: kept for recovery by dw explain --clear (and by dw go for a page its Record could not take); delete them once no page is needed`,
    `• 2 archive(s) of cleared pages in the records under ${some.records} (pages/cleared-<time>/): kept by dw explain --clear; delete the ones no longer needed`,
  ])
  expect(nothing).toEqual([])
  expect(outcomes.map(({ status }) => status)).toEqual([0, 0])
})

// Value: protects=issues 120 and 223: the line shows whether an update arrived, as an open session goes on with the older folder
//   fails_when=versions are compared (a branch can have the installed one's number), the session's own entry or a disabled one
//   counts as installed, a folder that Claude Code reads in place is passed over for its copy, or a path is cut at a blank
//   no_claim=what a session loads (scripts/plugin-check asks a real one)
test('dw doctor names its own version and folder, and the folder a new session loads when that is another', async () => {
  // Arrange: another version, and this one's number in another folder, whose path has a blank
  const scratches = [healthy(), healthy(), healthy(), healthy(), healthy()]
  const { plugin } = scratches[0]!
  const own = versionOf(plugin)
  const folderOf = (scratch: Scratch, version: string): string => {
    const folder = path.join(scratch.folder, 'Claude Code', version)
    scratch.writeAt(path.join(folder, '.claude-plugin/plugin.json'), `{"version":"${version}"}\n`)
    return folder
  }
  const newer = scratches.map((scratch) => folderOf(scratch, '99.0.0'))
  const same = folderOf(scratches[2]!, own)
  installs(scratches[1]!, { installPath: newer[1] })
  installs(scratches[2]!, { installPath: same })
  installs(scratches[3]!, { installPath: newer[3], readFromFolder: plugin })
  installs(scratches[4]!, { installPath: newer[4], enabled: false })
  // Act
  const outcomes = await Promise.all(scratches.map((scratch) => scratch.dw('doctor')))
  // Assert
  const here = `desktop-walkthrough ${own} (${plugin})`
  expect(outcomes.flatMap((outcome) => linesWith(outcome, /desktop-walkthrough [0-9]/))).toEqual([
    `✓ ${here}`,
    `• ${here}: a new session loads 99.0.0 (${newer[1]})`,
    `• ${here}: a new session loads ${own} (${same})`,
    `✓ ${here}`,
    `• ${here}: Claude Code has no enabled desktop-walkthrough@desktop-walkthrough (README.md, Install)`,
  ])
})

// Value: protects=issue 120: a plugin list that hangs holds up no other line
//   fails_when=the doctor waits for it, asks again, or trusts what it had printed before its limit; no_claim=how long a real one
//   takes
test('dw doctor ends a stalled Claude Code lookup once and ignores the partial result', async () => {
  // Arrange
  const scratch = healthy()
  installs(scratch, { installPath: scratch.plugin }, 'sleep 60; echo finished > "$DW_HOME/finished"')
  // Act
  const outcome = await scratch.dw('doctor')
  // Assert
  expect(outcome.status).toBe(0)
  expect(linesWith(outcome, /desktop-walkthrough [0-9]/)).toEqual([
    `• desktop-walkthrough ${versionOf(scratch.plugin)} (${scratch.plugin}): claude plugin list did not answer, so what a new session loads is not known`,
  ])
  expect([scratch.calls('claude').length, scratch.read('finished')]).toEqual([1, undefined])
})

// Value: protects=an agent-desktop that npm left without its postinstall draws no cursor and says it did
//   fails_when=the doctor does not look at the program's first bytes, or passes; no_claim=that the command repairs a real install
test('dw doctor names an agent-desktop that is the Node launcher with the command that repairs it, and fails', async () => {
  // Arrange: a script, and a program that is none
  const [launcher, native] = [healthy(), healthy()]
  launcher.program('agent-desktop', `echo '{"data":{}}'`)
  // Act
  const [script, program] = await Promise.all([launcher, native].map((scratch) => scratch.dw('doctor')))
  // Assert
  expect([script!.status, script!.stdout.split('\n').slice(0, 2)]).toEqual([
    1,
    [
      '✗ agent-desktop is the Node launcher: its postinstall did not run',
      `  fix: (cd "${launcher.bin}/.." && node scripts/postinstall.js)`,
    ],
  ])
  expect(program!.stdout).toMatch(/^✓ agent-desktop native binary \(/)
  expect(program!.stdout).not.toContain('Node launcher')
})

test('dw doctor says what macOS allows agent-desktop, and fails when its clipboard does not answer', async () => {
  // Arrange: its answers come from a script, which has a line of its own
  const scratch = healthy()
  const permissions = { accessibility: { state: 'granted' }, screen_recording: { state: 'denied' } }
  scratch.program(
    'agent-desktop',
    `case "$1" in
  permissions) echo '${JSON.stringify({ data: permissions })}' ;;
  clipboard-get) exit 1 ;;
esac`,
  )
  // Act
  const outcome = await scratch.dw('doctor')
  // Assert
  expect(outcome.status).toBe(1)
  expect(linesWith(outcome, /permission |clipboard/)).toEqual([
    '✓ permission accessibility: granted',
    '• permission screen_recording: denied',
    '✗ clipboard helper unavailable (same postinstall fix)',
  ])
})

// Value: protects=issue 80: a program on PATH never stands in for the one that scripts/tools names
//   fails_when=dw doctor runs the other one, or does not say which path is missing; no_claim=its permissions
test('dw doctor names the missing fixed path before invoking any copy on PATH', async () => {
  // Arrange
  const scratch = healthy()
  const missing = path.join(scratch.folder, 'no-agent-desktop')
  scratch.program('agent-desktop', ':')
  scratch.env['DW_TOOLS'] = scratch.writeAt(
    path.join(scratch.folder, 'tools'),
    `${readFileSync(path.join(scratch.plugin, 'scripts/test-tools'), 'utf8')}AGENT_DESKTOP_BIN="${missing}"\n`,
  )
  // Act
  const { status, output } = await scratch.dw('doctor')
  // Assert
  expect([status, output]).toEqual([
    3,
    `dw: missing ${missing} (AGENT_DESKTOP_BIN in scripts/tools).\nFix: restore that executable, or change scripts/tools in a pull request.\n`,
  ])
  expect(scratch.calls('agent-desktop')).toEqual([])
})

const RULES_ARE_THERE = '✓ rule files (11 of scripts/rules: the plugin hands them to the agent)'
const ruleFile = /rule file/

// Value: protects=issue 101: the plugin's own fault fails the doctor, and a Mac without the agent-desktop skill passes it
//   fails_when=a rule file of the plugin can be gone with a green doctor, or one outside it fails it
test("dw doctor passes with every rule file there, names one missing outside the plugin without failing, and fails on one of the plugin's own", async () => {
  // Arrange
  const [whole, outside, inside] = [healthy(), healthy(), healthy()]
  rmSync(path.join(outside.home, '.claude'), { recursive: true })
  const scripts = path.join(inside.plugin, 'scripts')
  const plugin = inside.pluginWith({
    'scripts/rules': 'skill SKILL.md\ngone references/gone.md\n',
    'scripts/tools': readFileSync(path.join(scripts, 'tools'), 'utf8'),
    'scripts/test-tools': readFileSync(path.join(scripts, 'test-tools'), 'utf8'),
  })
  inside.env['DW_TOOLS'] = path.join(plugin, 'scripts/test-tools')
  // Act
  const outcomes = await Promise.all([whole, outside, inside].map((scratch) => scratch.dw('doctor')))
  // Assert
  const skill = (name: string): string =>
    `• rule file '${name}' is missing: ${outside.home}/.claude/skills/${name}/SKILL.md (the agent is told so when the rules are handed over)`
  expect(outcomes.map(({ status }) => status)).toEqual([0, 0, 1])
  expect(outcomes.map((outcome) => linesWith(outcome, ruleFile))).toEqual([
    [RULES_ARE_THERE],
    [skill('agent-desktop'), skill('agent-desktop-macos')],
    [`✗ rule file 'gone' is missing: ${plugin}/references/gone.md`],
  ])
})

// Value: protects=issue 267: every start hands the notes over whole, so their length is said before it costs much
//   fails_when=nothing says it, a Japanese character counts as three, or the length fails the doctor
//   no_claim=which entries can go: the user chooses
test('dw doctor says when the private notes have more than 20000 characters, Japanese ones counted once, and fails for it never', async () => {
  // Arrange
  const withNotes = (change: (file: string, scratch: Scratch) => void): Scratch => {
    const scratch = healthy()
    change(path.join(scratch.home, '.config/desktop-walkthrough/notes.md'), scratch)
    return scratch
  }
  const all = [
    withNotes((file, scratch) => scratch.writeAt(file, 'あ'.repeat(20_000))),
    withNotes((file, scratch) => scratch.writeAt(file, 'あ'.repeat(20_001))),
    withNotes((file) => {
      chmodSync(file, 0o000)
      onTestFinished(() => chmodSync(file, 0o644))
    }),
    withNotes((file) => rmSync(file)),
  ]
  // Act
  const outcomes = await Promise.all(all.map((scratch) => scratch.dw('doctor')))
  // Assert
  const notes = (scratch: Scratch): string => path.join(scratch.home, '.config/desktop-walkthrough/notes.md')
  expect(outcomes.map(({ status }) => status)).toEqual([0, 0, 0, 0])
  expect(outcomes.map((outcome) => linesWith(outcome, /rule file|notes\.md/))).toEqual([
    [RULES_ARE_THERE],
    [
      `• ${notes(all[1]!)} has 20001 characters, more than 20000, and every start hands it to the agent whole: ask the user which entries can go`,
      RULES_ARE_THERE,
    ],
    [RULES_ARE_THERE],
    [
      `• rule file 'notes' is missing: ${notes(all[3]!)} (the agent is told so when the rules are handed over)`,
    ],
  ])
})

// Value: protects=issue 323: dw doctor says whether the HUD may hear, and which app's permission it is: the terminal's, not one
//   named StatusHUD; fails_when=a refused microphone is no line, fails the doctor (nobody needs it to walk through), or a HUD
//   from before the question is started with a flag it takes for a state folder
//   seam=the HUD's program is a script that answers; no_claim=what macOS says of the real one
test.each([
  ['authorized\\trex', ['✓ microphone: allowed for rex']],
  [
    'notDetermined\\tTerminal',
    ['• microphone: macOS will ask for Terminal when Spoken question is switched on'],
  ],
  [
    'denied\\tTerminal',
    [
      '• microphone: denied for Terminal (System Settings → Privacy & Security → Microphone; only Spoken question needs it)',
    ],
  ],
  [undefined, []],
])('dw doctor names the app whose microphone permission the HUD has: %s', async (answer, lines) => {
  // Arrange
  const scratch = healthy()
  const program = hudProgram(scratch.call().dw)!.file
  const says = answer === undefined ? 'touch started' : `# --microphone\nprintf '${answer}\\n'`
  scratch.writeAt(program, `#!/bin/bash\ncd "$DW_HOME"\n${says}\n`)
  chmodSync(program, 0o755)
  // Act
  const outcome = await scratch.dw('doctor')
  // Assert
  expect(linesWith(outcome, /microphone/)).toEqual(lines)
  expect([outcome.status, scratch.read('started')]).toEqual([0, undefined])
})
