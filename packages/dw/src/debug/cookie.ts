import { isatty } from 'node:tty'

import type { Dw } from '../dw.ts'
import { die } from '../exit.ts'
import { readInputLine } from '../os/stdin.ts'
import { journal } from '../record/store.ts'
import { gate } from '../session/gate.ts'
import { browserIn, browserRuns } from './browser.ts'
import { runDebug } from './program.ts'

const USAGE =
  'usage: dw debug cookie <name>[=<value>] --url <url> [--session <name>] (without =<value>, the value comes from standard input)'

/** What dw debug cookie was asked. */
interface CookieAsk {
  name: string
  /** Undefined when it comes from standard input */
  value: string | undefined
  url: string
  session: string
}

/**
 * `dw debug cookie <name>[=<value>] --url <url> [--session <name>]`: sets one cookie in the browser of the page it is for,
 * such as Xdebug's trigger cookie.
 *
 * That is the Chrome of the session whose page has the origin of --url (or of --session), else the one Debug browser there
 * is. The value may be a credential: it goes to that one browser, and no message and no journal names it.
 */
export async function cookie(dw: Dw, args: string[]): Promise<number> {
  const { name, value: given, url, session } = cookieAsk(args)
  const value = given ?? (await valueFromInput(name))
  await gate(dw)
  // One read, one target: packages/debug names the browser once
  const target = await runDebug(dw, [
    'cookie-target',
    '--url',
    url,
    ...(session === '' ? [] : ['--session', session]),
  ])
  if (target.status !== 0) return 1
  const browser = browserIn(JSON.parse(target.stdout))
  if (!browser || !(await browserRuns(dw, browser))) {
    dw.err(
      `dw: DEBUG_BROWSER the Debug browser no longer runs on port ${browser?.port ?? '?'}: attach the page session again (dw debug attach), then set the cookie\n`,
    )
    return 1
  }
  // --pid: packages/debug asks the browser on the port for its process before it sends the cookie, so a browser that took
  // the port since this look gets nothing
  const place = ['--url', url, '--port', browser.port, '--pid', browser.pid]
  const set =
    given === undefined
      ? // Handed on through standard input too: the process list shows the arguments of Node
        await runDebug(dw, ['cookie', name, ...place], { input: value, stdout: 'inherit' })
      : await runDebug(dw, ['cookie', `${name}=${given}`, ...place], { stdout: 'inherit' })
  if (set.status !== 0) return 1
  journal(dw, `🍪 Debug browser に cookie「${name}」を設定`)
  return 0
}

function cookieAsk(args: readonly string[]): CookieAsk {
  let pair = ''
  let url = ''
  let session = ''
  for (let at = 0; at < args.length; at++) {
    const word = args[at]!
    if (word === '--url') url = args[++at] || die('--url needs an address')
    else if (word.startsWith('--url=')) url = word.slice('--url='.length)
    else if (word === '--session') session = args[++at] || die('--session needs a session name')
    else if (word.startsWith('--session=')) {
      // An empty name is no name: left as it is, dw would pick the browser by itself
      session = word.slice('--session='.length) || die('dw debug cookie: --session needs a session name')
    } else if (word.startsWith('-')) {
      // Named without what follows its =: `-SID=<value>` is a cookie mistyped, and its value may be a credential
      die(`dw debug cookie: no such option: ${word.split('=', 1)[0]}`)
    } else if (pair !== '') die(USAGE)
    else pair = word
  }
  const equals = pair.indexOf('=')
  const name = equals === -1 ? pair : pair.slice(0, equals)
  if (name === '' || url === '') die(USAGE)
  return { name, value: equals === -1 ? undefined : pair.slice(equals + 1), url, session }
}

/**
 * The first line of standard input, read before anything else can: a credential then is no argument of dw or of Node.
 *
 * A terminal would wait for typing, before the gate, and show what is typed: it is refused.
 */
async function valueFromInput(name: string): Promise<string> {
  if (isatty(0)) {
    die(
      `dw debug cookie: the value of ${name} comes from standard input, and that is a terminal: pipe it in (printf '%s' "$value" | dw debug cookie ${name} --url …), give a file (< file), or give ${name}=<value>`,
    )
  }
  return (
    (await readInputLine()) ||
    die(
      `dw debug cookie: no value on standard input for the cookie ${name} (pipe it in, or give ${name}=<value>)`,
    )
  )
}
