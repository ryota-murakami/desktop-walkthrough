/** The checks of the shell files. They find none, and pass, once the last one is gone. */
import { spawnSync } from 'node:child_process'

import { filesIn, linesOf, readIn } from '../lib/files.ts'

/** Whether a text is a shell script: its first line names bash (`#!/bin/bash`, `# shellcheck shell=bash`). */
export function isShellFile(text: string): boolean {
  return /^#.*\bbash\b/.test(text)
}

/** The shell files of scripts/. */
export function shellFiles(root: string): string[] {
  return filesIn(root, 'scripts', '').filter((file) => isShellFile(readIn(root, file) ?? ''))
}

/** Finds a shell file that macOS's /bin/bash 3.2 does not parse. */
export function bashSyntax(root: string): string[] {
  return shellFiles(root).flatMap((file) => {
    const { status, stderr } = spawnSync('/bin/bash', ['-n', file], { cwd: root, encoding: 'utf8' })
    return status === 0 ? [] : linesOf(stderr || `${file}: /bin/bash -n ended with ${status}\n`)
  })
}

/** Finds `$name（`: bash 3.2 reads the first bytes of the letter as a part of the name and stops with "unbound variable". */
export function multibyteAfterVariable(root: string): string[] {
  return shellFiles(root).flatMap((file) =>
    linesOf(readIn(root, file) ?? '').flatMap((line, at) =>
      !/^\s*#/.test(line) && /\$[A-Za-z_][A-Za-z0-9_]*[^\0-\x7F]/.test(line)
        ? [`${file}:${at + 1}: ${line}`]
        : [],
    ),
  )
}
