import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'

import { describe, expect, test } from 'vitest'

import type { Scratch } from '../../testing/scratch.ts'
import { aclOf, exportRecord, goldenRecord, makeRendererScratch } from './testing.ts'

const chmod = (...args: string[]): void => void execFileSync('/bin/chmod', args)

/** A folder that hands the entries down to what is made in it. */
function folderWith(scratch: Scratch, name: string, ...entries: string[]): string {
  const folder = path.join(scratch.folder, name)
  mkdirSync(folder)
  for (const entry of entries) chmod('+a', entry, folder)
  return folder
}

describe('exports: the ACL of the folder and of the earlier Handout', () => {
  // Value: protects=who may read a new file in that folder may read the Handout
  //   fails_when=the file keeps the empty list of the folder it was written in
  test('a new Handout gets the ACL its folder hands down, like any new file there', async () => {
    // Arrange
    const scratch = makeRendererScratch()
    goldenRecord(scratch, 'acl')
    const file = path.join(folderWith(scratch, 'new', 'everyone allow read,file_inherit'), 'handout.html')
    // Act
    const { status } = await exportRecord(scratch, 'acl', '--out', file)
    // Assert
    expect(status).toBe(0)
    expect(aclOf(file)).toEqual(['group:everyone inherited allow read'])
  })

  // Value: protects=a replaced Handout opens to nobody new
  //   fails_when=it gets what the folder hands down since; the earlier one had no list
  test("a replaced Handout keeps the earlier one's ACL (none), never the one its folder hands down", async () => {
    // Arrange
    const scratch = makeRendererScratch()
    goldenRecord(scratch, 'acl')
    const folder = folderWith(scratch, 'replaced')
    const file = path.join(folder, 'handout.html')
    const first = await exportRecord(scratch, 'acl', '--out', file)
    chmod('+a', 'everyone allow read,file_inherit', folder)
    // Act
    const { status } = await exportRecord(scratch, 'acl', '--out', file)
    // Assert
    expect([first.status, status]).toEqual([0, 0])
    expect(aclOf(file)).toEqual([])
  })

  // Value: protects=who the earlier Handout kept out cannot read the new one
  //   fails_when=an entry that the earlier file inherited is taken for one the folder will give again: it hands nothing
  //   down by then
  test('a replaced Handout keeps a denial the earlier one inherited: who was kept out stays out', async () => {
    // Arrange
    const scratch = makeRendererScratch()
    goldenRecord(scratch, 'acl')
    const folder = folderWith(scratch, 'denied', 'user:_www deny read,file_inherit')
    const file = path.join(folder, 'handout.html')
    const first = await exportRecord(scratch, 'acl', '--out', file)
    const before = aclOf(file)
    chmod('-N', folder)
    // Act
    const { status } = await exportRecord(scratch, 'acl', '--out', file)
    // Assert
    expect([first.status, status]).toEqual([0, 0])
    expect(before).toEqual(['user:_www inherited deny read'])
    expect(aclOf(file)).toEqual(before)
  })

  // Value: protects=every kind of entry: for files, for files and folders, for folders alone, for the contents alone, for
  //   one generation alone
  //   fails_when=the renderer works out by itself what a file there gets, and is wrong for one kind
  test('a new Handout gets exactly the ACL a file made in its folder gets, whatever kinds of entry the folder hands down', async () => {
    // Arrange
    const scratch = makeRendererScratch()
    goldenRecord(scratch, 'acl')
    const folder = folderWith(
      scratch,
      'kinds',
      'everyone allow read,file_inherit',
      'everyone allow readattr,file_inherit,directory_inherit',
      'everyone allow readextattr,directory_inherit',
      'everyone allow readsecurity,file_inherit,only_inherit',
      'everyone allow writeattr,file_inherit,limit_inherit',
    )
    const control = path.join(folder, 'control')
    writeFileSync(control, '')
    const file = path.join(folder, 'handout.html')
    // Act
    const { status } = await exportRecord(scratch, 'acl', '--out', file)
    // Assert
    expect(status).toBe(0)
    expect(aclOf(control)).toHaveLength(4)
    expect(aclOf(file)).toEqual(aclOf(control))
  })
})
