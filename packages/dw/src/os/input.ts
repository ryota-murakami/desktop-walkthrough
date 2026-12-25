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

/**
 * The first line of the call's standard input without its line break, '' for none: what `read -r` gives a shell.
 *
 * It does not wait for the end of the input, as whoever writes it may keep the pipe open. Called for a cookie's value.
 */
export async function readInputLine(): Promise<string> {
  let text = Buffer.alloc(0)
  for await (const chunk of process.stdin) {
    text = Buffer.concat([text, Buffer.from(chunk as Uint8Array)])
    if (text.includes('\n')) break
  }
  return text.toString('utf8').split('\n', 1)[0]!
}
