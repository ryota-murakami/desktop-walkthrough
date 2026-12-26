import { filesOf, isTest, lineAsFound, linesOf, readIn } from '../lib/files.ts'

/** A hook that hears a call of a model, or every event. */
const HEARS_A_MODEL = /\bon\(\s*(?=(['"`])(?:model\.(?:complete|fork|\*)|\*)\1)/g

/**
 * Finds a hook of the Bridge that hears the calls of a model.
 *
 * Why: the copy that answers a Side question writes piece by piece, and the first words are on the screen after about a
 * second. The engine hands a text over in one piece at its end as soon as any hook listens to `model.complete`,
 * `model.fork`, `model.*` or `*` (issue 320). Nothing fails then: the answer is only slow.
 */
export function sideAnswerStreams(root: string): string[] {
  const found = filesOf(root, 'hooks', '.ts')
    .filter((file) => !isTest(file))
    .flatMap((file) => {
      const text = readIn(root, file) ?? ''
      // The event's name can stand on a line below the call
      return [...text.matchAll(HEARS_A_MODEL)].flatMap(({ index, 0: call }) => {
        // A comment hears nothing
        if (/\/\/|^\s*\*/.test(text.slice(text.lastIndexOf('\n', index) + 1, index))) return []
        const number = linesOf(text.slice(0, index + call.length + 1)).length
        return [lineAsFound({ file, number, text: linesOf(text)[number - 1] ?? '' })]
      })
    })
  if (found.length === 0) return []
  return [
    ...found,
    'a hook on the calls of a model makes the answer to a Side question arrive in one piece (issue 320): listen to another event',
  ]
}
