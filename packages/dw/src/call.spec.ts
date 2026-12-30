import { spawnSync } from 'node:child_process'
import {
  chmodSync,
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import path from 'node:path'

import { expect, test } from 'vitest'

import { COMMANDS } from './commands.ts'
import { isAlive } from './os/process.ts'
import { timingLines } from './session/timing.ts'
import { eventually, makeScratch } from './testing/scratch.ts'
import { USAGE } from './usage.ts'

// Value: protects=dw works in every project: Node starts outside the folder dw is called in
//   fails_when=Vite+'s node reads that folder's package.json, downloads the npm it names, and dw say ends with 1 without a
//   network; seam=a package.json that names an npm nobody has, and a proxy that answers nothing
//   no_claim=a Mac without Vite+ (a plain Node passes anyway)
test('dw say works in a folder whose package.json asks for another Node and npm, also without a network, and reads a relative path from there', async () => {
  // Arrange
  const scratch = makeScratch()
  const project = path.join(scratch.folder, 'acme-shop')
  scratch.writeAt(
    path.join(project, 'package.json'),
    '{"name":"shop","packageManager":"npm@10.9.0","engines":{"node":"22.24.0"}}',
  )
  const env = {
    HTTPS_PROXY: 'http://127.0.0.1:9',
    HTTP_PROXY: 'http://127.0.0.1:9',
    VP_NODE_VERSION: undefined,
  }
  // Act
  const said = await scratch.start(['say', '注文の一覧を開きます'], { cwd: project, env }).done
  // Assert
  expect([said.status, said.output]).toEqual([0, ''])
  expect(scratch.read('status.txt')).toBe('注文の一覧を開きます\n')
})

// Value: protects=the HUD, an editor and a project's command that dw starts get the environment of whoever called dw
//   fails_when=they inherit the Node and npm that Vite+ puts first on PATH for dw's own Node, or its variables
//   seam=a stand-in HUD that notes what it was given
test('a program that dw starts gets the PATH, the folder and the Vite+ variables of the caller', async () => {
  // Arrange
  const scratch = makeScratch()
  scratch.own()
  scratch.program('python3', 'mkdir -p "$3" && echo "{}" > "$3/sounds.json"')
  scratch.placeHud(
    `{ echo "$PATH"; echo "$PWD"; echo "\${VP_NODE_VERSION-unset} \${VP_HOME-unset} \${VP_PATH_INJECTED_TOOLS-unset}"; /usr/bin/env | grep -c DW_CALLER; } > "$1/given"`,
  )
  const env = { VP_NODE_VERSION: '22.24.0', VP_HOME: undefined, VP_PATH_INJECTED_TOOLS: '' }
  // Act
  const { status } = await scratch.start(['say', '次の手順へ進みます'], { env }).done
  // Assert
  expect(status).toBe(0)
  expect(scratch.read('given')).toBe(`${scratch.env['PATH']}\n${scratch.folder}\n22.24.0 unset \n0\n`)
})

// Value: protects=a file that cannot be written ends no command that can go on, and never a line without a word
//   fails_when=dw ends with a stack trace, the sentence does not reach the bar, or a line is lost and nothing says so
test('dw say shows its line and names the file when the pid of the owner, the journal or the log cannot be written', async () => {
  // Arrange: a folder where the pid belongs, a journal and a log that nobody may write
  const scratch = makeScratch()
  scratch.own()
  scratch.hud()
  scratch.env['CLAUDE_PID'] = String(process.ppid)
  const record = scratch.record()
  scratch.write('narration.log', '')
  chmodSync(path.join(record, 'journal.md'), 0o444)
  chmodSync(scratch.at('narration.log'), 0o444)
  // Act
  const { status, output } = await scratch.dw('say', '注文の一覧を開きます')
  // Assert
  expect(status).toBe(0)
  expect(scratch.read('status.txt')).toBe('注文の一覧を開きます\n')
  expect(output).toContain('journal.md')
  expect(output).toContain('narration.log')
  expect(output).not.toContain('at ')
})

// Value: protects=whoever reads a rule through a file knows that it did not arrive
//   fails_when=an error of standard output passes for a reader that has gone, and dw rules ends with 0
//   seam=standard output that is open for reading alone, as a full disk cannot be made here
test('dw rules <name> ends with 3 when its text cannot be written', () => {
  // Arrange
  const scratch = makeScratch()
  const closedForWriting = openSync(scratch.write('output', ''), 'r')
  // Act
  const { status } = spawnSync(path.join(scratch.plugin, 'scripts/dw'), ['rules', 'skill'], {
    env: scratch.env as NodeJS.ProcessEnv,
    stdio: ['ignore', closedForWriting, 'ignore'],
  })
  closeSync(closedForWriting)
  // Assert
  expect(status).toBe(3)
})

test('dw keycast ends with 1 and names its file when the keys cannot be shown', async () => {
  // Arrange
  const scratch = makeScratch()
  chmodSync(scratch.write('keycast', ''), 0o444)
  // Act
  const { status, output } = await scratch.dw('keycast', 'cmd+v')
  // Assert
  expect(status).toBe(1)
  expect(output).toContain('keycast')
})

// Value: protects=the timing log and the clean-up of a call that a fault of the disk ends
//   fails_when=the error passes the clean-up: dw.in stands without its dw.out, and the agent reads a stack trace
test('a command that cannot make its folder ends with one line and leaves the timing log whole', async () => {
  // Arrange: a file has the name of the Explainer's folder
  const scratch = makeScratch()
  mkdirSync(scratch.at('timing'))
  writeFileSync(scratch.at('explain'), '')
  // Act
  const { status, output } = await scratch.dw('step', '注文')
  // Assert
  expect(status).toBe(1)
  expect(output).toContain(scratch.at('explain'))
  expect(output).not.toContain('    at ')
  expect(timingLines(scratch.at('timing')).map(({ event }) => event)).toEqual(['dw.in', 'dw.out'])
})

// Value: protects=one compiler at a time: a dw that a signal ends takes the compiler it started with it
//   fails_when=the compiler goes on without the build's lock, so the next dw starts a second one beside it, or its half-made
//   program stays in the folder
test('a dw that is ended while it builds the HUD ends its compiler and leaves no part of the program', async () => {
  // Arrange
  const scratch = makeScratch()
  scratch.own()
  scratch.program('python3', 'mkdir -p "$3" && echo "{}" > "$3/sounds.json"')
  scratch.program('swiftc', `echo half > "\${!#}"; echo $$ > '${scratch.at('compiler')}'; exec sleep 30`)
  const saying = scratch.start(['say', '次の手順へ進みます'])
  const compiler = (await eventually(() => scratch.read('compiler'))).trim()
  // Act
  process.kill(saying.pid, 'SIGTERM')
  const { status } = await saying.done
  // Assert
  expect(status).toBe(143)
  await eventually(() => !isAlive(compiler))
  const programs = readdirSync(scratch.at('bin')).filter((name) => /^[0-9a-f]{12}$/.test(name))
  expect(programs).toHaveLength(1)
  expect(readdirSync(scratch.at('bin', programs[0]!)).filter((name) => name.includes('.part.'))).toEqual([])
})

// Value: protects=dw starts whatever Node the shell of its caller asks for, and gives nothing of that away
//   fails_when=a VP_NODE_VERSION of the caller, or one set to nothing, picks the Node that dw runs in, dw needs a PATH, or a
//   variable that the caller exports gets a value of the launcher's
//   seam=a stand-in node that notes its folder, its arguments and the variables of Vite+; no_claim=what Vite+ does with them
test.each([
  ['set', '22.24.0'],
  ['set to nothing', ''],
  ['not set', undefined],
])(
  'scripts/dw starts Node in / without a VP_NODE_VERSION when the caller has it %s, and needs no PATH',
  async (_, version) => {
    // Arrange
    const scratch = makeScratch()
    const node = scratch.writeAt(
      path.join(scratch.folder, 'node'),
      `#!/bin/bash\necho "$PWD|\${VP_NODE_VERSION-unset}|\${DW_CALLER_NODE_VERSION}|$DW_CALLER_FOLDER|$plugin"\nprintf '%s\\n' "$@"\n`,
    )
    chmodSync(node, 0o755)
    const env = {
      PATH: '',
      VP_NODE_VERSION: version,
      plugin: "the caller's",
      DW_TOOLS: scratch.writeAt(path.join(scratch.folder, 'tools'), `NODE_BIN=${node}\n`),
    }
    // Act
    const { status, output } = await scratch.start(['say', '次の 手順', ''], { env }).done
    // Assert
    const kept = version === undefined ? '' : `=${version}`
    const bundle = path.join(scratch.plugin, 'packages/dw/dist/dw.mjs')
    expect([status, output]).toEqual([
      0,
      `/|unset|${kept}|${scratch.folder}|the caller's\n${bundle}\nsay\n次の 手順\n\n`,
    ])
  },
)

// Value: protects=no test reaches the owner's screen, their Claude Code or the network, whatever its author forgot
//   fails_when=a scratch folder has no stand-in for one of these programs, and the real one on this Mac runs
test('a scratch folder has stand-ins for the programs that reach the screen, Claude Code and the network', () => {
  // Arrange
  const scratch = makeScratch()
  // Act
  const { tools } = scratch.call().dw
  // Assert
  for (const program of ['AGENT_DESKTOP_BIN', 'CLAUDE_BIN', 'GH_BIN', 'SWIFTC_BIN'] as const) {
    expect(tools[program]).toMatch(new RegExp(`^${scratch.bin}/`))
  }
})

// Value: protects=the agent reads in one line which program is missing and where its path stands
//   fails_when=bash's own words for a file that is not there, or status 127, which dw gives for nothing else
test.each([
  ['is not there', () => {}],
  ['is a folder', (node: string) => mkdirSync(node)],
  ['may not be run', (node: string) => writeFileSync(node, '')],
])('dw ends with 3 and names the path and NODE_BIN when its Node %s', async (_, put) => {
  // Arrange
  const scratch = makeScratch()
  const node = path.join(scratch.folder, 'node')
  put(node)
  scratch.env['DW_TOOLS'] = scratch.writeAt(path.join(scratch.folder, 'tools'), `NODE_BIN=${node}\n`)
  // Act
  const { status, output } = await scratch.dw('records')
  // Assert
  expect([status, output]).toEqual([3, `dw: missing ${node} (NODE_BIN in scripts/tools)\n`])
})

// Value: protects=dw runs from a link to the plugin's folder, as from the folder itself
//   fails_when=it looks for scripts/tools or its bundle beside the link
test('dw runs through a link to the folder of the plugin', async () => {
  // Arrange
  const scratch = makeScratch()
  const record = scratch.record()
  const link = path.join(scratch.folder, 'link')
  symlinkSync(scratch.plugin, link)
  scratch.plugin = link
  // Act
  const { status, stdout } = await scratch.start(['record'], { env: { DW_SKILL_DIR: undefined } }).done
  // Assert
  expect([status, stdout]).toEqual([0, `recording: ${record}\n`])
})

// Value: protects=an unknown command prints the usage without touching the walkthrough (issue 165)
//   fails_when=an obsolete call creates state, logs a command or changes a message that waits
test('an unknown dw command prints usage, exits 2 and leaves the walkthrough unchanged', async () => {
  // Arrange
  const scratch = makeScratch()
  scratch.write('bridge/inbox.jsonl', '{"text":"still pending"}\n')
  rmSync(scratch.at('settings.json'))
  // Act
  const { status, output } = await scratch.dw('unknown-command')
  // Assert
  expect(status).toBe(2)
  expect(output).toMatch(/^Usage: dw <command>/m)
  expect(readdirSync(scratch.state, { recursive: true })).toEqual(['bridge', 'bridge/inbox.jsonl'])
  expect(scratch.read('bridge/inbox.jsonl')).toBe('{"text":"still pending"}\n')
})

/** Names of dw's own code, and of what every object of JavaScript has: none is a command. */
const INNER = 'term-open debug-attach wait_user click_xy --watch constructor toString __proto__'

// Value: protects=issue 165: the look at the first word, before any state is made, lets through every command that the usage
//   lists, and answers no word at all and the names of inner functions with the usage and exit 2 (issue 179)
//   fails_when=the usage lists a command that dw does not have, or dw has one that the usage leaves out; or an inner name is
//   taken for a command and makes the state folder; no_claim=what a command does once through
test.each([[INNER]])(
  "dw lets every verb of its dispatcher through its first check, and gives the usage for no word and for each inner command's name (%s)",
  async (inner) => {
    // Arrange
    const scratch = makeScratch()
    rmSync(scratch.state, { recursive: true })
    const listed = [...USAGE.matchAll(/^ {2}([a-z][a-z-]*)/gm)].map(([, name]) => name!)
    // Act
    const refused = await Promise.all(
      [[], ...inner.split(' ').map((name) => [name])].map((words) => scratch.start(words).done),
    )
    // Assert
    // dw timing is for whoever works on this repository: the agent's list leaves it out
    expect([...new Set([...listed, 'timing'])].toSorted()).toEqual(Object.keys(COMMANDS).toSorted())
    expect(refused.map(({ status, stdout, stderr }) => [status, stdout, stderr])).toEqual(
      refused.map(() => [2, USAGE, '']),
    )
    expect(existsSync(scratch.state)).toBe(false)
  },
)
