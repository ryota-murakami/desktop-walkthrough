type Json = Record<string, unknown>

/** An event of a headless session's output, and when it came (ms). */
export interface StreamEvent {
  at: number
  event: Json
}

/** Reads a line of the output. One that is no JSON object is an event with nothing in it. */
export function readEvent(line: string, at: number): StreamEvent {
  try {
    const event: unknown = JSON.parse(line)
    return { at, event: isObject(event) ? event : {} }
  } catch {
    return { at, event: {} }
  }
}

const isObject = (value: unknown): value is Json =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** The last answers of the turns that have ended, each on one line. */
export function answersOf(events: readonly StreamEvent[]): string[] {
  return events
    .filter(({ event }) => event['type'] === 'result')
    .map(({ event }) => String(event['result'] ?? '').replaceAll('\n', ' '))
}

/** The parts of a kind in the messages of a role. */
function parts(events: readonly StreamEvent[], role: 'assistant' | 'user', kind: string): Json[] {
  return events
    .filter(({ event }) => event['type'] === role)
    .flatMap(({ event }) => {
      const message = event['message']
      const content = isObject(message) ? message['content'] : undefined
      return Array.isArray(content) ? content.filter(isObject) : []
    })
    .filter((part) => part['type'] === kind)
}

/**
 * The tool calls of a session, as `<tool> <command>`. A new line in a command is written as `\n`, so that two commands
 * never read as one.
 */
export function toolCallsOf(events: readonly StreamEvent[]): string[] {
  return parts(events, 'assistant', 'tool_use').map(({ name, input }) => {
    const command = isObject(input) && typeof input['command'] === 'string' ? input['command'] : undefined
    return `${String(name ?? '?')} ${(command ?? JSON.stringify(input)).replaceAll('\n', '\\n')}`
  })
}

/** What the tool calls of a session were answered, each on one line. */
export function toolResultsOf(events: readonly StreamEvent[]): string[] {
  return parts(events, 'user', 'tool_result').map(({ content }) => {
    const text = Array.isArray(content)
      ? content.map((part) => (isObject(part) ? String(part['text'] ?? '') : '')).join(' ')
      : String(content ?? '')
    return text.replaceAll('\n', ' ')
  })
}

/** The ms from the result of the first command to the last line: the request that carried the rules. */
export function msAfterFirstResult(events: readonly StreamEvent[]): number | undefined {
  const first = events.findIndex((_event, at) => toolResultsOf([events[at]!]).length > 0)
  return first === -1 ? undefined : events.at(-1)!.at - events[first]!.at
}
