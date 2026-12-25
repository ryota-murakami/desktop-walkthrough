import { chmodSync } from 'node:fs'
import path from 'node:path'

import { expect, test } from 'vitest'

import { repository, stepOfCheck, tree } from '../testing/tree.ts'
import { developmentPointers } from './pointers.ts'

/** Put together here, so that the wrong pointers below are none of this repository's. */
const GUIDE = 'docs/development'
const DEVELOPING = 'references/developing.md'

const RIGHT = {
  [`${GUIDE}/pitfalls.md`]: ['# Pitfalls', '', '## Things that bit'],
  [`${GUIDE}/loop.md`]: ['# Loop', 'See "Things that bit" in [pitfalls.md](pitfalls.md).'],
  'right.sh': [
    `# See ${GUIDE}/pitfalls.md, "Things that bit", and ${GUIDE}/pitfalls.md`,
    `and [it](${GUIDE}/pitfalls.md).`,
    '# "Things that bit" in',
    `# \`${GUIDE}/pitfalls.md\`, and ${GUIDE}/pitfalls.md,`,
    '# "Things that bit"',
    `case "$name" in ${DEVELOPING}) ;; esac`,
  ],
  'right.ts': ['/**', ` * As ${GUIDE}/pitfalls.md,`, ' * "Things that bit" says.', ' */'],
}

// Value: protects=issue 266: a pointer to the developer's guide that names a file or a heading which is gone fails, with its
//   place: a comment that sends the reader to a section nobody finds costs more than none
//   fails_when=a heading is renamed and its pointers stay, also one that names the heading first, stands in the guide beside
//   its file or goes on over a line of a comment, or one still names a section of references/developing.md
//   no_claim=a pointer in other words ("the guide says")
test('scripts/check names each pointer to docs/development/ whose file or heading is not there, passes the others, and fails when it could not read', () => {
  // Arrange
  const wrong = repository({
    ...RIGHT,
    'wrong.swift': [
      'fine',
      `// ${GUIDE}/pitfalls.md, "Things that bite"`,
      `// ${GUIDE}/gone.md`,
      `// ${DEVELOPING}, "Things that bit"`,
    ],
    'wrong.md': [`("Things that bite" in [${GUIDE}/pitfalls.md](${GUIDE}/pitfalls.md))`],
    [`${GUIDE}/layouts.md`]: [
      '# Layouts',
      'fine',
      '"Things that bite" in [pitfalls.md](pitfalls.md), [gone](gone.md)',
    ],
    'wrong.ts': ['/**', ` * As ${GUIDE}/pitfalls.md,`, ' * "Things that bite" says.', ' */'],
  })
  const unread = repository({ 'right.sh': RIGHT['right.sh'] })
  chmodSync(path.join(unread, 'right.sh'), 0o000)
  // Act and assert
  expect(developmentPointers(repository(RIGHT))).toEqual([])
  expect(developmentPointers(wrong)).toEqual([
    `${GUIDE}/layouts.md:3: there is no ${GUIDE}/gone.md`,
    `${GUIDE}/layouts.md:3: ${GUIDE}/pitfalls.md has no heading "Things that bite"`,
    `wrong.md:1: ${GUIDE}/pitfalls.md has no heading "Things that bite"`,
    `wrong.swift:3: there is no ${GUIDE}/gone.md`,
    `wrong.swift:2: ${GUIDE}/pitfalls.md has no heading "Things that bite"`,
    `wrong.swift:4: ${DEVELOPING} has no sections: name the file of docs/development/`,
    `wrong.ts:2: ${GUIDE}/pitfalls.md has no heading "Things that bite"`,
  ])
  expect(developmentPointers(unread)).toEqual(['right.sh cannot be read'])
  expect(developmentPointers(tree(RIGHT))).toEqual([
    'git could not list the files of this repository: no pointer was read',
  ])
  expect(stepOfCheck('docs/development: every pointer names a file and a heading that are there')).toBe(
    developmentPointers,
  )
})
