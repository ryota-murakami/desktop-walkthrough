# Handout rules and troubleshooting

The contract of `dw handout`: for when an export fails, before you write audience markers, and before a page embeds images.

## Export flow and file safety

```bash
$DW handout                          # the running walkthrough's record, else the last one → <record>/handout.html
$DW handout <record> --out <path>    # another record (dw records lists them), another file
```

`dw handout` reads the record's pages, checks them, renders them in a concealed WebKit view, re-opens the finished file under its own CSP to confirm it works, and only then publishes it (seconds for a dozen pages; up to 10 minutes for many pictures). Run it as a background command and read its last line so a long export is never cut off by a tool call's time limit.

- A replaced Handout keeps its permissions, group, and ACL (a new one gets what any new file in its folder gets) and its Finder tags when they can be copied (a warning reports when they could not). Nobody else can read the file while it is written; if `dw` is stopped mid-export, the renderer stops too and writes nothing.
- On volumes without atomic renames (exFAT, some network shares), it writes only to a new path.
- On success it prints `handout: written <path> (N pages, M diagrams, K warnings)` (exit `0`) and appends a line to the record's `journal.md`.
- The output works offline in any browser, with the pages in the Explainer's order and look: paging, `#N` links, table of contents, zoom, copying code, printing every page. Send `handout.html`; `handbook.md` is the raw Markdown of every page. Image pixels are not scanned; review every screenshot before sharing.
- A file that is not a Handout is never replaced at either path.

## Audience markers

A page can hold text for one audience only, between two lines that hold nothing but the marker at column 0:

```markdown
<!-- hud-only -->
右の画面で、いま開いたファイルを見てください。
<!-- /hud-only -->
<!-- handout-only -->
この手順は PhpStorm で行いました。
<!-- /handout-only -->
```

- The HUD omits `handout-only` blocks and the Handout omits `hud-only` ones; markers inside fenced code or inline code spans (`` `<!-- hud-only -->` ``) render as code.
- A mismatched marker or alternate spelling (`<!--hud-only-->`, uppercase, trailing text) stops `$DW explain` with its line number and changes nothing.
- A marker hidden from the line filter (indented inside a list item, or after a code fence ended inside a list) stops export with `HANDOUT_MARKER`.
- HUD-specific phrasing (「Explainer」「読んだ ▼」) outside `hud-only` or inside `handout-only` emits a warning with its line number (does not stop export): move it into `hud-only` or reword, then re-export.
- A page whose only heading is `hud-only` is titled 「ページ N」 in the Handout.

## What a Handout carries

- **Pages**: the walkthrough's own, in order. A page stacked over another (`dw explain --over`) answers what the user did not know and stays out: `handout: left out, …` names each by its number. To hand one over too, show it as a page of its own first, while that record is being recorded (`$DW go "<record>"` takes an earlier one up): `$DW explain <record>/pages/NN-….md`.
- **Images**: `![…](…)`, `<img>`, and inline SVG `<image>` are embedded from local files relative to the record's `pages/`, absolute paths, or local `file://` URLs. Limits: up to 20 MB each and 100 MB total; bytes must sniff as PNG, JPEG, GIF, WebP, AVIF, or SVG regardless of extension and decode cleanly in the finished file. `srcset` attributes are dropped.
- **Disallowed assets**: videos, audio, CSS `url(…)` / `image-set(…)` / `@import`, inline SVG `<use>` or external/data `<feImage>` stop export with `HANDOUT_IMAGE`.
- **Links & styles**: links to local files on this Mac emit a warning (colleagues cannot open them). Page `<style>` blocks are stripped so no page restyles another; inline `style` attributes stay.
- **Secret scan**: checks what the Handout's audience reads of each page (a `hud-only` block is left out: the user sees it, the Handout does not carry it), titles, section names, images (SVG text raw & decoded, embedded SVG images, PNG/JPEG/GIF/WebP/font metadata including decoded XMP and inflated compressed text), and rendered HTML (entities like `&amp;`; `<template>` is stripped). Findings report `page N:LINE` and shape name, never file name or secret value. Image pixels (e.g. a token visible in a screenshot) are not OCR'd; review every screenshot before sharing. The lines of a Diff page's diffs come from the pull request, so a secret shape in them is masked in the Handout with a warning, and a diff that holds one over several lines is left out; the title, spec and roles the agent wrote are scanned like any text.

## Error codes

A failure exits `1` with one of these codes, writes nothing and never replaces a file that is not a Handout.

| Code | Cause | Fix |
| --- | --- | --- |
| `HANDOUT_EMPTY` | record has no pages | show pages with `$DW explain` while recording, or pass another record name from `$DW records` |
| `HANDOUT_RECORD` | concurrent change, unreadable/duplicate page, a page that is no UTF-8 text, symlink/pipe/folder, hidden `.NN.aside.*`, or a disk or state folder that takes no file (the line says why) | re-run once no page is being written; check permissions and free space; save the page as UTF-8; keep one plain file per page number under `pages/`; remove symlinks, pipes, folders, line-break filenames and leftover hidden `.N.clearing.*` files; rename a hidden `.NN.aside.*` file to `NN-<title>.md` when `pages/` has no page of that number (it can be the only copy), else remove it |
| `HANDOUT_MARKER` | mismatched, malformed, or list-nested audience marker (`page N:LINE`) | fix the markers in `pages/NN-*.md`: each on its own line at column 0; if that record is running, refresh its HUD copy with `$DW explain <file> --page N --record <record-name>` |
| `HANDOUT_VENDOR` | Explainer library missing, changed, or failed to load | run `$DW doctor` and check the network, so `dw` can fetch the pinned vendor libraries |
| `HANDOUT_SECRET` | secret shape in source, title, section, image/metadata, or rendered HTML | move the value into a `hud-only` block (the HUD still shows it) or remove it from the page; for a picture, re-save it without metadata; then re-export |
| `HANDOUT_DIAGRAM` | diagram failed to render or lay out | fix the Mermaid diagram at the reported line; run `$DW doctor` if every diagram fails |
| `HANDOUT_OVERFLOW` | diagram label overflows its Mermaid box | remove the inline style that changes the diagram's text size, or shorten the label |
| `HANDOUT_IMAGE` | missing/remote/invalid/oversized image, media, CSS `url()`, or `<use>`/`<feImage>` | point at a valid local PNG/JPG/GIF/WebP/AVIF/SVG under 20 MB (100 MB total); replace video, audio and CSS `url()` with static images; inline SVG `<use>`/`<feImage>` |
| `HANDOUT_TEMPLATE` | `explainer/page.html` missing reading-marks markers | skill bug: report with the full message; nothing was published |
| `HANDOUT_VERIFY` | finished Handout lost diagram labels or controls under CSP | skill bug: report with the full message; nothing was published |
| `HANDOUT_RENDERER` | renderer failed, timed out (30 s/page, 10 min total), or crashed | inspect the log path printed, run `$DW doctor`, and test hanging pages with `$DW explain` |
| `HANDOUT_OUT_EXISTS` | `--out` is a dir/symlink/pipe, non-Handout file, or unwritable | choose another regular file path for `--out` (never a directory, symlink, pipe, or non-Handout file) |
