import { rmSync, symlinkSync } from 'node:fs'
import path from 'node:path'

import { expect, test } from 'vitest'

import type { Scratch } from '../testing/scratch.ts'
import { debugDoctor } from './doctor.ts'
import { DebugWalkthrough, NO_IDE } from './testing.ts'

/** A walkthrough in which dw doctor finds nothing to say about the programs: each one is there, and agent-desktop no script. */
async function healthy(): Promise<DebugWalkthrough> {
  const debugging = await DebugWalkthrough.start()
  const { scratch } = debugging
  for (const program of ['gh', 'claude', 'swiftc', 'python3']) scratch.program(program, 'exit 0')
  rmSync(path.join(scratch.bin, 'agent-desktop'))
  symlinkSync('/usr/bin/true', path.join(scratch.bin, 'agent-desktop'))
  return debugging
}

/** The lines of dw doctor about dw debug, and its status. */
async function doctorLines(scratch: Scratch): Promise<[string[], number]> {
  const { output, status } = await scratch.dw('doctor')
  return [output.split('\n').filter((line) => /debugger|debug build|dw debug/.test(line)), status]
}

/** The same out of the function that writes them, and whether it lets the doctor pass. */
async function functionLines(scratch: Scratch): Promise<[string[], boolean]> {
  const { dw, printed } = scratch.call()
  const passes = await debugDoctor(dw)
  return [printed().trimEnd().split('\n'), passes]
}

const NODE = `✓ node ${process.versions.node} (dw debug)`
const BUILD = '✓ debug build (packages/debug/dist)'

// Value: protects=an IDE whose MCP server has the Debugger MCP Toolset is named with its tools and its address, and one that does
//   not answer is said and is no error
//   fails_when=dw doctor fails because no IDE runs, or says that a debugger is there when none answers; no_claim=the real IDE
test('dw doctor names a debugger that answers (tool count, address) and one that does not, without failing', async () => {
  // Arrange
  const { scratch, ide } = await healthy()
  // Act
  const answers = await doctorLines(scratch)
  const answersToFunction = await functionLines(scratch)
  scratch.env['DW_DEBUG_MCP_URL'] = NO_IDE
  const silent = await doctorLines(scratch)
  const silentToFunction = await functionLines(scratch)
  // Assert
  const found = [NODE, BUILD, `• PhpStorm debugger: 16 xdebug tools at ${ide.url}`]
  const notFound = [
    NODE,
    BUILD,
    '• PhpStorm debugger: not reachable (start PhpStorm; Settings | Tools | MCP Server)',
  ]
  expect(answers).toEqual([found, 0])
  expect(answersToFunction).toEqual([found, true])
  expect(silent).toEqual([notFound, 0])
  expect(silentToFunction).toEqual([notFound, true])
})

// Value: protects=issue 50: a missing build fails the doctor, as it is committed; a missing Node is said and fails nothing
//   fails_when=dw doctor passes without the build, or fails whenever Node 22 is missing
//   seam=a plugin folder without the build; the function for a Node that is not there, as dw itself is a program of that Node
test('dw doctor fails for a missing debug build and not for a missing Node, and asks no debugger without both', async () => {
  // Arrange
  const { scratch, ide } = await healthy()
  const { plugin } = scratch
  const folder = scratch.pluginWith({ 'packages/debug/dist/nothing': '' })
  scratch.env['DW_TOOLS'] = path.join(folder, 'scripts/test-tools')
  // Act
  const withoutBuild = await doctorLines(scratch)
  const linesWithout = await functionLines(scratch)
  scratch.env['DW_SKILL_DIR'] = plugin
  const tools = path.join(scratch.folder, 'tools')
  scratch.env['DW_TOOLS'] = scratch.writeAt(tools, `NODE_BIN=${scratch.folder}/no-node\n`)
  const linesWithoutNode = await functionLines(scratch)
  // Assert
  const notChecked = '• PhpStorm debugger: not checked (it takes node and the debug build)'
  const missing = '✗ debug build missing: run pnpm build in the checkout'
  expect(withoutBuild).toEqual([[NODE, missing, notChecked], 1])
  expect(linesWithout).toEqual([[NODE, missing, notChecked], false])
  expect(linesWithoutNode).toEqual([
    ['• node 22 or newer missing: dw debug is unavailable', BUILD, notChecked],
    true,
  ])
  expect(ide.requests()).toEqual([])
})
