import { isUtf8 } from 'node:buffer'

import type { FileRead } from './cache.ts'

/** The bytes one file may have: past it the file is not read. GitHub sends no content for it either. */
export const SIZE_LIMIT = 1_048_576

/** A NUL among the first bytes makes a file binary, as git judges it */
const BINARY_BYTES = 8000

export const NOT_IN_COMMIT: FileRead = { status: 'missing', reason: 'the path is not in that commit' }
export const NOT_A_FILE: FileRead = {
  status: 'not-a-file',
  reason: 'the path is not a file (a folder, a submodule or a link)',
}
export const TOO_LARGE: FileRead = {
  status: 'too-large',
  reason: 'the file is larger than 1 MiB (1,048,576 bytes)',
}

/** A file that nothing could read, and why. It is read again the next time. */
export function unread(reason: string): FileRead {
  return { status: 'unread', reason }
}

/** Whether the bytes of a file are text that the Code preview can show, and how many lines it has. */
export function judged(bytes: Buffer, source: 'clone' | 'gh'): FileRead {
  if (bytes.length === 0) return { status: 'empty', reason: 'the file is empty' }
  if (bytes.subarray(0, BINARY_BYTES).includes(0)) {
    return { status: 'binary', reason: 'the file is binary (a NUL byte in its first 8,000 bytes)' }
  }
  if (!isUtf8(bytes)) return { status: 'not-utf8', reason: 'the file is not valid UTF-8 text' }
  // A last line without a line break counts
  let lines = bytes.at(-1) === 0x0a ? 0 : 1
  for (const byte of bytes) if (byte === 0x0a) lines++
  return { status: 'ok', bytes, lines, source }
}
