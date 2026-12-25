import { existsSync } from 'node:fs'
import path from 'node:path'

import { filesIn } from '../lib/files.ts'
import { committedBuilds } from '../static/builds.ts'
import { handoutContract } from '../static/handoutContract.ts'
import { pitfallsHeldBy } from '../static/heldBy.ts'
import { checkHudCases } from '../static/hudCases.ts'
import { masksOnlyForAHandout } from '../static/masks.ts'
import { navigationSources } from '../static/navigation.ts'
import { pageScripts } from '../static/pages.ts'
import { developmentPointers } from '../static/pointers.ts'
import { privateNames } from '../static/privateNames.ts'
import {
  factsOutliveAnUpdate,
  messagesNameDwGo,
  oneStartCommand,
  rulesReachTheAgent,
  skillManual,
} from '../static/rules.ts'
import { bashSyntax, multibyteAfterVariable, shellFiles } from '../static/shell.ts'
import { fixedTools, macos26DarkModeOnly, oneDisplay } from '../static/thisMac.ts'
import { usableFrameOnly } from '../static/usableFrame.ts'
import type { Machine } from './machine.ts'
import type { LeftOutStep, ProgramStep, StaticStep, Step } from './step.ts'

/** The checks of the documents: all that --docs runs. */
const DOCUMENTS: readonly Step[] = [
  document('only this Mac: dw go is the one start command the rule files name', oneStartCommand),
  document("this public repository: no name of the owner's other projects", privateNames),
  document('HUD test cases: no id twice in a suite, and a title for each', checkHudCases),
  document('docs/development: every pointer names a file and a heading that are there', developmentPointers),
  document(
    'rules: every guide of a walkthrough is in scripts/rules, and SKILL.md sends the agent to no file',
    rulesReachTheAgent,
  ),
  document('rules: what a walkthrough learns goes into a file the next version keeps', factsOutliveAnUpdate),
  document('references/pitfalls.md: every row names the check that holds it', (root) =>
    pitfallsHeldBy(root, 'references/pitfalls.md'),
  ),
  // The rows the plugin holds by itself (issue 101): no rule of a walkthrough, and held by their checks all the same
  document('references/incidents.md: every row names the check that holds it', (root) =>
    pitfallsHeldBy(root, 'references/incidents.md'),
  ),
  // A question for a headless agent is asked by hand only: its patterns are held here, with no model, against a written
  // good answer and the mistake of the incident it is for (fixtures/skill-evals/answers.json)
  {
    ...program(
      'skill-evals: each question a past incident is held by passes its good answer and fails the mistake',
      process.execPath,
      ['scripts/skill-eval.mjs', 'answers', '--require-for', 'references/pitfalls.md'],
    ),
    docs: true,
  },
  document('Handout: codes, references/handout.md table and marker agree', handoutContract),
  document('SKILL.md: symlinked, no button for questions', skillManual),
]

/** The checks of the sources that read the tree alone. */
const SOURCES: readonly StaticStep[] = [
  sources('Navigation covers Status bar lines and web states', navigationSources),
  sources('bash syntax (/bin/bash 3.2)', bashSyntax),
  sources('bash 3.2: brace a variable followed by a multibyte character', multibyteAfterVariable),
  sources('only this Mac: use the fixed paths in scripts/tools', fixedTools),
  sources('only this Mac: one display', oneDisplay),
  sources('only this Mac: macOS 26 and Dark Mode only', macos26DarkModeOnly),
  sources('dw: no message tells the agent to run dw start or dw resume', messagesNameDwGo),
  sources(
    "HUD: surfaces keep to HUD.usableFrame, which is the one reader of a screen's visible frame",
    usableFrameOnly,
  ),
  sources(
    "masks: only the Handout's builder and a Pause's Handout form import the masker",
    masksOnlyForAHandout,
  ),
  sources('page templates: inline scripts parse', pageScripts),
]

/** The HUD and the Handout renderer are built for macOS 26: an API newer than that stops the type check. */
const FOR_MACOS_26 = ['-target', 'arm64-apple-macos26.0']

/** What the caller of scripts/check asked for. */
export interface Asked {
  strict: boolean
  screen: boolean
}

/** The steps of scripts/check on this machine, in the order they begin. A step waits for the ones it names. */
export function stepsOf(root: string, machine: Machine, { strict, screen }: Asked): Step[] {
  const workspace = workspaceSteps(root, machine, strict)
  const names = workspace.map(({ name }) => name)
  const beside = [
    ...workspace,
    // The build of the workspace writes packages/<name>/dist anew
    ...(machine.installed
      ? [
          {
            ...sources('committed builds match their sources (packages/*/dist)', committedBuilds),
            after: names,
          },
        ]
      : []),
    ...swiftSteps(root, machine),
    ...shellcheckSteps(root, machine),
    ...pluginSteps(machine, names),
    machine.has('python3')
      ? program('sounds: synth.py parses', 'python3', [
          '-I',
          '-c',
          'import ast, sys; ast.parse(open(sys.argv[1]).read())',
          'sounds/synth.py',
        ])
      : leftOut('sounds: synth.py parses', 'python3 is not installed'),
    ...SOURCES,
    ...DOCUMENTS,
  ]
  const before = [
    ...beside,
    ...dwChecks(root, machine, strict, { workspace: names, all: beside.map(({ name }) => name) }),
  ]
  return [
    ...before,
    ...screenSteps(
      screen,
      before.map(({ name }) => name),
    ),
  ]
}

/** The steps of `--docs`. */
export function documentSteps(): Step[] {
  return [...DOCUMENTS]
}

/**
 * Lint, formatting, and the types, the tests and the build of each package, the HUD's Swift among them. The bridge is left
 * out: its tests and types run below, without npm packages too.
 */
function workspaceSteps(root: string, machine: Machine, strict: boolean): Step[] {
  const name = 'workspace: lint, formatting, types, tests, build'
  if (machine.installed && machine.has('pnpm')) {
    const tasks = 'exec turbo run lint format:check typecheck test build'.split(' ')
    const turbo = program(name, 'pnpm', [
      ...tasks,
      '--filter=!@dw/bridge',
      '--continue=dependencies-successful',
    ])
    // A test of packages/checks that cannot look at the screen then fails instead of being skipped (testing/scripts.ts)
    return [strict ? { ...turbo, env: { DW_CHECK_STRICT: '1' } } : turbo]
  }
  const without = leftOut(name, "run 'pnpm install' in this folder first")
  if (!machine.has('swiftc')) return [without]
  // The HUD's two need no npm package
  return [
    without,
    typecheck('HUD: swiftc -typecheck for macOS 26', [
      '-wmo',
      ...FOR_MACOS_26,
      ...filesIn(root, 'hud', '.swift'),
    ]),
    program('HUD: unit and render tests of the acting UI and the code preview', 'scripts/hud-unit'),
  ]
}

function swiftSteps(root: string, machine: Machine): Step[] {
  if (!machine.macos || !machine.has('swiftc')) {
    return [leftOut('Swift: the checks that compile', 'they need macOS and swiftc: xcode-select --install')]
  }
  const programs = ['acting', 'preview', 'preview-pointer', 'mirror-pointer', 'typing-bench']
  return [
    typecheck('Handout renderer: swiftc -typecheck for macOS 26', [
      ...FOR_MACOS_26,
      ...filesIn(root, 'handout', '.swift'),
    ]),
    // The bench's hand (it clicks 次へ on the real HUD): it must build, though the bench itself runs only in the VM
    typecheck('dw-bench press helper: swiftc -typecheck', ['fixtures/bench/press.swift']),
    // A change under hud/ cannot break one unseen, though the checks themselves run only with --screen, in CI (the
    // Mirror's pointer check, the typing bench) or by hand (the preview pointer check)
    program('HUD: the programs of the GUI checks build', 'scripts/hud-library', ['--keep', ...programs]),
  ]
}

/** ShellCheck on the shell files of scripts/. scripts/dw-check alone takes more than a minute, so it goes by itself. */
function shellcheckSteps(root: string, machine: Machine): Step[] {
  const files = shellFiles(root)
  if (files.length === 0) return []
  if (!machine.has('shellcheck')) return [leftOut('shellcheck', 'brew install shellcheck')]
  const long = files.filter((file) => file === 'scripts/dw-check')
  const others = files.filter((file) => file !== 'scripts/dw-check')
  return [
    // With the file it sources: shellcheck then knows what that one does with its variables
    ...long.map((file) =>
      program(`shellcheck ${file}`, 'shellcheck', [
        '-S',
        'warning',
        ...others.filter((other) => other === 'scripts/sections'),
        file,
      ]),
    ),
    ...(others.length > 0
      ? [program('shellcheck: the other shell files', 'shellcheck', ['-S', 'warning', ...others])]
      : []),
  ]
}

/** @param workspace - The steps that write packages/<name>/dist anew. */
function pluginSteps(machine: Machine, workspace: readonly string[]): Step[] {
  return [
    ...(machine.has('claude')
      ? [
          // Manifest and hooks module as the engine reads them; only problems are printed
          {
            ...program('plugin: claude plugin validate', 'claude', ['plugin', 'validate', '.']),
            print: /✘|[Ee]rror/,
          },
          program('hooks tests: claude plugin test', 'claude', ['plugin', 'test', '.']),
        ]
      : [leftOut('plugin validate and hooks tests', 'the claude CLI is not installed')]),
    // From a merge to what a session loads, in scratch folders (issue 223). It copies the plugin with its builds: a file
    // that is written meanwhile would be missing or cut
    {
      ...program('plugin: a merge into main reaches the installed plugin', 'scripts/plugin-check'),
      after: workspace,
    },
    program('hooks types: tsc', 'scripts/typecheck-hooks'),
  ]
}

/** What scripts/handout-check and scripts/dw-check hold. The second step goes with its file. */
function dwChecks(
  root: string,
  machine: Machine,
  strict: boolean,
  names: { workspace: string[]; all: string[] },
): Step[] {
  const handout = 'dw handout: renderer cases and the HUD golden'
  const plumbing = 'dw: narration, dw front, records, resume, markers and the checks before the renderer'
  const steps: Step[] = []
  steps.push(
    machine.atScreen && machine.installed
      ? {
          ...program(handout, 'scripts/handout-check'),
          after: names.workspace,
          // How many of its sections run at the same time: with more, the run ends no sooner
          env: { DW_CHECK_JOBS: String(Math.max(1, Math.min(4, Math.floor(machine.cores / 4)))) },
          // 3: the screen is locked; 7: a walkthrough began and ended the run (scripts/in-aqua)
          couldNotLook: { statuses: [3, 7], program: 'scripts/handout-check' },
        }
      : leftOut(handout, 'it needs a logged-in macOS session and the npm packages: pnpm install'),
  )
  if (existsSync(path.join(root, 'scripts/dw-check'))) {
    steps.push(
      machine.macos && machine.has('jq')
        ? {
            ...program(plumbing, 'scripts/dw-check', strict ? ['--strict'] : []),
            // Its cases wait for locks and limits in real time: it starts once the others have ended, all but the Handout's
            after: names.all,
            // 3: a case could not be set up; 7: a walkthrough began and ended the run (scripts/in-aqua)
            couldNotLook: { statuses: [3, 7], program: 'scripts/dw-check' },
          }
        : {
            ...leftOut(plumbing, 'it needs macOS and jq'),
            ...(strict ? { notChecked: 'scripts/dw-check (needs macOS and jq)' } : {}),
          },
    )
  }
  return steps
}

/**
 * The real HUD, made to act: only when asked, because it shows on the screen of whoever runs this. One after another: a
 * desktop takes one GUI check at a time (gui/lock.ts).
 */
function screenSteps(screen: boolean, before: readonly string[]): Step[] {
  if (!screen) {
    return [
      leftOut(
        'HUD acting check and HUD preview check',
        'scripts/check --screen runs both; a second status bar, the screen border, the Explainer and code previews show for about three minutes',
      ),
    ]
  }
  const acting = { statuses: [3], program: 'scripts/hud-acting-check' }
  const preview = { statuses: [3], program: 'scripts/hud-preview-check' }
  const checks: ProgramStep[] = [
    {
      ...program('HUD Navigation', 'scripts/hud-acting-check', ['--phase', 'navigation', '--no-screen']),
      couldNotLook: acting,
    },
    { ...program('HUD: the acting check', 'scripts/hud-acting-check'), couldNotLook: acting },
    { ...program('HUD: the preview check', 'scripts/hud-preview-check'), couldNotLook: preview },
  ]
  const names = checks.map(({ name }) => name)
  // Each one's lines come as it prints them: the notice before a HUD shows, and that it waits for another GUI check
  return checks.map((step, at) => ({ ...step, live: true, after: [...before, ...names.slice(0, at)] }))
}

function document(name: string, find: StaticStep['find']): StaticStep {
  return { kind: 'static', name, docs: true, find }
}

function sources(name: string, find: StaticStep['find']): StaticStep {
  return { kind: 'static', name, find }
}

function typecheck(name: string, args: readonly string[]): ProgramStep {
  return program(name, 'swiftc', ['-typecheck', ...args])
}

function program(name: string, command: string, args: readonly string[] = []): ProgramStep {
  return { kind: 'program', name, command, args }
}

function leftOut(name: string, why: string): LeftOutStep {
  return { kind: 'leftOut', name, why }
}
