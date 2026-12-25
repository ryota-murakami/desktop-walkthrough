import { execFileSync, spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import path from 'node:path'

import { expect, test } from 'vitest'

import { twoPageRecord } from '../testing/panel.ts'
import { makeScratch } from '../testing/scratch.ts'
import { handout } from './command.ts'
import { makeHandoutScratch, placeRenderer, PUBLISHED, seenInput, STAND_IN_LIBRARIES } from './testing.ts'

// Value: protects=issue 212: an export runs the renderer its check passed, not one that another checkout's export builds in
//   its place right after
//   fails_when=dw runs bin/HandoutRenderer by its shared path; seam=the moment dw starts a program
//   no_claim=what a real renderer writes (src/handout/webkit)
test("an export runs the renderer its check passed, though another checkout's renderer takes its path right after", async () => {
  // Arrange
  const scratch = makeHandoutScratch()
  twoPageRecord(scratch, 'renderer-replaced')
  const ran = path.join(scratch.folder, 'ran')
  placeRenderer(scratch, `echo A >> '${ran}'\n${PUBLISHED}`)
  const { dw } = scratch.call()
  const run: typeof dw.run = (...started) => {
    placeRenderer(scratch, `echo B >> '${ran}'\n${PUBLISHED}`)
    return dw.run(...started)
  }
  // Act
  const status = await handout({ ...dw, run }, ['renderer-replaced'], STAND_IN_LIBRARIES)
  // Assert
  expect(status).toBe(0)
  expect(readFileSync(ran, 'utf8')).toBe('A\n')
})

// Value: protects=a message quotes the pages, and a control character can change the terminal
//   fails_when=an image's path reaches it as it stands in the page
test("the renderer's messages reach the terminal without control characters", async () => {
  // Arrange
  const scratch = makeHandoutScratch()
  twoPageRecord(scratch, 'escaped')
  placeRenderer(
    scratch,
    String.raw`cat <<'EOF'
{"v":1,"ok":false,"diagnostics":[{"code":"HANDOUT_IMAGE","message":"page 1:3: the image \u001b]0;title\u0007x.png is not an image"}],"log":"/tmp/x"}
EOF`,
  )
  // Act
  const { status, stdout } = await scratch.dw('handout', 'escaped')
  // Assert
  expect(status).toBe(1)
  expect(stdout.split('\n').slice(1)).toEqual([
    'handout: HANDOUT_IMAGE page 1:3: the image ]0;titlex.png is not an image',
    '',
  ])
})

// Value: protects=a crash of the renderer is told from a page that has to be corrected
//   fails_when=output without the result counts as one, or the agent is not told where to read on
test('a renderer that ends without its result line stops with HANDOUT_RENDERER and names the log', async () => {
  // Arrange
  const scratch = makeHandoutScratch()
  twoPageRecord(scratch, 'silent')
  placeRenderer(scratch, 'echo oops\necho "what the crash said" >&2\nexit 9')
  // Act
  const { status, stdout } = await scratch.dw('handout', 'silent')
  // Assert
  expect(status).toBe(1)
  expect(stdout).toContain(
    `handout: HANDOUT_RENDERER the renderer ended without a result (exit 9): see ${scratch.at('handout.log')}\n`,
  )
  expect(scratch.read('handout.log')).toBe('what the crash said\n')
})

// Value: protects=no page is lost on the way to the renderer, and a dw that is gone publishes nothing
//   fails_when=a page or the process id is missing; no_claim=that the renderer looks at it (src/handout/webkit)
test("every listed page reaches input.json, with dw's process id for the renderer to watch", async () => {
  // Arrange
  const scratch = makeHandoutScratch()
  twoPageRecord(scratch, 'staged')
  // Act
  const running = scratch.start(['handout', 'staged'])
  await running.done
  // Assert
  const input = seenInput(scratch)!
  expect(input.pages).toEqual([
    { n: 1, title: '一枚目', section: '', markdown: '# 一枚目\n\n本文 1\n', built: 'pages/001.html' },
    { n: 2, title: '二枚目', section: '', markdown: '# 二枚目\n\n本文 2\n', built: 'pages/002.html' },
  ])
  expect(input.parentPid).toBe(running.pid)
})

// Value: protects=how long a user waits for an export that does not go on
//   fails_when=the limit that the checks use reaches a real walkthrough
test('dw handout defaults to the 30 s per-page limit and 10 min run limit for real walkthroughs', async () => {
  // Arrange
  const scratch = makeHandoutScratch()
  twoPageRecord(scratch, 'limits')
  scratch.env['DW_HANDOUT_PAGE_LIMIT_MS'] = undefined
  // Act
  await scratch.dw('handout', 'limits')
  // Assert
  expect(seenInput(scratch)?.limits).toEqual({ pageMs: 30_000, runMs: 600_000 })
})

// Value: protects=the checks render several Handouts at the same time, which takes a page longer
//   fails_when=the variable is not read, 090000 counts as octal, or a value that is no limit stops or never ends an export
test('DW_HANDOUT_PAGE_LIMIT_MS overrides input.json limits.pageMs and invalid values fall back to 30000 ms', async () => {
  // Arrange
  const scratch = makeHandoutScratch()
  twoPageRecord(scratch, 'limits')
  // Act
  const limits: Record<string, number | undefined> = {}
  for (const asked of ['90000', '090000', '', '0', '000', '-5', 'abc', '30.5', '9999999999']) {
    await scratch.start(['handout', 'limits'], { env: { DW_HANDOUT_PAGE_LIMIT_MS: asked } }).done
    limits[asked] = seenInput(scratch)?.limits.pageMs
  }
  // Assert
  expect(limits).toEqual({
    '90000': 90_000,
    '090000': 90_000,
    '': 30_000,
    '0': 30_000,
    '000': 30_000,
    '-5': 30_000,
    abc: 30_000,
    '30.5': 30_000,
    '9999999999': 30_000,
  })
})

/** A program on handout/Limits.swift: it ends with 1 at the first sentence that does not hold. */
const LIMITS = String.raw`import Foundation

func check(_ condition: Bool, _ label: String) {
    if !condition {
        FileHandle.standardError.write(Data("FAIL: \(label)\n".utf8))
        exit(1)
    }
}

check(defaultHudPageLimitMs == 30_000, "defaultHudPageLimitMs stays 30000")
check(parseLimitMs(nil, fallback: 30_000) == 30_000, "nil falls back to 30000")
check(parseLimitMs("", fallback: 30_000) == 30_000, "empty falls back to 30000")
check(parseLimitMs("90000", fallback: 30_000) == 90_000, "90000 parses")
check(parseLimitMs("090000", fallback: 30_000) == 90_000, "090000 parses")
check(parseLimitMs("0", fallback: 30_000) == 30_000, "0 falls back")
check(parseLimitMs("-1", fallback: 30_000) == 30_000, "negative falls back")
check(parseLimitMs("abc", fallback: 30_000) == 30_000, "non-digit falls back")
check(parseLimitMs("9999999999", fallback: 30_000) == 30_000, "10-digit falls back")

check(formatLoadAverage([]) == "load average unavailable", "empty samples report unavailable")
check(formatLoadAverage([6.4, 5.12, 4.3]) == "load average 6.40 5.12 4.30", "3 samples format with 2 decimals")
let liveLoad = currentLoadAverage()
let loadPattern = "^load average [0-9]+\\.[0-9]{2} [0-9]+\\.[0-9]{2} [0-9]+\\.[0-9]{2}$"
check(liveLoad.range(of: loadPattern, options: .regularExpression) != nil, "live load average formatted: \(liveLoad)")

let pageMsg = pageRenderTimeoutMessage(page: 15, limitMs: 30_000)
check(pageMsg.contains("page 15 did not finish rendering within 30 s"), "page timeout wording: \(pageMsg)")
check(pageMsg.contains("page render limit hit"), "page timeout names limit hit: \(pageMsg)")
check(pageMsg.contains("load average "), "page timeout includes load average: \(pageMsg)")

let verifyMsg = verifyOpenTimeoutMessage(limitMs: 30_000)
check(verifyMsg.contains("the finished Handout did not open within 30 s"), "verify timeout wording: \(verifyMsg)")
check(verifyMsg.contains("page render limit hit"), "verify timeout names limit hit: \(verifyMsg)")
check(verifyMsg.contains("load average "), "verify timeout includes load average: \(verifyMsg)")

let runMsg = runTimeoutMessage(limitMs: 600_000)
check(runMsg.contains("the export took longer than 600 s"), "run timeout wording: \(runMsg)")
check(runMsg.contains("run limit hit"), "run timeout names limit hit: \(runMsg)")
check(runMsg.contains("load average "), "run timeout includes load average: \(runMsg)")

let hudMsg = hudRenderTimeoutMessage(page: "pages/001.html", limitMs: 90_000)
check(hudMsg.contains("pages/001.html did not report within 90 s"), "hud timeout wording: \(hudMsg)")
check(hudMsg.contains("page render limit hit"), "hud timeout names limit hit: \(hudMsg)")
check(hudMsg.contains("load average "), "hud timeout includes load average: \(hudMsg)")
`

// Value: protects=an export that hits a limit says which one, and how busy the Mac was
//   fails_when=a message of handout/Limits.swift loses its limit or the load; seam=Limits.swift alone, without WebKit
//   no_claim=that the limits end a render (src/handout/webkit)
test('handout timeout diagnostics report the limit hit and live load average, and default to 30 s', () => {
  // Arrange
  const scratch = makeScratch()
  const main = scratch.writeAt(path.join(scratch.folder, 'limits/main.swift'), LIMITS)
  const program = path.join(scratch.folder, 'limits/check')
  const limits = path.join(scratch.plugin, 'handout/Limits.swift')
  // Act
  execFileSync('swiftc', ['-swift-version', '5', limits, main, '-o', program])
  const { status, stderr } = spawnSync(program, { encoding: 'utf8' })
  // Assert
  expect(stderr).toBe('')
  expect(status).toBe(0)
})
