import { lineAsFound, linesOf, readIn } from '../lib/files.ts'
import { trackedFiles } from '../lib/git.ts'

/** A name that GLOSSARY.md took away, and the one that stands for it now. */
interface OldName {
  pattern: RegExp
  now: string
  /** Files it is looked for in, when not in all of them. */
  only?: RegExp
}

const OLD_NAMES: readonly OldName[] = [
  { pattern: /prompt[ -]?cards?\b/i, now: 'Dialog' },
  { pattern: /reading[ -]cards?\b/i, now: 'Next dialog' },
  { pattern: /\bAsk(?:Prompt|Notification)\b/, now: 'Dialog, DialogNotification' },
  { pattern: /wait-user (?:--\S+ )*--read\b/, now: 'dw wait-user --next' },
  {
    pattern: /メモ/,
    now: '説明バナー',
    only: /^(?:hud\/.*\.swift|packages\/dw\/src\/note\/(?!.*\.spec\.).*\.ts)$/,
  },
]

/**
 * Where an old name stands on purpose: what happened under it, decisions of their time, built files, the entry of the
 * glossary that says what a thing was called, and this check with its samples.
 */
const HISTORY =
  /^(?:docs\/adr\/|references\/incidents\.md$|packages\/[^/]+\/dist\/|GLOSSARY\.md$|packages\/checks\/src\/static\/names(?:\.spec)?\.ts$)/

/** The command that refuses the old option names it, with its tests and the manual's questions about the mistake. */
const REFUSES_THE_OLD_OPTION =
  /^(?:packages\/dw\/src\/ask\/(?:arguments|ask\.spec)\.ts|fixtures\/skill-evals\/(?:answers|tasks)\.json)$/

/** The first two cells of a row of references/pitfalls.md: what happened, and why. The rule after them is of today. */
const incidentCells = /^\|[^|]*\|[^|]*\|/

/**
 * Finds a name that a surface had before issue 354 in a file of today: `Prompt card` for the Dialog, `reading card` for the
 * Next dialog, `メモ` on the screen for 説明バナー.
 *
 * Why: a thing has one name in the code, on the screen and in the manual (the owner's rule). With two the user cannot say
 * which one they mean, and the agent looks for a surface that is not there.
 */
export function oneNameForEachSurface(root: string): string[] {
  const files = trackedFiles(root, [])
  if (typeof files === 'string') return [files]
  if (!files.includes('GLOSSARY.md')) return ['GLOSSARY.md is not there: it names the surfaces']
  const found = files
    .filter((file) => !HISTORY.test(file) && /\.(?:md|ts|tsx|mjs|swift|json|html|sh)$|^scripts\//.test(file))
    .flatMap((file) =>
      linesOf(readIn(root, file) ?? '').flatMap((line, at) => {
        const text = file === 'references/pitfalls.md' ? line.replace(incidentCells, '') : line
        const old = OLD_NAMES.find(({ pattern, only }) => (only?.test(file) ?? true) && pattern.test(text))
        if (old === undefined || (old.now === 'dw wait-user --next' && REFUSES_THE_OLD_OPTION.test(file)))
          return []
        return [`${lineAsFound({ file, number: at + 1, text: line.slice(0, 160) })} (now: ${old.now})`]
      }),
    )
  return found.length === 0
    ? []
    : [...found, 'a surface has one name, the one of GLOSSARY.md (issue 354): use the new one']
}
