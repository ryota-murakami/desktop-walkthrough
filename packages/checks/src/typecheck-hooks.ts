import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { start } from './lib/command.ts'
import { ROOT } from './lib/root.ts'

const USAGE = `typecheck-hooks — type-check the bridge (hooks/) against this Claude Code build's declarations.

Why it exists: the declarations are not in the repository (they are Claude Code's own file): the
engine lays them beside a plugin it loads, or writes them to a temp folder when the plugin-authoring
skill loads. Called by scripts/check and by the bridge's \`typecheck\` task; skipped where neither exists.

Usage: scripts/typecheck-hooks              exit 0 when the types hold or no declarations are there, else the status of tsc
       scripts/typecheck-hooks -h | --help  this text
`

await start({ name: 'typecheck-hooks', usage: USAGE, run })

function run(): number {
  const types = declarations()
  if (types === undefined) {
    console.log(
      'skipped: no Claude Code type declarations found (load the plugin-authoring skill once, then rerun)',
    )
    return 0
  }
  const folder = mkdtempSync(path.join(tmpdir(), 'typecheck-hooks-'))
  try {
    const project = path.join(folder, 'tsconfig.json')
    writeFileSync(
      project,
      JSON.stringify({
        compilerOptions: {
          target: 'es2023',
          lib: ['es2023'],
          types: [],
          module: 'esnext',
          moduleResolution: 'bundler',
          strict: true,
          noUncheckedIndexedAccess: true,
          noEmit: true,
          skipLibCheck: true,
        },
        include: [types, `${ROOT}/hooks/*.ts`, `${ROOT}/packages/protocol/src/index.ts`],
      }),
    )
    const own = path.join(ROOT, 'node_modules/.bin/tsc')
    const tsc = existsSync(own) ? [own] : ['npx', '--yes', '-p', 'typescript@5', 'tsc']
    return spawnSync(tsc[0]!, [...tsc.slice(1), '-p', project], { cwd: ROOT, stdio: 'inherit' }).status ?? 1
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
}

/** The declarations beside this plugin, else the newest file a plugin-authoring skill of this user wrote. */
function declarations(): string | undefined {
  const beside = path.join(ROOT, '.claude-plugin/types')
  if (existsSync(beside)) return beside
  const skills = `/private/tmp/claude-${process.getuid?.()}/bundled-skills`
  return below(below([skills]))
    .map((folder) => path.join(folder, 'plugin-authoring/types/claude-code.d.ts'))
    .filter((file) => existsSync(file))
    .toSorted((one, other) => statSync(other).mtimeMs - statSync(one).mtimeMs)[0]
}

/** The entries of the folders; none for one that is not there or is no folder. */
function below(folders: readonly string[]): string[] {
  return folders.flatMap((folder) =>
    statSync(folder, { throwIfNoEntry: false })?.isDirectory()
      ? readdirSync(folder).map((name) => path.join(folder, name))
      : [],
  )
}
