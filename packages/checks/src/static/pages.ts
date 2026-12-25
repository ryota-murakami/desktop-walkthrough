import { Script } from 'node:vm'

import { filesIn, lineAt, readIn } from '../lib/files.ts'

/**
 * Finds an inline script of explainer/*.html that does not parse: a page runs only inside the web views of the HUD.
 */
export function pageScripts(root: string): string[] {
  return filesIn(root, 'explainer', '.html').flatMap((file) => {
    const text = readIn(root, file) ?? ''
    return [...text.matchAll(/<script(?<attributes>[^>]*)>(?<body>.*?)<\/script>/gs)].flatMap((script) => {
      const { attributes = '', body = '' } = script.groups ?? {}
      // A script with a src is a library, and a type other than JavaScript is data
      if (attributes.includes('src=') || attributes.includes('type=')) return []
      const lineOffset = lineAt(text, script.index + script[0].indexOf('>')) - 1
      try {
        void new Script(body, { filename: file, lineOffset })
        return []
      } catch (error) {
        // The first lines of the stack are the place, the line and the sign under its column
        const stack = error instanceof Error ? (error.stack ?? '') : ''
        return [`${stack.split('\n    at ')[0]!.trimEnd()}`]
      }
    })
  })
}
