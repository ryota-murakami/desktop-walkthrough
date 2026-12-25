import { execFileSync, spawnSync } from 'node:child_process'
import { chmodSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'

import { describe, expect, test } from 'vitest'

import { exportRecord, foldersBeside, goldenRecord, inodeOf, makeRendererScratch } from './testing.ts'

/** Where Finder keeps the tags of a file, and its label colour with other things. */
const TAGS = 'com.apple.metadata:_kMDItemUserTags'
const FINDER_INFO = 'com.apple.FinderInfo'
/** 32 bytes of FinderInfo with a label colour. */
const LABEL_COLOUR = `${'00'.repeat(9)}0c${'00'.repeat(22)}`

const xattr = (...args: string[]): string =>
  execFileSync('/usr/bin/xattr', args, { encoding: 'utf8' }).replace(/\n$/, '')
/** Whether a file has the attribute, an empty one too. */
const hasAttribute = (name: string, file: string): boolean =>
  spawnSync('/usr/bin/xattr', ['-p', name, file]).status === 0

/** A Record that was exported once, for a test of what the next export keeps of that file. */
async function exportedOnce() {
  const scratch = makeRendererScratch()
  const file = path.join(goldenRecord(scratch, 'kept'), 'handout.html')
  const { status, output } = await exportRecord(scratch, 'kept')
  if (status !== 0) throw new Error(`the first export published nothing: ${output}`)
  return { scratch, file }
}

describe('exports: the permissions and the Finder tags of the earlier Handout', () => {
  // Value: protects=a Handout that its owner made private stays private
  //   fails_when=the new file has the bits of any new file
  test('a re-exported Handout keeps the permissions of the one it replaces (0600 stays 0600)', async () => {
    // Arrange
    const { scratch, file } = await exportedOnce()
    chmodSync(file, 0o600)
    // Act
    const { status } = await exportRecord(scratch, 'kept')
    // Assert
    expect(status).toBe(0)
    expect((statSync(file).mode & 0o777).toString(8)).toBe('600')
  })

  // Value: protects=the tags live in attributes of the file, and a replaced Handout is a new file
  //   fails_when=the tags or the label colour are gone, or the export speaks of them though they came along
  test('a re-exported Handout keeps the Finder tags and the label colour of the one it replaces', async () => {
    // Arrange
    const { scratch, file } = await exportedOnce()
    xattr('-w', TAGS, 'dw-check: 重要', file)
    xattr('-wx', FINDER_INFO, LABEL_COLOUR, file)
    const earlier = inodeOf(file)
    // Act
    const { status, output } = await exportRecord(scratch, 'kept')
    // Assert
    expect(status).toBe(0)
    expect(inodeOf(file)).not.toBe(earlier)
    expect(xattr('-p', TAGS, file)).toBe('dw-check: 重要')
    expect(xattr('-px', FINDER_INFO, file).replaceAll(/\s/g, '').toLowerCase()).toBe(LABEL_COLOUR)
    expect(output).not.toContain('Finder tags')
  })

  // Value: protects=an attribute that is there and empty is carried as it is
  //   fails_when=empty counts as one that could not be read, with a warning
  test('an empty tag attribute of the replaced Handout is carried empty', async () => {
    // Arrange
    const { scratch, file } = await exportedOnce()
    xattr('-w', TAGS, '', file)
    // Act
    const { status, output } = await exportRecord(scratch, 'kept')
    // Assert
    expect(status).toBe(0)
    expect(hasAttribute(TAGS, file)).toBe(true)
    expect(xattr('-p', TAGS, file)).toBe('')
    expect(output).not.toContain('Finder tags')
  })

  // Value: protects=tags that cannot come along stop nothing, and the user hears that they are gone
  //   fails_when=the export stops, or replaces the file without a word; seam=an attribute past the limit
  test('Finder tags that cannot be carried are said, and the Handout is replaced all the same', async () => {
    // Arrange
    const { scratch, file } = await exportedOnce()
    xattr('-w', TAGS, 'a'.repeat(70_000), file)
    // Act
    const { status, stdout } = await exportRecord(scratch, 'kept')
    // Assert
    expect(status).toBe(0)
    expect(stdout).toContain('the Finder tags of the earlier Handout could not be carried over')
    expect(hasAttribute(TAGS, file)).toBe(false)
  })

  // Value: protects=a name near the 255 bytes a file name may take
  //   fails_when=the folder of the run beside it, named after it with a pid and a UUID, has a name that is too long
  test("a Handout whose name is 245 bytes long publishes: the staging folder's name stays within the limit", async () => {
    // Arrange
    const scratch = makeRendererScratch()
    goldenRecord(scratch, 'long-name')
    const file = path.join(scratch.folder, `${'h'.repeat(240)}.html`)
    // Act
    const { status } = await exportRecord(scratch, 'long-name', '--out', file)
    // Assert
    expect(status).toBe(0)
    expect(readFileSync(file, 'utf8')).toContain('<meta name="dw-handout" content="1">')
    expect(foldersBeside(file)).toEqual([])
  })
})
