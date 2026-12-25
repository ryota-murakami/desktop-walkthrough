import { runCall } from './call.ts'
import { createDw } from './dw.ts'

/** The environment as the caller of scripts/dw had it: the launcher names Node's version for this process alone. */
function callerEnvironment(): Record<string, string | undefined> {
  const { VP_NODE_VERSION: _pinned, DW_CALLER_NODE_VERSION: callers, ...env } = process.env
  if (callers) env['VP_NODE_VERSION'] = callers
  return env
}

process.exit(await runCall(createDw(callerEnvironment()), process.argv.slice(2)))
