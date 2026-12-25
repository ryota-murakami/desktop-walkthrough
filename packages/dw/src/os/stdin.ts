/**
 * Everything on standard input, to its end; undefined when it cannot be read.
 *
 * Read as it comes, so that Stop's signal is heard while the writer takes its time. Called by the commands whose source
 * may be `-`.
 */
export async function readStandardInput(): Promise<Buffer | undefined> {
  const chunks: Buffer[] = []
  try {
    for await (const chunk of process.stdin) {
      chunks.push(typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk)
    }
  } catch {
    return undefined
  }
  return Buffer.concat(chunks)
}

/**
 * The first line of standard input without its line break, '' for none: what `read -r` gives a shell.
 *
 * It does not wait for the end of the input, as whoever writes it may keep the pipe open. Called for a cookie's value.
 */
export async function readInputLine(): Promise<string> {
  let text = Buffer.alloc(0)
  // Left alone after the line: a stream that is destroyed closes descriptor 0 of a file, and the next program that dw starts
  // gets it for a pipe, which ends Node
  for await (const chunk of process.stdin.iterator({ destroyOnReturn: false })) {
    text = Buffer.concat([text, Buffer.from(chunk as Uint8Array)])
    if (text.includes('\n')) break
  }
  return text.toString('utf8').split('\n', 1)[0]!
}
