# Developing the skill

Read the file of what you change, before you change it. Every test says itself what it protects: `scripts/hud-cases W41`, `scripts/hud-cases --grep <words>`.

| Before you change | Read |
| --- | --- |
| anything: which file does what, how to build and try it, which check to run, how `scripts/dw-check` is cut into sections | [docs/development/loop.md](../docs/development/loop.md) |
| the Status bar, the border, the acting label, the Mirror and its Input box, a Prompt card, the timing log, `scripts/dw-bench` | [docs/development/acting-ui.md](../docs/development/acting-ui.md) |
| the Code preview, the Explainer, a Note, code links | [docs/development/code-preview.md](../docs/development/code-preview.md) |
| Default Layout, the bar's place and size, a first launch | [docs/development/layouts.md](../docs/development/layouts.md) |
| something that touches macOS, WebKit, Claude Code's hooks or an IDE, or when a check fails without a reason you see | [docs/development/pitfalls.md](../docs/development/pitfalls.md) |
| the text of `SKILL.md` or `references/` | [docs/development/editing-the-manual.md](../docs/development/editing-the-manual.md) |

A pointer to a section names the file and the heading, as in `docs/development/pitfalls.md, "Things that bit"`. `scripts/check` fails on one that points at nothing.
