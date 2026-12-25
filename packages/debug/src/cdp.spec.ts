import crypto from 'node:crypto'
import fs from 'node:fs'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import path from 'node:path'
import type { Duplex } from 'node:stream'

import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import { startStandInChrome } from '../../../fixtures/debug/stand-in-chrome.mjs'
import type { StandIn } from '../../../fixtures/debug/stand-in-ide.mjs'
import { browserSocket, closeBrowser, setCookie } from './cdp'
import { makeScratch, type Scratch } from './testing/standInFiles'

let scratch: Scratch
let chrome: StandIn

beforeEach(async () => {
  scratch = makeScratch({})
  chrome = await startStandInChrome({ sceneFile: scratch.sceneFile, requestsFile: scratch.requestsFile })
})

afterEach(async () => {
  await chrome.close()
  scratch.remove()
})

// Value: protects=a cookie is set in the Debug browser through its debugging port: Storage.setCookies on the browser's own WebSocket, with the cookie's name, value and address;
//   fails_when=another method or target is used (a page's target would set it for one tab's context only), or the cookie's address is left out (Chrome then refuses it);
//   no_claim=that Chrome accepts a WebSocket from Node and this request (the stand-in speaks the framing, not Chrome's rules): checked once by hand against a headless Chrome, and live check L5
test('a cookie is set through Storage.setCookies on the browser socket', async () => {
  // Arrange
  const cookie = { name: 'XDEBUG_SESSION', value: 'PHPSTORM', url: 'http://localhost:8080' }

  // Act
  await setCookie(chrome.port, cookie)

  // Assert
  expect(scratch.requests()).toEqual([
    {
      id: 1,
      method: 'Storage.setCookies',
      params: { cookies: [{ name: 'XDEBUG_SESSION', value: 'PHPSTORM', url: 'http://localhost:8080' }] },
    },
  ])
})

// Value: protects=a cookie the browser refuses, and a browser that is not there, end the command with DEBUG_BROWSER and the browser's reason;
//   fails_when=a refused cookie is reported as set (the PHP debugger then never starts and nobody knows why);
//   no_claim=Chrome's own wording
test('a refused cookie and a missing browser fail with DEBUG_BROWSER', async () => {
  // Arrange
  scratch.arrange({ refuses: { 'Storage.setCookies': 'Invalid cookie fields' } })
  const cookie = { name: 'XDEBUG_SESSION', value: 'PHPSTORM', url: 'not an address' }
  const closed = await startStandInChrome({
    sceneFile: scratch.sceneFile,
    requestsFile: scratch.requestsFile,
  })
  await closed.close()

  // Act
  const refused = await setCookie(chrome.port, cookie).catch((error: unknown) => error)
  const missing = await setCookie(closed.port, cookie).catch((error: unknown) => error)

  // Assert
  expect(refused).toMatchObject({ code: 'DEBUG_BROWSER' })
  expect(String(refused)).toContain('Invalid cookie fields')
  expect(missing).toMatchObject({ code: 'DEBUG_BROWSER' })
})

// Value: protects=a Chrome's debugging port is told from a port nothing listens on: only a port that answers /json/version with a browser socket is a Debug browser;
//   fails_when=a closed port is taken for a Chrome (a cookie would be sent into nothing, and the command would wait), or a Chrome's port is not;
//   no_claim=ports bound to another address than 127.0.0.1
test('a debugging port answers as a browser, and a closed port does not', async () => {
  // Arrange: the stand-in's port answers; the one of a closed server does not
  const closed = await startStandInChrome({
    sceneFile: scratch.sceneFile,
    requestsFile: scratch.requestsFile,
  })
  await closed.close()

  // Act
  const socket = await browserSocket(chrome.port)
  const nothingThere = await browserSocket(closed.port)

  // Assert
  expect(socket).toBe(`ws://127.0.0.1:${chrome.port}/devtools/browser/stand-in`)
  expect(nothingThere).toBeNull()
})

// Value: protects=a Chrome is asked to close itself through its debugging port, with Browser.close on the browser's own WebSocket, and a port nothing answers on is told apart;
//   fails_when=another method is sent (a page's close would close one tab and leave the Chrome running), or a dead port is reported as a Chrome that took the request;
//   no_claim=that a real Chrome ends and removes its lock files on Browser.close (the stand-in only answers): seen once by hand with Chrome 159
test('a Chrome is asked to close through Browser.close on the browser socket', async () => {
  // Arrange
  const closed = await startStandInChrome({
    sceneFile: scratch.sceneFile,
    requestsFile: scratch.requestsFile,
  })
  await closed.close()

  // Act
  const wasTaken = await closeBrowser(chrome.port)
  const wasTakenByNothing = await closeBrowser(closed.port)

  // Assert
  expect(wasTaken).toBe(true)
  expect(wasTakenByNothing).toBe(false)
  expect(scratch.requests()).toEqual([{ id: 1, method: 'Browser.close' }])
})

// Value: protects=Stop before the browser socket accepts a close request (#93)
//   fails_when=the Debug browser receives Browser.close after Stop or dw treats Stop as a port failure
test('Stop prevents Browser.close when the browser socket opens', async () => {
  // Arrange
  fs.mkdirSync(path.join(scratch.dir, 'bridge'))
  fs.writeFileSync(path.join(scratch.dir, 'bridge', 'stop'), 'on')
  vi.stubEnv('DW_HOME', scratch.dir)
  vi.stubEnv('DW_DEBUG_DEMONSTRATION', 'original')
  try {
    // Act and assert
    await expect(closeBrowser(chrome.port)).rejects.toMatchObject({ status: 130 })
    expect(scratch.requests()).toEqual([])
  } finally {
    vi.unstubAllEnvs()
  }
})

// Value: protects=only a browser on the asked port itself is talked to: an answer whose socket address points to another host or port is no Debug browser;
//   fails_when=the cookie (it may be a credential) is sent to whatever address the listener on that port names;
//   no_claim=that a real Chrome always names 127.0.0.1 and its own port (it did, Chrome 159)
test('a debugging port whose answer points elsewhere is no browser', async () => {
  // Arrange: a listener that names a socket on another host
  const elsewhere = http.createServer((_request, response) => {
    response.setHeader('content-type', 'application/json')
    response.end(JSON.stringify({ webSocketDebuggerUrl: 'ws://example.invalid:9222/devtools/browser/x' }))
  })
  await new Promise<void>((resolve) => elsewhere.listen(0, '127.0.0.1', resolve))
  const { port } = elsewhere.address() as AddressInfo

  // Act
  const socket = await browserSocket(port)
  const failure: unknown = await setCookie(port, { name: 'a', value: 'b', url: 'http://localhost/' }).catch(
    (error: unknown) => error,
  )
  await new Promise<void>((resolve) => elsewhere.close(() => resolve()))

  // Assert
  expect(socket).toBeNull()
  expect(failure).toMatchObject({ code: 'DEBUG_BROWSER' })
})

// Value: protects=a Debug browser that closes the socket before it answers ends `dw debug cookie` at once with DEBUG_BROWSER;
//   fails_when=only the socket's error is listened for: a clean close leaves the command waiting out its 30 s for an answer that cannot come (this test runs into its time limit);
//   no_claim=when a real Chrome closes that socket (it does as it quits)
test('a browser that closes the socket before it answers fails the cookie at once', async () => {
  // Arrange: a debugging port that takes the WebSocket and closes it without an answer
  const server = http.createServer((_request, response) => {
    const { port: ownPort } = server.address() as AddressInfo
    response.setHeader('content-type', 'application/json')
    response.end(JSON.stringify({ webSocketDebuggerUrl: `ws://127.0.0.1:${ownPort}/devtools/browser/x` }))
  })
  const taken: Duplex[] = []
  server.on('upgrade', (request, socket) => {
    taken.push(socket)
    const accept = crypto
      .createHash('sha1')
      .update(`${request.headers['sec-websocket-key']}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
      .digest('base64')
    socket.write(
      `HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`,
    )
    // A close frame with no body, then the end of the connection
    socket.end(Buffer.from([0x88, 0x00]))
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo

  // Act
  const failure: unknown = await setCookie(port, {
    name: 'XDEBUG_SESSION',
    value: 'PHPSTORM',
    url: 'http://localhost:8080',
  }).catch((error: unknown) => error)
  // A socket the server took over is its own to end: the server waits for it otherwise
  for (const socket of taken) socket.destroy()
  await new Promise<void>((resolve) => {
    server.closeAllConnections()
    server.close(() => resolve())
  })

  // Assert
  expect(failure).toMatchObject({ code: 'DEBUG_BROWSER' })
  expect(String(failure)).toContain('closed the connection')
})

// Value: protects=a Debug browser that takes the WebSocket's connection and never finishes its handshake ends `dw debug cookie` with DEBUG_BROWSER once the time one request has is over;
//   fails_when=the command waits for the handshake without a limit (the limit starts with a request, and none is sent before the socket is open): `dw debug cookie` then hangs until its tool call is given up;
//   no_claim=that a real Chrome ever stalls there
test('a browser that never finishes the WebSocket handshake fails the cookie when its time is over', async () => {
  // Arrange: a debugging port that answers /json/version, then takes the upgrade and never answers it
  const server = http.createServer((_request, response) => {
    const { port: ownPort } = server.address() as AddressInfo
    response.setHeader('content-type', 'application/json')
    response.end(JSON.stringify({ webSocketDebuggerUrl: `ws://127.0.0.1:${ownPort}/devtools/browser/x` }))
  })
  const taken: Duplex[] = []
  server.on('upgrade', (_request, socket) => {
    taken.push(socket)
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo
  let givenUp: ReturnType<typeof setTimeout> | undefined

  // Act: the browser gets 200 ms; the test itself gives up after 2 s
  const outcome: unknown = await Promise.race([
    setCookie(
      port,
      { name: 'XDEBUG_SESSION', value: 'PHPSTORM', url: 'http://localhost:8080' },
      { timeoutMs: 200 },
    ).catch((error: unknown) => error),
    new Promise((resolve) => {
      givenUp = setTimeout(() => resolve('still waiting after 2 s'), 2000)
    }),
  ])
  clearTimeout(givenUp)
  for (const socket of taken) socket.destroy()
  await new Promise<void>((resolve) => {
    server.closeAllConnections()
    server.close(() => resolve())
  })

  // Assert
  expect(outcome).toMatchObject({ code: 'DEBUG_BROWSER' })
  expect(String(outcome)).toContain('did not answer on its debugging port')
})

// Value: protects=a cookie (it may be a credential) goes only to the browser process `packages/dw` checked on the port: a browser there that names another process as its own gets no cookie;
//   fails_when=the cookie is sent without asking the browser which process it is, or is sent although it is another one (a browser that took the port after the check);
//   no_claim=that Chrome names its browser process this way in SystemInfo.getProcessInfo (the stand-in answers what the scene says): checked by hand against a headless Chrome
test('a cookie is not sent to a browser that is another process than the one dw checked', async () => {
  // Arrange: the browser on the port is process 4302
  scratch.arrange({
    answers: {
      'SystemInfo.getProcessInfo': {
        processInfo: [
          { type: 'gpu', id: 4390, cpuTime: 1 },
          { type: 'browser', id: 4302, cpuTime: 2 },
        ],
      },
    },
  })

  // Act: dw checked process 4301
  const failure: unknown = await setCookie(
    chrome.port,
    { name: 'SID', value: 's3cr3t', url: 'http://localhost:8080' },
    { browserPid: 4301 },
  ).catch((error: unknown) => error)

  // Assert
  expect(failure).toMatchObject({ code: 'DEBUG_BROWSER' })
  expect(String(failure)).toContain('is not the process dw checked (pid 4301): the cookie was not sent')
  expect(scratch.requests()).toEqual([{ id: 1, method: 'SystemInfo.getProcessInfo' }])
})

// Value: protects=the browser that names the checked process as its own takes the cookie;
//   fails_when=the check of the process refuses the very browser dw checked, and `dw debug cookie` sets nothing;
//   no_claim=that Chrome names its browser process this way (see the test above)
test('a cookie is sent to the browser that is the process dw checked', async () => {
  // Arrange: the browser on the port is process 4301
  scratch.arrange({
    answers: { 'SystemInfo.getProcessInfo': { processInfo: [{ type: 'browser', id: 4301, cpuTime: 2 }] } },
  })

  // Act
  await setCookie(
    chrome.port,
    { name: 'SID', value: 's3cr3t', url: 'http://localhost:8080' },
    { browserPid: 4301 },
  )

  // Assert
  expect(scratch.requests()).toEqual([
    { id: 1, method: 'SystemInfo.getProcessInfo' },
    {
      id: 2,
      method: 'Storage.setCookies',
      params: { cookies: [{ name: 'SID', value: 's3cr3t', url: 'http://localhost:8080' }] },
    },
  ])
})

// Value: protects=a browser that does not say which process it is gets no cookie when dw checked a process: the cookie may be a credential, and an unknown recipient is not the checked one;
//   fails_when=a browser that refuses the question about its process is sent the cookie all the same;
//   no_claim=which browsers refuse SystemInfo.getProcessInfo (a headless Chrome 159 answered it)
test('a cookie is not sent to a browser that does not name its process', async () => {
  // Arrange
  scratch.arrange({ refuses: { 'SystemInfo.getProcessInfo': "'SystemInfo.getProcessInfo' wasn't found" } })

  // Act
  const failure: unknown = await setCookie(
    chrome.port,
    { name: 'SID', value: 's3cr3t', url: 'http://localhost:8080' },
    { browserPid: 4301 },
  ).catch((error: unknown) => error)

  // Assert
  expect(failure).toMatchObject({ code: 'DEBUG_BROWSER' })
  expect(String(failure)).toContain('did not name its process')
  expect(String(failure)).toContain('the cookie was not sent')
  expect(scratch.requests()).toEqual([{ id: 1, method: 'SystemInfo.getProcessInfo' }])
})
