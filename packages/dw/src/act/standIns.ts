import { chmodSync, rmSync } from 'node:fs'

import type { StandInHud } from '../testing/hud.ts'
import { eventually, type Outcome, type Running, type Scratch } from '../testing/scratch.ts'
import { walkthrough } from '../windows/standIns.ts'

/** A dw act up to its card. */
export interface Asked extends Running {
  /** The id of the card, undefined when dw act ended without one */
  card: string | undefined
}

/** Starts dw act and waits for its card, or for its end. */
export async function ask(scratch: Scratch, ...args: string[]): Promise<Asked> {
  const running = scratch.start(['act', ...args], { env: { DW_ASK_WAIT: '10' } })
  let hasEnded = false
  void running.done.then(() => (hasEnded = true))
  await eventually(() => cardOf(scratch) !== undefined || hasEnded)
  return { ...running, card: cardOf(scratch) }
}

/** The card of a demonstration that is on the HUD. */
function cardOf(scratch: Scratch): string | undefined {
  const { id } = JSON.parse(scratch.read('ask.json') ?? '{}') as { id?: string }
  return id?.startsWith('act-') ? id : undefined
}

/** The user presses 実演を始める, or 今はしない: the HUD takes the card and leaves the answer. */
export function press(scratch: Scratch, { card }: Asked, answer: 'ok' | 'no' = 'ok'): void {
  rmSync(scratch.at('ask.json'), { force: true })
  scratch.write(`ask-answer.${card}`, `${card} ${answer}`)
}

/** dw act from its first word to its last one, with the user's yes. MEANWHILE runs while the card is open. */
export async function act(
  scratch: Scratch,
  args: string[],
  meanwhile: () => void = () => {},
): Promise<Outcome> {
  const asked = await ask(scratch, ...args)
  if (asked.card === undefined) throw new Error(`no card came: ${asked.output()}`)
  meanwhile()
  press(scratch, asked)
  return asked.done
}

/** A window of the pretended Mac. The list of them is front to back. */
export interface PretendWindow {
  id: string
  app_name: string
  pid: number
  title: string
  /** The desktop it is on. The user sees one desktop at a time */
  desk: number
  /** Its desktop is the one the user sees */
  visible: boolean
  is_focused: boolean
  bounds: { x: number; y: number; width: number; height: number }
  /** The least width the app allows */
  takes?: number
  /** It is in full screen and takes no frame */
  fills?: boolean
  /** How much of a window under it it covers, in percent; 40 when left out */
  share?: number
}

/**
 * agent-desktop over windows.json. Each call that changes something is a line of `moves`, beside how long the request went
 * without a renewal (`request-ages`); then 25 s seem to have passed.
 *
 * `on-titles` runs before a list once the screen was looked over, `on-move` after each change.
 */
const AGENT_DESKTOP = `cd "$DW_HOME" || exit 1
[ "\${1:-}" != --headed ] || shift
if [ "\${1:-}" = list-windows ] && [ -e looked ] && [ -x on-titles ]; then ./on-titles; fi
# One list that leaves the window of a busy app out
if [ "\${1:-}" = list-windows ] && [ -e leaves-out ]; then
  jq -c --arg id "$(cat leaves-out)" '{ok: true, data: map(select(.id != $id))}' windows.json; rm leaves-out; exit 0
fi
change() { jq -c "$@" windows.json > windows.part && mv windows.part windows.json; }
case "$1" in
  list-windows) jq -c --arg app "\${3:-}" '{ok: true, data: map(select($app == "" or .app_name == $app))}' windows.json; exit 0 ;;
  list-displays) echo '{"data":[{"is_primary":true,"bounds":{"width":1728,"height":1117}}]}'; exit 0 ;;
  snapshot) jq -c '{data: ([.[].app_name] | unique | map({name: ., ref_id: ("@" + .)}))}' windows.json; exit 0 ;;
esac
echo "$*" >> moves
[ ! -f bridge/demonstration ] || echo "$(( $(date +%s) - $(stat -f %m bridge/demonstration) ))" >> request-ages
touch -c -t "$(date -v-25S +%Y%m%d%H%M.%S)" bridge/demonstration
case "$1" in
  # A window of another desktop is out of reach by its id. The first Dock icon with an app's name is its first process: it
  # goes to the desktop of that one's first window, or on to its next desktop when it is in front, and brings all of its
  # windows there forward
  focus-window)
    [ "$(jq -r --arg id "$3" '.[] | select(.id == $id).visible' windows.json)" = true ] || exit 1
    change --arg id "$3" '([.[] | select(.id == $id)] + [.[] | select(.id != $id)]) | map(.is_focused = (.id == $id))' ;;
  click)
    # @e2 is an element of a window, which changes no window
    [ "$2" = @e2 ] || change --arg app "\${2#@}" '([.[] | select(.app_name == $app).pid] | min) as $pid
      | (first(.[] | select(.is_focused and .visible and .pid == $pid)).desk // 0) as $here
      | (first(.[] | select(.pid == $pid and .desk != $here)).desk // $here) as $desk | (map(.pid == $pid and .desk == $desk) | index(true)) as $front
      | (.[$front].id) as $id | ([.[] | select(.pid == $pid)] + [.[] | select(.pid != $pid)])
      | map(.visible = (.desk == $desk) | .is_focused = (.id == $id))' ;;
  resize-window|move-window) [ "$(jq -r --arg id "$3" '.[] | select(.id == $id).fills' windows.json)" != true ] || exit 1 ;;
esac
case "$1" in
  resize-window) change --arg id "$3" --argjson w "$5" --argjson h "$7" 'map(if .id == $id then .bounds.width = ([$w, .takes // 0] | max) | .bounds.height = $h else . end)' ;;
  move-window) change --arg id "$3" --argjson x "$5" --argjson y "$7" 'map(if .id == $id then .bounds.x = $x | .bounds.y = $y else . end)' ;;
esac
[ ! -x on-move ] || ./on-move "$@"
echo '{"ok":true}'`

/**
 * The windowless modes of the HUD's program, answered from windows.json: a window lies over another when it comes before it
 * there and their frames meet. The Explainer is in sight once the HUD was asked for the panel, at the frame it was asked
 * for.
 */
const HUD_PROGRAM = `cd "$DW_HOME" || exit 1
change() { jq -c "$@" windows.json > hud.part && mv hud.part windows.json; }
case "\${1:-}" in
  --leave-full-screen)
    echo "$*" >> moves
    change --arg id "$2" 'map(if .id == $id then del(.fills) else . end)'
    [ ! -x on-move ] || ./on-move "$@"
    exit 0 ;;
  # Over every window but the one in front. A window of the app in front comes over that one too, and takes the keyboard
  --raise-window)
    echo "$*" >> moves
    change --arg id "$2" '.[0] as $front | (.[] | select(.id == $id)) as $w | [.[] | select(.id != $id)] as $rest
      | if $w.pid == $front.pid then [$w] + $rest | map(.is_focused = (.id == $id)) else $rest[:1] + [$w] + $rest[1:] end'
    exit 0 ;;
  --show-window)
    echo "$*" >> moves
    jq -ce --argjson pid "$2" --arg title "$3" '[.[] | select(.pid == $pid and .title == $title)] | select(length == 1) | .[0]' windows.json > shown || exit 1
    change --slurpfile w shown '$w[0] as $w | [.[] | select(.id == $w.id)] + [.[] | select(.id != $w.id)]
      | [.[] | select(.pid == $w.pid)] + [.[] | select(.pid != $w.pid)]
      | map(.visible = (.desk == $w.desk) | .is_focused = (.id == $w.id))'
    [ ! -x on-move ] || ./on-move "$@"
    exit 0 ;;
  --windows-over)
    touch looked
    shift
    for target in "$@"; do
      case "$target" in
        w-*) jq -c --arg id "$target" 'def meet($a; $b): $a.x < $b.x + $b.width and $b.x < $a.x + $a.width;
          (map(.id) | index($id)) as $at | .[$at] as $w | {id: $id, onScreen: $w.visible, pid: $w.pid} + $w.bounds
          + {over: [.[:$at][] | select(.visible and meet(.bounds; $w.bounds)) | {id, app: .app_name, pid, layer: 0, share: (.share // 40)}]}' windows.json ;;
        *) if [ "$(cat explain/visibility-request 2>/dev/null)" = show ] && jq -e --arg id "$target" \\
             '(.explain | [.[0], 1117 - .[1] - .[3], .[2], .[3]] | join(",")) == ($id | split(":")[1])' place.json > /dev/null 2>&1; then
             jq -cn --arg id "$target" '($id | split(":")[1] | split(",") | map(tonumber)) as [$x, $y, $w, $h]
               | {id: $id, onScreen: true, pid: ($id | split(":")[0] | tonumber), x: $x, y: $y, width: $w, height: $h, over: []}'
           else jq -cn --arg id "$target" '{id: $id, onScreen: false}'; fi ;;
      esac
    done
    exit 0 ;;
esac`

const FILM: PretendWindow = {
  id: 'w-9',
  app_name: 'Video',
  pid: 9,
  title: 'a film',
  desk: 2,
  visible: true,
  is_focused: true,
  bounds: { x: 0, y: 0, width: 1728, height: 1117 },
}
const SHOP: PretendWindow = {
  id: 'w-1',
  app_name: 'Shop',
  pid: 11,
  title: 'Acme Shop',
  desk: 1,
  visible: false,
  is_focused: false,
  bounds: { x: 200, y: 100, width: 900, height: 700 },
}
const EDITOR: PretendWindow = {
  ...SHOP,
  id: 'w-2',
  app_name: 'Editor',
  pid: 12,
  title: 'Order.php',
  bounds: { x: 300, y: 90, width: 900, height: 700 },
}

/** A pretended Mac, whose user watches a film in full screen while the agent asks for a demonstration. */
export interface PretendMac {
  scratch: Scratch
  hud: StandInHud
  /** Puts these windows on it, front to back */
  put: (...windows: PretendWindow[]) => void
  windows: () => PretendWindow[]
  /** Has shell text run in the state folder after each change (`on-move`) or before the titles are read (`on-titles`) */
  on: (when: 'on-move' | 'on-titles', doing: string) => void
}

/**
 * The windows of three apps on two desktops: a film alone on the desktop the user sees, and the shop (w-1) and the editor
 * (w-2) on another one. The Status bar is in Default Layout, 60 to 1100 points.
 */
export function pretendMac(): PretendMac {
  const { scratch, hud } = walkthrough()
  scratch.write('bridge/state.json', '{"busy":true,"turnId":"one"}')
  scratch.write(
    'layout.json',
    JSON.stringify({ pid: process.pid, primary: true, top: 60, bottom: 1100, screen: [0, 0, 1728, 1117] }),
  )
  scratch.program('agent-desktop', AGENT_DESKTOP)
  scratch.placeHud(HUD_PROGRAM)
  const put = (...windows: PretendWindow[]): void =>
    void scratch.write('windows.json', JSON.stringify(windows))
  put(FILM, SHOP, EDITOR)
  return {
    scratch,
    hud,
    put,
    windows: () => JSON.parse(scratch.read('windows.json')!) as PretendWindow[],
    on: (when, doing) => chmodSync(scratch.write(when, `#!/bin/bash\n${doing}\n`), 0o755),
  }
}

export { EDITOR, FILM, SHOP }
