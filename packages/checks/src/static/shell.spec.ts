import { expect, test } from 'vitest'

import { ROOT } from '../lib/root.ts'
import { stepOfCheck, tree } from '../testing/tree.ts'
import { bashSyntax, multibyteAfterVariable, shellFiles } from './shell.ts'

// Value: protects=every file of scripts/ whose first line names sh or bash, and the VM's part of scripts/qa-vm, is parsed by macOS's bash 3.2 and read by shellcheck,
//   a new one too; once the last is gone the steps find none and pass
//   fails_when=a shell file is left out because a list of names was not extended (qa-vm was in some lists and not in others),
//   or a file in another language is taken for one
test('scripts/check finds the shell files of scripts/ by their first line', () => {
  // Arrange
  const root = tree({
    'scripts/dw': ['#!/bin/bash', 'echo dw'],
    'scripts/sections': ['# shellcheck shell=bash', 'x=1'],
    'scripts/in-aqua': ['#!/bin/sh', 'exec node in-aqua.ts'],
    'packages/checks/src/vm/guest.sh': ['# shellcheck shell=bash', 'x=1'],
    'scripts/check': ['#!/usr/bin/env node', "import '../packages/checks/src/check.ts'"],
    'scripts/rules': ['# The rule files', '# bash reads none of them'],
  })
  // Act and assert
  expect(shellFiles(root)).toEqual([
    'scripts/dw',
    'scripts/in-aqua',
    'scripts/sections',
    'packages/checks/src/vm/guest.sh',
  ])
  expect(shellFiles(tree())).toEqual([])
})

// Value: protects=mechanical slips of bash 3.2: a file it does not parse, and "$name（", which it reads as a longer name and
//   stops at with "unbound variable" (twice in real runs)
//   fails_when=either passes; or a brace, a comment or a letter in front of the name is taken for the slip
//   why_new=nothing ran these steps on a broken tree
test('scripts/check names a shell file bash does not parse and a variable before a multibyte character', () => {
  // Arrange
  const root = tree({
    'scripts/good': ['#!/bin/bash', 'echo "${name}（可）$name"', '# $name（可）', 'echo "（$name)"'],
    'scripts/open': ['#!/bin/bash', 'if true; then'],
    'scripts/glued': ['#!/bin/bash', 'echo "$name（可）"'],
  })
  // Act and assert
  expect(bashSyntax(root)).toEqual([expect.stringMatching(/^scripts\/open: line \d: syntax error/)])
  expect(multibyteAfterVariable(root)).toEqual(['scripts/glued:2: echo "$name（可）"'])
  expect([bashSyntax(ROOT), multibyteAfterVariable(ROOT)]).toEqual([[], []])
  expect(stepOfCheck('bash syntax (/bin/bash 3.2)')).toBe(bashSyntax)
  expect(stepOfCheck('bash 3.2: brace a variable followed by a multibyte character')).toBe(
    multibyteAfterVariable,
  )
})
