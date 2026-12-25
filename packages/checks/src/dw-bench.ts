import { ending } from './gui/ending.ts'
import { runBench } from './bench/bench.ts'

// dw-bench — how long the owner waits, measured the same way every time (issue 80).
//
// Two modes. Without --session it is the commands' share: one short walkthrough with no model in it, on the real
// HUD, the Bridge's lines written here. With --session a real Claude Code session is the agent. Both read the
// result with dw timing, and both print where a wait went (model, other tools, WebKit, dw + HUD).
//
//   scripts/dw-bench [--pause] [--runs N] [--out DIR] [--press click|file]
//   scripts/dw-bench --session [--playground] [--runs N] [--model MODEL] [--effort LEVEL] [--read SECONDS] [--out DIR]
//                    [--press click|file]
//
// --pause prepares an idle dw pause against the stand-in IDE instead of a Note in command mode. --playground (session
// mode) presses Playground on the first reading card of each run before its 次へ. The agent arms the card again with the
// page prepared for it, and dw shows that page at 次へ. A run whose first 次へ was not prepared fails and says so. The
// table lists the samples of that first 次へ on a line of their own (issue 80, acceptance 7). A page that comes up with
// a problem is on screen and ends its wait, so a line under the table says how many pages did.
// --model is the session's model (default opus) and --effort is CLAUDE_CODE_EFFORT_LEVEL (default max). --read is
// how long the bench reads the first page before it presses 次へ (default 20). --runs is the measured runs after
// one warm-up (default 10). The warm-up has no session in either mode: it builds what is missing, and its page
// has a diagram. DW_BENCH_FIRST_S (default 300) and DW_BENCH_LATER_S (default 180) are the step limits;
// DW_BENCH_NO_WARMUP=1 skips the warm-up (the check that a session which never answers leaves nothing running).
//
// Session mode takes the keyboard and the pointer. It runs only where
// ~/.config/desktop-walkthrough/screen-checks-here exists, and starts nothing otherwise. The mode without a
// session keeps its own guard: it refuses while a walkthrough's HUD runs, and it needs a screen session. Either mode
// waits up to DW_GUI_LOCK_WAIT seconds (600) for another GUI check on this desktop to end (gui/lock.ts), and is
// not run after that.
//
// Exit: 0  every measured row within its limit at the 95th percentile (session mode also: dw + HUD at most 1 s
//          in every sample, and every run gave its samples)
//       1  a limit was missed, a run failed, or a row has the wrong samples
//       2  not run
process.exit(await ending(runBench)(process.argv.slice(2)))
