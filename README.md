# desktop-walkthrough

Narrated macOS desktop walkthrough plugin for Claude Code that operates real apps while an on-screen HUD explains each step.

> **A personal plugin.** It is built for one user, ryotamurakami, on one Mac (the one [references/this-mac.md](references/this-mac.md) describes). Nothing here is written, tested or supported for another person or another machine.

## Install

In Terminal, install the plugin from GitHub. If Claude Code reads the plugin from a folder now (`claude plugin list --json` prints `readFromFolder`), run `claude plugin marketplace remove desktop-walkthrough` first.

```sh
claude plugin install desktop-walkthrough --marketplace https://github.com/ryota-murakami/desktop-walkthrough.git
```

Then turn on auto-update, which is off for a marketplace like this one: in a Claude Code session run `/plugin`, open the **Marketplaces** tab, select `desktop-walkthrough` and turn auto-update on.

A new session runs the copy in `~/.claude/plugins/cache/desktop-walkthrough/desktop-walkthrough/<version>/`. An open one loads it at `/reload-plugins`. Run `/dw` with the task.

What is merged into `main` arrives under a new version. Merges that land close together can share one. `scripts/plugin-update` brings it at once, and auto-update within ten minutes of a session's first message. To try a branch or go back to an earlier version, see [The Installed Plugin](CLAUDE.md#the-installed-plugin).

## Change it while you use it

A small change, such as a line of a guide that [scripts/rules](scripts/rules) lists, reaches the session you are in:

1. Merge it into `main`. The workflow `plugin-version` raises the version.
2. Run `scripts/plugin-update`. It waits for that version and ends once Claude Code has it.
3. Type `/reload-plugins` in the session. In a walkthrough, the plugin hands Claude the new version's rules when the next turn starts, or before its next action on an app.

A change to the HUD itself shows at the next `dw go`.

## Usage

SessionStart runs `scripts/dw build --background` to compile the HUD and fetch the Explainer libraries, unless a HUD runs. Run `scripts/dw doctor` to check the paths in [scripts/tools](scripts/tools). When a program moves, change that file in a pull request.

- **Start**: run `/dw` or ask the agent to demonstrate a workflow.
- **How it explains**: the agent writes a few words beside each thing while the screen moves, and goes on by itself. **Settings card → 説明** switches the three surfaces that explain, at once: `Explainer` (on as installed), `Note` (off) and `Annotation`, those few words themselves (on). With all three off the explanation stands in the Mirror. In a walkthrough about code the agent may ask whether `Note` shows beside the lines too, until that walkthrough ends. A Dialog asks one short thing, only when a choice is yours.
- **Shortcuts**: `⌃⌥⌘S` stops the agent (opens Mirror and focuses Input box), `⌃⌥⌘M` summons Mirror, right `⌘+⌥` hides/restores HUD, `scripts/dw end` quits.
- **Default Layout**: applied on first launch (pins Status bar under the menu bar and clears other surfaces); apply it again or turn it off (`解除（前の配置に戻す）`: the surfaces go back where they were before) in **Settings card → Layout**, or reset the bar into it in **Settings card → Status bar**.
- **Acting cues & HUD settings**: while acting, a glowing blue Screen border, `Claude using Mac` plate (Compact acting mark on narrow/notched bars), and VoiceOver handoffs signal control (`Claude preparing` shows between stretches without border or Stop); all options live in **Settings** (`~/.local/state/desktop-walkthrough/settings.json`), the strength of the border's light and of the Status bar's flash among them.

## Features

### Status bar, Dialog & Key display

Default Layout bar (Dark Mode, Liquid Glass, Menu bar item), a Dialog that asks a question, and Key display.

![HUD overview](docs/images/hud-overview.jpg)

### Acting cues & Screen border

Glowing blue Screen border and `Claude using Mac` plate beside the Stop button (`Claude preparing` shows between stretches without border or Stop).

![Acting bar](docs/images/acting-bar.png)

### Conversation Mirror

Real-time terminal redraw with tool calls, spinner and auto-scroll, over a native Input box: input methods, a Draft kept across restarts.

![Conversation Mirror](docs/images/mirror.png)

### Explainer & debugger-style Values

Numbered Markdown + Mermaid pages with Reading marks and inline variable values excluded from copy/selection.

![Explainer](docs/images/explainer.png)

### Code preview

Hover or pin up to 4 code panels beside the Explainer or a Note, with linked-line markers, copy button, inline values, and buttons that open the local file in a running editor. A click on a code link opens its file in the first of those editors when the file is on this Mac, else on GitHub.

![Code preview](docs/images/code-preview.png)

### Diff Walkthrough

`dw diff` puts a pull request's Diff beside the app: after each action a Diff page shows the files it uses, one by one, with a count of the files seen so far.

### Handout export

`dw handout` exports a recorded walkthrough into one offline HTML file with TOC, diagrams, secret scan, and inline values.

![Handout](docs/images/handout.png)

### Debugger Pauses

`dw debug` pauses PhpStorm's own debugger at breakpoints and shows each Pause three ways at once: the IDE at the paused line, the browser at that moment, and a Note with the line's real values. See [references/debug.md](references/debug.md).

---

Requirements, Default Layout rollback, and development guide: [CLAUDE.md](CLAUDE.md) (symlinked as [AGENTS.md](AGENTS.md)).
