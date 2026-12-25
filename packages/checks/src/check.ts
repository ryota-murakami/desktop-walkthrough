import { thisMachine } from './check/machine.ts'
import { runSteps } from './check/run.ts'
import { documentSteps, stepsOf } from './check/steps.ts'
import { start, UsageError } from './lib/command.ts'
import { ROOT } from './lib/root.ts'

const USAGE = `check — the checks of the desktop-walkthrough plugin; run before saving or committing it.

Why it exists: mechanical slips came back during real runs (bash 3.2 "unbound variable" after a
variable followed by a multibyte character, twice; the hooks module type-checked a different way
each time).

It reads the tree itself (packages/checks/src/static) and hands what takes long to programs that run side by side:
turbo for the workspace, the Swift compiler, shellcheck, claude, scripts/handout-check. Each one's lines are printed
together when it ends (issue 234), a GUI check's as they come. The last lines name every step that failed, with its failed
cases.

Usage: scripts/check              exit 0 when every check passed; a missing optional tool is reported and skipped
       scripts/check --screen     also run scripts/hud-acting-check and scripts/hud-preview-check: the real HUD
                                  on a scratch state folder, made to act and to show code previews (a second
                                  status bar, the screen border, the Explainer and code previews show for
                                  about three minutes). Exit 3 when everything else passed and one of the two could
                                  not look ("not checked": no screen session, no captures allowed, not the user at
                                  the screen, no page libraries, or another GUI check on this desktop for 600 s):
                                  that is not a pass
       scripts/check --strict     nothing may be left out: a test that cannot look here (no screen session, for one)
                                  fails, as in CI, and without the npm packages or a screen session for their tests
                                  it is exit 3 when everything else passed ("not checked")
       scripts/check --docs       only the checks of the documents: the rule files, the tables that name their checks,
                                  the manual's questions. About a second, on Linux too: it needs Node alone, and no Swift
                                  compiler, screen, claude or node_modules. CI runs it for every change with a document
                                  in it (.github/workflows/docs.yml). Not with --screen or --strict
       scripts/check --only "<words>"
                                  only the steps whose name holds the words ("bash syntax", "usableFrame"), without the
                                  steps they would wait for. Exit 2, with the names, when none does. Not with --docs
       scripts/check -h | --help  this text
Exit: 0 every check passed; 1 one failed; 2 a wrong argument; 3 nothing failed, and a check could not look
`

await start({ name: 'check', usage: USAGE, run })

async function run(args: string[]): Promise<number> {
  const asked = { screen: false, strict: false, docs: false, only: undefined as string | undefined }
  // Every argument is read before anything runs: a mistyped one after --screen or --strict stops the run too
  for (let at = 0; at < args.length; at++) {
    const argument = args[at]
    if (argument === '--screen') asked.screen = true
    else if (argument === '--strict') asked.strict = true
    else if (argument === '--docs') asked.docs = true
    else if (argument === '--only') {
      asked.only = args[++at]
      if (!asked.only || asked.only.startsWith('--'))
        throw new UsageError("--only takes a part of a step's name")
    } else {
      throw new UsageError(
        `unknown argument: ${argument} (it takes --screen, --strict, --docs, --only and -h)`,
      )
    }
  }
  if (asked.docs && (asked.screen || asked.strict || asked.only !== undefined)) {
    throw new UsageError(
      '--docs runs the checks of the documents alone: leave --screen and --strict out, and --only',
    )
  }
  if (asked.docs) return runSteps(documentSteps(), { root: ROOT })
  const steps = stepsOf(ROOT, thisMachine(ROOT), asked)
  if (asked.only === undefined) return runSteps(steps, { root: ROOT })
  const chosen = steps.filter(({ name }) => name.includes(asked.only!))
  if (chosen.length === 0) {
    const names = steps.map(({ name }) => `  ${name}`).join('\n')
    throw new UsageError(`no step's name holds "${asked.only}". The names:\n${names}`)
  }
  return runSteps(chosen, { root: ROOT, passed: `passed: ${chosen.length} of ${steps.length} steps` })
}
