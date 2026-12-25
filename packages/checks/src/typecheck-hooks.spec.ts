import { symlinkSync } from 'node:fs'
import path from 'node:path'

import { expect, test } from 'vitest'

import { ROOT } from './lib/root.ts'
import { copyOfScripts, runIn, write } from './testing/tree.ts'

// Value: protects=the hooks are type-checked in one way, against the declarations that Claude Code lays beside the plugin
//   fails_when=a type error in hooks/ passes, or the declarations are not read; why_new=on a machine without the
//   declarations the check is left out, so a slip in it went unseen
//   seam=declarations and hooks of the test's own; no_claim=Claude Code's real declarations
test('scripts/typecheck-hooks checks hooks/ against the declarations beside the plugin, and fails for a type error', () => {
  // Arrange
  const root = copyOfScripts({
    '.claude-plugin/types/claude-code.d.ts': 'declare const $: { say(text: string): void }\n',
    'hooks/register.ts': "$.say('one')\nexport {}\n",
    'packages/protocol/src/index.ts': 'export const version = 1\n',
  })
  symlinkSync(path.join(ROOT, 'node_modules'), path.join(root, 'node_modules'))
  const check = () => runIn('/', `${root}/scripts/typecheck-hooks`)
  // Act
  const right = check()
  write(root, { 'hooks/register.ts': '$.say(1)\nexport {}\n' })
  const wrong = check()
  // Assert
  expect(right).toEqual({ status: 0, stdout: '', stderr: '' })
  expect(wrong.status).not.toBe(0)
  expect(wrong.stdout).toMatch(/hooks\/register\.ts\D+1\D+7\D+error TS2345/)
})
