import { spawn } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'

import { expect, onTestFinished, test, type TestContext, vi } from 'vitest'

import { cannotLook } from '../../dw/src/testing/cannotLook.ts'
import { runSteps } from './check/run.ts'
import type { Step } from './check/step.ts'
import { stepsOf } from './check/steps.ts'
import { ROOT } from './lib/root.ts'
import { copyOfScripts, gitIn, program, repository, runIn, tree, write } from './testing/tree.ts'

/** The five checks that take options of their own, and the first line each one gives for one it does not know. */
const MISTYPED = {
  check: 'check: unknown argument: --screne (it takes --screen, --strict, --docs, --only and -h)',
  'hud-unit': 'hud-unit: unknown argument: --screne (it takes --write-navigation; -h prints this text)',
  'hud-acting-check':
    'hud-acting-check: unknown argument: --screne (it takes --phase navigation, --phase side, --phase places, --part, --no-screen, --keep and -h)',
  'hud-preview-check': 'hud-preview-check: unknown argument: --screne (it takes --captures, --keep and -h)',
  'hud-preview-pointer-check':
    'hud-preview-pointer-check: unknown argument: --screne (it takes --captures, --keep and -h)',
}

// Value: protects=a typo such as --screne stops a check, named on standard error, before anything runs
//   fails_when=the check runs without what was asked for; no_claim=-h, and the exits of a run
//   seam=the scripts in a folder of their own, where a check that ignored the option would find nothing to run
test('a mistyped option stops scripts/check, hud-unit, hud-acting-check, hud-preview-check and hud-preview-pointer-check with exit 2, named on standard error before anything runs', () => {
  // Arrange
  const root = copyOfScripts()
  for (const [name, line] of Object.entries(MISTYPED)) {
    // Act
    const { status, stdout, stderr } = runIn('/', `${root}/scripts/${name}`, ['--screne'])
    // Assert
    expect([status, stdout, stderr.split('\n')[0]]).toEqual([2, '', line])
  }
})

// Value: protects=every argument is read before anything runs
//   fails_when=only the first one is read, so scripts/check --screen --screne runs every check and the typo goes unnoticed
//   why_new=the test above gives each script one argument alone
test('a mistyped option after --screen or --strict stops scripts/check with exit 2 before anything runs', () => {
  // Arrange
  const root = copyOfScripts()
  for (const first of ['--screen', '--strict']) {
    // Act
    const { status, stdout, stderr } = runIn('/', `${root}/scripts/check`, [first, '--screne'])
    // Assert
    expect([status, stdout, stderr.split('\n')[0]]).toEqual([2, '', MISTYPED.check])
  }
})

// Value: protects=-h and --help print a check's own usage on standard output, and nothing runs
//   fails_when=the help falls behind the refusal, a line cuts the text short, or it is read after the script changed its
//   folder, so that a call by a relative path prints none; no_claim=the words between the first line and the one about -h
test('-h and --help print the usage of scripts/check, hud-unit, hud-acting-check, hud-preview-check and hud-preview-pointer-check on standard output and exit 0, called by a relative path from another folder', () => {
  // Arrange
  const root = copyOfScripts()
  const first = {
    check: 'check — the checks of the desktop-walkthrough plugin; run before saving or committing it.',
    'hud-unit': "hud-unit — unit and render tests of the HUD's rules: the acting UI and the code preview.",
    'hud-acting-check':
      'hud-acting-check — the real HUD, made to act on a scratch state folder, read from inside its own process.',
    'hud-preview-check':
      'hud-preview-check — the real HUD on a scratch state folder, with code links to rest on, read from inside its own process.',
    'hud-preview-pointer-check':
      'hud-preview-pointer-check — the real HUD on a scratch state folder, driven by the real pointer (CGEvent) over an inert backdrop.',
  }
  const caller = path.dirname(root)
  for (const [name, line] of Object.entries(first)) {
    // Act
    const [short, long] = ['-h', '--help'].map((option) =>
      runIn(caller, `${path.basename(root)}/scripts/${name}`, [option]),
    )
    // Assert
    expect([short?.status, short?.stderr, short?.stdout.split('\n')[0]]).toEqual([0, '', line])
    expect(short?.stdout).toMatch(new RegExp(`^ *scripts/${name} -h \\| --help +this text$`, 'm'))
    expect(long).toEqual(short)
  }
})

/** The steps of `scripts/check --docs`. */
const DOCUMENT_STEPS = [
  'HUD test cases: no id twice in a suite, and a title for each',
  'Handout: codes, references/handout.md table and marker agree',
  'SKILL.md: symlinked, no button for questions',
  'docs/development: every pointer names a file and a heading that are there',
  'one name for each surface: no name that GLOSSARY.md took away',
  'one name from the code to the screen: what the HUD calls a surface is its name in GLOSSARY.md',
  'only this Mac: dw go is the one start command the rule files name',
  'references/incidents.md: every row names the check that holds it',
  'references/pitfalls.md: every row names the check that holds it',
  'rules: every guide of a walkthrough is in scripts/rules, and SKILL.md sends the agent to no file',
  'rules: what a walkthrough learns goes into a file the next version keeps',
  'skill-evals: each question a past incident is held by passes its good answer and fails the mistake',
  "this public repository: no name of the owner's other projects",
]

// Value: protects=issue 269: scripts/check --docs, which CI runs alone for a change of Markdown, runs every check of the
//   documents and no other step, and fails for a mistake one of them finds; beside --screen, --strict or --only, and
//   without Node, it is no pass
//   fails_when=a check of the documents is left out, so the mistake is merged with a green CI; another step runs too (it
//   fails on Linux, or takes minutes); or a step that failed does not fail the run
//   seam=a copy of the files git knows, without node_modules, and programs that write down that they were called
//   no_claim=what each check finds (its own test), and that the steps run on Linux (the workflow docs runs them there)
test('scripts/check --docs runs the checks of the documents and nothing else, fails for a mistake and without node, and is refused beside --screen and --strict', () => {
  // Arrange
  const root = tree()
  const places = [
    'SKILL.md',
    'GLOSSARY.md',
    'references',
    'skills',
    'scripts',
    'hud-tests',
    'hooks',
    'packages',
    'package.json',
    'fixtures/skill-evals',
    'handout',
    'docs',
  ]
  for (const file of gitIn(ROOT, 'ls-files', '-co', '--exclude-standard', '--', ...places).split('\n')) {
    if (!existsSync(path.join(ROOT, file))) continue
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
    cpSync(path.join(ROOT, file), path.join(root, file), { verbatimSymlinks: true })
  }
  gitIn(root, 'init', '-q', '.')
  gitIn(root, 'add', '-A')
  const bin = tree()
  for (const name of ['swiftc', 'claude', 'pnpm', 'shellcheck', 'python3']) {
    program(bin, name, ['#!/bin/sh', `echo "${name} $*" >> "${bin}/called"`])
  }
  const docs = (where: string, ...more: string[]) => {
    const env = { HOME: bin, PATH: where }
    const { status, stdout, stderr } = runIn(root, `${root}/scripts/check`, ['--docs', ...more], env)
    const lines = stdout.split('\n')
    return {
      status,
      stdout,
      stderr,
      ran: lines.flatMap((line) => (line.startsWith('== ') ? [line.slice(3)] : [])).toSorted(),
      failed: lines.flatMap((line) => (line.startsWith('  - ') ? [line.slice(4)] : [])),
    }
  }
  const withNode = `${bin}:${process.env['PATH']}`
  // Act
  const clean = docs(withNode)
  write(root, { 'references/unlisted.md': '# A guide nobody is handed\n' })
  const unlisted = docs(withNode)
  const besides = [['--strict'], ['--screen'], ['--only', 'rules']].map((more) => docs(withNode, ...more))
  // Assert
  expect([clean.status, clean.failed]).toEqual([0, []])
  expect(clean.ran).toEqual(DOCUMENT_STEPS)
  expect(existsSync(path.join(bin, 'called'))).toBe(false)
  expect([unlisted.status, unlisted.failed]).toEqual([
    1,
    ['rules: every guide of a walkthrough is in scripts/rules, and SKILL.md sends the agent to no file'],
  ])
  for (const { status, stdout, stderr } of besides) {
    expect([status, stdout]).toEqual([2, ''])
    expect(stderr).toContain('leave --screen and --strict out')
  }
  // A Mac or a runner may have a node of its own in these folders
  if (!existsSync('/usr/bin/node') && !existsSync('/bin/node')) {
    expect(docs('/usr/bin:/bin:/usr/sbin:/sbin').status).toBe(127)
  }
})

/** A machine that has nothing: the steps that need no program are left. */
const BARE = { macos: false, atScreen: false, installed: false, cores: 8, has: () => false }

/** Runs steps over a tree; gives the exit status and the lines. */
async function run(root: string, steps: readonly Step[]): Promise<{ status: number; lines: string[] }> {
  const lines: string[] = []
  const status = await runSteps(steps, { root, say: (line) => lines.push(...line.split('\n')) })
  return { status, lines }
}

/** A tree with a stand-in for each GUI check, which ends with the status and notes its call. */
function checks(navigation: number, acting: number, preview: number): string {
  const root = tree()
  program(root, 'scripts/hud-acting-check', [
    '#!/bin/bash',
    'echo "$*" >> calls',
    `case "$*" in *"--phase navigation"*) exit ${navigation} ;; esac`,
    `exit ${acting}`,
  ])
  program(root, 'scripts/hud-preview-check', ['#!/bin/bash', 'echo preview >> calls', `exit ${preview}`])
  return root
}

/** The steps of --screen alone. */
function screen(root: string): ReturnType<typeof run> {
  const steps = stepsOf(root, BARE, { strict: false, screen: true })
  return run(
    root,
    steps.filter(({ name }) => /^HUD Navigation$|^HUD: the .* check$/.test(name)),
  )
}

function shell(name: string, script: string): Step {
  return {
    kind: 'program',
    name,
    command: '/bin/bash',
    args: ['-c', script],
  }
}

/** Two programs with the same names wait for each other's file: one after another, the first would never see it. */
const meet = (own: string, other: string): string =>
  `touch ${own}; for _ in $(seq 200); do [ -e ${other} ] && break; sleep 0.05; done; [ -e ${other} ]`

// Value: protects=scripts/check --screen: a GUI check that could not look (exit 3) is neither a failure nor a pass, the
//   Navigation phase of the acting check too (issue 173); one that failed fails the run
//   fails_when=exit 3 is taken for a pass or for a failure
//   seam=the steps of --screen alone, with stand-ins for the two checks; no_claim=the real screen checks
test("scripts/check --screen exits 3 with '- not checked:' when a screen check returns 3 (the Navigation phase alone too), and exits 1 on failure", async () => {
  // Arrange
  const actingAlone = checks(3, 3, 0)
  const rest = '. Every other check passed, and this is not a pass'
  // Act
  const one = await screen(actingAlone)
  const both = await screen(checks(3, 3, 3))
  const failed = await screen(checks(3, 3, 1))
  const navigation = await screen(checks(1, 0, 0))
  const navigationAlone = await screen(checks(3, 0, 0))
  const passed = await screen(checks(0, 0, 0))
  // Assert: one after another, the Navigation phase without the screen
  expect(readFileSync(path.join(actingAlone, 'calls'), 'utf8')).toBe(
    '--phase navigation --no-screen\n\npreview\n',
  )
  expect([one.status, one.lines.at(-1)]).toEqual([
    3,
    `- not checked: scripts/hud-acting-check (its last line says why)${rest}`,
  ])
  expect([both.status, both.lines.at(-1)]).toEqual([
    3,
    `- not checked: scripts/hud-acting-check (its last line says why) and scripts/hud-preview-check (its last line says why)${rest}`,
  ])
  expect([failed.status, failed.lines.slice(-2)]).toEqual([1, ['✗ failed:', '  - HUD: the preview check']])
  expect([navigation.status, navigation.lines.slice(-2)]).toEqual([1, ['✗ failed:', '  - HUD Navigation']])
  expect([navigationAlone.status, navigationAlone.lines.at(-1)]).toEqual([
    3,
    `- not checked: scripts/hud-acting-check (its last line says why)${rest}`,
  ])
  expect([passed.status, passed.lines.at(-1)]).toEqual([0, '✓ all checks passed'])
})

// Value: protects=pull request 312's review: whoever sits at the screen reads what a GUI check of --screen says while it runs:
//   that a HUD will show, and that the check waits up to 600 s for another one
//   fails_when=the lines come once the check has ended: the HUD shows unannounced, and a wait looks like a hang
//   why_new=the shell script handed the check its own standard output
//   seam=a stand-in that goes on only once its first line was printed; no_claim=the lines of the real checks
test("scripts/check --screen prints a GUI check's lines while the check runs, once each, under its name", async () => {
  // Arrange
  const root = checks(0, 0, 0)
  program(root, 'scripts/hud-acting-check', [
    '#!/bin/bash',
    'case "$*" in *navigation*) exit 0 ;; esac',
    'echo "waiting up to 600 s for another GUI check"',
    'for _ in $(seq 200); do [ -e seen ] && break; sleep 0.05; done',
    '[ -e seen ] || exit 1',
    'printf "  ✓ W1 a case\\nno line break at the end"',
  ])
  const steps = stepsOf(root, BARE, { strict: false, screen: true }).filter(
    ({ name }) => name === 'HUD: the acting check',
  )
  const lines: string[] = []
  const say = (line: string): void => {
    lines.push(line)
    if (line.startsWith('waiting up to')) write(root, { seen: '' })
  }
  // Act
  const status = await runSteps(steps, { root, say })
  // Assert
  expect(lines).toEqual([
    '== HUD: the acting check',
    'waiting up to 600 s for another GUI check',
    '  ✓ W1 a case',
    'no line break at the end',
    '✓ all checks passed',
  ])
  expect(status).toBe(0)
})

// Value: protects=issue 234: the steps run side by side and each one's lines come together; the last lines name every step
//   that failed with the failed cases of its output, and the run ends with 1; a scripts/handout-check that ends with 3 (a
//   locked screen) or 7 (a walkthrough took the Mac) makes it end with 3 and no failure
//   fails_when=a failed step is lost because it ran beside others, the end names the step without its cases, or the 3 of
//   scripts/handout-check counts as a failure or a pass
//   seam=steps of the test's own, and the real step of scripts/handout-check with a stand-in for the script
test('scripts/check runs its steps at the same time, names each failed step with its failed cases in its last lines, and exits 3 when scripts/handout-check could not look', async () => {
  // Arrange
  const root = tree()
  program(root, 'scripts/handout-check', ['#!/bin/bash', 'echo looked', 'exit "$(cat status)"'])
  const steps = [
    shell('a good step', `${meet('good', 'bad')} && sleep 0.5 && echo '  ✓ a good case'`),
    shell(
      'a bad step',
      `${meet('bad', 'good')} && echo '  ✓ another good case'; echo '  ✗ a bad case' >&2; echo '@dw/dw:test:  FAIL  src/a.spec.ts > a title'; echo 'bad_step: 1 case(s) failed'; exit 1`,
    ),
  ]
  const handout = (status: number) => {
    writeFileSync(path.join(root, 'status'), `${status}`)
    const machine = { ...BARE, macos: true, atScreen: true, installed: true }
    const all = stepsOf(root, machine, { strict: false, screen: false })
    return run(
      root,
      all.filter(({ name }) => name.startsWith('dw handout:')),
    )
  }
  // Act
  const bad = await run(root, steps)
  const locked = await handout(3)
  const interrupted = await handout(7)
  const good = await handout(0)
  const failed = await handout(1)
  // Assert
  expect(bad).toEqual({
    status: 1,
    lines: [
      '== a bad step',
      '  ✓ another good case',
      '  ✗ a bad case',
      '@dw/dw:test:  FAIL  src/a.spec.ts > a title',
      'bad_step: 1 case(s) failed',
      '== a good step',
      '  ✓ a good case',
      '✗ failed:',
      '  - a bad step',
      '      ✗ a bad case',
      '      FAIL  src/a.spec.ts > a title',
    ],
  })
  const notChecked =
    '- not checked: scripts/handout-check (its last line says why). Every other check passed, and this is not a pass'
  expect([locked.status, locked.lines.slice(1)]).toEqual([3, ['looked', notChecked]])
  expect([interrupted.status, interrupted.lines.slice(1)]).toEqual([3, ['looked', notChecked]])
  expect([good.status, good.lines.at(-1)]).toEqual([0, '✓ all checks passed'])
  expect(failed.status).toBe(1)
})

// Value: protects=pull request 312's review: a check that finds nothing to read is no pass: its file was renamed, or its
//   folder moved, and the rule is held by nobody from then on
//   fails_when=a check of the documents or of the sources passes over a tree without the files it is about
//   why_new=references/incidents.md could be gone, or explainer/ empty, and scripts/check passed
//   seam=every step that reads the tree itself, over a repository with one file; the ones that pass there are named, each
//   for its reason; no_claim=a file that is there and holds something else
test('no check of scripts/check passes a repository that holds nothing of what the check reads', async () => {
  // Arrange
  const root = repository({ 'README.md': '# Nothing\n' })
  const all = stepsOf(root, { ...BARE, installed: true }, { strict: false, screen: false })
  const steps = all.filter(({ kind }) => kind === 'static')
  // Act
  const { status, lines } = await run(root, steps)
  // Assert
  const failed = lines.flatMap((line) => (line.startsWith('  - ') ? [line.slice(4)] : []))
  expect(status).toBe(1)
  expect(steps.map(({ name }) => name).filter((name) => !failed.includes(name))).toEqual([
    // No build that differs
    'committed builds match their sources (packages/*/dist)',
    // The shell files go one by one (issue 309)
    'bash syntax (/bin/bash 3.2)',
    'bash 3.2: brace a variable followed by a multibyte character',
    // They read whatever git tracks
    "this public repository: no name of the owner's other projects",
    'docs/development: every pointer names a file and a heading that are there',
  ])
})

// Value: protects=a check that this machine cannot run is left out with its reason, and with --strict tests that never ran
//   are no pass (issue 5); a step waits for the steps it names, so the builds are compared after the build
//   fails_when=a missing program passes unseen, or scripts/handout-check starts while the build writes the files it reads
//   why_new=nothing ran scripts/check on a machine without its programs
test('scripts/check says why it leaves a step out, exits 3 with --strict and names each check that did not run, and starts a step after the ones it needs', async () => {
  // Arrange
  const root = tree({ 'scripts/dw': '#!/bin/bash\n' })
  const whole = { macos: true, atScreen: true, installed: true, cores: 16, has: () => true }
  // Act
  const steps = stepsOf(root, BARE, { strict: true, screen: false })
  const { status, lines } = await run(
    root,
    steps.filter(({ kind }) => kind === 'leftOut'),
  )
  const everything = stepsOf(root, whole, { strict: false, screen: true })
  // Assert
  expect(lines).toEqual([
    "== workspace: lint, formatting, types, tests, build: skipped (run 'pnpm install' in this folder first)",
    '== Swift: the checks that compile: skipped (they need macOS and swiftc: xcode-select --install)',
    '== shellcheck: skipped (brew install shellcheck)',
    '== plugin validate and hooks tests: skipped (the claude CLI is not installed)',
    '== sounds: synth.py parses: skipped (python3 is not installed)',
    '== dw handout: renderer cases and the HUD golden: skipped (it needs a logged-in macOS session and the npm packages: pnpm install)',
    '== HUD acting check and HUD preview check: skipped (scripts/check --screen runs both; a second status bar, the screen border, the Explainer and code previews show for about three minutes)',
    "- not checked: the tests of packages/ (run 'pnpm install' in this folder first) and the Swift files (swiftc: xcode-select --install) and the shell files (brew install shellcheck) and the plugin and the hooks (the claude CLI) and synth.py (python3) and scripts/handout-check (needs a logged-in macOS session and the npm packages: pnpm install). Every other check passed, and this is not a pass",
  ])
  expect(status).toBe(3)
  const after = Object.fromEntries(
    everything.map((step) => [step.name, step.kind === 'leftOut' ? [] : (step.after ?? [])]),
  )
  const workspace = 'workspace: lint, formatting, types, tests, build'
  const handout = 'dw handout: renderer cases and the HUD golden'
  expect(after['committed builds match their sources (packages/*/dist)']).toEqual([workspace])
  expect(after[handout]).toEqual([workspace])
  expect(after['plugin: a merge into main reaches the installed plugin']).toEqual([workspace])
  expect(after['hooks tests: claude plugin test']).toEqual([workspace])
  expect(after['HUD Navigation']).toEqual(expect.arrayContaining([workspace, handout]))
})

// Value: protects=pull request 312's review: a test that needs the screen and cannot look fails where nothing may be left
//   out, in CI and under scripts/check --strict; anywhere else it is skipped with the reason
//   fails_when=CI's Mac loses its screen session and seven tests of the GUI checks are skipped under a green CI; or
//   scripts/check --strict passes with them left out, or with a test of dw that turbo had skipped an earlier time
//   seam=the context of a test, and the step of --strict; no_claim=that turbo hands the variables on (turbo.json's lists are
//   read below)
test('a test that cannot look at the screen fails in CI and under scripts/check --strict, and is skipped elsewhere', () => {
  // Arrange
  const skipped: unknown[] = []
  const context = { skip: (why?: unknown) => skipped.push(why) } as unknown as TestContext
  const whole = { macos: true, atScreen: true, installed: true, cores: 16, has: () => true }
  const workspace = (strict: boolean) =>
    stepsOf(ROOT, whole, { strict, screen: false }).find(({ name }) => name.startsWith('workspace:'))
  const { tasks } = JSON.parse(readFileSync(path.join(ROOT, 'turbo.json'), 'utf8')) as {
    tasks: Record<string, { env?: string[]; passThroughEnv?: string[] }>
  }
  onTestFinished(() => void vi.unstubAllEnvs())
  // Act and assert
  for (const variable of ['CI', 'DW_CHECK_STRICT']) {
    vi.stubEnv('CI', undefined)
    vi.stubEnv('DW_CHECK_STRICT', undefined)
    vi.stubEnv(variable, '1')
    expect(() => cannotLook(context, 'no screen session'), variable).toThrow(
      /^not checked.*: no screen session$/,
    )
  }
  expect(skipped).toEqual([])
  vi.unstubAllEnvs()
  vi.stubEnv('CI', undefined)
  vi.stubEnv('DW_CHECK_STRICT', undefined)
  cannotLook(context, 'no screen session')
  expect(skipped).toEqual(['no screen session'])
  expect(workspace(true)).toMatchObject({ env: { DW_CHECK_STRICT: '1' } })
  expect(workspace(false)).not.toHaveProperty('env')
  expect(tasks['@dw/checks#test']?.passThroughEnv).toEqual(expect.arrayContaining(['CI', 'DW_CHECK_STRICT']))
  // Its results are kept: a run where nothing may be left out does not take the one of a run where a test was skipped
  expect(tasks['@dw/dw#test']?.env).toEqual(['CI', 'DW_CHECK_STRICT'])
})

// Value: protects=issue 234: a run of scripts/check that is ended (TERM, as a time limit ends it, or Ctrl-C) names the
//   programs that ran with their last lines, ends them and all they started, and leaves no folder; one that waits for a
//   minute names what runs
//   fails_when=nobody learns which program hung, for its lines went with the logs; or a program runs on by itself, loads
//   the Mac and holds locks: one with a process group of its own that ignores TERM too, as dw's limited commands may
//   seam=runSteps in a process of its own; no_claim=a run ended with KILL, which can clean up nothing
test.each([
  ['SIGTERM', 143, "process.on('SIGTERM', () => {})"],
  ['SIGINT', 130, ''],
] as const)(
  'a run of scripts/check that is ended with %s names the program that ran and leaves none of its programs running',
  async (signal, status, ignores) => {
    // Arrange
    const root = tree({
      'child.mjs': [
        "import { renameSync, writeFileSync } from 'node:fs'",
        ignores,
        "writeFileSync('part', String(process.pid))",
        "renameSync('part', 'child')",
        'setTimeout(() => {}, 60_000)',
      ],
      'run.ts': [
        `import { runSteps } from '${ROOT}/packages/checks/src/check/run.ts'`,
        "const step = { kind: 'program' as const, name: 'a step that waits', command: './waits.mjs', args: [] }",
        'await runSteps([step], { root: import.meta.dirname })',
      ],
      'tmp/.kept': '',
    })
    program(root, 'waits.mjs', [
      '#!/usr/bin/env node',
      "import { spawn } from 'node:child_process'",
      "console.log('before it waits')",
      "spawn(process.execPath, ['child.mjs'], { detached: true, stdio: 'ignore' })",
      'setTimeout(() => {}, 60_000)',
    ])
    const check = spawn(process.execPath, [path.join(root, 'run.ts')], {
      env: { ...process.env, TMPDIR: path.join(root, 'tmp') },
      stdio: ['ignore', 'pipe', 'inherit'],
    })
    let output = ''
    check.stdout.on('data', (chunk: Buffer) => (output += chunk))
    await expect.poll(() => existsSync(path.join(root, 'child')), { timeout: 10_000 }).toBe(true)
    const child = Number(readFileSync(path.join(root, 'child'), 'utf8'))
    // Act
    check.kill(signal)
    const code = await new Promise((resolve) => check.on('close', resolve))
    // Assert
    expect(code).toBe(status)
    expect(output).toBe('== a step that waits: ended before it was done. Its last lines:\nbefore it waits\n')
    expect(() => process.kill(child, 0)).toThrow('ESRCH')
    expect(readdirSync(path.join(root, 'tmp'))).toEqual(['.kept'])
  },
)
