# desktop-walkthrough

Narrated macOS desktop walkthrough plugin for Claude Code that operates real apps while an on-screen HUD explains each step.

> **A personal plugin.** It is built for one user, ryotamurakami, on one Mac (the one [references/this-mac.md](references/this-mac.md) describes). Nothing here is written, tested or supported for another person or another machine.

## Install

In Terminal, install the plugin and switch its marketplace to the checkout on this Mac. In an open Claude Code session, run `/reload-plugins` after installation.

```sh
claude plugin install desktop-walkthrough --marketplace ryota-murakami/desktop-walkthrough
claude plugin marketplace add "$HOME/repository/desktop-walkthrough"
```

Run `/desktop-walkthrough:desktop-walkthrough` with the task. For live edits on this Mac and a check that the hooks run, see [Local Dev Linking](CLAUDE.md#local-dev-linking).

## Usage

SessionStart runs `scripts/dw build --background` to compile the HUD and fetch the Explainer libraries. Run `scripts/dw doctor` to check the paths in [scripts/tools](scripts/tools). Update that file when a program moves.

- **Start**: run `/desktop-walkthrough:desktop-walkthrough` or ask the agent to demonstrate a workflow.
- **Shortcuts**: `⌃⌥⌘S` stops the agent (opens Mirror and focuses Input box), `⌃⌥⌘M` summons Mirror, right `⌘+⌥` hides/restores HUD, `scripts/dw end` quits.
- **Default Layout**: applied on first launch (pins Status bar under the menu bar and clears other surfaces); apply it again or turn it off (`解除（前の配置に戻す）`: the surfaces go back where they were before) in **Settings → Layout**, or reset the bar into it in **Settings → ステータスバー**.
- **Acting cues & HUD settings**: while acting, a glowing blue Screen border, `Claude using Mac` plate (compact blue mark on narrow/notched bars), and VoiceOver handoffs signal control (`Claude preparing` shows between stretches without border or Stop); all options live in **Settings** (`~/.local/state/desktop-walkthrough/settings.json`).

## Features

### Status bar, Prompt card & Key display

Default Layout bar (Dark Mode, Liquid Glass, Menu bar item), a Prompt card that asks a question, and Key display.

![HUD overview](docs/images/hud-overview.jpg)

### Acting cues & Screen border

Glowing blue Screen border and `Claude using Mac` plate beside the Stop button (`Claude preparing` shows between stretches without border or Stop).

![Acting bar](docs/images/acting-bar.png)

### Conversation Mirror

Real-time terminal redraw with tool calls, spinner and auto-scroll, over a native Input box: input methods, a Draft kept across restarts.

![Conversation Mirror](docs/images/mirror.png)

### Explainer & debugger-style Values

Numbered Markdown + Mermaid pages with reading checkmarks and inline variable values excluded from copy/selection.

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
