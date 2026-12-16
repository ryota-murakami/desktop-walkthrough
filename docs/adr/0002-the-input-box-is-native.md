# The Input box is the HUD's own text view; the Mirror's page only shows

The Mirror's Input box was a `<textarea>` in the Mirror's page. On a busy Mac a key took seconds to show and text was lost (issue 98). We decided on 2026-12-16 to make the box a native text view in the HUD's process (`hud/InputBox.swift`), under the page and under the older feed alike, and to take the box out of the page.

A key into the page crosses two processes: the HUD takes the event, WebKit hands it to the page's process, the page draws its frame, and the frame comes back. Each of them waits for a processor when the Mac is busy. `scripts/hud-typing-bench` measured it on the real HUD in the macOS VM (6 cores, a Transcript of 94 Rows, 36 keys a row; median / 95th percentile / worst, in ms):

| Typing                              | The page's box, idle | The page's box, Mac busy | The HUD's own field, idle | The HUD's own field, Mac busy |
| ----------------------------------- | -------------------- | ------------------------ | ------------------------- | ----------------------------- |
| Plain keys                          | 15 / 17 / 49         | 167 / 263 / 995          | 2 / 14 / 36               | 58 / 160 / 646                |
| Japanese (`nihongo`, Space, Return) | 14 / 18 / 43         | 476 / 986 / 1224         | 4 / 19 / 39               | 218 / 418 / 894               |

Under that load the page's process got 2 to 5 % of a processor. A text view in the HUD's own process needs the HUD's main thread alone.

## Considered options

- **Keep the box in the page and make the page cheaper**: the page's cost was not the cause. With a Transcript in the shape of a real walkthrough a rewrite costs the page 5 to 25 ms, and an idle key 15 ms; the wait is for a processor, in two processes.
- **Raise the priority of the page's process**: a visible page already runs at the priority of an app in front (measured: 47). There is nothing higher to ask for.
- **A native text view in the HUD** (chosen): one process, the system's own text editing (input methods, dictation, undo), and the text is the HUD's to keep.
- **A window of its own for the box**: asked for in the issue as an alternative. The box is enlarged by its grip and moves with the Mirror, which gives the place and the size without a second window to manage.

## Consequences

- The page no longer tells the HUD anything but `ready` (`pageMessageSchema`), and the HUD's hint row is the one place that names the box's keys: the page's footer leaves out the terminal's hints about its own input.
- The box's rules (what Return, Esc, Up and Down do, which hint shows, how many lines, when the Draft is written) are plain functions in `hud/InputBoxRules.swift`, held by unit tests; real keys and the system's Japanese input method are held by the Mirror's pointer check.
- The Draft is kept on disk (`mirror-draft.txt`) and is there again after a restart of the HUD. One HUD runs on one state folder (`hud.lock`), so two HUDs never write the same Draft. A HUD that cannot take the lock (the file cannot be opened or locked) still starts, and keeps no Draft on disk: it neither reads, writes nor removes the file, and its box says the Draft is not saved. The file holds the user's own text with secret-shaped values masked (`maskCodeSecrets`), mode 0600, and nothing of it reaches `hud.log`, a Walkthrough Record or a Handout.
- A page and a HUD are made for each other. A HUD that runs keeps the page it was built for until the next `dw start` (`sync_mirror_page` in `scripts/dw`).
- The box no longer looks like the terminal's input: it is a native box on an opaque ground, in the Explainer's text size.
