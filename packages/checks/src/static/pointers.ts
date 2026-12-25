import { readFileSync, statSync } from 'node:fs'
import path from 'node:path'

import { lineAt, readIn } from '../lib/files.ts'
import { trackedFiles } from '../lib/git.ts'

const GUIDE = String.raw`docs/development/[\w-]+\.md|references/developing\.md`
/** A space, or the end of a line with the sign of the comment that goes on behind it. */
const GAP = String.raw`\s+(?:(?:#+|//+|\*+)\s*)?`

/**
 * Finds a pointer to the developer's guide whose file or heading is not there: `docs/development/<name>.md`, alone, with its
 * heading in quotes behind it, or with the heading first ("…" in the file).
 *
 * Why: a comment that sends the reader to a section nobody finds costs more than none (issue 266).
 */
export function developmentPointers(root: string): string[] {
  const files = trackedFiles(root, ['.', ':!:*/dist/*', ':!:fixtures/*'])
  if (typeof files === 'string' || files.length === 0) {
    return ['git could not list the files of this repository: no pointer was read']
  }
  const headings = new Map<string, Set<string> | undefined>()
  const headingsOf = (guide: string): Set<string> | undefined => {
    if (!headings.has(guide)) {
      const text = readIn(root, guide)
      const found = [...(text ?? '').matchAll(/^#+ (.*?)\s*$/gm)].map(([, heading]) => heading!)
      headings.set(guide, text === undefined ? undefined : new Set(found))
    }
    return headings.get(guide)
  }
  const problem = (guide: string, heading?: string): string | undefined => {
    if (guide === 'references/developing.md') {
      if (heading === undefined) return undefined
      return `${guide} has no sections: name the file of docs/development/`
    }
    const there = headingsOf(guide)
    // Said once, for the file, and not again for its heading
    if (!there) return heading === undefined ? `there is no ${guide}` : undefined
    return heading === undefined || there.has(heading) ? undefined : `${guide} has no heading "${heading}"`
  }
  return files.flatMap((file) => {
    // A file that is gone from the work tree, a link to a folder
    if (!statSync(path.join(root, file), { throwIfNoEntry: false })?.isFile()) return []
    let bytes: Buffer
    try {
      bytes = readFileSync(path.join(root, file))
    } catch {
      return [`${file} cannot be read`]
    }
    // A picture
    if (bytes.subarray(0, 512).includes(0)) return []
    let text = bytes.toString('utf8')
    // A file of the guide names the one beside it without its folder
    if (/^docs\/development\/[^/]+$/.test(file)) {
      text = text.replaceAll(/\]\((?=[\w-]+\.md)/g, '](docs/development/')
    }
    const pointers = [
      ...matches(text, `(${GUIDE})`).map(({ at, words: [guide] }) => ({ at, guide, heading: undefined })),
      ...matches(text, `(${GUIDE})[\`)]*,?${GAP}"([^"\\n]+)"(?!,?${GAP}(?:in|of)\\b)`).map(
        ({ at, words: [guide, heading] }) => ({ at, guide, heading }),
      ),
      // A quoted $variable is no heading: case "$name" in …
      ...matches(
        text,
        `"([^"\\n$][^"\\n]*)",?${GAP}(?:in|of)${GAP}(?:\\[[^\\]\\n]*\\]\\()?\`?(${GUIDE})`,
      ).map(({ at, words: [heading, guide] }) => ({ at, guide, heading })),
    ]
    return pointers.flatMap(({ at, guide, heading }) => {
      const said = problem(guide!, heading)
      return said === undefined ? [] : [`${file}:${lineAt(text, at)}: ${said}`]
    })
  })
}

function matches(text: string, pattern: string): { at: number; words: string[] }[] {
  return [...text.matchAll(new RegExp(pattern, 'g'))].map((match) => ({
    at: match.index,
    words: match.slice(1),
  }))
}
