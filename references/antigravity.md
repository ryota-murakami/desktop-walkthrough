# Antigravity (Gemini) integration guide

`desktop-walkthrough` runs natively in both Claude Code and Antigravity from one repository.

## Operating on Antigravity

- **Tool names**: read `AskUserQuestion` as `ask_question`, `Bash` as `run_command`, `Read`/`Edit`/`Write` as `read_file`/`edit_file`/`write_file`.
- **Prepared steps**. Run `$DW wait-user --read "…" --until-answered --then pause …` in a background `run_command` (`WaitMsBeforeAsync: 500`). Read the command's result before acting again.
- **Idle HUD messages**: before ending a turn when the user may reply from the HUD Mirror (or click a timed-out prompt card), launch `$DW watch-inbox` as a background `run_command` (`WaitMsBeforeAsync: 500`). When the user submits a HUD message while idle, `watch-inbox` prints it and exits `0`, waking the session via Reactive Wakeup: re-arm it before the next idle pause.
- **The rules**: run `$DW go "<name>"` in a `run_command` of its own. On the first walkthrough in a conversation, the Bridge sends the rules as one user message on the next model request (the files `$DW rules` lists, including this guide). A second start in that conversation reuses the last Hand-over unless a new compaction has completed. A command that acts before that message is denied once: send it again. A subagent's command that acts is always denied: act from the main conversation. After a compaction, the bridge sees a completed `CHECKPOINT` in Antigravity's transcript and injects the rules again on the next model request. Time alone never triggers another message.
- **Bridge not loaded**: when `$DW go` reports no bridge, ask the user to enable `desktop-walkthrough` in Plugins Manager and start a new conversation, then carry on: the status bar and settings still work, while mirror/inbox/mid-command stop do not.

## Install in Antigravity

Link Antigravity to the checkout Claude Code reads. Both use the same HUD binary and Mirror page. Wait until the walkthrough ends before changing the installation. If the plugin path already holds a directory, move it aside first. Skip the link command if the link already points to the checkout.

```sh
mkdir -p ~/.gemini/config/plugins
ln -s ~/repository/desktop-walkthrough ~/.gemini/config/plugins/desktop-walkthrough
agy plugin validate ~/.gemini/config/plugins/desktop-walkthrough --json
agy plugin enable desktop-walkthrough
test ~/.gemini/config/plugins/desktop-walkthrough -ef ~/repository/desktop-walkthrough
```

After a merge, update the idle checkout. Start a new conversation after changing `hooks.json`. Run `$DW go "<name>"` and check that the next request includes the rules.

## How the Antigravity bridge works

Unlike Claude Code's in-process TypeScript hook module (`hooks/register.ts`), Antigravity executes synchronous shell hooks declared in root `hooks.json`:

1. **Fast-path wrapper (`scripts/agy-hook`)**: runs on `SessionStart`, `PreInvocation`, `PreToolUse`, `PostToolUse`, `PostInvocation`, and `Stop`.
   - Non-walkthrough sessions (when `bridge/owner` is absent or does not match `conversationId` / `rootConversationId`) exit in ~1 ms without launching Node.
   - `PreToolUse` and `PostToolUse` emit **empty stdout with exit `0`** on passthrough so Antigravity's own permission policy is never overridden or blocked.
2. **Bridge bundle (`packages/agy-bridge/dist/bridge.mjs`)**: committed single-file Node ESM bundle (no `node_modules` needed at runtime) that shares `hooks/commands.ts` (`waitsWhileTyping`) and `@dw/protocol` schemas:
   - Holds the commands that act on another app during `typing` (the rule Claude Code's hooks use: `waitsWhileTyping` in `hooks/commands.ts`; `dw say`, `dw step`, `dw explain` and `dw note` without `--code` run at once) and denies tools (`decision: "deny"`) when `bridge/stop` is `on`.
   - Applies `bridge/control.jsonl` and `bridge/inbox.jsonl` under kernel `flock(2)` (`bridge/bridge.lock`), injecting mid-turn HUD messages and feedback button presses in the user role via `PreInvocation` / `PostInvocation` `injectSteps` (with `Stop` returning a fixed `decision: "continue"` reason so the continuation `PreInvocation` delivers the prompt as a user message). A line from the Prompt card (`"card": true`: an answer nobody waited for, a feedback button) is dropped while `bridge/stop` is `on`, and the cursor moves past it: only a typed Prompt lifts Stop, as in Claude Code. A card's press dropped while Stop is on is listed in `bridge/inbox-failed.json`.
   - Converts Antigravity's `transcript_full.jsonl` into `@dw/protocol` `mirror-transcript.json`, `mirror-live.json`, and `feed.jsonl` (atomic renames; every text as it is, but for rows a conversation's cache built before issue 113, which keep their masks).
   - Skips subagents (`conversationId !== rootConversationId`).
3. **Idle HUD prompts (`dw watch-inbox`)**:
   - Because Antigravity has no external API to start a new turn in an idle GUI conversation (`agy -r` targets the separate `~/.gemini/antigravity-cli/` store), run `$DW watch-inbox` as a background `run_command` (`WaitMsBeforeAsync: 500`) before ending a turn when expecting HUD messages.
   - `watch-inbox` shares `bridge/bridge.lock`, `bridge/inbox.offset`, and `bridge/watch.gen` with the hooks: while `busy: true` it defers to hook injection; while `busy: false` it claims one new inbox batch, prints it to stdout, advances the offset, writes `bridge/ack`, and exits `0` — triggering Antigravity's Reactive Wakeup to resume the conversation.
   - Exit codes: `0` message delivered on stdout, `2` walkthrough/HUD ended or owner/generation changed, `75` timeout reached, `1` usage/runtime error.

## Known differences from Claude Code

- **Mid-stream stop**: Antigravity has no `turn.abort()` hook API. Pressing ⏹ Stop halts the next tool call (`PreToolUse` deny), next invocation (`terminationBehavior: "terminate"`), and running `dw` commands (`gate()` / `yield_to_user()`), but cannot cancel an in-flight model streaming chunk mid-response.
- **Tool-running state (`bridge/tool-running`)**: `PreToolUse` records active tool calls in `bridge/tool-running` and `PostToolUse` / `PreInvocation` / `Stop` clear them (advertising `tools: true` in `bridge/state.json`). Because Antigravity fires `PreToolUse` before its permission prompt (no separate `tool.run` hook), a tool waiting on a permission dialog appears as running rather than `考え中`.
- **Mirror granularity**: Mirror updates at each step boundary from `transcript_full.jsonl` (no character-by-character token streaming or terminal spinner animation).
