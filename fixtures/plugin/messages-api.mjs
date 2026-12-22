// A stand-in for the Messages API: a real Claude Code session runs against it without a sign-in, and what the session
// sends says which plugin it loaded (the skill's text, the Rules message). It answers a session's first request with one
// Bash call that waits (the Bridge hands the rules over meanwhile, and the next request carries them), and every other
// request with "ok". Called by scripts/plugin-check (issue 223).
//
// Usage: node messages-api.mjs <log> <port file>
//   <log>        each request body is appended to it, one JSON value a line
//   <port file>  gets the port once the server listens on 127.0.0.1
import { appendFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'

const [log, portFile] = process.argv.slice(2)
const FIRST_CALL = { type: 'tool_use', id: 'toolu_1', name: 'Bash', input: { command: 'sleep 1.5', description: 'Wait' } }

/** Whether the conversation holds the result of a tool call already. */
const answered = (messages) =>
  messages.some(({ content }) => Array.isArray(content) && content.some((block) => block.type === 'tool_result'))

createServer((request, response) => {
  let body = ''
  request.on('data', (chunk) => (body += chunk))
  request.on('end', () => {
    // Only the Messages API itself is stood in for. Any other call gets an empty answer
    if (request.method !== 'POST' || !/^\/v1\/messages(\?|$)/.test(request.url)) {
      response.writeHead(200, { 'content-type': 'application/json' }).end('{}')
      return
    }
    appendFileSync(log, `${body}\n`)
    const asked = JSON.parse(body)
    const callsBash = (asked.tools ?? []).some((tool) => tool.name === 'Bash') && !answered(asked.messages)
    const block = callsBash ? FIRST_CALL : { type: 'text', text: 'ok' }
    const message = {
      id: 'msg_1',
      type: 'message',
      role: 'assistant',
      model: asked.model,
      content: [block],
      stop_reason: callsBash ? 'tool_use' : 'end_turn',
      stop_sequence: null,
      usage: { input_tokens: 1, output_tokens: 1 },
    }
    if (!asked.stream) {
      response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(message))
      return
    }
    const send = (type, data) => response.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`)
    response.writeHead(200, { 'content-type': 'text/event-stream' })
    send('message_start', { message: { ...message, content: [], stop_reason: null } })
    // A block starts empty and is filled by one delta
    send('content_block_start', { index: 0, content_block: callsBash ? { ...block, input: {} } : { type: 'text', text: '' } })
    send('content_block_delta', {
      index: 0,
      delta: callsBash
        ? { type: 'input_json_delta', partial_json: JSON.stringify(block.input) }
        : { type: 'text_delta', text: block.text },
    })
    send('content_block_stop', { index: 0 })
    send('message_delta', { delta: { stop_reason: message.stop_reason, stop_sequence: null }, usage: { output_tokens: 1 } })
    send('message_stop', {})
    response.end()
  })
}).listen(0, '127.0.0.1', function () {
  writeFileSync(portFile, String(this.address().port))
})
