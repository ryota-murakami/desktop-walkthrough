import { existsSync } from 'node:fs'
import path from 'node:path'

import { linesOf, readIn } from '../lib/files.ts'

/**
 * The text of a TypeScript file, or of a Node program of scripts/, with that of every file it imports by a relative path.
 *
 * Called by the checks that ask what a program reads, wherever in its modules it does so.
 */
export function sourceWithImports(root: string, file: string, seen = new Set<string>()): string {
  if (seen.has(file)) return ''
  seen.add(file)
  const text = readIn(root, file) ?? ''
  const imported = [...text.matchAll(/(?:from|import)\s+'(\.{1,2}\/[^']+)'/g)].map(([, name]) =>
    path.join(path.dirname(file), name!),
  )
  return [
    text,
    ...imported
      .filter((name) => existsSync(path.join(root, name)))
      .map((name) => sourceWithImports(root, name, seen)),
  ].join('\n')
}

/** A line of a shell script without its comment, which starts at a # that begins a word. */
export function withoutShellComment(line: string): string {
  return line.replace(/(?:^|(?<=[\s;&|()<>]))#.*/, '')
}

/**
 * The code of each line of a text in TypeScript, Swift, HTML or CSS: a // comment (not after the colon of a URL) goes, and
 * a block or <!-- --> comment is followed over its lines, so that the code behind its end is read.
 */
export function codeLines(text: string): string[] {
  let end = ''
  return linesOf(text).map((line, number) => {
    // `#!/usr/bin/env node` starts the file itself
    if (number === 0 && line.startsWith('#!')) return ''
    let rest = line
    let code = ''
    while (rest !== '') {
      if (end !== '') {
        const at = rest.indexOf(end)
        if (at === -1) break
        rest = rest.slice(at + end.length)
        end = ''
        continue
      }
      const comment = /\/\*|<!--|(?<!:)\/\//.exec(rest)
      if (!comment) return code + rest
      code += rest.slice(0, comment.index)
      if (comment[0] === '//') break
      end = comment[0] === '/*' ? '*/' : '-->'
      rest = rest.slice(comment.index + comment[0].length)
    }
    return code
  })
}
