# shellcheck shell=bash
# The part of scripts/qa-vm that runs inside the VM: bash reads it from its standard input, with the part's name and its
# arguments after it (guest in cua.ts). In shell because the first part, setup, runs in a VM that has no node yet.
set -u
tools="$HOME/qa-tools"
runs="$HOME/qa"
export PATH="$tools/bin:$PATH"
part="$1"
shift

# The ids of the processes that the run ID started and that are still there, a HUD that left its process group too: each
# has the run's name in its environment. awk gets it in no word of its own that reads the same
processes_of() { ps -axww -E -o pid=,command= | MARK="QA_VM_RUN=$1" awk '{ for (i = 2; i <= NF; i++) if ($i == ENVIRON["MARK"]) { print $1; next } }'; }

# End what the run ID left behind
end_processes() {
  local signal pids
  for signal in TERM KILL; do
    pids=$(processes_of "$1")
    [ -n "$pids" ] || break
    # shellcheck disable=SC2086 # one word per process
    kill "-$signal" $pids 2> /dev/null
    sleep 1
  done
}
clean() { end_processes "$1"; rm -rf "${runs:?}/$1"; }

# The copies of runs that were cut off from this Mac, with what still runs of them: a HUD of theirs would be on the
# screen of the next check. The lock on this Mac says that none of them is somebody's now, but for the run ID that calls
# this. A copy that is to stay (.keep: --keep, or out/ of a command that ended and did not reach this Mac) stays
sweep() {
  local folder
  for folder in "$runs"/*; do
    folder=$(basename "$folder")
    case "$folder" in "${1:-}" | "${1:-}.tgz" | '*') continue ;; *.tgz) rm -f "$runs/$folder"; continue ;; esac
    if [ -e "$runs/$folder/.keep" ]; then end_processes "$folder"; else clean "$folder"; fi
  done
}

version_of() { "$tools/bin/$1" --version 2> /dev/null | grep -oE '[0-9]+\.[0-9]+\.[0-9]+' | head -n 1; }
# Unpack the archive at URL, whose digest is SHA256, over ~/qa-tools
install() {
  echo "installing ${1##*/}"
  curl -sSfL "$1" -o "$tools/archive" && echo "$2  $tools/archive" | shasum -a 256 -c - > /dev/null &&
    tar -xf "$tools/archive" --strip-components 1 -C "$tools" && rm "$tools/archive" || { echo "qa-vm: $1 could not be installed" >&2; exit 1; }
}
granted() { agent-desktop permissions 2> /dev/null | jq -r --arg name "$1" '.data[$name].state // "unknown"'; }

case "$part" in
  setup)
    vm="$1" display="$2" node="$3" node_sha256="$4" gh="$5" gh_sha256="$6"
    shift 6
    for program in swiftc jq git "/Applications/Google Chrome.app"; do
      command -v "$program" > /dev/null || [ -e "$program" ] || { echo "qa-vm: the image has no $program any more: take another image" >&2; exit 1; }
    done
    # Heard on this Mac, whoever sleeps beside it. The VM forgets it at a restart
    osascript -e 'set volume output muted true'
    [ "$(osascript -e 'output muted of (get volume settings)')" = true ] || { echo "qa-vm: the VM's sound could not be muted" >&2; exit 1; }
    mkdir -p "$tools" "$runs" ~/.config/desktop-walkthrough
    # scripts/dw-bench runs its sessions only on a Mac with this mark
    touch ~/.config/desktop-walkthrough/screen-checks-here
    # macOS lets a program capture the screen for 30 days at a time and then asks in a dialog over it. Every command here
    # runs under Cua Spacesd.app: it gets the 100 years that the image gives macOS's own screen sharing
    python3 - << 'APPROVAL'
import datetime, os, plistlib, sys
path = os.path.expanduser("~/Library/Group Containers/group.com.apple.replayd/ScreenCaptureApprovals.plist")
approvals = plistlib.load(open(path, "rb")) if os.path.exists(path) else {}
if approvals.get("com.trycua.cua-env-driver", {}).get("kScreenCapturePrivacyHintPolicy") == 3153600000:
    sys.exit(0)
now = datetime.datetime.now()
approvals["com.trycua.cua-env-driver"] = {
    "kScreenCaptureAlertableUsageCount": 0, "kScreenCaptureApprovalLastAlerted": now, "kScreenCaptureApprovalLastUsed": now,
    "kScreenCapturePrivacyHintDate": now + datetime.timedelta(days=36500), "kScreenCapturePrivacyHintPolicy": 3153600000}
os.makedirs(os.path.dirname(path), exist_ok=True)
with open(path, "wb") as file:
    plistlib.dump(approvals, file)
sys.exit(10)
APPROVAL
    # 10: written now, and the program that reads it is started again. Any other status: a dialog would lie over the screen
    case $? in 0) ;; 10) killall replayd 2> /dev/null ;; *) echo "qa-vm: the leave to capture the screen could not be written in the VM" >&2; exit 1 ;; esac
    if [ ! -x "$tools/display" ]; then
      cat > "$tools/display.swift" << 'SWIFT'
import CoreGraphics
let screen = CGMainDisplayID()
let wanted = CommandLine.arguments.dropFirst().compactMap(Int.init)
if wanted.count == 2, let modes = CGDisplayCopyAllDisplayModes(screen, nil) as? [CGDisplayMode],
   let mode = modes.first(where: { $0.width == wanted[0] && $0.height == wanted[1] }) {
  var change: CGDisplayConfigRef?
  CGBeginDisplayConfiguration(&change)
  CGConfigureDisplayWithDisplayMode(change, screen, mode, nil)
  CGCompleteDisplayConfiguration(change, .permanently)
}
print("\(CGDisplayPixelsWide(screen))x\(CGDisplayPixelsHigh(screen))")
SWIFT
      swiftc "$tools/display.swift" -o "$tools/display" || exit 1
    fi
    if [ "$("$tools/display")" != "$display" ] && [ "$("$tools/display" "${display%x*}" "${display#*x}")" != "$display" ]; then
      echo "qa-vm: the VM's display does not take $display" >&2
      exit 1
    fi
    [ "$(version_of node)" = "$node" ] || install "https://nodejs.org/dist/v$node/node-v$node-darwin-arm64.tar.gz" "$node_sha256"
    [ "$(version_of gh)" = "$gh" ] || install "https://github.com/cli/cli/releases/download/v$gh/gh_${gh}_macOS_arm64.zip" "$gh_sha256"
    missing=()
    for package in "$@"; do
      program=$(basename "${package%@*}")
      [ "$(version_of "${program%-code}")" = "${package##*@}" ] || missing+=("$package")
    done
    if [ "${#missing[@]}" -gt 0 ]; then
      echo "installing ${missing[*]}"
      npm install -g --silent "${missing[@]}" || { echo "qa-vm: ${missing[*]} could not be installed" >&2; exit 1; }
    fi
    sweep
    # Both came with the image on 2026-12-24: every command runs under Cua Spacesd.app, which has them
    for permission in accessibility screen_recording; do
      [ "$(granted "$permission")" = granted ] || {
        echo "qa-vm: agent-desktop has no permission for $permission in the VM. By hand: cua sb view $vm, then System Settings -> Privacy & Security, turn Cua Spacesd on there, and run scripts/qa-vm up again" >&2
        exit 3
      }
    done ;;
  run)
    id="$1" keep="$2"
    shift 2
    sweep "$id"
    # A folder that is new: a copy somebody kept is not worked in, nor taken away
    mkdir "$runs/$id" && tar -xzf "$runs/$id.tgz" -C "$runs/$id" && rm "$runs/$id.tgz" && cd "$runs/$id" || exit 125
    # Now, as the connection may be gone at the end
    [ -z "$keep" ] || touch .keep
    # The checks ask Git which files there are
    { git init -q && git add -Af && git -c user.name=qa-vm -c user.email=qa-vm@example.invalid commit -qm "$id" && echo out/ >> .git/info/exclude && mkdir -p out; } || exit 125
    export QA_VM_RUN="$id"
    # scripts/tools holds this Mac's paths. The VM's programs are on PATH
    [ ! -f scripts/test-tools ] || export DW_TOOLS="$PWD/scripts/test-tools"
    if ! command -v "$1" > /dev/null; then echo "qa-vm: the copy and the VM have no command $1" >&2; echo 125 > .status; exit 125; fi
    # Its standard input is this script otherwise. Its status goes with out/: the one of the connection can be its own
    "$@" < /dev/null
    echo "$?" > .status
    # Until this Mac has out/ (clean)
    touch .keep ;;
  out)
    # shellcheck disable=SC2046 # one word or none
    cd "$runs/$1" && tar -cf - out $([ ! -e .status ] || echo .status) ;;
  home) echo "$HOME" ;;
  end) end_processes "$1" ;;
  # What the command started ends all the same
  keep) end_processes "$1"; touch "$runs/$1/.keep" ;;
  clean) clean "$1" ;;
  empty) for folder in "$runs"/*/; do [ ! -d "$folder" ] || clean "$(basename "$folder")"; done; rm -rf "${runs:?}" ;;
  status)
    echo "display:  $([ -x "$tools/display" ] && "$tools/display" || echo 'not set up')"
    echo "sound:    $([ "$(osascript -e 'output muted of (get volume settings)')" = true ] && echo muted || echo ON)"
    for program in node pnpm agent-desktop gh claude; do printf '%-9s %s\n' "$program:" "$(version_of "$program" | grep . || echo missing)"; done
    echo "sign-in:  $(command -v claude > /dev/null && claude auth status 2> /dev/null | jq -r 'if .loggedIn then "Claude Code" else "none" end' || echo 'none')"
    echo "copies:   $(ls "$runs" 2> /dev/null | paste -sd ' ' - | grep . || echo none)" ;;
esac
