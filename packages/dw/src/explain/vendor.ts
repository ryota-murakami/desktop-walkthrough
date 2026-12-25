import { createHash } from 'node:crypto'
import { mkdirSync, renameSync } from 'node:fs'
import path from 'node:path'

import type { Dw } from '../dw.ts'
import { fileSize, isLink, readPlain, remove, works } from '../os/files.ts'
import { holdLock } from '../os/lock.ts'
import { hudAlive } from '../session/state.ts'

/** A library that draws the Explainer's pages, by the digest of one npm release. */
export interface Library {
  /** Its file in explain/vendor/ */
  name: string
  url: string
  sha256: string
}

/**
 * The libraries, fetched once into the state folder. Each digest is the file of that exact npm release, checked against
 * the registry's tarball when it was pinned.
 */
export const LIBRARIES: readonly Library[] = [
  {
    name: 'marked.js',
    url: 'https://cdn.jsdelivr.net/npm/marked@18.1.3/lib/marked.umd.js',
    sha256: 'c34a221dc89e91833a88822e7717b8a0cf27118f8c9a8779dffb48a6be31f97a',
  },
  {
    name: 'mermaid.js',
    url: 'https://cdn.jsdelivr.net/npm/mermaid@12.2.0/dist/mermaid.min.js',
    sha256: 'a8a6a6f805b074a8261a2825c86f99c8054acb3b35f50bb7e24a4f9f2c3c3b9f',
  },
  {
    name: 'highlight.js',
    url: 'https://cdn.jsdelivr.net/npm/@highlightjs/cdn-assets@11.12.0/highlight.min.js',
    sha256: '8ab71eb09c51f501e5e25157d9cff100e46cc29bcbfc744d0b746d451fca7f53',
  },
  {
    name: 'highlight-http.js',
    url: 'https://cdn.jsdelivr.net/npm/@highlightjs/cdn-assets@11.12.0/languages/http.min.js',
    sha256: 'b09b4afc1ce71f37f4434baccae5800e0812c6eb1db2cb8978fe9e4d668f45a6',
  },
  {
    name: 'highlight.css',
    url: 'https://cdn.jsdelivr.net/npm/@highlightjs/cdn-assets@11.12.0/styles/github-dark.min.css',
    sha256: '9f208d022102b1d0c7aebfecd8e42ca7997d5de636649d2b31ea63093d809019',
  },
]

const libraryFile = (dw: Dw, name: string): string => path.join(dw.paths.explain, 'vendor', name)

/**
 * Whether each library has a file: the fast look of a session start and of dw go. `ensureLibraries` checks every digest.
 */
export function librariesPresent(dw: Dw): boolean {
  return LIBRARIES.every(({ name }) => fileSize(libraryFile(dw, name)) > 0)
}

/**
 * Fetches each library that is missing or does not match its digest, and says which could not be had: the pages then show
 * their source as plain text.
 *
 * Every digest is computed at each call, so a file that changed under its old time is repaired. Two callers that find the
 * same file missing: one repairs it. Called before a page, a Note, a Handout and a resume, and by dw build.
 *
 * @param options.ahead - The build that a session start left in the background: a HUD that came up meanwhile keeps the
 *   libraries of its own version (issue 223).
 * @param libraries - Those of a test.
 */
export async function ensureLibraries(
  dw: Dw,
  options: { ahead?: boolean } = {},
  libraries: readonly Library[] = LIBRARIES,
): Promise<void> {
  const lacks = ({ name, sha256 }: Library): boolean => digestOf(libraryFile(dw, name)) !== sha256
  if (!libraries.some(lacks)) return
  if (!works(() => mkdirSync(path.join(dw.paths.explain, 'vendor'), { recursive: true }))) return
  const lock = await holdLock(dw, path.join(dw.paths.explain, '.vendor-lock'), { wait: 120 })
  if (!lock) return
  try {
    for (const library of libraries.filter(lacks)) {
      const file = libraryFile(dw, library.name)
      const part = `${file}.part.${process.pid}`
      await dw.run('curl', ['-sfL', '--max-time', '60', library.url, '-o', part], { stderr: 'ignore' })
      if (options.ahead && hudAlive(dw)) {
        works(() => remove(part))
        return
      }
      if (digestOf(part) === library.sha256 && works(() => replaceLibrary(part, file))) continue
      works(() => remove(part, file))
      dw.err(
        `dw: note: could not fetch ${library.name} (or its digest changed): pages fall back to plain text or diagram sources\n`,
      )
    }
  } finally {
    lock.release()
  }
}

function replaceLibrary(part: string, file: string): void {
  if (isLink(file)) remove(file)
  renameSync(part, file)
}

/** The SHA-256 of a plain file, undefined for anything else. Called here, and for the copies that dw handout renders with. */
export function digestOf(file: string): string | undefined {
  const found = readPlain(file)
  return found.kind === 'read' ? createHash('sha256').update(found.bytes).digest('hex') : undefined
}
