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
