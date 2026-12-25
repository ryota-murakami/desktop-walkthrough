/** A text as one word of a shell, in single quotes: for a command that a message tells the agent to run. */
export function shellWord(text: string): string {
  return `'${text.replaceAll("'", String.raw`'\''`)}'`
}
