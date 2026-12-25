/**
 * The whole standard input of the call.
 *
 * Read as a stream: a pipe that has nothing yet would fail a read of file 0. Called for a source of `-`.
 */
export async function readInput(): Promise<Buffer> {
  const chunks: Buffer[] = []
  for await (const chunk of process.stdin) chunks.push(Buffer.from(chunk as Uint8Array))
  return Buffer.concat(chunks)
}
