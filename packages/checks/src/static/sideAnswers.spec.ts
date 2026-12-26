import { expect, test } from 'vitest'

import { tree, write } from '../testing/tree.ts'
import { sideAnswerStreams } from './sideAnswers.ts'

const RULE =
  'a hook on the calls of a model makes the answer to a Side question arrive in one piece (issue 320): listen to another event'

// Value: protects=the first words of a Side answer after about a second; fails_when=a hook on model.complete, model.fork,
//   model.* or * is added and nothing says so; seam=broken samples; no_claim=what the engine does with another event
test('scripts/check names a hook of the Bridge that hears the calls of a model', () => {
  // Arrange
  const clean = tree({
    'hooks/side.ts': [
      '// Nothing here listens to model.complete',
      "  // on('model.complete', hook)",
      "   * on('model.*', hook)",
      "on('turn.step', async function* ($, e, next) {})",
      'const stream = $.model.stream({ from: {} })',
    ],
    'hooks/side.test.ts': ["on('model.complete', () => ({}))"],
  })
  const broken = tree({})
  write(broken, {
    'hooks/register.ts': [
      "  on('model.complete', ($, e, next) => next(e))",
      '  on("*", ($, e, next) => next(e))',
      '  on(',
      "    'model.complete',",
      '    hook,',
      '  )',
    ],
    'hooks/mirror.ts': ["  on('model.*', hook)", "  on('model.fork', hook)", "  on('session.start', hook)"],
  })
  // Act and assert
  expect(sideAnswerStreams(clean)).toEqual([])
  expect(sideAnswerStreams(broken)).toEqual([
    "hooks/mirror.ts:1:  on('model.*', hook)",
    "hooks/mirror.ts:2:  on('model.fork', hook)",
    "hooks/register.ts:1:  on('model.complete', ($, e, next) => next(e))",
    'hooks/register.ts:2:  on("*", ($, e, next) => next(e))',
    "hooks/register.ts:4:    'model.complete',",
    RULE,
  ])
})
