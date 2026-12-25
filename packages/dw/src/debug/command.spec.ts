import path from 'node:path'

import { expect, test } from 'vitest'

import { makeScratch } from '../testing/scratch.ts'
import { debug } from './command.ts'
import { DebugWalkthrough } from './testing.ts'

// Value: protects=issue 80: a program that is not at its fixed path names that path
//   fails_when=dw takes the path without running what is there, runs a Node from PATH, or leaves out DEBUG_NODE or the path
//   seam=the function, as dw itself is a program of the Node at NODE_BIN; a script that prints 20 stands in for an old Node
//   no_claim=that debug.mjs runs on Node 22
test('dw debug with nothing at NODE_BIN, or with a Node older than 22 there, stops with DEBUG_NODE and names that path', async () => {
  // Arrange
  const scratch = makeScratch()
  scratch.program('old-node', 'echo 20')
  const nowhere = path.join(scratch.folder, 'no-node')
  const old = path.join(scratch.bin, 'old-node')
  const statusWith = async (node: string): Promise<[number, string]> => {
    scratch.env['DW_TOOLS'] = scratch.writeAt(path.join(scratch.folder, 'tools'), `NODE_BIN=${node}\n`)
    const { dw, printed } = scratch.call()
    return [await debug(dw, ['status']), printed()]
  }
  // Act
  const without = await statusWith(nowhere)
  const withOld = await statusWith(old)
  // Assert
  const refusal = (node: string): string =>
    `dw: DEBUG_NODE dw debug needs Node 22 or newer at ${node} (check scripts/tools)\n`
  expect(without).toEqual([1, refusal(nowhere)])
  expect(withOld).toEqual([1, refusal(old)])
})

// Value: protects=issue 50: `dw debug` alone lists its ten subcommands, read from dw's own usage
//   fails_when=a subcommand is missing, a line of a description slips in, or the status is 0
test('dw debug alone prints its ten subcommands and exits 2', async () => {
  // Arrange
  const scratch = makeScratch()
  // Act
  const { status, output } = await scratch.dw('debug')
  // Assert
  expect(status).toBe(2)
  expect(output).toBe(`dw debug cookie <name>[=<value>] --url <url> [--session <name>]
dw debug layout <browser w-ID> <ide w-ID> [<ide w-ID>...] [--browser PERCENT] [--note PERCENT]
dw debug attach <name> --ide phpstorm|webstorm --project <dir> --config <name>|@chrome [--url <url>] [--break <file>:<line>]... [--hold-limit SECONDS]
dw debug break <name> <file>:<line> [<file>:<line>...]
dw debug break <name> --clear
dw debug wait [<name>...] [--timeout SECONDS]   (60 s unless given, 90 s at most)
dw debug show <name> --title "<title>" --meaning <file.md> [--values a,b.c,expr] [--shot <w-ID>|--no-shot] [--no-page] [--no-note] [--no-step]
dw debug resume <name> [--wait SECONDS] [--keep-note]
dw debug status
dw debug end [<name>] [--forget]
`)
})

// Value: protects=each session is listed with its state, its place when paused, its IDE, its configuration and the number of
//   breakpoints of dw's; fails_when=a paused session is said to run
test('dw debug status lists a paused session with its place, IDE, configuration and breakpoint count', async () => {
  // Arrange
  const debugging = await DebugWalkthrough.attached()
  debugging.pauses()
  // Act
  const { status, output } = await debugging.debug('status')
  // Assert
  expect([status, output]).toEqual([0, 's paused a.ts:3 phpstorm "X" breakpoints 0\n'])
})

// Value: protects=the Debug browser is said with its window while it runs, and as gone once another program has its port
//   fails_when=a closed Chrome is listed as running, whose window dw debug layout is then given
//   why_new=no case held this line; seam=stand-ins for ps, lsof and agent-desktop
test('dw debug status names the window of the Debug browser while it runs, and says when it does not', async () => {
  // Arrange
  const debugging = await DebugWalkthrough.start({})
  await debugging.attachPage()
  // Act
  const running = await debugging.debug('status')
  debugging.closeChromes()
  const closed = await debugging.debug('status')
  // Assert
  expect(running.stdout.split('\n')[0]).toBe(`debug browser: w-7 pid ${debugging.chrome} port 41234`)
  expect(closed.stdout.split('\n')[0]).toBe(
    'debug browser: not running (the IDE opened it on port 41234; dw debug attach opens one again)',
  )
  expect([running.status, closed.status]).toEqual([0, 0])
})

// Value: protects=the agent hears that the Debug browser is not known any more, whatever is left of browser.json
//   fails_when=the line is left out, as if there had been no Debug browser
test.each([
  ['', '?'],
  ['{"port":41234}', '41234'],
])(
  'dw debug status says that the Debug browser is not running for a browser.json of %j',
  async (text, port) => {
    // Arrange
    const debugging = await DebugWalkthrough.start({})
    debugging.scratch.write('debug/browser.json', text)
    // Act
    const { stdout } = await debugging.debug('status')
    // Assert
    expect(stdout.split('\n')[0]).toBe(
      `debug browser: not running (the IDE opened it on port ${port}; dw debug attach opens one again)`,
    )
  },
)

// Value: protects=issue 76: dw code moves the keyboard out of PhpStorm's editor with the IDE's own action
//   fails_when=the subcommand is missing from the build (dw code then falls back to a click), sends no projectPath (the IDE
//   takes another open project), or calls the IDE with nothing to do
//   seam=the built debug.mjs, as dw code starts it; no_claim=that PhpStorm moves the focus
test("dw code's ide-action runs ActivateProjectToolWindow in the project over the IDE's MCP server, and refuses a usage without an action", async () => {
  // Arrange
  const debugging = await DebugWalkthrough.start({})
  const { scratch, project, ide } = debugging
  const { dw } = scratch.call()
  const program = path.join(scratch.plugin, 'packages/debug/dist/debug.mjs')
  const ideAction = (...action: string[]): ReturnType<typeof dw.run> =>
    dw.run(process.execPath, [program, 'ide-action', '--ide', 'phpstorm', '--project', project, ...action], {
      env: { DW_DEBUG_STATE_DIR: scratch.at('debug') },
      stderr: 'pipe',
    })
  // Act
  const acted = await ideAction('ActivateProjectToolWindow')
  const without = await ideAction()
  // Assert
  expect([acted.status, acted.stdout]).toEqual([0, 'ide-action: ActivateProjectToolWindow\n'])
  expect(without.status).toBe(1)
  expect(without.stderr).toContain('usage: debug.mjs ide-action')
  expect(ide.calls('invoke_ide_action')).toEqual([
    { actionId: 'ActivateProjectToolWindow', projectPath: project },
  ])
})
