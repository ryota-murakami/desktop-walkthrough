import fs from "node:fs";
import { execFileSync } from "node:child_process";
import os from "node:os";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
// src/fs.ts
/**
* Shared state-folder paths and atomic file helpers for the Antigravity bridge.
*
* Why it exists: StatusHUD polls the state folder every 30–400 ms, so every write from the bridge
* uses temp-file + atomic rename to guarantee the HUD never reads a half-written JSON document.
*/
/** A HUD heartbeat older than this means the HUD is gone and its typing flag is stale. */
var HUD_STALE_MS = 8e3;
/**
* Resolve every file path shared between the Antigravity bridge, `scripts/dw`, and `StatusHUD`.
*
* @param customHome - Optional state directory override (defaults to `$DW_HOME` or `~/.local/state/desktop-walkthrough`).
* @returns Absolute paths for the state and bridge files.
*/
function resolvePaths(customHome) {
	let home;
	if (customHome && customHome.trim() !== "") home = customHome;
	else if (process.env.DW_HOME && process.env.DW_HOME.trim() !== "") home = process.env.DW_HOME;
	else home = path.join(os.homedir(), ".local", "state", "desktop-walkthrough");
	const bridge = path.join(home, "bridge");
	return {
		home,
		bridge,
		feed: path.join(bridge, "feed.jsonl"),
		state: path.join(bridge, "state.json"),
		inbox: path.join(bridge, "inbox.jsonl"),
		inboxOffset: path.join(bridge, "inbox.offset"),
		inboxFailed: path.join(bridge, "inbox-failed.json"),
		control: path.join(bridge, "control.jsonl"),
		controlOffset: path.join(bridge, "control.offset"),
		stop: path.join(bridge, "stop"),
		stopAt: path.join(bridge, "stop-at"),
		stopLock: path.join(bridge, "stop.lock"),
		stopLift: path.join(bridge, "stop-lift.json"),
		owner: path.join(bridge, "owner"),
		harness: path.join(bridge, "harness"),
		watchGen: path.join(bridge, "watch.gen"),
		log: path.join(bridge, "mod.log"),
		errors: path.join(bridge, "errors.txt"),
		status: path.join(home, "status.txt"),
		ask: path.join(home, "ask.json"),
		typing: path.join(home, "typing"),
		alive: path.join(home, "hud.alive"),
		toolClass: path.join(bridge, "tool-class"),
		toolRunning: path.join(bridge, "tool-running"),
		toolAt: path.join(bridge, "tool-at"),
		ack: path.join(bridge, "ack"),
		mirrorTranscript: path.join(bridge, "mirror-transcript.json"),
		mirrorLive: path.join(bridge, "mirror-live.json"),
		transcriptCache: path.join(bridge, "transcript-cache.json"),
		lock: path.join(bridge, "bridge.lock"),
		rules: path.join(bridge, "rules.json"),
		rulesCheckpoint: path.join(bridge, "rules-checkpoint.json"),
		rulesFailed: path.join(bridge, "rules-failed.json")
	};
}
/**
* Atomically replace `targetPath` with `content` via a sibling temp file and rename.
*
* @param targetPath - Destination file path.
* @param content - UTF-8 text to write.
* @param mode - Optional file permissions (default `0o600` for bridge files).
*/
function atomicWrite(targetPath, content, mode = 384) {
	const dir = path.dirname(targetPath);
	fs.mkdirSync(dir, { recursive: true });
	const tmp = `${targetPath}.tmp.${process.pid}.${Math.random().toString(36).slice(2, 8)}`;
	try {
		fs.writeFileSync(tmp, content, {
			encoding: "utf8",
			mode
		});
		fs.renameSync(tmp, targetPath);
	} catch (err) {
		try {
			fs.unlinkSync(tmp);
		} catch {}
		throw err;
	}
}
var EAGAIN_MAX_RETRIES = 200;
var EAGAIN_WAIT_MS = 5;
/**
* Write every UTF-8 byte of `text` to `fd`, looping across partial writes and transient `EAGAIN`/`EINTR`.
*
* Throws on a zero-byte write or unrecoverable error so callers never commit or acknowledge
* an incompletely published prompt or hook response.
*
* @param fd - Target file descriptor (e.g. `1` for stdout).
* @param text - UTF-8 string to write completely.
* @param writeFn - Optional writer override for deterministic unit tests.
*/
function writeAllSync(fd, text, writeFn = fs.writeSync) {
	const buf = Buffer.from(text, "utf8");
	let offset = 0;
	let eagainRetries = 0;
	const waitArr = new Int32Array(new SharedArrayBuffer(4));
	while (offset < buf.length) {
		let written;
		try {
			written = writeFn(fd, buf, offset, buf.length - offset);
		} catch (err) {
			const code = err?.code;
			if (code === "EINTR") continue;
			if ((code === "EAGAIN" || code === "EWOULDBLOCK") && eagainRetries < EAGAIN_MAX_RETRIES) {
				eagainRetries += 1;
				Atomics.wait(waitArr, 0, 0, EAGAIN_WAIT_MS);
				continue;
			}
			throw err;
		}
		if (written <= 0) throw new Error(`short write on fd ${fd}: wrote ${offset} of ${buf.length} bytes`);
		offset += written;
		eagainRetries = 0;
	}
}
/** Read trimmed UTF-8 text from `filePath`, or empty string when missing/unreadable. */
function readTrimmed(filePath) {
	try {
		return fs.readFileSync(filePath, "utf8").trim();
	} catch {
		return "";
	}
}
/** Parse a JSON file, returning `undefined` if missing or malformed. */
function readJson(filePath) {
	try {
		return JSON.parse(fs.readFileSync(filePath, "utf8"));
	} catch {
		return;
	}
}
/** True while a HUD is alive: it rewrites `hud.alive` every second. */
function isHudAlive(p, now = Date.now()) {
	try {
		return now - fs.statSync(p.alive).mtimeMs < HUD_STALE_MS;
	} catch {
		return false;
	}
}
/** True when `bridge/stop` is explicitly `"on"`. */
function isStopOn(p) {
	return readTrimmed(p.stop) === "on";
}
/**
* Recover a Stop even after a previous hook advanced control.offset.
* Only an active Stop needs this check. The HUD can publish either timestamp alone.
*/
function activeStopAt(p) {
	const at = fs.existsSync(p.stopAt) ? Number(fs.readFileSync(p.stopAt, "utf8")) : void 0;
	if (!fs.existsSync(p.control)) return at;
	const lines = fs.readFileSync(p.control, "utf8").split("\n");
	for (let i = lines.length - 2; i >= 0; i--) try {
		const entry = JSON.parse(lines[i]);
		if (entry.cmd === "resume") break;
		if (entry.cmd === "stop") return typeof entry.at === "number" ? Math.max(at ?? 0, entry.at) : at;
	} catch {}
	return at;
}
/**
* Lift an earlier Stop after a typed Prompt reaches Antigravity or the idle watcher.
*
* The HUD takes stop.lock to write both files. Like hold_lock in scripts/dw, Perl locks an
* inherited descriptor and this process keeps it open through the last write.
* @param promptAt - Milliseconds since 1970. Missing times keep the older HUD's behavior.
* @param controlAt - Time of the active Stop in control.jsonl even if the HUD could not write stop-at.
* @throws If the lock or the switch is unavailable. The caller keeps the delivered Prompt's ack.
*/
function liftStop(p, promptAt, controlAt) {
	if (controlAt !== void 0 && (promptAt === void 0 || promptAt <= controlAt)) return;
	if (!isStopOn(p)) return;
	const fd = fs.openSync(p.stopLock, "a+", 384);
	try {
		execFileSync("perl", [
			"-MFcntl=:flock",
			"-e",
			"open(my $held, \"+<&=\", 3) or die $!; flock($held, LOCK_EX) or die $!;"
		], {
			stdio: [
				"ignore",
				"ignore",
				"pipe",
				fd
			],
			timeout: 2e3
		});
		if (!isStopOn(p)) return;
		const newerPress = () => {
			const at = activeStopAt(p);
			return at !== void 0 && (promptAt === void 0 || !Number.isFinite(at) || at >= promptAt);
		};
		if (newerPress()) return;
		atomicWrite(p.stop, "off");
		let restore = true;
		try {
			restore = newerPress();
		} finally {
			if (restore) atomicWrite(p.stop, "on");
		}
	} finally {
		fs.closeSync(fd);
	}
}
var MAX_LIFT_RETRIES = 3;
/**
* Keep a failed lift across hook processes without rewinding the delivered inbox cursor.
* The delivery paths and retries run under bridge.lock, so watch.gen cannot change mid-write.
* @param remaining - Additional invocations that may attempt the lift.
* @throws If the lock or the switch is unavailable, for the delivery path to log.
*/
function liftDeliveredPrompt(p, owner, promptAt, controlAt, remaining = MAX_LIFT_RETRIES) {
	try {
		liftStop(p, promptAt, controlAt);
	} catch (err) {
		const gen = readTrimmed(p.watchGen);
		if (remaining > 0 && gen && promptAt !== void 0 && Number.isFinite(promptAt)) atomicWrite(p.stopLift, JSON.stringify({
			owner,
			gen,
			promptAt,
			remaining
		}));
		throw err;
	}
}
/**
* Consume one attempt under bridge.lock after draining the control stream.
* A fresh Stop with no timestamp cannot be compared. A dated one also gets checked under stop.lock.
*/
function retryDeliveredPrompt(p, owner, freshStop) {
	if (!fs.existsSync(p.stopLift)) return;
	const pending = readJson(p.stopLift);
	fs.unlinkSync(p.stopLift);
	if (!pending || pending.owner !== owner || !pending.gen || !isSameOwnership(p, owner, pending.gen) || !Number.isFinite(pending.promptAt) || !Number.isInteger(pending.remaining) || pending.remaining < 1 || pending.remaining > MAX_LIFT_RETRIES || freshStop && freshStop.at === void 0) return;
	liftDeliveredPrompt(p, owner, pending.promptAt, freshStop?.at, pending.remaining - 1);
}
/** True while a live HUD holds the `typing` flag (user typing in the Mirror input box). */
function shouldWait(p, now = Date.now()) {
	if (!fs.existsSync(p.typing)) return false;
	return isHudAlive(p, now);
}
/** True when `conversationId` is the registered owner and the active harness is `antigravity`. */
function isAntigravityOwner(p, conversationId) {
	if (!conversationId) return false;
	const owner = readTrimmed(p.owner);
	if (owner === "" || owner !== conversationId) return false;
	return readTrimmed(p.harness) === "antigravity";
}
/** True when `conversationId` still owns the Antigravity walkthrough under the same `watch.gen` generation. */
function isSameOwnership(p, expectedOwner, expectedGen) {
	return isAntigravityOwner(p, expectedOwner) && readTrimmed(p.watchGen) === expectedGen;
}
/**
* Let checkPreToolRules recheck a pending hand-over and save its checkpoint under bridge.lock.
*
* Like hold_lock in scripts/dw, Perl locks an inherited descriptor. The parent keeps it open
* only for this check, never while PreToolUse waits for typing or commits the HUD state.
* @throws When the bounded wait for another hook or dw fails.
*/
function withPreToolRulesLock(p, timeoutSec, check) {
	const fd = fs.openSync(p.lock, "a+", 384);
	try {
		execFileSync("perl", [
			"-MFcntl=:flock",
			"-e",
			"open(my $held, \"+<&=\", 3) or die $!; flock($held, LOCK_EX) or die $!;"
		], {
			stdio: [
				"ignore",
				"ignore",
				"pipe",
				fd
			],
			timeout: timeoutSec * 1e3
		});
		return check();
	} finally {
		fs.closeSync(fd);
	}
}
var PRETOOL_COMMIT_PERL = `
use strict;
use warnings;
use Fcntl qw(:flock);
use JSON::PP qw(decode_json encode_json);
use Time::HiRes qw(stat time);
binmode(STDIN, ':raw');
my ($lock_p, $owner_p, $harness_p, $gen_p, $stop_p, $control_p, $control_off_p, $state_p,
    $alive_p, $typing_p, $tool_at_p, $tool_class_p, $tool_running_p,
    $exp_owner, $exp_gen, $now_ms, $stale_ms, $use_live_clock, $check_typing,
    $write_hud, $lock_timeout_sec, $tool_call_id, $tool_class) = @ARGV;
sub read_trim {
  my ($f) = @_;
  open(my $fh, '<:raw', $f) or return '';
  local $/;
  my $s = <$fh>;
  close($fh);
  return '' unless defined $s;
  $s =~ s/^\\s+|\\s+$//g;
  return $s;
}
sub read_running_turn_id {
  my ($state_file, $owner) = @_;
  open(my $sfh, '<:raw', $state_file) or return undef;
  local $/;
  my $raw = <$sfh>;
  close($sfh);
  return undef unless defined $raw;
  my $obj = eval { decode_json($raw) };
  return undef unless ref($obj) eq 'HASH';
  return undef unless $obj->{busy};
  return undef unless defined $obj->{sessionId} && $obj->{sessionId} eq $owner;
  my $tid = $obj->{turnId};
  return (defined $tid && !ref($tid) && $tid =~ /\\S/) ? $tid : undef;
}
sub is_stop_active {
  my ($stop_file, $ctrl_file, $off_file, $state_file, $owner) = @_;
  my $stop_on = read_trim($stop_file) eq 'on' ? 1 : 0;
  my $running_turn = read_running_turn_id($state_file, $owner);
  my @cst = stat($ctrl_file);
  if (@cst) {
    if (open(my $ofh, '<:raw', $off_file)) {
      local $/;
      my $raw_off = <$ofh>;
      close($ofh);
      if (defined $raw_off) {
        $raw_off =~ s/^\\s+|\\s+$//g;
        if ($raw_off =~ /^\\d+$/ && $raw_off < $cst[7]) {
          if (open(my $cfh, '<:raw', $ctrl_file)) {
            seek($cfh, $raw_off, 0);
            local $/;
            my $tail = <$cfh>;
            close($cfh);
            if (defined $tail) {
              my $nl = rindex($tail, "\\n");
              if ($nl >= 0) {
                my $complete = substr($tail, 0, $nl + 1);
                my $last_cmd = '';
                for my $line (split /\\n/, $complete) {
                  $line =~ s/^\\s+|\\s+$//g;
                  next if $line eq '';
                  my $obj = eval { decode_json($line) };
                  if (ref($obj) eq 'HASH' && defined $obj->{cmd}) {
                    if ($obj->{cmd} eq 'stop') {
                      my $tid = $obj->{turnId};
                      my $has_tid = (defined $tid && !ref($tid) && $tid =~ /\\S/) ? 1 : 0;
                      if (!$stop_on && $has_tid && (!defined $running_turn || $tid ne $running_turn)) {
                        next;
                      }
                      $stop_on = 1;
                      $last_cmd = 'stop';
                    } elsif ($obj->{cmd} eq 'resume') {
                      $stop_on = 0;
                      $last_cmd = 'resume';
                    }
                  }
                }
                return $last_cmd eq 'stop' ? 1 : 0 if $last_cmd ne '';
              }
            }
          }
        }
      }
    }
  }
  return $stop_on;
}
sub atomic_write {
  my ($dest, $content) = @_;
  my $tmp = "$dest.tmp.$$." . int(rand(1_000_000));
  my $ok = eval {
    open(my $fh, '>:raw', $tmp) or die $!;
    chmod(0600, $tmp);
    print {$fh} $content or die $!;
    close($fh) or die $!;
    rename($tmp, $dest) or die $!;
    1;
  };
  if (!$ok) {
    my $err = $@;
    unlink($tmp);
    die $err;
  }
}
if ($lock_timeout_sec > 0) {
  $SIG{ALRM} = sub { exit 44 };
  alarm($lock_timeout_sec);
}
open(my $lock, '+>>', $lock_p) or exit 1;
flock($lock, LOCK_EX) or exit 1;
alarm(0);
my $harness = read_trim($harness_p);
my $owner = read_trim($owner_p);
my $gen = read_trim($gen_p);
exit 45 if $harness ne 'antigravity' || $owner eq '' || $owner ne $exp_owner || $gen ne $exp_gen;
exit 42 if is_stop_active($stop_p, $control_p, $control_off_p, $state_p, $exp_owner);
exit 0 if $write_hud ne '1';
my @st = stat($alive_p);
my $age_now_ms = $use_live_clock eq '1' ? (time() * 1000) : $now_ms;
my $hud_alive = (@st && ($age_now_ms - $st[9] * 1000) < $stale_ms) ? 1 : 0;
exit 43 if $hud_alive && $check_typing eq '1' && -e $typing_p;
# Track running tool calls independently of hud.alive freshness so a HUD restarting mid-call still sees it.
{
  my @calls = ();
  if (open(my $rfh, '<:raw', $tool_running_p)) {
    local $/;
    my $raw = <$rfh>;
    close($rfh);
    my $parsed = eval { decode_json($raw) };
    if (ref($parsed) eq 'HASH' && ref($parsed->{calls}) eq 'ARRAY') {
      @calls = grep { ref($_) eq 'HASH' } @{ $parsed->{calls} };
    }
  }
  my $eff_class = $tool_class ne '' ? $tool_class : 'other';
  my $started_num = 0 + $now_ms;
  push @calls, { id => $tool_call_id, class => $eff_class, startedAt => $started_num };
  my $latest = $calls[-1];
  my $doc = {
    count => scalar(@calls),
    class => $latest->{class},
    startedAt => $latest->{startedAt},
    calls => \\@calls,
  };
  atomic_write($tool_running_p, encode_json($doc));
}
exit 0 unless $hud_alive;
atomic_write($tool_at_p, $now_ms);
atomic_write($tool_class_p, $tool_class) if $tool_class ne '';
exit 0;
`;
/**
* Revalidate ownership, generation, stop state, heartbeat age, and optional typing flag under a
* deadline-bounded kernel `flock(2)` on `bridge.lock`, then optionally stamp `tool-at` and `tool-class`.
* A tool call does not write `status.txt`.
*
* Returns `'stopped'` only when Stop is active for the still-owning `(owner, watch.gen)` pair,
* `'stale_owner'` after a takeover, `'typing'` when a GUI tool must return to its bounded wait,
* `'timeout'` when the lock wait budget expired, or `'committed'` otherwise.
*/
function commitPreToolHudState(p, write) {
	fs.mkdirSync(p.bridge, { recursive: true });
	const writeHud = write.writeHud !== false;
	const lockTimeoutSec = typeof write.lockTimeoutSec === "number" && Number.isFinite(write.lockTimeoutSec) && write.lockTimeoutSec > 0 ? Math.max(1, Math.ceil(write.lockTimeoutSec)) : 0;
	try {
		execFileSync("perl", [
			"-e",
			PRETOOL_COMMIT_PERL,
			p.lock,
			p.owner,
			p.harness,
			p.watchGen,
			p.stop,
			p.control,
			p.controlOffset,
			p.state,
			p.alive,
			p.typing,
			p.toolAt,
			p.toolClass,
			p.toolRunning,
			write.expectedOwner,
			write.expectedGen,
			String(write.nowMs),
			String(HUD_STALE_MS),
			write.useLiveClock ? "1" : "0",
			write.checkTyping ? "1" : "0",
			writeHud ? "1" : "0",
			String(lockTimeoutSec),
			write.toolCallId ?? "",
			write.toolClass ?? ""
		], {
			input: Buffer.alloc(0),
			stdio: [
				"pipe",
				"ignore",
				"pipe"
			],
			...lockTimeoutSec > 0 ? { timeout: (lockTimeoutSec + 2) * 1e3 } : {}
		});
		return "committed";
	} catch (err) {
		const e = err;
		if (e?.status === 42) return "stopped";
		if (e?.status === 43) return "typing";
		if (e?.status === 44 || e?.code === "ETIMEDOUT" || e?.killed === true) return "timeout";
		if (e?.status === 45) return "stale_owner";
		throw err;
	}
}
/** Read current `bridge/state.json` if present and valid. */
function readBridgeState(p) {
	return readJson(p.state);
}
/** Write `bridge/state.json` atomically (always advertising `tools: true`). */
function writeBridgeState(p, state) {
	atomicWrite(p.state, JSON.stringify({
		...state,
		tools: true
	}));
}
/**
* Remove one finished tool call from `bridge/tool-running` (deleting the file once none remain).
*
* Called under `bridge.lock` by `PostToolUse`.
*
* @returns
* - the entry that was removed, with whether it is the call that ended for certain
* - `undefined` when none was removed (a call that was denied, or one the bridge never saw begin)
* @example
* finishRunningTool(paths, 'call-1') // => { startedAt: 1797340000000, isSameCall: true }
*/
function finishRunningTool(p, toolCallId) {
	const existing = readJson(p.toolRunning);
	if (!existing) return void 0;
	const calls = Array.isArray(existing.calls) ? [...existing.calls] : [];
	if (calls.length === 0) {
		clearToolRunning(p);
		return;
	}
	let idx = -1;
	let isSameCall = false;
	if (toolCallId && toolCallId !== "") {
		for (let i = calls.length - 1; i >= 0; i -= 1) if (calls[i]?.id === toolCallId) {
			idx = i;
			isSameCall = true;
			break;
		}
		if (idx < 0) {
			for (let i = calls.length - 1; i >= 0; i -= 1) if (!calls[i]?.id) {
				idx = i;
				break;
			}
		}
		if (idx < 0) return void 0;
	} else {
		idx = calls.length - 1;
		isSameCall = calls.length === 1 && !calls[idx]?.id;
	}
	const [removed] = calls.splice(idx, 1);
	const finished = {
		startedAt: Number(removed?.startedAt) || 0,
		isSameCall
	};
	const latest = calls[calls.length - 1];
	if (!latest) {
		clearToolRunning(p);
		return finished;
	}
	atomicWrite(p.toolRunning, JSON.stringify({
		count: calls.length,
		class: latest.class,
		startedAt: latest.startedAt,
		calls
	}));
	return finished;
}
/** Remove `bridge/tool-running` if present (called on turn end, stop, or session start). */
function clearToolRunning(p) {
	try {
		fs.unlinkSync(p.toolRunning);
	} catch {}
}
/**
* Read `bridge/inbox-failed.json` as `{ failed: [...] }`.
*
* A missing file, unreadable file, or any other shape is an empty list: the next write replaces it.
*/
function readGivenUp(filePath) {
	let parsed;
	try {
		parsed = JSON.parse(fs.readFileSync(filePath, "utf8"));
	} catch {
		return [];
	}
	if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed) || !("failed" in parsed)) return [];
	return Array.isArray(parsed.failed) ? parsed.failed : [];
}
/**
* Append card presses dropped while Stop is on to `bridge/inbox-failed.json`, keeping the last 20.
*
* Called before the inbox cursor moves past those lines, so the HUD does not read a later ack as the
* press arriving. Does nothing when `dropped` is empty. A missing file, or one that is not
* `{ failed: [...] }`, starts an empty list.
*
* @param p - The bridge's paths (`inboxFailed` is `bridge/inbox-failed.json`).
* @param dropped - Presses left out of this batch, each with the byte span of its line.
* @param now - When the presses were given up, in ms since 1970 (the caller's clock, not `Date.now()`).
* @returns Nothing.
* @throws When the file cannot be written.
* @example
* noteGivenUp(paths, [{ text: '続ける', startOffset: 0, offset: 40 }], 1_700_000_000_000)
* // bridge/inbox-failed.json holds { failed: [{ at: 1700000000000, startOffset: 0, offset: 40, text: '続ける', card: true }] }
*/
function noteGivenUp(p, dropped, now) {
	if (dropped.length === 0) return;
	const listed = [...readGivenUp(p.inboxFailed), ...dropped.map((press) => ({
		at: now,
		startOffset: press.startOffset,
		offset: press.offset,
		text: press.text,
		card: true
	}))].slice(-20);
	atomicWrite(p.inboxFailed, JSON.stringify({ failed: listed }));
}
/** Record an acknowledgement in `bridge/ack` so `Pending.swift` can advance delivery progress. */
function writeAck(p, kind, offset, now = Date.now()) {
	const payload = offset === void 0 ? {
		kind,
		at: now
	} : {
		kind,
		at: now,
		offset
	};
	atomicWrite(p.ack, JSON.stringify(payload));
}
/**
* The tag of one walkthrough of one conversation in the name of its timing file: FNV-1a (32 bits) of
* `<conversation id>\n<generation>`, as eight hex digits.
*
* `timing_tag` in scripts/dw computes the same for the walkthrough it starts, and `dw timing` reads the
* files that carry it: a conversation that owned the walkthrough before, and this conversation's
* walkthrough before this one, cannot get into the log. Neither id is written. Called by
* {@link appendTiming}.
*
* @param sessionId - The conversation's id (ASCII).
* @param generation - The walkthrough's generation (`bridge/watch.gen`).
* @returns Eight lower-case hex digits.
* @example
* timingTag('conv-owner', 'gen-1') // => '30b512bf'
*/
function timingTag(sessionId, generation) {
	let hash = 2166136261;
	for (const byte of Buffer.from(`${sessionId}\n${generation}`, "utf8")) {
		hash ^= byte;
		hash = Math.imul(hash, 16777619) >>> 0;
	}
	return hash.toString(16).padStart(8, "0");
}
/**
* Appends lines to the walkthrough's timing log: `<state>/timing/turn-<tag>-agy.tsv`, each
* `<ms>\t<event>\t<detail>`.
*
* Why it exists: `dw timing` splits a stretch of a walkthrough into the time a tool call ran and the
* rest, and only the bridge sees when a tool call began and ended. Called by `handleHookEvent` for
* the walkthrough's owner. Each hook is a process of its own, so the lines are appended in one write
* (the kernel puts a short write in whole); `dw timing` sorts by time, so a line may be written after
* a later one. The folder is `dw start`'s: without it nothing is written, and the bridge never makes
* it. The file is opened without following a link and without waiting, and written only when what is
* open is a plain file. A tool's name, its arguments and its output are never written.
*
* @param p - The bridge's paths.
* @param sessionId - The conversation that writes.
* @param generation - The walkthrough's generation: with the conversation it names the file.
* @param lines - What happened.
* @example
* appendTiming(paths, 'conv-owner', 'gen-1', [{ event: 'tool.start', at: 1797340000000 }, { event: 'tool.end', at: Date.now() }])
*/
function appendTiming(p, sessionId, generation, lines) {
	const folder = path.join(p.home, "timing");
	let descriptor;
	try {
		if (!fs.statSync(folder).isDirectory()) return;
		const text = lines.map(({ event, at }) => `${Math.round(at)}\t${event}\t${event === "tool.start" || event === "tool.end" ? "other" : ""}\n`).join("");
		descriptor = fs.openSync(path.join(folder, `turn-${timingTag(sessionId, generation)}-agy.tsv`), fs.constants.O_WRONLY | fs.constants.O_APPEND | fs.constants.O_CREAT | fs.constants.O_NONBLOCK | fs.constants.O_NOFOLLOW, 384);
		if (fs.fstatSync(descriptor).isFile()) fs.writeSync(descriptor, text);
	} catch {} finally {
		if (descriptor !== void 0) fs.closeSync(descriptor);
	}
}
/** Append one session-load line to `bridge/mod.log` (keeping the newest 50 lines). */
function appendModLog(p, conversationId, now = /* @__PURE__ */ new Date()) {
	let lines = [];
	try {
		lines = fs.readFileSync(p.log, "utf8").split("\n").filter((line) => line !== "");
	} catch {
		lines = [];
	}
	lines.push(`${now.toISOString()} ${conversationId}`);
	atomicWrite(p.log, `${lines.slice(-50).join("\n")}\n`);
}
/** Record an unexpected bridge error without throwing and disrupting the agent loop. */
function logBridgeError(p, context, error) {
	try {
		fs.mkdirSync(p.bridge, { recursive: true });
		fs.appendFileSync(p.errors, `${(/* @__PURE__ */ new Date()).toISOString()} [agy-bridge] ${context}: ${String(error)}\n`);
	} catch {}
}
// ../../hooks/commands.ts
/**
* Split a shell command into its simple commands, respecting single quotes, double quotes, `$'…'` strings,
* backslash escapes, comments, `$(...)`, `<(...)` and backtick substitutions. The program of a simple command is
* its first word that is not a `VAR=value` assignment, a redirection (`2>/dev/null cmd`, `> out cmd`) or a word
* the shell reads before a command (`then cmd`, `do cmd`, `! cmd`, `{ cmd`).
*
* A substitution is read by itself and does not end the command it stands in: the word that holds it has `$(…)`
* in its place (what the substitution puts there is known at run time only), and the words behind it stay with
* that command, so `dw note "$(cat a.md)" --code a.ts:3` is one `dw note` with its `--code`, and
* `"$(git rev-parse --show-toplevel)/scripts/dw" front w-42` is the `dw` it names.
*
* The body of a here-document is no command line. With a quoted delimiter (`<<'EOF'`, `<<"EOF"`, `<<\EOF`) the
* shell passes it on as it is, and all of it is skipped. With a plain delimiter (`<<EOF`) the shell expands it:
* only its `$(…)` and backtick substitutions are read. A file or a commit message that only names commands is
* none, and an apostrophe in such a text, or in a comment, opens no quote.
*
* What it does not read: a here-document with a plain delimiter whose delimiter's line is missing is taken for
* no here-document, so its lines are read as commands; and a program made at run time (`eval "$x"`, an alias, a
* function, a script file) is not followed.
*
* @param command - The command line as the agent wrote it.
* @returns The simple commands; a substitution's commands come before the command that holds it.
*
* @example
* simpleCommands('cd a && "$DW" say "use dw press"')
* // [{ exe: 'cd', … }, { exe: '$DW', firstArg: 'say', words: ['say', 'use dw press'], … }]
*/
function simpleCommands(command) {
	return scanned(command).commands;
}
/**
* Read a command line ({@link simpleCommands}), and say whether the text ended inside a quote.
*
* Why the second: the shell refuses a line that ends inside a quote, so such a line either does not run, or this
* reader took a quote where the shell takes none, and what stands behind it was not read as commands. The caller
* then looks at the text itself ({@link matchesCommand}).
*
* @param command - The command line as the agent wrote it, or the body of a here-document.
* @param scope - Bridge decisions read known program paths in parameter defaults. Only waits ignore background jobs.
* @param isBody - True for the body of a here-document with a plain delimiter: the shell expands it like a text
*   in double quotes in which a double quote is a character like any other, so only its substitutions hold
*   commands.
* @param loopDepth - Inherit a surrounding loop when scanning substitutions in a here-document.
* @returns The simple commands, and whether a quote was still open at the text's end.
*/
function scanned(command, scope, isBody = false, loopDepth = 0) {
	const followInput = scope === "all" || scope === "foreground";
	const result = [];
	const inputs = /* @__PURE__ */ new Map();
	let listStart = 0;
	let tokens = [];
	let keywordPosition = true;
	let cur = "";
	let hasToken = false;
	let curSingleQuoted = false;
	let curHadOther = false;
	let curQuoted = false;
	let curRedirect = false;
	let curEndsPlain = false;
	let inSingle = false;
	let inDouble = isBody;
	let bodyEndsInsideAQuote = false;
	const substitutions = [];
	let heredocs = [];
	const comments = [];
	const missingFrom = /* @__PURE__ */ new Map();
	let failedLooks = 0;
	const groups = [];
	let closedGroup;
	/** Match a loop or group's closer only in its own shell, never across a substitution. */
	const closeGroup = (end) => {
		const group = groups.at(-1);
		if (group?.end !== end || group.depth !== substitutions.length) return;
		groups.pop();
		closedGroup = group.first;
		listStart = group.listStart;
		if (end === "done") loopDepth -= 1;
	};
	const flushToken = () => {
		if (!hasToken) return;
		if (!curQuoted && (/^(?:for|while|until|done|[{}])$/.test(cur) || followInput && /^(?:if|fi|case|esac)$/.test(cur)) && keywordPosition) {
			if (cur === "done" || cur === "}" || cur === "fi" || cur === "esac") closeGroup(cur);
			else {
				const end = cur === "{" ? "}" : cur === "if" ? "fi" : cur === "case" ? "esac" : "done";
				if (end === "done") loopDepth += 1;
				groups.push({
					end,
					first: result.length,
					listStart,
					depth: substitutions.length,
					...cur === "for" ? { forHeader: tokens } : {}
				});
				listStart = result.length;
			}
		}
		keywordPosition = keywordPosition && !curQuoted && (cur === "time" || SHELL_KEYWORDS.has(cur));
		tokens.push({
			value: cur,
			singleQuoted: curSingleQuoted && !curHadOther,
			quoted: curQuoted,
			redirect: curRedirect
		});
		cur = "";
		hasToken = false;
		curSingleQuoted = false;
		curHadOther = false;
		curQuoted = false;
		curRedirect = false;
		curEndsPlain = false;
	};
	const flushCommand = () => {
		flushToken();
		const discardsOutput = discardsShellOutput(tokens);
		if (closedGroup !== void 0 && discardsOutput) for (let at = closedGroup; at < result.length; at += 1) result[at].discardsOutput = true;
		closedGroup = void 0;
		let idx = 0;
		while (idx < tokens.length) {
			const tok = tokens[idx];
			if (!tok.singleQuoted && ASSIGNMENT.test(tok.value)) {
				idx += 1;
				continue;
			}
			if (!tok.quoted && SHELL_KEYWORDS.has(tok.value)) {
				idx += 1;
				continue;
			}
			if (!tok.quoted && tok.value === "function") {
				idx += 2;
				continue;
			}
			if (!tok.quoted && REDIRECTION_ALONE.test(tok.value)) {
				idx += 2;
				continue;
			}
			if (tok.redirect && REDIRECTION_WITH_TARGET.test(tok.value)) {
				idx += 1;
				continue;
			}
			break;
		}
		const exeTok = tokens[idx];
		if (exeTok) {
			const top = substitutions[substitutions.length - 1];
			if (top?.kind === "paren" && !exeTok.quoted) {
				if (exeTok.value === "esac" && top.caseAt[top.caseAt.length - 1] === top.parenDepth) top.caseAt.pop();
				if (exeTok.value === "case" && tokens.some((tok, at) => at > idx && !tok.quoted && tok.value === "in")) top.caseAt.push(top.parenDepth);
			}
			const words = [];
			for (let at = idx + 1; at < tokens.length; at += 1) {
				const tok = tokens[at];
				if (!tok.quoted && REDIRECTION_ALONE.test(tok.value)) {
					at += 1;
					continue;
				}
				if (tok.redirect && REDIRECTION_WITH_TARGET.test(tok.value)) continue;
				words.push(tok.value);
			}
			let input = inputs.get(tokens);
			if (followInput) {
				const at = tokens.findLastIndex((word) => word.redirect && /^0?</.test(word.value));
				const stdin = tokens[at];
				if (stdin && /^0?<<</.test(stdin.value)) {
					input ??= {};
					const separate = !stdin.quoted && REDIRECTION_ALONE.test(stdin.value);
					input.text = separate ? tokens[at + 1]?.value ?? "" : stdin.value.replace(/^0?<<</, "");
				}
				if (input) {
					input.at = result.length;
					input.redirected = !!stdin && !/^0?<<(?!<)/.test(stdin.value);
				}
			}
			result.push({
				...input ? { input } : {},
				exe: exeTok.value,
				exeSingleQuoted: exeTok.singleQuoted,
				...loopDepth > 0 ? { inLoop: true } : {},
				...discardsOutput ? { discardsOutput: true } : {},
				...words.length > 0 ? { firstArg: words[0] } : {},
				words
			});
		}
		tokens = [];
		keywordPosition = true;
	};
	/** Begin a substitution: the command read so far is kept, and the substitution's commands are read by themselves. */
	const openSubstitution = (kind, mark, resumeDouble, arithmetic = false) => {
		substitutions.push({
			listStart,
			loopDepth,
			kind,
			mark,
			resumeDouble,
			parenDepth: 1,
			arithmetic,
			caseAt: [],
			tokens,
			keywordPosition,
			cur,
			curSingleQuoted,
			curHadOther,
			curQuoted,
			curRedirect
		});
		if (groups.at(-1)?.forHeader === tokens) loopDepth -= 1;
		listStart = result.length;
		tokens = [];
		keywordPosition = true;
		cur = "";
		hasToken = false;
		curSingleQuoted = false;
		curHadOther = false;
		curQuoted = false;
		curRedirect = false;
		curEndsPlain = false;
		inDouble = false;
	};
	/** End the innermost substitution: its last command is done, and the word it stands in goes on behind it. */
	const closeSubstitution = () => {
		flushCommand();
		const frame = substitutions.pop();
		loopDepth = frame.loopDepth;
		listStart = frame.listStart;
		heredocs = heredocs.filter((heredoc) => heredoc.depth <= substitutions.length);
		tokens = frame.tokens;
		keywordPosition = frame.keywordPosition;
		cur = frame.cur + frame.mark;
		curRedirect = frame.curRedirect;
		hasToken = true;
		curSingleQuoted = frame.curSingleQuoted;
		curHadOther = true;
		curQuoted = frame.curQuoted;
		curEndsPlain = false;
		inDouble = frame.resumeDouble;
	};
	/** A backtick ends the backtick substitution that is open, or begins one. */
	const backtick = (insideDouble) => {
		if (substitutions[substitutions.length - 1]?.kind === "backtick") closeSubstitution();
		else openSubstitution("backtick", "$(…)", insideDouble);
	};
	for (let i = 0; i < command.length; i += 1) {
		const ch = command[i];
		if (inSingle) {
			if (ch === "'") inSingle = false;
			else {
				cur += ch;
				hasToken = true;
				curEndsPlain = false;
			}
			continue;
		}
		if (scope && !cur && ch === "$" && command[i + 1] === "{") {
			const path = /\$\{[A-Za-z_][A-Za-z0-9_]*:?-([^{}"'\x60\\;&|<>()]+)\}(?=["'\s;&|<>)]|$)/y;
			path.lastIndex = i;
			const fallback = path.exec(command)?.[1];
			if (fallback && (namesDw(fallback) || namesAgentDesktop(fallback))) {
				cur = fallback;
				hasToken = true;
				curHadOther = true;
				curEndsPlain = false;
				i = path.lastIndex - 1;
				continue;
			}
		}
		if (inDouble) {
			if (ch === "\"" && !(isBody && substitutions.length === 0)) inDouble = false;
			else if (ch === "`") backtick(true);
			else if (ch === "\\" && i + 1 < command.length) {
				i += 1;
				if (command[i] !== "\n") {
					if (followInput && !/["$`\\]/.test(command[i])) cur += "\\";
					cur += command[i];
					hasToken = true;
					curHadOther = true;
					curEndsPlain = false;
				}
			} else if (ch === "$" && command[i + 1] === "(") {
				openSubstitution("paren", "$(…)", true, command[i + 2] === "(");
				i += 1;
			} else {
				cur += ch;
				hasToken = true;
				curHadOther = true;
				curEndsPlain = false;
			}
			continue;
		}
		if (ch === "'") {
			inSingle = true;
			hasToken = true;
			curSingleQuoted = true;
			curQuoted = true;
			continue;
		}
		if (ch === "\"") {
			inDouble = true;
			hasToken = true;
			curHadOther = true;
			curQuoted = true;
			continue;
		}
		if (ch === "`") {
			backtick(false);
			continue;
		}
		if (ch === "\\" && i + 1 < command.length) {
			i += 1;
			if (command[i] === "\n") continue;
			cur += command[i];
			hasToken = true;
			curHadOther = true;
			curQuoted = true;
			curEndsPlain = false;
			continue;
		}
		if (ch === "#" && !hasToken) {
			const newline = command.indexOf("\n", i);
			let end = newline === -1 ? command.length : newline;
			if (substitutions.some((frame) => frame.kind === "backtick")) {
				const closing = command.indexOf("`", i);
				if (closing !== -1 && closing < end) end = closing;
			}
			comments.push([i, end]);
			i = end - 1;
			continue;
		}
		if (ch === "$" && command[i + 1] === "'") {
			const string = ansiCString(command, i + 2);
			cur += string.value;
			hasToken = true;
			curHadOther = true;
			curQuoted = true;
			curEndsPlain = false;
			i = string.end;
			continue;
		}
		if (ch === "$" && command[i + 1] === "(") {
			openSubstitution("paren", "$(…)", false, command[i + 2] === "(");
			i += 1;
			continue;
		}
		if ((ch === "<" || ch === ">") && command[i + 1] === "(") {
			openSubstitution("paren", ch + "(…)", false);
			i += 1;
			continue;
		}
		if (ch === "(") {
			if (!hasToken && command[i + 1] === "(") {
				openSubstitution("paren", "", false, true);
				continue;
			}
			const top = substitutions[substitutions.length - 1];
			if (top?.kind === "paren") top.parenDepth += 1;
			flushCommand();
			groups.push({
				end: ")",
				first: result.length,
				listStart,
				depth: substitutions.length
			});
			listStart = result.length;
			continue;
		}
		if (ch === ")") {
			flushToken();
			const top = substitutions[substitutions.length - 1];
			if (top?.kind === "paren") {
				flushCommand();
				if (top.caseAt[top.caseAt.length - 1] === top.parenDepth) continue;
				top.parenDepth -= 1;
				if (top.parenDepth === 0) closeSubstitution();
				else closeGroup(")");
				continue;
			}
			flushCommand();
			closeGroup(")");
			continue;
		}
		if (ch === "&" && (curEndsPlain && /[<>]$/.test(cur) || command[i + 1] === ">")) {
			if (hasToken && !(curEndsPlain && /[<>]$/.test(cur))) flushToken();
			curRedirect = true;
			cur += ch;
			hasToken = true;
			curHadOther = true;
			curEndsPlain = true;
			continue;
		}
		if (ch === "|" && curEndsPlain && cur.endsWith(">")) {
			cur += ch;
			continue;
		}
		if (ch === "<" && command[i + 1] === "<" && command[i + 2] !== "<" && command[i - 1] !== "<" && !substitutions.some((frame) => frame.arithmetic)) {
			const opened = heredocAt(command, i + 2);
			if (opened !== void 0) {
				const input = followInput ? inputs.get(tokens) ?? {} : void 0;
				if (input) inputs.set(tokens, input);
				const otherDescriptor = !curQuoted && /^[1-9]\d*$/.test(cur);
				heredocs.push({
					...opened,
					...input ? { input } : {},
					otherDescriptor,
					depth: substitutions.length
				});
			}
		}
		if (ch === ";" || ch === "&" || ch === "|" || ch === "\n") {
			const endsList = ch === ";" || ch === "\n" && (hasToken || tokens.length > 0 || closedGroup !== void 0);
			const before = result.length;
			const previous = tokens;
			if (ch !== "\n" || endsList) flushCommand();
			if (followInput) {
				const pipe = result.at(-1);
				if (ch === "|" && command[i + 1] !== "|" && pipe && result.length > before && !previous.some((word) => word.redirect && /^(?:1?>|&>)/.test(word.value))) inputs.set(tokens, { pipe });
			}
			if (followInput && (ch === "&" || ch === "|") && command[i + 1] === "&") i += 1;
			else if (scope === "foreground") {
				if (ch === "&") result.splice(listStart);
				else if (endsList) listStart = result.length;
			}
			const due = ch === "\n" ? heredocs.filter((heredoc) => heredoc.depth === substitutions.length) : [];
			if (due.length > 0) {
				heredocs = heredocs.filter((heredoc) => heredoc.depth !== substitutions.length);
				for (const heredoc of due) {
					const key = `${heredoc.stripTabs ? "-" : ""}${heredoc.delimiter}`;
					const knownMissingFrom = heredoc.literal ? void 0 : missingFrom.get(key);
					const isKnownMissing = !heredoc.literal && (knownMissingFrom !== void 0 && i + 1 >= knownMissingFrom || failedLooks >= 64);
					const body = isKnownMissing ? void 0 : bodyOfHeredoc(command, i + 1, heredoc);
					if (body === void 0) {
						if (!isKnownMissing) {
							failedLooks += 1;
							missingFrom.set(key, i + 1);
						}
						break;
					}
					const input = heredoc.input;
					if (input?.at !== void 0 && result[input.at]?.input !== input) {
						i = body.resume;
						continue;
					}
					if (input && !input.redirected && !heredoc.otherDescriptor) input.text = command.slice(i + 1, body.end);
					if (!heredoc.literal) {
						const inBody = scanned(command.slice(i + 1, body.end), scope, true, loopDepth);
						for (const inner of inBody.commands) result.push(inner);
						if (inBody.endsInsideAQuote) bodyEndsInsideAQuote = true;
						for (const [from, to] of inBody.comments) comments.push([i + 1 + from, i + 1 + to]);
					}
					i = body.resume;
				}
				if (scope === "foreground" && endsList) listStart = result.length;
			}
			continue;
		}
		if (ch === " " || ch === "	" || ch === "\r") {
			flushToken();
			continue;
		}
		if ((ch === ">" || ch === "<") && hasToken) {
			const isDescriptor = !curQuoted && /^[0-9]+$/.test(cur);
			const continuesOperator = curEndsPlain && /[<>&]$/.test(cur);
			if (!isDescriptor && !continuesOperator) flushToken();
		}
		if (ch === ">" || ch === "<") curRedirect = true;
		cur += ch;
		hasToken = true;
		curHadOther = true;
		curEndsPlain = true;
	}
	const endsInsideAQuote = bodyEndsInsideAQuote || inSingle || inDouble && !(isBody && substitutions.length === 0);
	while (substitutions.length > 0) closeSubstitution();
	if (!isBody) flushCommand();
	return {
		commands: result,
		endsInsideAQuote,
		comments
	};
}
/** What a backslash and a letter stand for in a `$'…'` string. */
var ANSI_C_ESCAPES = {
	n: "\n",
	t: "	",
	r: "\r",
	a: "\x07",
	b: "\b",
	e: "\x1B",
	E: "\x1B",
	f: "\f",
	v: "\v"
};
/**
* Read a `$'…'` string as the shell does: `\n` is a new line (so `bash -c $'set -e\nagent-desktop click @e1'`
* has two commands), `\'` a quote that stays inside, `\x41`, `\101` and `\u0041` the character they name.
*
* @param command - The command line.
* @param from - The index right behind `$'`.
* @returns The string's text, and the index of the quote that closes it (the command's end when none does).
*/
function ansiCString(command, from) {
	let value = "";
	let at = from;
	while (at < command.length && command[at] !== "'") {
		if (command[at] !== "\\" || at + 1 >= command.length) {
			value += command[at];
			at += 1;
			continue;
		}
		const rest = command.slice(at + 1, at + 10);
		const coded = /^(?:x([0-9A-Fa-f]{1,2})|u([0-9A-Fa-f]{1,4})|U([0-9A-Fa-f]{1,8})|([0-7]{1,3}))/.exec(rest);
		if (coded) {
			const point = Number.parseInt(coded[1] ?? coded[2] ?? coded[3] ?? coded[4], coded[4] === void 0 ? 16 : 8);
			value += point <= 1114111 ? String.fromCodePoint(point) : "";
			at += 1 + coded[0].length;
		} else if (rest[0] === "c" && rest.length > 1) at += 3;
		else {
			value += ANSI_C_ESCAPES[rest[0]] ?? rest[0];
			at += 2;
		}
	}
	return {
		value,
		end: at
	};
}
/**
* Read the delimiter of a here-document, and say whether the shell takes its body as it is.
*
* @param command - The command line.
* @param from - The index right behind `<<`.
* @returns The delimiter (quotes taken off), whether leading tabs are stripped (`<<-`), and whether the delimiter
*   is quoted in any part (the shell then passes the body on as it is); undefined when no delimiter follows.
*/
function heredocAt(command, from) {
	let at = from;
	const stripTabs = command[at] === "-";
	if (stripTabs) at += 1;
	while (command[at] === " " || command[at] === "	") at += 1;
	let delimiter = "";
	let literal = false;
	while (at < command.length && !/[\s;&|()<>]/.test(command[at])) {
		const ch = command[at];
		if (ch === "$" && command[at + 1] === "'") {
			const string = ansiCString(command, at + 2);
			if (string.end === command.length) return void 0;
			delimiter += string.value;
			literal = true;
			at = string.end + 1;
		} else if (ch === "'" || ch === "\"") {
			const close = command.indexOf(ch, at + 1);
			if (close === -1) return void 0;
			delimiter += command.slice(at + 1, close);
			literal = true;
			at = close + 1;
		} else if (ch === "\\" && at + 1 < command.length) {
			delimiter += command[at + 1];
			literal = true;
			at += 2;
		} else {
			delimiter += ch;
			at += 1;
		}
	}
	return delimiter === "" && !literal ? void 0 : {
		delimiter,
		stripTabs,
		literal
	};
}
/** True when a line ends with a backslash that joins it to the next line: an odd count of them. */
function endsWithAJoiningBackslash(line) {
	let count = 0;
	for (let at = line.length - 1; at >= 0 && line[at] === "\\"; at -= 1) count += 1;
	return count % 2 === 1;
}
/**
* Find the body of a here-document.
*
* @param command - The command line.
* @param from - The index of the body's first character.
* @param heredoc - The delimiter, whether leading tabs are stripped, and whether the body is taken as it is.
* @returns `end`: the index where the delimiter's line begins (the body's end); `resume`: the index of the new
*   line that ends the delimiter's line, or of the command's end: the scan goes on behind it. When no line holds
*   the delimiter: for a quoted delimiter the rest of the command is the body, as the shell takes it; for a plain
*   one undefined, since `<<` then was most likely no here-document.
*/
function bodyOfHeredoc(command, from, heredoc) {
	/** The index of the new line that ends the line which begins at `start`, or the command's length. */
	const endOfLine = (start) => {
		const newline = command.indexOf("\n", start);
		return newline === -1 ? command.length : newline;
	};
	let lineStart = from;
	while (lineStart <= command.length) {
		let lineEnd = endOfLine(lineStart);
		let line = command.slice(lineStart, lineEnd);
		if (!heredoc.literal && lineEnd < command.length && endsWithAJoiningBackslash(line)) {
			const parts = [];
			do {
				parts.push(line.slice(0, -1));
				const nextEnd = endOfLine(lineEnd + 1);
				line = command.slice(lineEnd + 1, nextEnd);
				lineEnd = nextEnd;
			} while (lineEnd < command.length && endsWithAJoiningBackslash(line));
			line = parts.join("") + line;
		}
		if ((heredoc.stripTabs ? line.replace(/^\t+/, "") : line) === heredoc.delimiter) return {
			end: lineStart,
			resume: lineEnd
		};
		if (lineEnd >= command.length) break;
		lineStart = lineEnd + 1;
	}
	return heredoc.literal ? {
		end: command.length,
		resume: command.length
	} : void 0;
}
/** A variable assignment before a shell command or the program given to env. */
var ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=/;
/** Words the shell reads before a command without their being its program. */
var SHELL_KEYWORDS = /* @__PURE__ */ new Set([
	"if",
	"then",
	"else",
	"elif",
	"do",
	"while",
	"until",
	"!",
	"{",
	"coproc"
]);
/** A redirection operator written alone: its target is the next word (`>`, `2>`, `>>`, `<`, `<<`, `<<-`, `&>`). */
var REDIRECTION_ALONE = /^(?:[0-9]*(?:>>|>\||>&|<&|<<<|<<-|<<|<>|>|<)|&>>?)$/;
/** A redirection written in one word with its target (`2>/dev/null`, `2>&1`, `>out.txt`, `>|out.txt`, `&>log`). */
var REDIRECTION_WITH_TARGET = /^(?:[0-9]*[<>]|&>)/;
/**
* Detect a direct stdout or stderr discard while the scanner still has the redirection words.
* A quoted operator is text. The target itself may be quoted, joined to the operator or a separate word.
*/
function discardsShellOutput(tokens) {
	const discarded = /* @__PURE__ */ new Set();
	for (let at = 0; at < tokens.length; at += 1) {
		const token = tokens[at];
		if (!token.redirect) continue;
		const redirect = /^(\d*)(>>|>\||>&|>|<&|&>>?)/.exec(token.value);
		if (!redirect) continue;
		const [, descriptor, operator] = redirect;
		const target = !token.quoted && token.value === redirect[0] ? tokens[++at]?.value : token.value.slice(redirect[0].length);
		if (!target) continue;
		const copy = (operator === ">&" || operator === "<&") && /^\d+-?$/.test(target);
		const source = copy ? Number.parseInt(target, 10) : void 0;
		const drops = source === void 0 ? target === "/dev/null" : discarded.has(source);
		const both = operator === "&>" || operator === "&>>" || operator === ">&" && !descriptor && !copy && target !== "-";
		const fd = descriptor ? Number(descriptor) : operator === "<&" ? 0 : 1;
		for (const output of both ? [1, 2] : [fd]) if (drops) discarded.add(output);
		else discarded.delete(output);
		if (source !== void 0 && target.endsWith("-")) discarded.delete(source);
	}
	return discarded.has(1) || discarded.has(2);
}
/** A word's last path component: the program's name of `/opt/homebrew/bin/agent-desktop`. */
function baseName(word) {
	return word.slice(word.lastIndexOf("/") + 1);
}
/** True when a word names `dw`: by its name, by its path, or by the manual's `$DW` / `${DW}`. */
function namesDw(word) {
	return /^\$\{?DW\}?$/.test(word) || baseName(word) === "dw";
}
/** True when a word names `agent-desktop`: by its name or its path, also with a version (`npx agent-desktop@1.4.1`). */
function namesAgentDesktop(word) {
	return /^agent-desktop(?:@[A-Za-z0-9._-]+)?$/.test(baseName(word));
}
/** True when the program's word runs `dw`: by its name, by its path, or by the manual's `$DW` / `${DW}`. */
function isDwExecutable(cmd) {
	if (cmd.exeSingleQuoted) return baseName(cmd.exe) === "dw";
	return namesDw(cmd.exe);
}
/** True when the program's word runs `agent-desktop`, by its name or by its path. */
function isAgentDesktopExecutable(cmd) {
	return namesAgentDesktop(cmd.exe);
}
/**
* The `dw` commands that wait for a user who types: those that bring a window forward, send keys or clicks, or drive
* Terminal and the IDE, and those that close the HUD or start it anew (`go`, `start`, `resume`, `end`, `clear`), which
* would take the Mirror's Input box away with the text being typed in it.
*/
var HELD_SUBCOMMANDS = /* @__PURE__ */ new Set([
	"ad",
	"press",
	"click-xy",
	"front",
	"stage",
	"code",
	"term",
	"debug",
	"pause",
	"keycast",
	"layout",
	"focus-chat",
	"go",
	"start",
	"resume",
	"end",
	"clear"
]);
/**
* Programs that run the program named among their own words (`command "$DW" front w-42`, `sudo -u u dw front`,
* `xargs "$DW" start --name`): the command they run is read off those words ({@link unwrapped}).
*/
var WRAPPERS = /* @__PURE__ */ new Set([
	"sudo",
	"env",
	"command",
	"exec",
	"nohup",
	"time",
	"arch",
	"nice",
	"caffeinate",
	"timeout",
	"gtimeout",
	"xargs",
	"npx",
	"bunx",
	"pnpm"
]);
/** Programs that run a text as a command line (`bash -c "dw front w-42"`): what they run is looked for in the text. */
var SHELLS = /* @__PURE__ */ new Set([
	"eval",
	"sh",
	"bash",
	"zsh"
]);
/** The words of a package runner that stand before the program it runs (`pnpm exec dw front`, `pnpm dlx agent-desktop`). */
var RUNNER_WORDS = /* @__PURE__ */ new Set(["exec", "dlx"]);
/** True when a word names a program this reader knows: `dw`, `agent-desktop`, a shell, or a wrapper. */
function namesAKnownProgram(word) {
	const name = baseName(word);
	return namesDw(word) || namesAgentDesktop(word) || SHELLS.has(name) || WRAPPERS.has(name);
}
/**
* What a program's word looks like: a name (`printf`, `git-lfs`), a path (`/usr/bin/env`, `./run.sh`, `~/bin/x`),
* or a variable or a substitution (`$AD`, `$(…)/bin/x`). `VAR=value`, a time (`.5s`, `10`), a brace and a format
* are none.
*/
var LOOKS_LIKE_A_PROGRAM = /^(?:[A-Za-z_][A-Za-z0-9_.+-]*|(?:\.{1,2}|~)?\/.+|\$.*)$/;
/**
* Which of a wrapper's words is the program it runs.
*
* The words before the program are the wrapper's own: its options (`-u`), what may be an option's value (the word
* right behind an option: `sudo -u me`), a package runner's `exec` or `dlx`, and what cannot be a program's name:
* `VAR=value` (`env LANG=C`), a number or a time (`timeout 5`, `timeout .5s`), a brace or a word the shell reads
* before a command (`time { …; }`, `time while …`). The first other word is the program. A word that names a
* program this reader knows is the program also right behind an option (`sudo -E bash -c …`,
* `caffeinate -i dw front`): no such command is passed over as an option's value.
*
* @param wrapper - The wrapper's name.
* @param words - The wrapper's words.
* @returns The index of the program's word, or -1 when the wrapper runs none of its words.
*/
function wrappedProgramAt(wrapper, words) {
	let behindOption = false;
	for (const [at, word] of words.entries()) {
		if (wrapper === "env" && ASSIGNMENT.test(word)) {
			behindOption = false;
			continue;
		}
		if (namesAKnownProgram(word)) return at;
		if (word.startsWith("-")) {
			behindOption = !(word === "--" || word.includes("=") || wrapper === "command" || wrapper === "env" && /^-[0iv]+$/.test(word) || wrapper === "sudo" && word === "-E");
			continue;
		}
		const wasBehindOption = behindOption;
		behindOption = false;
		if (wasBehindOption) continue;
		if ((wrapper === "pnpm" || wrapper === "npx" || wrapper === "bunx") && RUNNER_WORDS.has(word)) continue;
		if (SHELL_KEYWORDS.has(word) || !LOOKS_LIKE_A_PROGRAM.test(word)) continue;
		return at;
	}
	return -1;
}
/**
* The command a wrapper runs, read off the wrapper's own words: `command "$DW" front w-42` is `$DW front w-42`,
* `sudo -u me env LANG=C dw front w-42` is `dw front w-42`, and `env printf '%s\n' dw front` is the `printf` it is.
*
* A quoted sentence is one word, so the name of a test (`pnpm test --grep "dw start && dw front"`) is no command.
*
* @param cmd - A simple command.
* @param depth - How many wrappers deep this command stands; more than five are not followed.
* @returns The command the wrapper runs, or `cmd` itself when it is no wrapper or runs none of its words.
*/
function unwrapped(cmd, depth = 0) {
	const wrapper = baseName(cmd.exe);
	if (!WRAPPERS.has(wrapper) || depth > 5) return cmd;
	if (wrapper === "command" && (cmd.firstArg === "-v" || cmd.firstArg === "-V")) return cmd;
	const at = wrappedProgramAt(wrapper, cmd.words);
	if (wrapper === "env") {
		const split = envSplit(cmd.words, at);
		const first = split === void 0 ? void 0 : simpleCommands(split.text)[0];
		if (split !== void 0 && first === void 0) return cmd;
		if (split !== void 0 && first !== void 0) {
			const splitWords = [...first.words, ...split.rest];
			return unwrapped({
				exe: first.exe,
				exeSingleQuoted: false,
				...splitWords.length > 0 ? { firstArg: splitWords[0] } : {},
				words: splitWords
			}, depth + 1);
		}
	}
	if (at === -1) return cmd;
	return unwrapped(commandAt(cmd, at), depth + 1);
}
/** Read only the program and arguments a wrapper or shell passes to a script, leaving out its own options. */
function commandAt(cmd, at) {
	const words = cmd.words.slice(at + 1);
	return {
		exe: cmd.words[at],
		exeSingleQuoted: false,
		...words.length > 0 ? { firstArg: words[0] } : {},
		words
	};
}
/**
* The text `env -S` splits into a command, and the words behind it.
*
* @param words - env's words.
* @param programAt - The index of the word env would run without `-S` ({@link wrappedProgramAt}), or -1: `-S` counts
*   only before it, among env's own options (`env agent-desktop type '-Save as draft'` has none).
* @returns The text and the words behind it; undefined when `-S` is not among env's options.
*/
function envSplit(words, programAt) {
	const ownWords = programAt === -1 ? words.length : programAt;
	for (let at = 0; at < ownWords; at += 1) {
		const word = words[at];
		const joined = /^(?:-S|--split-string=)(.+)$/.exec(word);
		if (joined) return {
			text: joined[1],
			rest: words.slice(at + 1)
		};
		if ((word === "-S" || word === "--split-string") && words[at + 1] !== void 0) return {
			text: words[at + 1],
			rest: words.slice(at + 2)
		};
	}
}
/**
* What a command hands to a shell to run: the first word behind the options of `sh`, `bash` or `zsh` when `-c`
* is among them (also among other letters of one option: `-lc`), and the words of `eval` put together.
*
* The options are read as the shell reads them: `-o` and `-O` take the next word. Without `-c` the shell reads a
* file or its input, and with `-s` it may read its input besides.
*
* @param run - A simple command, its wrappers taken off ({@link unwrapped}).
* @param requireExecution - A wait or action requires execution. A shell with -n only checks syntax.
* @returns `texts`: the texts (none for a command that is no shell); `readsMore`: true for a shell that reads a
*   file or its input. fileAt points to the script when the shell reads a file.
*/
function shellTexts(run, requireExecution) {
	const program = baseName(run.exe);
	if (program === "eval") return {
		texts: [run.words.join(" ")],
		readsMore: false
	};
	if (!SHELLS.has(program)) return {
		texts: [],
		readsMore: false
	};
	let hasCommandOption = false;
	let readsInput = false;
	for (let at = 0; at < run.words.length; at += 1) {
		const word = run.words[at];
		const isOptions = /^[-+][A-Za-z]+$/.test(word);
		if (!isOptions && !word.startsWith("--")) {
			if (hasCommandOption) return {
				texts: [word],
				readsMore: readsInput
			};
			return {
				texts: [],
				readsMore: true,
				...!readsInput && word !== "-" ? { fileAt: at } : {}
			};
		}
		if (word === "--rcfile" || word === "--init-file") at += 1;
		if (!isOptions) continue;
		if (requireExecution && word.startsWith("-") && word.includes("n")) return {
			texts: [],
			readsMore: false
		};
		if (word.startsWith("-") && word.includes("c")) hasCommandOption = true;
		if (word.startsWith("-") && word.includes("s")) readsInput = true;
		if (/[oO]$/.test(word)) at += 1;
	}
	return {
		texts: [],
		readsMore: true
	};
}
/** Recover literal script input for a shell. An unrelated argument is never a script. */
function scriptInput(input) {
	if (input.text !== void 0) return input.text;
	if (!input.pipe || input.redirected) return;
	const source = unwrapped(input.pipe);
	const name = baseName(source.exe);
	if (name === "echo") return source.words.slice(source.firstArg === "-n" ? 1 : 0).join(" ");
	if (name === "printf") {
		const [format, ...values] = source.firstArg === "--" ? source.words.slice(1) : source.words;
		if (format === "%s") return values.join("");
		if (format === "%s\\n" || format === "%s\n") return values.join("\n") + "\n";
		if (format && !format.startsWith("-") && !/%|\\[^n]/.test(format)) return format.replaceAll("\\n", "\n");
	}
	if (name === "cat" && source.words.length === 0) return input.pipe.input?.text;
}
/**
* Check what the shell runs for the typing, rules and walkthrough start decisions.
*
* Read each nested command once. A script path passes only its own words to the text check. A variable can
* name a program set elsewhere in this call, and a shell can read input or a file made by another command.
* In those cases keep the full call available for the check, with comments removed.
*
* @param command - The Bash call as the agent wrote it.
* @param matches - The decision for a program and its actual arguments.
* @param matchesText - The conservative text check for typing and rules. Omit for syntax-only decisions.
* @param scope - Only a foreground job can make the agent wait for the user.
*/
function matchesCommand(command, matches, matchesText, scope = "all") {
	const scanScope = matchesText ? "fallback" : scope;
	const outer = scanned(command, scanScope);
	const mayFeedScript = /[<>|]/.test(command);
	let checkWholeCall = false;
	const visit = (line, depth, repeated = false, redirected = false) => {
		if (line.endsInsideAQuote) checkWholeCall = true;
		for (const cmd of line.commands) {
			const run = unwrapped(cmd);
			const inLoop = repeated || cmd.inLoop === true;
			const discardsOutput = redirected || cmd.discardsOutput === true;
			if (matches(run, inLoop, discardsOutput)) return true;
			if (isDwExecutable(run) || isAgentDesktopExecutable(run)) continue;
			const name = baseName(run.exe);
			if (!run.exeSingleQuoted && name.includes("$")) checkWholeCall = true;
			const source = name === "source" || name === ".";
			if (!source && !SHELLS.has(name)) continue;
			const shell = shellTexts(run, !matchesText);
			if (source || shell.readsMore) {
				const at = source ? run.firstArg === "--" ? 1 : 0 : shell.fileAt;
				const file = at === void 0 ? void 0 : run.words[at];
				if (at !== void 0 && file && namesDw(file)) {
					if (matches(commandAt(run, at), inLoop, discardsOutput)) return true;
					continue;
				}
				if (cmd.input && !source && (at === void 0 || file === "/dev/stdin")) {
					const script = scriptInput(cmd.input);
					if (script !== void 0) shell.texts.push(script);
				}
				if (file && !file.includes("$") && !file.startsWith("/dev/") && !mayFeedScript) {
					if (matchesText?.(run.words.join(" "))) return true;
				} else checkWholeCall = true;
			}
			if (depth >= (scope === "foreground" ? 16 : 3)) checkWholeCall = true;
			else if (shell.texts.some((text) => visit(scanned(text, scanScope), depth + 1, inLoop, discardsOutput))) return true;
		}
		return false;
	};
	return visit(outer, 0) || checkWholeCall && matchesText !== void 0 && matchesText(textToLookAt(command, outer.comments));
}
/** The `dw` commands that begin or end a walkthrough: they wait for a user who types, and no rule holds them. */
var LIFECYCLE_SUBCOMMANDS = /* @__PURE__ */ new Set([
	"go",
	"start",
	"resume",
	"end",
	"clear"
]);
/**
* In a command that cannot be read word by word: `dw` by its name or by the manual's `$DW` / `${DW}`, up to its
* first argument, with the quotes that may close the one and open the other.
*/
var DW_IN_TEXT = `(?:(?:^|[\\s;&|(/"'\`])dw|\\$\\{?DW\\}?)["']?\\s+["']?`;
/** Where a `dw` command's name ends in such text: at a blank, at a quote, at what ends a command, or at the text's end. */
var NAME_END = `(?=[\\s;&|)"'\`<>]|$)`;
/**
* In a command that cannot be read word by word: the pattern for text that looks like one of the given `dw`
* commands, or like `agent-desktop`. `dw` is found by its name or by the manual's `$DW` / `${DW}` (so
* `command "$DW" front w-42` is found), with the quote that closes it.
*
* Called twice below, so that the two patterns are built from one list of commands.
*
* @param subcommands - The `dw` commands to find.
* @returns The pattern.
*/
function actingText(subcommands) {
	const names = [...subcommands].join("|");
	return new RegExp(`agent-desktop|${DW_IN_TEXT}(?:${names})${NAME_END}`);
}
var NOTE_TEXT = new RegExp(`${DW_IN_TEXT}note["']?\\s`, "g");
var WAIT_TEXT = new RegExp(`${DW_IN_TEXT}wait-user["']?\\s`, "g");
/**
* Detect the flag that makes a Note or reading card act when a shell command is ambiguous.
* Keep both scans moving forward even when a line names the same command thousands of times.
*
* @param command - A global pattern that matches the start of the command.
* @param flag - A global pattern for the option that arms the command.
*/
function looksLikeActionWithFlag(text, command, flag) {
	const commandEnd = /[;&|\n]/g;
	let flagAt = -1;
	let endAt = -1;
	for (const match of text.matchAll(command)) {
		const from = match.index + match[0].length;
		if (flagAt < from) {
			flag.lastIndex = from;
			const found = flag.exec(text);
			if (found === null) return false;
			flagAt = found.index;
		}
		if (endAt !== text.length && endAt < from) {
			commandEnd.lastIndex = from;
			endAt = commandEnd.exec(text)?.index ?? text.length;
		}
		if (flagAt < endAt) return true;
	}
	return false;
}
/** Text that looks like an action, apart from Notes and reading cards with a specific option. */
var ACTING_TEXT = actingText(HELD_SUBCOMMANDS);
/** Text that looks like a command that acts on another app: {@link ACTING_TEXT} without the commands that begin or end a walkthrough. */
var APP_ACTING_TEXT = actingText([...HELD_SUBCOMMANDS].filter((name) => !LIFECYCLE_SUBCOMMANDS.has(name)));
/**
* A command line's text as the patterns for a line that cannot be read look at it: without its comments (a
* comment that names a command is none), and with the lines a backslash joins put together (`dw \` and
* `front w-42` on two lines are `dw front w-42`).
*
* @param command - The command line.
* @param comments - The ranges the first scan identified as comments.
*/
function textToLookAt(command, comments) {
	let text = "";
	let from = 0;
	for (const [start, end] of comments) {
		text += command.slice(from, start);
		from = end;
	}
	return (text + command.slice(from)).replace(/\\\n/g, "");
}
/** True when the text looks like a command the pattern names, a Note that opens code or a prepared step. */
function looksActing(text, pattern) {
	return pattern.test(text) || text.includes("--code") && looksLikeActionWithFlag(text, NOTE_TEXT, /--code(?:[\s="']|$)/g) || text.includes("--then") && looksLikeActionWithFlag(text, WAIT_TEXT, /--then(?:[\s"']|$)/g);
}
/** Text that looks like `dw go`, `dw start` or `dw resume`, in a command that cannot be read word by word. */
var STARTING_TEXT = new RegExp(`${DW_IN_TEXT}(?:go|start|resume)${NAME_END}`);
/** cmd_note consumes one value after each of these options. Keep in sync with scripts/dw. */
var NOTE_VALUE_OPTIONS = /* @__PURE__ */ new Set([
	"--title",
	"--anchor",
	"--width",
	"--in",
	"--match",
	"--step",
	"--replace",
	"--place",
	"--planned",
	"--step-key",
	"--step-expect"
]);
/** True when the simple command acts on another app, or closes the HUD or starts it anew. */
function actsOnAnotherApp(cmd) {
	if (isAgentDesktopExecutable(cmd)) return true;
	if (!isDwExecutable(cmd)) return false;
	if (HELD_SUBCOMMANDS.has(cmd.firstArg ?? "")) return true;
	if (cmd.firstArg === "wait-user") {
		for (let at = 1; at < cmd.words.length; at += 1) {
			const word = cmd.words[at];
			if (word === "--button" || word === "--ok" || word === "--no") at += 1;
			else if (word === "--then" || /\$\{[^}]*--then/.test(word)) return true;
		}
		return false;
	}
	if (cmd.firstArg !== "note") return false;
	for (let at = 1; at < cmd.words.length; at += 1) {
		const word = cmd.words[at];
		if (word === "--local") at += 2;
		else if (NOTE_VALUE_OPTIONS.has(word)) at += 1;
		else if (word === "--code" || word.startsWith("--code=") || /\$\{[^}]*--code/.test(word)) return true;
	}
	return false;
}
/**
* Both Bridges check the owner's shell command after Stop and before dispatch. Looping a GUI action
* or discarding dw output hides failures such as the paste that stayed in the Name Box (#136).
*
* @returns How to retry, or undefined when the call can proceed. Never echo command arguments.
*/
function actionRefusal(command) {
	if (!command) return void 0;
	if (!matchesCommand(command, (cmd, inLoop, discardsOutput) => {
		if (!isDwExecutable(cmd)) return false;
		if (discardsOutput) return true;
		return inLoop && (cmd.firstArg === "press" || cmd.firstArg === "click-xy" || cmd.firstArg === "ad");
	})) return void 0;
	return "desktop-walkthrough: Run one GUI action per call. Keep dw output visible. Read the result and verify the target before continuing.";
}
/**
* True for a shell command that acts on another app, or that closes the HUD or starts it anew: only such a command
* waits while the user types a message.
*
* Why it exists: the wait once held every command with `dw` or `desktop-walkthrough` in its text. A line on the bar
* (`dw say`), a page (`dw explain`), a Note (`dw note`) and even a file written into the record folder waited while
* the user typed, and the answer to their question was not shown (issue 96; 41 s and 7 s of a 64 s wait measured
* on 2026-12-16). What only shows something on the HUD takes no keyboard and does not wait.
* Called by the `tool.call` hook of register.ts and by the Antigravity bridge's `PreToolUse`, before a command runs.
*
* @param command - The command's text.
* @returns
* - True: a simple command that runs `agent-desktop`, or `dw` with `ad`, `press`, `click-xy`, `front`, `stage`,
*   `code`, `term`, `debug`, `pause`, `keycast`, `layout`, `focus-chat`, `go`, `start`, `resume`, `end`, `clear`,
*   `note` with `--code` or `wait-user` with `--then`
* - True: the same behind a program that runs the program named among its words (`command "$DW" front w-42`,
*   `sudo agent-desktop click @e1`), in a shell's text (`bash -c "…"`, `eval "…"`), and inside a substitution
* - True: a command line that runs something which cannot be read off its words ({@link matchesCommand}:
*   `$AD click`, `bash script.sh`, `… | sh`) and whose text names `agent-desktop` or an acting `dw` command: a
*   click must not slip through while the user types
* - False: every other command, also one that only names such a command inside a quoted sentence, in the body of
*   a here-document, or as a word of another program (`env printf '%s\n' dw front`), or a file of the skill
*
* @example
* waitsWhileTyping('$DW ad click @e1')                                  // true
* waitsWhileTyping('/opt/homebrew/bin/agent-desktop press Return')      // true
* waitsWhileTyping('$DW say "次は dw press Return を使います"')            // false
* waitsWhileTyping('cat >> ~/.config/desktop-walkthrough/x/README.md')  // false
*/
function waitsWhileTyping(command) {
	return matchesCommand(command, actsOnAnotherApp, (text) => looksActing(text, ACTING_TEXT));
}
/**
* True for a shell command that acts on another app: what the rules of a walkthrough must be in force for.
*
* Why it exists: the bridges hand the rules of a walkthrough to the agent as a message (issue 101), and a command
* that acts is held until the request that carries that message was sent. {@link waitsWhileTyping} also holds the
* commands that begin or end a walkthrough (`dw start`, `dw resume`, `dw end`, `dw clear`): those must run without
* the rules, or a walkthrough could neither begin nor be closed.
* Called by the `tool.call` hook of register.ts and by the Antigravity bridge's `PreToolUse`, before a command runs.
*
* @param command - The command's text.
* @returns True for a command {@link waitsWhileTyping} holds for another reason than beginning or ending a walkthrough.
*
* @example
* actsOnAnApp('$DW front w-42')              // true
* actsOnAnApp('$DW start --name demo')       // false
* actsOnAnApp('$DW end')                     // false
* actsOnAnApp('$DW say "次は dw press です"')   // false
*/
function actsOnAnApp(command) {
	return matchesCommand(command, (cmd) => actsOnAnotherApp(cmd) && !beginsOrEndsAWalkthrough(cmd), (text) => looksActing(text, APP_ACTING_TEXT));
}
/**
* True for a shell command that begins a walkthrough: `dw go`, `dw start` or `dw resume` among its simple commands.
*
* Why it exists: the session that runs it becomes the walkthrough's owner inside that call, so a command that acts
* in the same call is checked before anyone owns the walkthrough. The bridges refuse the two together.
* Called by the `tool.call` hook of register.ts and by the Antigravity bridge's `PreToolUse`.
*
* @param command - The command's text.
* @returns True when one of its simple commands is `dw go`, `dw start` or `dw resume`, also behind a program that runs the
*   program named among its words (`command`, `env`, `xargs`) and in a shell's text (`bash -c "…"`), or when the
*   line runs something that cannot be read off its words and its text looks like one of them.
*
* @example
* startsAWalkthrough('$DW start --name demo && $DW front w-42')          // true
* startsAWalkthrough('command "$DW" start --name demo && "$DW" front x') // true
* startsAWalkthrough('$DW say "dw start は済んでいます"')                   // false
*/
function startsAWalkthrough(command) {
	if (!/\b(?:go|start|resume)\b/.test(command)) return false;
	return matchesCommand(command, (cmd) => isDwExecutable(cmd) && (cmd.firstArg === "go" || cmd.firstArg === "start" || cmd.firstArg === "resume"), (text) => STARTING_TEXT.test(text));
}
/** True when the simple command is `dw start`, `dw resume`, `dw end` or `dw clear`. */
function beginsOrEndsAWalkthrough(cmd) {
	return isDwExecutable(cmd) && LIFECYCLE_SUBCOMMANDS.has(cmd.firstArg ?? "");
}
// ../../hooks/rules.ts
/** How the rules message begins. */
var RULES_MESSAGE_START = "[desktop-walkthrough] The rules of this walkthrough";
/** The rules message's last line. */
var RULES_MESSAGE_END = /\n\[desktop-walkthrough\] End of the rules: \d+ files?\.\s*$/;
/**
* True for a text that is the rules message a bridge handed over: its first words and its last line, both.
*
* Why both: a person's own prompt may begin with the message's first words (a question about that very line), and
* a bridge that hid every such text from the Mirror hid the person's prompt. Called by the Antigravity bridge's
* transcript reader, which shows no row for the message.
*
* @param text - A user message of the conversation.
* @returns True when the text begins as the rules message does and ends with its last line.
*
* @example
* isRulesMessage(rulesMessage(texts).text)                                         // => true
* isRulesMessage('[desktop-walkthrough] The rules of this walkthrough: what is this line?') // => false
*/
function isRulesMessage(text) {
	return text.startsWith(`${RULES_MESSAGE_START}, handed to you by the plugin.`) && RULES_MESSAGE_END.test(text);
}
/**
* Read `scripts/rules`.
*
* @param list - The file's text: one rule file a line, as `<name> <path> [<harness>]`; `#` begins a comment.
* @returns The rule files in the list's order. A line without a path is passed over.
*
* @example
* parseRulesList('skill SKILL.md\nantigravity references/antigravity.md antigravity\n')
* // => [{ name: 'skill', path: 'SKILL.md' }, { name: 'antigravity', path: 'references/antigravity.md', harness: 'antigravity' }]
*/
function parseRulesList(list) {
	const files = [];
	for (const line of list.split("\n")) {
		const [name, path, harness] = line.replace(/#.*$/, "").trim().split(/\s+/);
		if (name === void 0 || name === "" || path === void 0) continue;
		files.push(harness === "antigravity" || harness === "claude" ? {
			name,
			path,
			harness
		} : {
			name,
			path
		});
	}
	return files;
}
/**
* The rule files one harness is given.
*
* @param files - Every file of the list.
* @param harness - The harness the agent runs in.
* @returns The files without those another harness alone is given.
*
* @example
* rulesFor([{ name: 'skill', path: 'SKILL.md' }, { name: 'antigravity', path: 'references/antigravity.md', harness: 'antigravity' }], 'claude')
* // => [{ name: 'skill', path: 'SKILL.md' }]
*/
function rulesFor(files, harness) {
	return files.filter((file) => file.harness === void 0 || file.harness === harness);
}
/**
* Where a rule file is on disk.
*
* @param file - The file of the list.
* @param pluginRoot - The plugin's folder, absolute.
* @param home - The user's home folder, absolute.
* @returns The absolute path: under `home` for a path that begins with `~/`, under `pluginRoot` otherwise.
*
* @example
* rulePath({ name: 'notes', path: '~/.config/desktop-walkthrough/notes.md' }, '/p', '/Users/u')
* // => '/Users/u/.config/desktop-walkthrough/notes.md'
*/
function rulePath(file, pluginRoot, home) {
	if (file.path.startsWith("~/")) return `${home}/${file.path.slice(2)}`;
	return file.path.startsWith("/") ? file.path : `${pluginRoot}/${file.path}`;
}
/**
* Build the message that hands the rules over.
*
* Every file is in it whole, under a line that names it, between a first and a last line of the plugin's own. A
* file that could not be read is named where it would stand and in the first line, so the agent knows what it did
* not get and is not told that it has everything.
*
* @param texts - The files in the list's order, each with its text (undefined when it could not be read).
* @returns The message, the files it holds and the names of those it misses.
*
* @example
* rulesMessage([{ file: { name: 'hud', path: 'references/hud.md' }, text: '# The HUD\n' }]).text
* // => '[desktop-walkthrough] The rules of this walkthrough, …\n\n===== hud: references/hud.md =====\n# The HUD\n\n[desktop-walkthrough] End of the rules: 1 file.'
*/
function rulesMessage(texts) {
	const files = [];
	const missing = [];
	const parts = [];
	for (const { file, text } of texts) {
		if (text === void 0) {
			missing.push(file.name);
			parts.push(`===== ${file.name}: ${file.path} is missing =====`);
			continue;
		}
		files.push({
			name: file.name,
			chars: text.length
		});
		parts.push(`===== ${file.name}: ${file.path} =====\n${text.endsWith("\n") ? text : `${text}\n`}`);
	}
	parts.push(`[desktop-walkthrough] End of the rules: ${files.length} ${files.length === 1 ? "file" : "files"}.`);
	const holds = missing.length === 0 ? "Every rule file is in this message: read none of them again." : `${missing.length} rule ${missing.length === 1 ? "file" : "files"} could not be read and ${missing.length === 1 ? "is" : "are"} named below as missing (${missing.join(", ")}); every other rule file is in this message: read none of those again.`;
	parts.unshift(`${RULES_MESSAGE_START}, handed to you by the plugin. They are in force now. ${holds}`);
	return {
		text: parts.join("\n\n"),
		files,
		missing
	};
}
/**
* Where a session's rules stand, from the record on disk.
*
* @param record - `bridge/rules.json` as it was read, or undefined when there is none or it cannot be read.
* @param session - The session that asks.
* @returns
* - The record's state, for the session the record names
* - `none` for another session's record and for no record
*
* @example
* rulesState({ session: 'a', state: 'handed', at: 1, why: 'start', files: [], missing: [] }, 'a') // => 'handed'
* rulesState({ session: 'a', state: 'handed', at: 1, why: 'start', files: [], missing: [] }, 'b') // => 'none'
*/
function rulesState(record, session) {
	return record !== void 0 && record.session === session ? record.state : "none";
}
/** True for a value that is one entry of a record's `files`. */
function isFileEntry(value) {
	return typeof value === "object" && value !== null && "name" in value && "chars" in value && typeof value.name === "string" && typeof value.chars === "number";
}
/** True for a value that is a {@link RulesWhy}. */
function isRulesWhy(value) {
	return value === "start" || value === "before acting" || value === "compaction" || value === "lost" || value === "age";
}
/**
* Read `bridge/rules.json`.
*
* @param text - The file's text.
* @returns
* - The record, for text that holds a session, a state and a time
* - undefined for anything else: a broken file counts as no hand-over, so the rules are handed over again
*
* @example
* parseRulesRecord('{"session":"a","state":"in force","at":5,"why":"start","files":[],"missing":[]}')?.state // => 'in force'
* parseRulesRecord('not json') // => undefined
*/
function parseRulesRecord(text) {
	let value;
	try {
		value = JSON.parse(text);
	} catch {
		return;
	}
	if (typeof value !== "object" || value === null) return void 0;
	if (!("session" in value) || !("state" in value) || !("at" in value)) return void 0;
	if (typeof value.session !== "string" || typeof value.at !== "number") return void 0;
	if (value.state !== "handed" && value.state !== "in force") return void 0;
	return {
		session: value.session,
		state: value.state,
		at: value.at,
		why: "why" in value && isRulesWhy(value.why) ? value.why : "start",
		files: "files" in value && Array.isArray(value.files) ? value.files.filter(isFileEntry) : [],
		missing: "missing" in value && Array.isArray(value.missing) ? value.missing.filter((name) => typeof name === "string") : [],
		..."checkpoint" in value && typeof value.checkpoint === "number" && Number.isSafeInteger(value.checkpoint) && value.checkpoint >= 0 ? { checkpoint: value.checkpoint } : {},
		..."checkpointAt" in value && typeof value.checkpointAt === "number" && Number.isFinite(value.checkpointAt) ? { checkpointAt: value.checkpointAt } : {},
		..."row" in value && typeof value.row === "string" ? { row: value.row } : {}
	};
}
/**
* The answer to a command that acts and is held: the rules were handed over just now, or wait for the next request.
*
* @param plugin - The plugin's name, as the harness shows it.
* @returns The line.
*
* @example
* rulesHandedLine('desktop-walkthrough')
* // => 'desktop-walkthrough: the plugin has just handed you the rules of this walkthrough (the next message). Read them, then run this command again.'
*/
function rulesHandedLine(plugin) {
	return `${plugin}: the plugin has just handed you the rules of this walkthrough (the next message). Read them, then run this command again.`;
}
/**
* The answer to a call that starts a walkthrough and acts in one go.
*
* @param plugin - The plugin's name.
* @returns The line.
*
* @example
* rulesOwnCallLine('desktop-walkthrough')
* // => 'desktop-walkthrough: start the walkthrough in a call of its own (the plugin hands you its rules right after it), then act.'
*/
function rulesOwnCallLine(plugin) {
	return `${plugin}: start the walkthrough in a call of its own (the plugin hands you its rules right after it), then act.`;
}
/**
* The answer to a subagent's command that acts in a walkthrough: the rules are in the main conversation alone.
*
* @param plugin - The plugin's name.
* @returns The line.
*
* @example
* rulesSubagentLine('desktop-walkthrough')
* // => 'desktop-walkthrough: a subagent does not hold the rules of this walkthrough, so it may not act on another app. Hand this step back to the main conversation.'
*/
function rulesSubagentLine(plugin) {
	return `${plugin}: a subagent does not hold the rules of this walkthrough, so it may not act on another app. Hand this step back to the main conversation.`;
}
/**
* The answer to a command that acts while a hand-over failed and will be tried again with the next command.
*
* @param plugin - The plugin's name.
* @param reason - Why the hand-over failed.
* @returns The line.
*
* @example
* rulesRetryLine('desktop-walkthrough', 'session.append denied: busy')
* // => 'desktop-walkthrough: the rules of this walkthrough could not be handed to you yet (session.append denied: busy). Run this command again.'
*/
function rulesRetryLine(plugin, reason) {
	return `${plugin}: the rules of this walkthrough could not be handed to you yet (${reason}). Run this command again.`;
}
/**
* The answer to a command that acts when a bridge can neither hand the rules over nor remember that it tried: it
* cannot tell the agent once and then let the commands run, so the commands stay held and the person is asked.
*
* @param plugin - The plugin's name.
* @param reason - What cannot be written.
* @returns The line.
*
* @example
* rulesBlockedLine('desktop-walkthrough', 'EISDIR: illegal operation on a directory')
* // => 'desktop-walkthrough: the plugin cannot hand you the rules of this walkthrough, and cannot keep count of its tries (EISDIR: illegal operation on a directory). Do not act: tell the user that the state folder of desktop-walkthrough cannot be written.'
*/
function rulesBlockedLine(plugin, reason) {
	return `${plugin}: the plugin cannot hand you the rules of this walkthrough, and cannot keep count of its tries (${reason}). Do not act: tell the user that the state folder of desktop-walkthrough cannot be written.`;
}
/**
* The answer to a command that acts once the hand-over failed {@link RULES_FAILURE_LIMIT} times in a row: the agent
* is told to read the rules itself, and the commands that act are run from then on.
*
* @param plugin - The plugin's name.
* @param reason - Why the last hand-over failed.
* @returns The line.
*
* @example
* rulesFailedLine('desktop-walkthrough', 'session.append denied: busy')
* // => 'desktop-walkthrough: the plugin could not hand you the rules (session.append denied: busy). Run $DW rules, then $DW rules <name> for each file it lists, then go on.'
*/
function rulesFailedLine(plugin, reason) {
	return `${plugin}: the plugin could not hand you the rules (${reason}). Run $DW rules, then $DW rules <name> for each file it lists, then go on.`;
}
// src/classify.ts
/**
* Antigravity tool classification and status-bar formatting, mirroring `hooks/register.ts`.
*
* Why it exists: the HUD decides whether the bar shows `<Agent> using Mac`, `スキル更新中`,
* `待機中`, or `その他作業中`. A tool call does not write the bar's sentence.
*/
/** Files belonging to this skill's own source or private notes. */
var SKILL_FILE = /(skills|plugins|repository)\/desktop-walkthrough\/|\.config\/desktop-walkthrough\/notes\.md/;
/** Shell commands that edit, build, or test this skill rather than running a walkthrough with it. */
var SKILL_COMMAND = /desktop-walkthrough\/(hud|hooks|packages|explainer|references|\.claude-plugin|\.antigravity-plugin|hooks\.json|SKILL\.md|README\.md|scripts\/(check|agy-hook|hud-unit|hud-acting-check|hud-preview-check|dw-check|handout-check))|cd\s+\S*(skills|plugins|repository)\/desktop-walkthrough(?![\w/.-])|\bStatusHUD\b|\bDW_HOME=/;
/** True when any simple command in `command` runs `dw wait-user` or `dw ask`. */
function isWaitCommand(command) {
	return simpleCommands(command).some((cmd) => isDwExecutable(cmd) && (cmd.firstArg === "wait-user" || cmd.firstArg === "ask"));
}
/** Antigravity tools that exist solely to wait for the user or a timer. */
var WAITING_TOOLS = /* @__PURE__ */ new Set(["ask_question", "schedule"]);
/** Antigravity tools that only read or update internal chat UI state: never overwrite the bar narration. */
var QUIET_TOOLS = /* @__PURE__ */ new Set([
	"read_file",
	"update_focus",
	"update_steps",
	"list_resources",
	"read_resource",
	"list_plugin_accounts"
]);
/**
* Extract the shell command line from an Antigravity `run_command` tool call.
*
* @param tool - Tool name from `PreToolUse`.
* @param args - Tool arguments object.
* @returns The command string, or empty string for non-shell tools.
*/
function commandOfTool(tool, args) {
	if (tool !== "run_command") return "";
	return typeof args.CommandLine === "string" ? args.CommandLine : "";
}
/**
* True when a tool call acts on another app, or closes the HUD or starts it anew (`dw end`, `dw clear`, `dw start`,
* `dw resume`: the text being typed would go with its Input box): only such a call waits while the user types in
* the HUD.
*
* Why it exists: `PreToolUse` once held every `dw` command while the user typed, also `dw say`, `dw explain` and
* `dw note`, which only show something (issue 96). The rule is the shared one ({@link waitsWhileTyping} of
* hooks/commands.ts), so both harnesses hold the same commands. Called by `PreToolUse` in hooks.ts.
*
* @param tool - Tool name from `PreToolUse`.
* @param args - Tool arguments object.
* @returns False for a tool that runs no shell command, and for a command that only shows something on the HUD.
*/
function holdsWhileTyping(tool, args) {
	const command = commandOfTool(tool, args);
	return command !== "" && waitsWhileTyping(command);
}
/**
* Classify an Antigravity tool call so the HUD shows `スキル更新中`, `待機中`, or `その他作業中`.
*
* @param tool - Tool name from `PreToolUse`.
* @param args - Tool arguments object (`CommandLine`, `Path`, `WaitMsBeforeAsync`, ...).
* @returns The tool class, or `undefined` for quiet read/bookkeeping calls outside the skill.
*/
function classifyAntigravityTool(tool, args) {
	const text = (key) => typeof args[key] === "string" ? args[key] : "";
	if (WAITING_TOOLS.has(tool)) return "waiting";
	if (tool === "run_command") {
		const command = text("CommandLine");
		const waitMs = typeof args.WaitMsBeforeAsync === "number" ? args.WaitMsBeforeAsync : 5e3;
		if (!(args.IsDaemon === true || waitMs <= 1e3) && isWaitCommand(command)) return "waiting";
		return SKILL_COMMAND.test(command) ? "skill" : "other";
	}
	const target = text("Path") || text("Cwd") || text("ScriptPath");
	if (target !== "" && SKILL_FILE.test(target)) return "skill";
	return QUIET_TOOLS.has(tool) ? void 0 : "other";
}
// src/cursor.ts
/**
* Raw-byte cursor for HUD -> bridge JSONL files (`inbox.jsonl` and `control.jsonl`).
*
* Why it exists: HUD appends UTF-8 JSON lines while hooks and `dw watch-inbox` consume them under
* the shared kernel flock (`bridge/bridge.lock`). Reading raw bytes up to the last complete `\n`
* guarantees multi-byte UTF-8 characters never skew offsets and a partially written trailing record
* is left untouched until its newline arrives.
*/
/** Chunk size used when scanning backward for the last complete newline boundary on cursor init. */
var TAIL_SCAN_CHUNK_BYTES = 4096;
/**
* Find the byte offset immediately after the last `\n` in `filePath` (or `0` if none exists).
*
* Keeps cursor initialization on a complete record boundary so an in-flight partial write without
* its trailing newline is left unread rather than skipped mid-line.
*/
function findLastNewlineOffset(filePath, fileSize) {
	if (fileSize <= 0) return 0;
	const fd = fs.openSync(filePath, "r");
	try {
		let remaining = fileSize;
		const buf = Buffer.allocUnsafe(Math.min(TAIL_SCAN_CHUNK_BYTES, fileSize));
		while (remaining > 0) {
			const chunkLen = Math.min(buf.length, remaining);
			const chunkStart = remaining - chunkLen;
			let got = 0;
			while (got < chunkLen) {
				const n = fs.readSync(fd, buf, got, chunkLen - got, chunkStart + got);
				if (n <= 0) break;
				got += n;
			}
			const idx = buf.subarray(0, got).lastIndexOf(10);
			if (idx !== -1) return chunkStart + idx + 1;
			remaining = chunkStart;
		}
		return 0;
	} finally {
		fs.closeSync(fd);
	}
}
/** True when a parsed JSON value is an object. Arrays and other values are not inbox records. */
function isJsonObject(item) {
	return typeof item === "object" && item !== null && !Array.isArray(item);
}
/**
* Read unread complete JSON lines from `filePath` starting at the byte offset in `offsetPath`.
*
* Does NOT commit `nextOffset` — callers call {@link commitOffset} only after handling/flushing
* output, so a broken pipe or crash before delivery never silently drops a message.
* Each record's {@link UnreadBatch.spans} entry is measured from the file's bytes, so a multi-byte
* character cannot move the next line's place.
*
* @param filePath - JSONL file written by the HUD (`inbox.jsonl` or `control.jsonl`).
* @param offsetPath - Persisted raw-byte cursor file (`inbox.offset` or `control.offset`).
* @returns Parsed records, the byte span of each record's line, and the new raw-byte offset to commit.
*   `spans` is empty wherever `records` is empty.
*/
function peekUnreadJsonl(filePath, offsetPath) {
	let stat;
	try {
		stat = fs.statSync(filePath);
	} catch {
		return {
			records: [],
			spans: [],
			nextOffset: 0,
			initializedToEnd: false,
			consumedCompleteBytes: false
		};
	}
	let rawOffset;
	try {
		rawOffset = fs.readFileSync(offsetPath, "utf8").trim();
	} catch (err) {
		if (err?.code === "ENOENT") return {
			records: [],
			spans: [],
			nextOffset: findLastNewlineOffset(filePath, stat.size),
			initializedToEnd: true,
			consumedCompleteBytes: false
		};
		return {
			records: [],
			spans: [],
			nextOffset: 0,
			initializedToEnd: false,
			consumedCompleteBytes: false
		};
	}
	const parsed = /^\d+$/.test(rawOffset) ? Number(rawOffset) : NaN;
	if (!Number.isSafeInteger(parsed) || parsed < 0 || stat.size < parsed) return {
		records: [],
		spans: [],
		nextOffset: findLastNewlineOffset(filePath, stat.size),
		initializedToEnd: true,
		consumedCompleteBytes: false
	};
	if (stat.size === parsed) return {
		records: [],
		spans: [],
		nextOffset: parsed,
		initializedToEnd: false,
		consumedCompleteBytes: false
	};
	const length = stat.size - parsed;
	const buf = Buffer.allocUnsafe(length);
	const fd = fs.openSync(filePath, "r");
	let bytesRead = 0;
	try {
		while (bytesRead < length) {
			const n = fs.readSync(fd, buf, bytesRead, length - bytesRead, parsed + bytesRead);
			if (n <= 0) break;
			bytesRead += n;
		}
	} finally {
		fs.closeSync(fd);
	}
	const slice = buf.subarray(0, bytesRead);
	const lastNewline = slice.lastIndexOf(10);
	if (lastNewline === -1) return {
		records: [],
		spans: [],
		nextOffset: parsed,
		initializedToEnd: false,
		consumedCompleteBytes: false
	};
	const completeBytes = slice.subarray(0, lastNewline + 1);
	const nextOffset = parsed + completeBytes.length;
	const records = [];
	const spans = [];
	let lineStart = 0;
	for (let index = 0; index < completeBytes.length; index += 1) {
		if (completeBytes[index] !== 10) continue;
		const start = parsed + lineStart;
		const end = parsed + index + 1;
		const lineBytes = completeBytes.subarray(lineStart, index);
		lineStart = index + 1;
		const trimmed = lineBytes.toString("utf8").trim();
		if (trimmed === "") continue;
		try {
			const item = JSON.parse(trimmed);
			if (!isJsonObject(item)) continue;
			records.push(item);
			spans.push({
				start,
				end
			});
		} catch {}
	}
	return {
		records,
		spans,
		nextOffset,
		initializedToEnd: false,
		consumedCompleteBytes: true
	};
}
/**
* Persist the raw-byte offset atomically after records have been delivered or initialized.
*
* @param offsetPath - Persisted offset file path.
* @param offset - Non-negative byte offset.
*/
function commitOffset(offsetPath, offset) {
	atomicWrite(offsetPath, `${Math.max(0, Math.floor(offset))}\n`);
}
/** The Bridge uses this exact prefix for the HUD messages it injects into an invocation. */
var INJECTED_PROMPT_PREFIX = "The user sent this message from the HUD while you were working:\n";
/** Long tool input/output clipping limits (matches `hooks/mirror.ts`). */
var HEAD_LINES = 40;
var HEAD_CHARS = 6e3;
/** Maximum prompt/reply text length (matches `hooks/mirror.ts`). */
var TEXT_CHARS = 6e4;
/** Maximum array items retained in clipped tool values (matches `hooks/mirror.ts`). */
var LIST_ITEMS = 200;
/**
* Cut a long text down to its head while preserving whole-text counts. The text is kept as it is (issue 113).
*
* Mirrors `clipText` in `hooks/mirror.ts`.
*
* @param text - Raw string from a tool input or output.
* @param maxLines - Maximum lines to retain.
* @param maxChars - Maximum characters to retain.
* @returns The string itself when short, otherwise a {@link Text} clipped descriptor.
*/
function clipText(text, maxLines = HEAD_LINES, maxChars = HEAD_CHARS) {
	let lines = 1;
	let origCut = -1;
	for (let at = text.indexOf("\n"); at !== -1; at = text.indexOf("\n", at + 1)) {
		if (lines === maxLines && origCut === -1) origCut = at;
		lines += 1;
	}
	if (origCut === -1 && text.length <= maxChars) return text;
	const end = Math.min(origCut === -1 ? text.length : origCut, maxChars);
	return {
		head: text.slice(0, end),
		lines,
		chars: text.length
	};
}
/**
* Recursively clip an arbitrary tool argument or output value for the Mirror.
*
* @param value - Unstructured value from transcript JSON.
* @param depth - Current recursion depth guard.
* @returns The value, bounded in depth, list length and text length.
*/
function clipValue(value, depth = 0) {
	if (typeof value === "string") return clipText(value);
	if (value === null || typeof value !== "object") return value;
	if (depth >= 8) return void 0;
	if (Array.isArray(value)) {
		const kept = value.slice(0, LIST_ITEMS).map((item) => clipValue(item, depth + 1));
		if (value.length > LIST_ITEMS) kept.push({ __dwMore: value.length - LIST_ITEMS });
		return kept;
	}
	const out = {};
	for (const [key, item] of Object.entries(value)) Object.defineProperty(out, key, {
		value: clipValue(item, depth + 1),
		enumerable: true,
		writable: true,
		configurable: true
	});
	return out;
}
/** Bound a prompt, reply, notice, or feed summary text block. */
function rowText(text, maxChars = TEXT_CHARS) {
	return text.length > maxChars ? `${text.slice(0, maxChars)}…` : text;
}
/**
* Unwrap Antigravity's JSON-stringified tool argument fields (e.g., `"\"echo hi\""` -> `"echo hi"`,
* `"5000"` -> `5000`) so Mirror tool renderers receive natural values.
*/
function unwrapToolArgs(args) {
	if (!args || typeof args !== "object") return {};
	const out = {};
	for (const [key, value] of Object.entries(args)) {
		let unwrapped = value;
		if (typeof value === "string") {
			const trimmed = value.trim();
			if (trimmed.startsWith("\"") && trimmed.endsWith("\"") || trimmed.startsWith("{") && trimmed.endsWith("}") || trimmed.startsWith("[") && trimmed.endsWith("]") || trimmed === "true" || trimmed === "false" || /^-?\d+(?:\.\d+)?$/.test(trimmed)) try {
				unwrapped = JSON.parse(trimmed);
			} catch {}
		}
		Object.defineProperty(out, key, {
			value: unwrapped,
			enumerable: true,
			writable: true,
			configurable: true
		});
	}
	return out;
}
/**
* Extract the human-written prompt from Antigravity's `USER_INPUT` content wrapper.
*
* @param content - Raw `content` field of a `USER_INPUT` step.
* @returns Cleaned prompt text and prompt origin (`composer` or `task-notification`).
*/
function extractUserRequest(content) {
	const trimmed = content.trim();
	if (trimmed === "") return void 0;
	const userMatch = /<USER_REQUEST>\s*([\s\S]*?)\s*<\/USER_REQUEST>/.exec(trimmed);
	if (userMatch?.[1] !== void 0) {
		const body = userMatch[1].trim();
		return body === "" ? void 0 : {
			text: body,
			origin: "composer"
		};
	}
	const sysMatch = /<SYSTEM_MESSAGE>\s*([\s\S]*?)\s*<\/SYSTEM_MESSAGE>/.exec(trimmed);
	if (sysMatch?.[1] !== void 0) {
		const firstLine = sysMatch[1].trim().split("\n")[0] ?? "";
		return firstLine === "" ? void 0 : {
			text: firstLine,
			origin: "task-notification"
		};
	}
	const stripped = trimmed.replace(/<ADDITIONAL_METADATA>[\s\S]*?<\/ADDITIONAL_METADATA>/g, "").replace(/<USER_SETTINGS_CHANGE>[\s\S]*?<\/USER_SETTINGS_CHANGE>/g, "").trim();
	return stripped === "" ? void 0 : {
		text: stripped,
		origin: "composer"
	};
}
/** Parse valid JSONL steps from a transcript file, ignoring an incomplete or malformed trailing line. */
function parseTranscriptLines(raw) {
	const steps = [];
	for (const line of raw.split("\n")) {
		const trimmed = line.trim();
		if (trimmed === "") continue;
		try {
			const parsed = JSON.parse(trimmed);
			if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) steps.push(parsed);
		} catch {}
	}
	return steps;
}
/** Transcript step statuses that explicitly indicate an interrupted or cancelled execution. */
var INTERRUPTED_STATUSES = /* @__PURE__ */ new Set([
	"CANCELLED",
	"CANCELED",
	"INTERRUPTED"
]);
/** True when a transcript step carries an explicit cancelled/interrupted status. */
function isInterruptedStatus(status) {
	return typeof status === "string" && INTERRUPTED_STATUSES.has(status.toUpperCase());
}
/**
* Detect whether a paired tool result represents an error.
*
* Uses structured `status === 'ERROR'` across all tools. For `run_command`, non-zero exit codes
* arrive with `status === 'DONE'`, so restrict the text fallback strictly to the `run_command`
* metadata header before `Command output:` (never inspecting command stdout or other tools' output).
*/
function isToolResultError(toolName, resultStep) {
	if (!resultStep) return false;
	if (resultStep.status === "ERROR") return true;
	if (toolName !== "run_command" || typeof resultStep.content !== "string") return false;
	const outputIdx = resultStep.content.search(/^Command output:/m);
	const header = outputIdx === -1 ? resultStep.content : resultStep.content.slice(0, outputIdx);
	return /^Command exited with code [1-9]\d*\.?$/m.test(header);
}
/** Summarize a tool call for the plain `feed.jsonl` fallback view. */
function formatFeedTool(tool, args) {
	const pick = (key) => typeof args[key] === "string" ? args[key] : void 0;
	if (tool === "run_command") {
		const summary = pick("toolSummary");
		const cmd = pick("CommandLine") ?? "";
		return `run_command${summary ? `: ${summary}` : ""}\n$ ${cmd}`;
	}
	const detail = pick("Path") ?? pick("query") ?? pick("Role") ?? pick("ToolName") ?? "";
	return `${tool}${detail ? `: ${detail}` : ""}`;
}
/** Parse ISO timestamp to epoch ms, returning `undefined` when absent or invalid. */
function parseOptionalTimestamp(iso) {
	if (!iso) return void 0;
	const ms = Date.parse(iso);
	return Number.isFinite(ms) ? ms : void 0;
}
/**
* Check for a chat Prompt before PreInvocation lifts a stamped Stop.
*
* Read only the last complete record. A wakeup or an injected step cannot lift Stop.
* @returns The chat send time, or undefined when its source or time is uncertain.
*/
function lastChatPromptAt(transcriptPath) {
	if (!transcriptPath) return void 0;
	try {
		const fd = fs.openSync(transcriptPath, "r");
		try {
			const size = fs.fstatSync(fd).size;
			const start = Math.max(0, size - 262144);
			const bytes = Buffer.alloc(size - start);
			if (fs.readSync(fd, bytes, 0, bytes.length, start) !== bytes.length) return void 0;
			const end = bytes.length - 1;
			if (end < 1 || bytes[end] !== 10) return void 0;
			const offset = bytes.lastIndexOf(10, end - 1) + 1;
			if (offset === 0 && start > 0) return void 0;
			const [step] = parseTranscriptLines(bytes.toString("utf8", offset, end));
			if (step?.type === "USER_INPUT" && step.source === "USER_EXPLICIT") return parseOptionalTimestamp(step.created_at);
		} finally {
			fs.closeSync(fd);
		}
	} catch {
		return;
	}
}
/** Minimal `LiveDocument` published when an explicit busy/idle transition occurs without a readable transcript. */
function buildFallbackLive(isBusy) {
	return {
		v: 1,
		isBusy,
		...isBusy ? { spinner: {
			word: "Working",
			suffix: "…",
			mode: "responding"
		} } : {}
	};
}
/** Rebuild version 1 caches once so existing Rows regain their creation times for Mirror Prompt ordering. */
var TRANSCRIPT_CACHE_VERSION = 2;
/** Create a clean empty transcript reducer accumulator. */
function createEmptyAccumulator() {
	return {
		stepCount: 0,
		dropped: 0,
		rows: [],
		feed: [],
		turnOutputTokens: 0,
		activePlanner: null,
		unresolvedTools: []
	};
}
/** Create a clean empty persisted cache anchored to `(sessionId, sourcePath, dev, ino)`. */
function createEmptyCache(sessionId, sourcePath, dev, ino) {
	return {
		v: TRANSCRIPT_CACHE_VERSION,
		sessionId,
		sourcePath,
		dev,
		ino,
		offset: 0,
		...createEmptyAccumulator()
	};
}
/** Build the protocol `TranscriptDocument` view from a reducer accumulator. */
function buildTranscriptDocument(sessionId, state) {
	return {
		v: 1,
		sessionId,
		dropped: state.dropped,
		rows: state.rows
	};
}
/** Build the protocol `LiveDocument` from busy state and current-turn timing/token counters. */
function buildLiveDocument(isBusy, lastTurnStartMs, turnOutputTokens) {
	return {
		v: 1,
		isBusy,
		...isBusy && lastTurnStartMs !== void 0 ? { startedAt: lastTurnStartMs } : {},
		...isBusy && turnOutputTokens > 0 ? { responseLength: turnOutputTokens * 4 } : {},
		...isBusy ? { spinner: {
			word: "Working",
			suffix: "…",
			mode: "responding"
		} } : {}
	};
}
/** Serialize `FeedEntry[]` to newline-terminated JSONL (empty string when empty). */
function formatFeedJsonl(feed) {
	return feed.length === 0 ? "" : `${feed.map((entry) => JSON.stringify(entry)).join("\n")}\n`;
}
/** Remove one resolved tool call from `unresolvedTools`. */
function removeUnresolved(state, rowAbsIdx) {
	const idx = state.unresolvedTools.findIndex((entry) => entry.rowAbsIdx === rowAbsIdx);
	if (idx !== -1) state.unresolvedTools.splice(idx, 1);
}
/** Clear `isRunning` on every retained unresolved tool row from an ending turn. */
function clearTurnUnresolvedRunning(state) {
	let changed = false;
	for (const entry of state.unresolvedTools) {
		const idx = entry.rowAbsIdx - state.dropped;
		if (idx < 0 || idx >= state.rows.length) continue;
		const row = state.rows[idx];
		if (row?.kind === "tool" && row.isRunning) {
			state.rows[idx] = {
				...row,
				isRunning: false
			};
			changed = true;
		}
	}
	return changed;
}
/** Mark every retained unresolved tool call in the current turn as superseded by a later planner step. */
function markHasLaterPlanner(state) {
	let changed = false;
	for (const entry of state.unresolvedTools) {
		entry.hasLaterPlanner = true;
		const idx = entry.rowAbsIdx - state.dropped;
		if (idx < 0 || idx >= state.rows.length) continue;
		const row = state.rows[idx];
		if (row?.kind === "tool" && row.isRunning) {
			state.rows[idx] = {
				...row,
				isRunning: false
			};
			changed = true;
		}
	}
	return changed;
}
/** Mark every retained unresolved tool call in the current turn as interrupted by an `ERROR_MESSAGE`. */
function markTurnUnresolvedInterrupted(state) {
	let changed = false;
	for (const entry of state.unresolvedTools) {
		const idx = entry.rowAbsIdx - state.dropped;
		if (idx < 0 || idx >= state.rows.length) continue;
		const row = state.rows[idx];
		if (row?.kind === "tool" && (!row.isInterrupted || row.isRunning)) {
			state.rows[idx] = {
				...row,
				isRunning: false,
				isInterrupted: true
			};
			changed = true;
		}
	}
	return changed;
}
/**
* Reconcile `isRunning` on current-turn unresolved tool rows against `isBusy`.
*
* Returns true if at least one retained row changed so callers can skip rewriting
* `mirror-transcript.json` on busy/idle transitions when no tool row flipped.
*/
function reconcileRunningFlags(state, isBusy) {
	let changed = false;
	for (const entry of state.unresolvedTools) {
		const idx = entry.rowAbsIdx - state.dropped;
		if (idx < 0 || idx >= state.rows.length) continue;
		const row = state.rows[idx];
		if (row?.kind !== "tool") continue;
		const nextRunning = isBusy && !row.isInterrupted && !entry.hasLaterPlanner;
		if (row.isRunning !== nextRunning) {
			state.rows[idx] = {
				...row,
				isRunning: nextRunning
			};
			changed = true;
		}
	}
	return changed;
}
/**
* Advance `state` by one ordered batch of newly parsed `TranscriptStep` records.
*
* Preserves associative equivalence (`apply(apply(empty, A), B) === apply(empty, A ++ B)`),
* ordered `PLANNER_RESPONSE` -> contiguous `GENERIC` pairing across batches,
* and `ROW_LIMIT` / `FEED_LIMIT` truncation.
*/
function applyTranscriptSteps(state, steps) {
	let rowsMutated = false;
	let feedMutated = false;
	for (const step of steps) {
		const ordinal = state.stepCount;
		state.stepCount += 1;
		if (!step) {
			state.activePlanner = null;
			continue;
		}
		if (step.type === "GENERIC" && state.activePlanner !== null) {
			const planner = state.activePlanner;
			const slot = planner.calls[planner.pairedCount] ?? null;
			planner.pairedCount += 1;
			if (planner.pairedCount >= planner.totalCalls) state.activePlanner = null;
			if (slot !== null) {
				removeUnresolved(state, slot.rowAbsIdx);
				const rowIdx = slot.rowAbsIdx - state.dropped;
				if (rowIdx >= 0 && rowIdx < state.rows.length) {
					const existing = state.rows[rowIdx];
					if (existing?.kind === "tool") {
						const rawOutput = typeof step.content === "string" ? step.content : void 0;
						const errored = isToolResultError(slot.toolName, step);
						const interrupted = isInterruptedStatus(step.status);
						const updated = {
							...existing,
							isRunning: false,
							isErrored: errored,
							isInterrupted: interrupted,
							...rawOutput === void 0 ? {} : { output: clipText(rawOutput) }
						};
						state.rows[rowIdx] = updated;
						rowsMutated = true;
					}
				}
			}
			continue;
		}
		state.activePlanner = null;
		const stepIdx = typeof step.step_index === "number" ? step.step_index : ordinal;
		const parsedTs = parseOptionalTimestamp(step.created_at);
		const timing = parsedTs === void 0 ? {} : { firstSeen: parsedTs };
		const ts = parsedTs ?? stepIdx;
		if (step.type === "USER_INPUT" && typeof step.content === "string") {
			const extracted = extractUserRequest(step.content);
			if (!extracted) continue;
			if (step.source === "SYSTEM_SDK" && extracted.text.startsWith("The user sent this message from the HUD while you were working:\n")) continue;
			if (isRulesMessage(extracted.text)) continue;
			if (extracted.origin === "composer") {
				if (clearTurnUnresolvedRunning(state)) rowsMutated = true;
				state.unresolvedTools = [];
				state.lastTurnStartMs = parsedTs;
				state.turnOutputTokens = 0;
			}
			const text = rowText(extracted.text);
			state.rows.push({
				kind: "prompt",
				id: `prompt-${stepIdx}`,
				text,
				origin: extracted.origin,
				...timing
			});
			state.feed.push({
				role: "you",
				text,
				ts
			});
			rowsMutated = true;
			feedMutated = true;
			continue;
		}
		if (step.type === "PLANNER_RESPONSE") {
			if (markHasLaterPlanner(state)) rowsMutated = true;
			if (typeof step.output_tokens === "number" && Number.isFinite(step.output_tokens)) state.turnOutputTokens += step.output_tokens;
			const content = typeof step.content === "string" ? step.content.trim() : "";
			if (content !== "") {
				const text = rowText(content);
				state.rows.push({
					kind: "reply",
					id: `reply-${stepIdx}`,
					text,
					isFirstOfReply: true,
					...timing
				});
				state.feed.push({
					role: "agent",
					text,
					ts
				});
				rowsMutated = true;
				feedMutated = true;
			}
			const calls = Array.isArray(step.tool_calls) ? step.tool_calls : [];
			if (calls.length > 0) {
				const plannerInterrupted = isInterruptedStatus(step.status);
				const slots = [];
				for (let cIdx = 0; cIdx < calls.length; cIdx += 1) {
					const call = calls[cIdx];
					if (!call) {
						slots.push(null);
						continue;
					}
					const toolName = typeof call.name === "string" && call.name !== "" ? call.name : "tool";
					const unwrappedArgs = unwrapToolArgs(call.args);
					const rowAbsIdx = state.dropped + state.rows.length;
					const toolRow = {
						kind: "tool",
						id: `tool-${stepIdx}-${cIdx}`,
						tool: toolName,
						input: clipValue(unwrappedArgs),
						isRunning: false,
						isErrored: false,
						isInterrupted: plannerInterrupted,
						...timing
					};
					state.rows.push(toolRow);
					state.feed.push({
						role: "tool",
						text: rowText(formatFeedTool(toolName, unwrappedArgs), HEAD_CHARS),
						ts
					});
					slots.push({
						rowAbsIdx,
						toolName
					});
					state.unresolvedTools.push({
						rowAbsIdx,
						hasLaterPlanner: false
					});
					rowsMutated = true;
					feedMutated = true;
				}
				state.activePlanner = {
					totalCalls: calls.length,
					pairedCount: 0,
					calls: slots
				};
			}
			continue;
		}
		if (step.type === "ERROR_MESSAGE") {
			if (markTurnUnresolvedInterrupted(state)) rowsMutated = true;
			if (typeof step.content === "string") {
				const trimmed = step.content.trim();
				if (trimmed !== "") {
					const text = rowText(trimmed);
					state.rows.push({
						kind: "notice",
						id: `notice-${stepIdx}`,
						text,
						command: null,
						...timing
					});
					state.feed.push({
						role: "hud",
						text: `⚠️ ${text}`,
						ts
					});
					rowsMutated = true;
					feedMutated = true;
				}
			}
		}
	}
	if (state.rows.length > 400) {
		const overflow = state.rows.length - 400;
		state.rows = state.rows.slice(overflow);
		state.dropped += overflow;
		if (state.unresolvedTools.length > 0) state.unresolvedTools = state.unresolvedTools.filter((entry) => entry.rowAbsIdx >= state.dropped);
	}
	if (state.feed.length > 300) state.feed = state.feed.slice(state.feed.length - 300);
	return {
		rowsMutated,
		feedMutated
	};
}
function isPlainObject(value) {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}
function isNonNegativeSafeInt(value) {
	return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}
function isNonNegativeFinite(value) {
	return typeof value === "number" && Number.isFinite(value) && value >= 0;
}
function isValidClipped(value) {
	return isPlainObject(value) && typeof value.head === "string" && typeof value.lines === "number" && Number.isFinite(value.lines) && typeof value.chars === "number" && Number.isFinite(value.chars);
}
function isValidCachedRow(value) {
	if (!isPlainObject(value) || typeof value.id !== "string") return false;
	if (value.firstSeen !== void 0 && !Number.isFinite(value.firstSeen)) return false;
	if (value.kind === "prompt") return typeof value.text === "string" && typeof value.origin === "string";
	if (value.kind === "reply") return typeof value.text === "string" && typeof value.isFirstOfReply === "boolean";
	if (value.kind === "tool") {
		if (typeof value.tool !== "string" || !Object.hasOwn(value, "input") || typeof value.isRunning !== "boolean" || typeof value.isErrored !== "boolean" || typeof value.isInterrupted !== "boolean") return false;
		if (Object.hasOwn(value, "output") && value.output !== void 0) return typeof value.output === "string" || isValidClipped(value.output);
		return true;
	}
	if (value.kind === "notice") return typeof value.text === "string" && (value.command === null || typeof value.command === "string");
	return false;
}
function isValidFeedEntry(value) {
	return isPlainObject(value) && (value.role === "you" || value.role === "agent" || value.role === "tool" || value.role === "hud") && typeof value.text === "string" && typeof value.ts === "number" && Number.isFinite(value.ts);
}
/**
* Validate and narrow a parsed `bridge/transcript-cache.json` payload at the disk boundary.
*
* Returns `undefined` on any missing field, schema mismatch, or invariant violation so callers
* cleanly fall back to a full transcript rebuild.
*/
function parseTranscriptCache(raw) {
	if (!isPlainObject(raw)) return void 0;
	if (raw.v !== TRANSCRIPT_CACHE_VERSION) return void 0;
	if (typeof raw.sessionId !== "string") return void 0;
	if (typeof raw.sourcePath !== "string" || raw.sourcePath === "") return void 0;
	if (!isNonNegativeFinite(raw.dev) || !isNonNegativeFinite(raw.ino)) return void 0;
	if (!isNonNegativeSafeInt(raw.offset) || !isNonNegativeSafeInt(raw.stepCount) || !isNonNegativeSafeInt(raw.dropped)) return;
	if (typeof raw.turnOutputTokens !== "number" || !Number.isFinite(raw.turnOutputTokens)) return void 0;
	if (Object.hasOwn(raw, "lastTurnStartMs") && raw.lastTurnStartMs !== void 0 && (typeof raw.lastTurnStartMs !== "number" || !Number.isFinite(raw.lastTurnStartMs))) return;
	if (!Array.isArray(raw.rows) || raw.rows.length > 400) return void 0;
	if (raw.dropped > 0 && raw.rows.length !== 400) return void 0;
	if (!raw.rows.every(isValidCachedRow)) return void 0;
	if (!Array.isArray(raw.feed) || raw.feed.length > 300) return void 0;
	if (!raw.feed.every(isValidFeedEntry)) return void 0;
	const rows = raw.rows;
	const dropped = raw.dropped;
	const totalRowsSeen = dropped + rows.length;
	if (!Array.isArray(raw.unresolvedTools)) return void 0;
	const unresolvedTools = [];
	const unresolvedSet = /* @__PURE__ */ new Set();
	for (const item of raw.unresolvedTools) {
		if (!isPlainObject(item) || !isNonNegativeSafeInt(item.rowAbsIdx) || typeof item.hasLaterPlanner !== "boolean") return;
		if (item.rowAbsIdx < dropped || item.rowAbsIdx >= totalRowsSeen) return void 0;
		if (rows[item.rowAbsIdx - dropped]?.kind !== "tool") return void 0;
		if (unresolvedSet.has(item.rowAbsIdx)) return void 0;
		unresolvedSet.add(item.rowAbsIdx);
		unresolvedTools.push({
			rowAbsIdx: item.rowAbsIdx,
			hasLaterPlanner: item.hasLaterPlanner
		});
	}
	let activePlanner = null;
	if (raw.activePlanner !== null) {
		if (!isPlainObject(raw.activePlanner)) return void 0;
		const ap = raw.activePlanner;
		if (!isNonNegativeSafeInt(ap.totalCalls) || ap.totalCalls === 0) return void 0;
		if (!isNonNegativeSafeInt(ap.pairedCount) || ap.pairedCount >= ap.totalCalls) return void 0;
		if (!Array.isArray(ap.calls) || ap.calls.length !== ap.totalCalls) return void 0;
		const calls = [];
		for (let idx = 0; idx < ap.calls.length; idx += 1) {
			const slot = ap.calls[idx];
			if (slot === null) {
				calls.push(null);
				continue;
			}
			if (!isPlainObject(slot) || !isNonNegativeSafeInt(slot.rowAbsIdx) || typeof slot.toolName !== "string" || slot.toolName === "" || slot.rowAbsIdx >= totalRowsSeen) return;
			if (slot.rowAbsIdx >= dropped && rows[slot.rowAbsIdx - dropped]?.kind !== "tool") return;
			if (idx < ap.pairedCount && unresolvedSet.has(slot.rowAbsIdx)) return void 0;
			if (idx >= ap.pairedCount && slot.rowAbsIdx >= dropped && !unresolvedSet.has(slot.rowAbsIdx)) return;
			calls.push({
				rowAbsIdx: slot.rowAbsIdx,
				toolName: slot.toolName
			});
		}
		activePlanner = {
			totalCalls: ap.totalCalls,
			pairedCount: ap.pairedCount,
			calls
		};
	}
	return {
		v: TRANSCRIPT_CACHE_VERSION,
		sessionId: raw.sessionId,
		sourcePath: raw.sourcePath,
		dev: raw.dev,
		ino: raw.ino,
		offset: raw.offset,
		stepCount: raw.stepCount,
		dropped,
		rows,
		feed: raw.feed,
		...typeof raw.lastTurnStartMs === "number" ? { lastTurnStartMs: raw.lastTurnStartMs } : {},
		turnOutputTokens: raw.turnOutputTokens,
		activePlanner,
		unresolvedTools
	};
}
/** Read and validate `bridge/transcript-cache.json`, returning `undefined` when missing or invalid. */
function readTranscriptCache(cachePath) {
	return parseTranscriptCache(readJson(cachePath));
}
/** Persist `bridge/transcript-cache.json` atomically; log errors without failing an already-published sync. */
function tryWriteTranscriptCache(p, cache) {
	try {
		atomicWrite(p.transcriptCache, JSON.stringify(cache));
	} catch (err) {
		logBridgeError(p, "syncTranscript writeCache", err);
	}
}
/**
* Read raw bytes `[startOffset, fileSize)` from an open file descriptor and parse only complete
* newline-terminated JSONL lines, leaving any trailing partial write unread.
*/
function readCompleteDeltaFromFd(fd, startOffset, fileSize) {
	const length = fileSize - startOffset;
	if (length <= 0) return {
		steps: [],
		nextOffset: startOffset,
		consumedCompleteBytes: false
	};
	const buf = Buffer.allocUnsafe(length);
	let bytesRead = 0;
	while (bytesRead < length) {
		const n = fs.readSync(fd, buf, bytesRead, length - bytesRead, startOffset + bytesRead);
		if (n <= 0) break;
		bytesRead += n;
	}
	const slice = buf.subarray(0, bytesRead);
	const lastNewline = slice.lastIndexOf(10);
	if (lastNewline === -1) return {
		steps: [],
		nextOffset: startOffset,
		consumedCompleteBytes: false
	};
	const completeBytes = slice.subarray(0, lastNewline + 1);
	return {
		steps: parseTranscriptLines(completeBytes.toString("utf8")),
		nextOffset: startOffset + completeBytes.length,
		consumedCompleteBytes: true
	};
}
/**
* Check the end of the previous read when latestCheckpoint sees a growing file.
*
* A truncate and rewrite can pass the old offset before the next hook. Keep the extra read
* bounded on appends and keep transcript text out of the cursor.
*/
function checkpointBoundary(fd, offset) {
	const length = Math.min(offset, 4096);
	const bytes = Buffer.allocUnsafe(length);
	let read = 0;
	while (read < length) {
		const n = fs.readSync(fd, bytes, read, length - read, offset - length + read);
		if (!n) throw new Error("transcript truncated while checking the checkpoint cursor");
		read += n;
	}
	return createHash("sha256").update(bytes).digest("hex");
}
/** Only completed system compactions can invalidate a hand-over. */
function isCheckpoint(step) {
	return step.type === "CHECKPOINT" && step.source === "SYSTEM" && step.status === "DONE" && isNonNegativeSafeInt(step.step_index);
}
/**
* Save a checkpoint under bridge.lock. A failed replacement must not leave an older
* cursor ahead of the pending hand-over when the next hook has no transcript.
*/
function saveCheckpoint(p, cursor) {
	try {
		atomicWrite(p.rulesCheckpoint, JSON.stringify(cursor));
	} catch (err) {
		logBridgeError(p, "rules checkpoint", err);
		try {
			fs.unlinkSync(p.rulesCheckpoint);
		} catch (removeError) {
			if (removeError.code !== "ENOENT") logBridgeError(p, "rules checkpoint cleanup", removeError);
		}
	}
}
/**
* Find the latest completed compaction before an owner request or action.
*
* PreInvocation and a held action save their observations under bridge.lock. PreToolUse
* first checks without a lock so an ordinary action needs no extra lock or cursor write.
*/
function latestCheckpoint(p, sessionId, transcriptPath, mode, pending) {
	const saved = readJson(p.rulesCheckpoint);
	const previous = saved?.sessionId === sessionId && isNonNegativeSafeInt(saved.offset) && (saved.latest === void 0 || isNonNegativeSafeInt(saved.latest?.checkpoint)) ? saved : void 0;
	let latest = previous?.latest;
	if (pending && (!latest || (pending.checkpointAt ?? Infinity) >= (latest.checkpointAt ?? 0))) {
		if (previous && mode === "save" && (pending.checkpoint !== latest?.checkpoint || pending.checkpointAt !== latest?.checkpointAt)) saveCheckpoint(p, {
			...previous,
			latest: pending
		});
		latest = pending;
	}
	if (!transcriptPath) return latest;
	const sameSource = previous?.sourcePath === transcriptPath ? previous : void 0;
	const offsetFor = (stat) => sameSource && sameSource.dev === stat.dev && sameSource.ino === stat.ino && (stat.size > sameSource.offset || stat.size === sameSource.offset && stat.mtimeMs === sameSource.mtimeMs) ? sameSource.offset : void 0;
	let fd;
	try {
		const stat = fs.statSync(transcriptPath);
		if (!stat.isFile() || offsetFor(stat) === stat.size) return latest;
		fd = fs.openSync(transcriptPath, fs.constants.O_RDONLY | fs.constants.O_NONBLOCK);
		const current = fs.fstatSync(fd);
		if (!current.isFile()) return latest;
		let offset = offsetFor(current) ?? 0;
		if (offset > 0 && sameSource?.boundary !== checkpointBoundary(fd, offset)) offset = 0;
		const pendingFrom = sameSource?.pendingFrom;
		const start = isNonNegativeSafeInt(pendingFrom) && pendingFrom < offset ? pendingFrom : offset;
		const delta = readCompleteDeltaFromFd(fd, start, current.size);
		const step = delta.steps.findLast(isCheckpoint);
		const at = step && parseOptionalTimestamp(step.created_at);
		const retired = new Set(Array.isArray(previous?.retired) ? previous.retired : []);
		const file = `${current.dev}:${current.ino}`;
		if (at !== void 0 && latest?.checkpointAt !== void 0 && at !== latest.checkpointAt) {
			if (at < latest.checkpointAt) return latest;
		} else if (!sameSource) {
			if (retired.has(file)) return latest;
			if (at !== void 0 && at === latest?.checkpointAt && step && latest && step.step_index < latest.checkpoint) return latest;
		}
		if (step) latest = {
			checkpoint: step.step_index,
			...at === void 0 ? {} : { checkpointAt: at }
		};
		if (mode === "save") {
			if (previous && !sameSource) retired.add(`${previous.dev}:${previous.ino}`);
			retired.delete(file);
			const lastCheckpoint = delta.steps.findLast((s) => s.type === "CHECKPOINT" && s.source === "SYSTEM");
			const unfinished = lastCheckpoint && lastCheckpoint.status !== "DONE" && !isInterruptedStatus(lastCheckpoint.status);
			saveCheckpoint(p, {
				sessionId,
				sourcePath: transcriptPath,
				dev: current.dev,
				ino: current.ino,
				offset: delta.nextOffset,
				boundary: checkpointBoundary(fd, delta.nextOffset),
				...unfinished ? { pendingFrom: start } : {},
				...retired.size ? { retired: [...retired] } : {},
				mtimeMs: current.mtimeMs,
				latest
			});
		}
	} catch {
		return latest;
	} finally {
		if (fd !== void 0) fs.closeSync(fd);
	}
	return latest;
}
/** Update `bridge/state.json.syncSeq` for the active session (monotonic unless the active file was reset/rotated). */
function updateSyncSeq(p, currentState, sameSession, prevSeq, stepCount, allowReset = false) {
	if (sameSession && currentState) {
		const nextSeq = allowReset ? stepCount : Math.max(prevSeq, stepCount);
		if (nextSeq !== currentState.syncSeq) writeBridgeState(p, {
			...currentState,
			syncSeq: nextSeq
		});
	}
}
/** Leading header byte budget for checking `mirror-transcript.json` ownership (matches `hud/MirrorPage.swift`). */
var MIRROR_HEADER_BYTES = 512;
/**
* Check whether `bridge/mirror-transcript.json` exists and belongs to `sessionId` by reading only its leading bytes.
*
* Why it exists: Antigravity and Claude Code share `bridge/mirror-transcript.json` and `bridge/feed.jsonl`,
* while Claude Code never deletes `bridge/transcript-cache.json`. Checking the leading header lets a cache-hit
* or incremental sync detect cross-harness overwrites without reading hundreds of kilobytes of rows or
* re-reading `transcript_full.jsonl`.
*
* @param mirrorTranscriptPath - Path to `bridge/mirror-transcript.json`.
* @param sessionId - Expected owning Antigravity conversation ID.
* @returns True only when the file is readable and its top-level `sessionId` matches `sessionId`.
*/
function mirrorBelongsToSession(mirrorTranscriptPath, sessionId) {
	if (sessionId === "") return false;
	let fd;
	try {
		fd = fs.openSync(mirrorTranscriptPath, "r");
	} catch {
		return false;
	}
	try {
		const readLen = Math.max(MIRROR_HEADER_BYTES, Buffer.byteLength(JSON.stringify(sessionId), "utf8") + 64);
		const buf = Buffer.allocUnsafe(readLen);
		let bytesRead = 0;
		while (bytesRead < readLen) {
			const n = fs.readSync(fd, buf, bytesRead, readLen - bytesRead, bytesRead);
			if (n <= 0) break;
			bytesRead += n;
		}
		if (bytesRead <= 0) return false;
		const head = buf.subarray(0, bytesRead).toString("utf8");
		const match = /^\s*\{(?:\s*"(?:v|dropped)"\s*:\s*\d+\s*,)*\s*"sessionId"\s*:\s*("(?:\\.|[^"\\])*")/.exec(head);
		if (!match?.[1]) return false;
		return JSON.parse(match[1]) === sessionId;
	} catch {
		return false;
	} finally {
		fs.closeSync(fd);
	}
}
/**
* Determine whether both `mirror-transcript.json` and `feed.jsonl` must be rewritten from cache.
*
* True on the first sync of a fresh `state.json` (no `syncSeq` yet, e.g. right after `dw start`)
* or whenever `mirror-transcript.json` is missing or owned by another session (e.g. Claude Code
* overwrote the shared bridge files without removing `transcript-cache.json`).
*/
function needsSessionMirrorRefresh(mirrorTranscriptPath, sessionId, currentState, sameSession) {
	return sameSession && currentState?.syncSeq === void 0 || !mirrorBelongsToSession(mirrorTranscriptPath, sessionId);
}
/** Publish a cache-hit sync when no new complete transcript lines arrived. */
function publishWithoutNewSteps(p, cache, currentState, sameSession, prevSeq, effectiveBusy, overrideBusy) {
	if (cache.stepCount < prevSeq) {
		if (overrideBusy !== void 0) atomicWrite(p.mirrorLive, JSON.stringify(buildFallbackLive(overrideBusy)));
		return false;
	}
	const runningChanged = reconcileRunningFlags(cache, effectiveBusy);
	const forceMirrorRefresh = needsSessionMirrorRefresh(p.mirrorTranscript, cache.sessionId, currentState, sameSession);
	if (forceMirrorRefresh || runningChanged) atomicWrite(p.mirrorTranscript, JSON.stringify(buildTranscriptDocument(cache.sessionId, cache)));
	if (forceMirrorRefresh || !fs.existsSync(p.feed)) atomicWrite(p.feed, formatFeedJsonl(cache.feed));
	atomicWrite(p.mirrorLive, JSON.stringify(buildLiveDocument(effectiveBusy, cache.lastTurnStartMs, cache.turnOutputTokens)));
	if (runningChanged) tryWriteTranscriptCache(p, cache);
	updateSyncSeq(p, currentState, sameSession, prevSeq, cache.stepCount);
	return true;
}
/** Perform a full rebuild from byte 0 on an open transcript descriptor and publish outputs atomically. */
function rebuildAndPublishFromFd(p, fd, fdStat, sessionId, transcriptPath, currentState, sameSession, prevSeq, effectiveBusy, overrideBusy, isSameSourceReset) {
	const delta = readCompleteDeltaFromFd(fd, 0, fdStat.size);
	const rebuilt = createEmptyCache(sessionId, transcriptPath, fdStat.dev, fdStat.ino);
	applyTranscriptSteps(rebuilt, delta.steps);
	reconcileRunningFlags(rebuilt, effectiveBusy);
	rebuilt.offset = delta.nextOffset;
	if (!isSameSourceReset && rebuilt.stepCount < prevSeq) {
		if (overrideBusy !== void 0) atomicWrite(p.mirrorLive, JSON.stringify(buildFallbackLive(overrideBusy)));
		return false;
	}
	atomicWrite(p.mirrorTranscript, JSON.stringify(buildTranscriptDocument(sessionId, rebuilt)));
	atomicWrite(p.mirrorLive, JSON.stringify(buildLiveDocument(effectiveBusy, rebuilt.lastTurnStartMs, rebuilt.turnOutputTokens)));
	atomicWrite(p.feed, formatFeedJsonl(rebuilt.feed));
	tryWriteTranscriptCache(p, rebuilt);
	updateSyncSeq(p, currentState, sameSession, prevSeq, rebuilt.stepCount, isSameSourceReset);
	return true;
}
/**
* Incrementally read `transcriptPath` and publish Mirror documents atomically, rejecting stale syncs.
*
* Must be called under `bridge/bridge.lock`. Persists `(sourcePath, dev, ino, offset)` alongside bounded
* Mirror state in `bridge/transcript-cache.json` so appends read only O(delta) bytes and unchanged files
* skip reading `transcriptPath` altogether while still publishing `mirror-live.json` transitions. Falls
* back to a full rebuild whenever the cache is missing/corrupt or the file was replaced, truncated, or
* switched to a new session.
*
* @param p - Resolved bridge paths.
* @param sessionId - Owning Antigravity conversation ID.
* @param transcriptPath - Path to Antigravity's `transcript_full.jsonl`.
* @param overrideBusy - Explicit busy state from `PreInvocation`/`Stop`, or undefined to preserve state.
* @param _now - Current epoch ms (retained for caller compatibility).
* @returns True if Mirror files were synced, false if skipped (missing file or stale revision).
*/
function syncTranscript(p, sessionId, transcriptPath, overrideBusy, _now = Date.now()) {
	if (!transcriptPath) {
		if (overrideBusy !== void 0) atomicWrite(p.mirrorLive, JSON.stringify(buildFallbackLive(overrideBusy)));
		return false;
	}
	let stat;
	try {
		stat = fs.statSync(transcriptPath);
	} catch {
		if (overrideBusy !== void 0) atomicWrite(p.mirrorLive, JSON.stringify(buildFallbackLive(overrideBusy)));
		return false;
	}
	if (!stat.isFile()) {
		if (overrideBusy !== void 0) atomicWrite(p.mirrorLive, JSON.stringify(buildFallbackLive(overrideBusy)));
		return false;
	}
	const currentState = readBridgeState(p);
	const sameSession = currentState?.sessionId === sessionId;
	const prevSeq = sameSession && typeof currentState?.syncSeq === "number" ? currentState.syncSeq : -1;
	let effectiveBusy = false;
	if (overrideBusy !== void 0) effectiveBusy = overrideBusy;
	else if (sameSession) effectiveBusy = currentState?.busy ?? false;
	const cached = readTranscriptCache(p.transcriptCache);
	const isSameSourceCache = cached !== void 0 && cached.sessionId === sessionId && cached.sourcePath === transcriptPath;
	const canUseCache = isSameSourceCache && cached.dev === stat.dev && cached.ino === stat.ino && stat.size >= cached.offset;
	if (canUseCache && stat.size === cached.offset) return publishWithoutNewSteps(p, cached, currentState, sameSession, prevSeq, effectiveBusy, overrideBusy);
	let fd;
	try {
		fd = fs.openSync(transcriptPath, "r");
	} catch {
		if (overrideBusy !== void 0) atomicWrite(p.mirrorLive, JSON.stringify(buildFallbackLive(overrideBusy)));
		return false;
	}
	try {
		const fdStat = fs.fstatSync(fd);
		if (!fdStat.isFile()) {
			if (overrideBusy !== void 0) atomicWrite(p.mirrorLive, JSON.stringify(buildFallbackLive(overrideBusy)));
			return false;
		}
		if (canUseCache && fdStat.dev === cached.dev && fdStat.ino === cached.ino && fdStat.size >= cached.offset) {
			const delta = readCompleteDeltaFromFd(fd, cached.offset, fdStat.size);
			if (!delta.consumedCompleteBytes) return publishWithoutNewSteps(p, cached, currentState, sameSession, prevSeq, effectiveBusy, overrideBusy);
			const mutation = applyTranscriptSteps(cached, delta.steps);
			const runningChanged = reconcileRunningFlags(cached, effectiveBusy);
			cached.offset = delta.nextOffset;
			if (cached.stepCount < prevSeq) {
				if (overrideBusy !== void 0) atomicWrite(p.mirrorLive, JSON.stringify(buildFallbackLive(overrideBusy)));
				return false;
			}
			const forceMirrorRefresh = needsSessionMirrorRefresh(p.mirrorTranscript, sessionId, currentState, sameSession);
			if (forceMirrorRefresh || mutation.rowsMutated || runningChanged) atomicWrite(p.mirrorTranscript, JSON.stringify(buildTranscriptDocument(sessionId, cached)));
			if (forceMirrorRefresh || mutation.feedMutated || !fs.existsSync(p.feed)) atomicWrite(p.feed, formatFeedJsonl(cached.feed));
			atomicWrite(p.mirrorLive, JSON.stringify(buildLiveDocument(effectiveBusy, cached.lastTurnStartMs, cached.turnOutputTokens)));
			tryWriteTranscriptCache(p, cached);
			updateSyncSeq(p, currentState, sameSession, prevSeq, cached.stepCount);
			return true;
		}
		const isSameSourceReset = isSameSourceCache && (fdStat.dev !== cached.dev || fdStat.ino !== cached.ino || fdStat.size < cached.offset);
		return rebuildAndPublishFromFd(p, fd, fdStat, sessionId, transcriptPath, currentState, sameSession, prevSeq, effectiveBusy, overrideBusy, isSameSourceReset);
	} finally {
		fs.closeSync(fd);
	}
}
// src/rules.ts
/**
* The hand-over of a walkthrough's rules on Antigravity (issue 101).
*
* Why it exists: a rule file the agent must choose to read is skipped. On Antigravity the bridge puts every rule
* file into the conversation as one injected user message at `PreInvocation`, so the model request that follows
* holds them. This module keeps `bridge/rules.json` (the last Hand-over), `bridge/rules-failed.json` (tries
* in this Walkthrough) and one pending CHECKPOINT per Session, independent of the shared transcript cursor.
* The message's text and the record's shape are the shared ones of hooks/rules.ts, which Claude Code's Bridge uses
* too. Called by `handleHookEvent` in hooks.ts.
*/
/** The plugin's name in the lines an agent reads, as Claude Code's Bridge writes it. */
var PLUGIN_NAME = "desktop-walkthrough";
/**
* The folders the rule files are read from, as this process finds them.
*
* The plugin's folder is three folders above this file: `packages/agy-bridge/src` in a test, and
* `packages/agy-bridge/dist` for the committed bundle.
*
* @returns The plugin's folder and the home folder.
*
* @example
* defaultRulesRoots() // => { pluginRoot: '/Users/u/.gemini/config/plugins/desktop-walkthrough', home: '/Users/u' }
*/
function defaultRulesRoots() {
	return {
		pluginRoot: path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", ".."),
		home: os.homedir()
	};
}
/** Read the record of the last hand-over; undefined when there is none or it cannot be read as one. */
function readRulesRecord(p) {
	try {
		return parseRulesRecord(fs.readFileSync(p.rules, "utf8"));
	} catch {
		return;
	}
}
/**
* A rewritten transcript can repeat a checkpoint or reuse its step index.
* Compare created_at only when both observations have it. Elapsed time never counts.
*/
function isNewCheckpoint(previous, latest) {
	if (!latest) return false;
	return latest.checkpoint !== previous.checkpoint || latest.checkpointAt !== void 0 && previous.checkpointAt !== void 0 && latest.checkpointAt !== previous.checkpointAt;
}
/** Each new checkpoint needs its own tries and warning, even in the same walkthrough. */
function readRulesFailures(p, sessionId, checkpoint) {
	const gen = readTrimmed(p.watchGen);
	const failures = readJson(p.rulesFailed);
	if (failures?.session !== sessionId || failures.gen !== gen || typeof failures.count !== "number" || isNewCheckpoint(failures, checkpoint)) return {
		session: sessionId,
		gen,
		...checkpoint,
		count: 0,
		reason: "",
		told: false
	};
	return {
		...failures,
		session: sessionId,
		gen,
		count: failures.count,
		reason: typeof failures.reason === "string" ? failures.reason : "",
		told: failures.told === true || failures.told === "said" ? failures.told : false
	};
}
/** Extract only the completed CHECKPOINT. Never carry a retry count or warning into a new Walkthrough. */
function checkpointOf(record) {
	const { checkpoint, checkpointAt } = record ?? {};
	if (checkpoint === void 0 || !Number.isSafeInteger(checkpoint) || checkpoint < 0) return void 0;
	return {
		checkpoint,
		...checkpointAt !== void 0 && Number.isFinite(checkpointAt) ? { checkpointAt } : {}
	};
}
/**
* Keep the Session's latest compaction even if the next hook omits transcriptPath.
*
* PreToolUse records its observation before waiting for bridge.lock. A different Session can replace
* both shared files while that wait runs. PreInvocation also saves a new observation before writing
* stdout. Only the successful Hand-over supersedes it, even if a stale cursor remains readable.
*
* @param observed - The action's first read, in case its transcript vanished while waiting for the lock.
*/
function rulesCheckpoint(p, sessionId, transcriptPath, mode, observed) {
	const key = createHash("sha256").update(sessionId).digest("hex");
	const file = path.join(p.bridge, `rules-checkpoint-${key}.json`);
	const saved = readJson(file);
	const shared = readJson(p.rulesCheckpoint);
	const cursor = shared?.sessionId === sessionId ? shared : void 0;
	const version = cursor && createHash("sha256").update(JSON.stringify(cursor)).digest("hex");
	const remembered = !cursor || saved?.cursor === version ? checkpointOf(saved) : void 0;
	const record = readRulesRecord(p);
	const covered = record?.session === sessionId ? checkpointOf(record) : void 0;
	const failures = readJson(p.rulesFailed);
	const failed = failures?.session === sessionId ? checkpointOf(failures) : void 0;
	const pending = isNewCheckpoint(covered ?? {}, remembered) ? remembered : failed;
	const source = cursor?.sourcePath ?? saved?.sourcePath;
	const latest = latestCheckpoint(p, sessionId, transcriptPath ?? (!pending && !observed && typeof source === "string" ? source : void 0), mode, pending ?? observed ?? remembered ?? (cursor?.latest ? void 0 : covered));
	if (latest && isNewCheckpoint(saved ?? {}, latest)) try {
		atomicWrite(file, JSON.stringify({
			cursor: version,
			sourcePath: transcriptPath ?? source,
			...latest
		}));
	} catch (err) {
		logBridgeError(p, "rules checkpoint for Session", err);
	}
	return latest;
}
/**
* Both the model request and an action need a hand-over covering the latest compaction.
*/
function rulesNeed(p, sessionId, checkpoint) {
	const record = readRulesRecord(p);
	if (rulesState(record, sessionId) === "none" || record === void 0) return "start";
	return isNewCheckpoint(record, checkpoint) ? "compaction" : void 0;
}
/**
* Say whether the rules are to be handed over now, and why.
*
* Called at `PreInvocation`.
*
* @param p - Resolved bridge paths.
* @param sessionId - The conversation that owns the walkthrough.
* @param checkpoint - The latest completed compaction in the conversation.
* @returns
* - `start`: nothing was handed to this session
* - `compaction`: a completed checkpoint follows the hand-over
* - undefined: the rules are in force, or the hand-over failed {@link RULES_FAILURE_LIMIT} times in a row (the
*   agent is then told by {@link holdForRules})
*
* @example
* rulesDue(p, 'conv-1', undefined) // => 'start' in a session that was handed nothing
*/
function rulesDue(p, sessionId, checkpoint) {
	if (readRulesFailures(p, sessionId, checkpoint).count >= 3) return void 0;
	return rulesNeed(p, sessionId, checkpoint);
}
/**
* Read a file that must be a plain file, without waiting for one that is not.
*
* Why it exists: a path of the list can be under the home folder (the private notes). A named pipe there would
* hold the read until someone wrote to it, and with it the hook and `bridge.lock`. Opened without waiting and read
* only when what is open is a plain file.
*
* @param file - The path to read.
* @returns The file's text.
* @throws When the path cannot be opened or is no plain file.
*/
function readPlainFile(file) {
	const descriptor = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NONBLOCK);
	try {
		if (!fs.fstatSync(descriptor).isFile()) throw new Error(`${file} is not a plain file`);
		return fs.readFileSync(descriptor, "utf8");
	} finally {
		fs.closeSync(descriptor);
	}
}
/**
* Read the rule files of `scripts/rules` and build the message that hands them over to an Antigravity agent.
*
* @param roots - Where the plugin's folder and the home folder are.
* @returns The message; a file that cannot be read is named in it as missing.
* @throws When `scripts/rules` cannot be read, or none of its files can.
*
* @example
* composeRules(defaultRulesRoots()).files.map((file) => file.name) // => ['skill', 'antigravity', 'this-mac', …]
*/
function composeRules(roots) {
	const message = rulesMessage(rulesFor(parseRulesList(readPlainFile(path.join(roots.pluginRoot, "scripts", "rules"))), "antigravity").map((file) => {
		try {
			return {
				file,
				text: readPlainFile(rulePath(file, roots.pluginRoot, roots.home))
			};
		} catch {
			return {
				file,
				text: void 0
			};
		}
	}));
	if (message.files.length === 0) throw new Error("no rule file of scripts/rules could be read");
	return message;
}
/**
* Record a hand-over that reached Antigravity: the rules are in force from this request on, and the try counted
* before it ({@link countRulesTry}) is taken away.
*
* Called only after the hook's output was written, so a broken pipe never counts as a hand-over.
*
* @param p - Resolved bridge paths.
* @param sessionId - The conversation the message was handed to.
* @param message - What was handed over.
* @param why - What made it due.
* @param nowMs - The time, in milliseconds.
* @param checkpoint - The last completed compaction at the start of this request.
*
* @example
* commitRulesHandOver(p, 'conv-1', composeRules(roots), 'start', Date.now(), undefined)
*/
function commitRulesHandOver(p, sessionId, message, why, nowMs, checkpoint) {
	const record = {
		session: sessionId,
		state: "in force",
		at: nowMs,
		why,
		...checkpoint,
		files: message.files,
		missing: message.missing
	};
	atomicWrite(p.rules, `${JSON.stringify(record)}\n`);
	fs.rmSync(p.rulesFailed, { force: true });
	if (message.missing.length > 0) logBridgeError(p, "rules", `not handed over, missing: ${message.missing.join(", ")} (scripts/rules)`);
}
/**
* Count a hand-over that failed before anything was injected (the rule files could not be read), and say so in
* `bridge/errors.txt`.
*
* @param p - Resolved bridge paths.
* @param sessionId - The conversation the hand-over was for.
* @param error - What went wrong.
* @param checkpoint - The compaction that needs this hand-over, if any.
*
* @example
* noteRulesFailure(p, 'conv-1', new Error('ENOENT: no such file or directory'))
*/
function noteRulesFailure(p, sessionId, error, checkpoint) {
	const reason = error instanceof Error ? error.message : String(error);
	const failures = readRulesFailures(p, sessionId, checkpoint);
	logBridgeError(p, "rules", `the hand-over failed (${reason})`);
	try {
		atomicWrite(p.rulesFailed, `${JSON.stringify({
			...failures,
			count: failures.count + 1,
			reason
		})}\n`);
	} catch (err) {
		logBridgeError(p, "rules noteRulesFailure", err);
	}
}
/**
* Count a hand-over before its message goes out: as failed, until {@link commitRulesHandOver} takes the count away.
*
* Why the count comes first: every hook is a process of its own, so the file is the bridge's one memory. A message
* that goes out without having been counted could go out again at every request (over 100,000 characters each)
* when nothing can be written afterwards. So what cannot be counted is not injected.
*
* @param p - Resolved bridge paths.
* @param sessionId - The conversation the hand-over is for.
* @param checkpoint - The compaction that needs this hand-over, if any.
* @returns False when the count could not be written: the message must not go out.
*
* @example
* if (!countRulesTry(p, 'conv-1')) return undefined // nothing is injected
*/
function countRulesTry(p, sessionId, checkpoint) {
	const failures = readRulesFailures(p, sessionId, checkpoint);
	try {
		atomicWrite(p.rulesFailed, `${JSON.stringify({
			...failures,
			count: failures.count + 1,
			reason: "the hand-over was not confirmed"
		})}\n`);
		return true;
	} catch (err) {
		logBridgeError(p, "rules", `not handed over: the try could not be counted (${err instanceof Error ? err.message : String(err)})`);
		return false;
	}
}
/**
* Say why a hand-over that was counted ({@link countRulesTry}) failed: in `bridge/errors.txt`, and in the count's
* file for the line the agent reads.
*
* @param p - Resolved bridge paths.
* @param sessionId - The conversation the hand-over was for.
* @param error - What went wrong (the hook's output or the record could not be written).
*
* @example
* noteRulesReason(p, 'conv-1', new Error('EPIPE'))
*/
function noteRulesReason(p, sessionId, error) {
	const reason = error instanceof Error ? error.message : String(error);
	logBridgeError(p, "rules", `the hand-over failed (${reason})`);
	try {
		atomicWrite(p.rulesFailed, `${JSON.stringify({
			...readRulesFailures(p, sessionId),
			reason
		})}\n`);
	} catch (err) {
		logBridgeError(p, "rules noteRulesReason", err);
	}
}
/**
* Note that a model request goes out after the agent was told to read the rules itself: that request carries the
* line, and from then on the commands that act run.
*
* Called at `PreInvocation` for the owner's main conversation.
*
* @param p - Resolved bridge paths.
* @param sessionId - The conversation that owns the walkthrough.
*
* @example
* confirmRulesTold(p, 'conv-1')
*/
function confirmRulesTold(p, sessionId) {
	const failures = readRulesFailures(p, sessionId);
	if (failures.told !== "said") return;
	try {
		atomicWrite(p.rulesFailed, `${JSON.stringify({
			...failures,
			told: true
		})}\n`);
	} catch (err) {
		logBridgeError(p, "rules confirmRulesTold", err);
	}
}
/**
* Decide whether a command that acts on another app may run, by where the rules stand.
*
* Called at `PreToolUse` for the owner's main conversation, after the stop check. The rules are missing here only
* when the session came to own the walkthrough inside this invocation (`dw start` and an action in one response),
* or when the rules need to be handed over again after a compaction: the next `PreInvocation` injects
* them, and the command runs when it is sent again.
*
* @param p - Resolved bridge paths.
* @param sessionId - The conversation that owns the walkthrough.
* @param checkpoint - The latest completed compaction in the conversation.
* @returns
* - undefined: the command may run (the rules were handed over, or the agent was told to read them itself and a
*   model request went out since)
* - the reason the call is denied with: the rules are on their way, the agent is told to read them itself, or the
*   bridge cannot keep count of its tries and the person must be asked
*
* @example
* holdForRules(p, 'conv-1', undefined) // => 'desktop-walkthrough: the plugin has just handed you the rules of this walkthrough …'
*/
function holdForRules(p, sessionId, checkpoint) {
	if (rulesNeed(p, sessionId, checkpoint) === void 0) return void 0;
	const failures = readRulesFailures(p, sessionId, checkpoint);
	if (failures.count < 3) {
		try {
			atomicWrite(p.rulesFailed, `${JSON.stringify(failures)}\n`);
		} catch (err) {
			return rulesBlockedLine(PLUGIN_NAME, err instanceof Error ? err.message : String(err));
		}
		return failures.count > 0 ? rulesRetryLine(PLUGIN_NAME, failures.reason) : rulesHandedLine(PLUGIN_NAME);
	}
	if (failures.told === true) return void 0;
	if (failures.told === false) try {
		atomicWrite(p.rulesFailed, `${JSON.stringify({
			...failures,
			told: "said"
		})}\n`);
	} catch (err) {
		logBridgeError(p, "rules holdForRules", err);
	}
	return rulesFailedLine(PLUGIN_NAME, failures.reason);
}
/**
* The answer to a subagent's command that acts in a walkthrough.
*
* A subagent's conversation is never given the rules (the bridge serves the main conversation alone), so what acts
* on another app is refused there. Called at `PreToolUse` for a subagent whose root conversation owns the walkthrough.
*
* @returns The reason the call is denied with.
*
* @example
* subagentMayNotAct() // => 'desktop-walkthrough: a subagent does not hold the rules of this walkthrough, …'
*/
function subagentMayNotAct() {
	return rulesSubagentLine(PLUGIN_NAME);
}
// src/hooks.ts
/**
* Antigravity lifecycle hook handlers and locked `dw watch-inbox` claim handler.
*
* Every state-mutating lifecycle hook (`SessionStart`, `PreInvocation`, `PostToolUse`,
* `PostInvocation`, `Stop`) and `watch-claim` executes while holding kernel `flock(2)` on
* `bridge/bridge.lock`, serializing inbox/control cursor updates, stop transitions, and Mirror writes.
*/
/** Maximum seconds `PreToolUse` waits while the user is typing in the HUD (leaves margin under 120 s hook timeout). */
var TYPING_WAIT_LIMIT_MS = 9e4;
var TYPING_POLL_MS = 200;
/**
* Prepare the hand-over of the rules when it is due for this session (issue 101).
*
* Called at `PreInvocation` for the owner of a walkthrough, right before the hook answers with the message: the
* injected message rides the model request that follows. The try is counted as failed before the message goes
* out, and the count is taken away when the hand-over is recorded: a message that could be counted nowhere is not
* injected, so it cannot go out at every request with no end. A list that cannot be read counts as a failed
* hand-over, and the hook answers as it did before.
*
* @returns The step with its commit, or undefined when nothing is due, the rules could not be read, or the try
*   could not be counted.
*/
function dueRules(p, sid, nowMs, deps, transcriptPath) {
	const checkpoint = rulesCheckpoint(p, sid, transcriptPath, "save");
	const why = rulesDue(p, sid, checkpoint);
	if (why === void 0) return void 0;
	let message;
	try {
		message = composeRules(deps.rulesRoots ?? defaultRulesRoots());
	} catch (err) {
		noteRulesFailure(p, sid, err, checkpoint);
		return;
	}
	if (!countRulesTry(p, sid, checkpoint)) return void 0;
	return {
		step: { userMessage: message.text },
		commit: () => {
			try {
				commitRulesHandOver(p, sid, message, why, nowMs, checkpoint);
			} catch (err) {
				noteRulesReason(p, sid, err);
			}
		},
		failed: (error) => noteRulesReason(p, sid, error)
	};
}
/**
* Check for a compaction before an action. If a hand-over is due, recheck under bridge.lock
* so the next request can recover the checkpoint even when it omits transcriptPath.
*/
function checkPreToolRules(p, sessionId, transcriptPath, timeoutSec) {
	const observed = rulesCheckpoint(p, sessionId, transcriptPath, "peek");
	if (!observed) return holdForRules(p, sessionId, void 0);
	if (rulesNeed(p, sessionId, observed) === void 0) return void 0;
	try {
		return withPreToolRulesLock(p, timeoutSec, () => {
			if (!isAntigravityOwner(p, sessionId)) return void 0;
			return holdForRules(p, sessionId, rulesCheckpoint(p, sessionId, transcriptPath, "save", observed));
		});
	} catch (err) {
		logBridgeError(p, "PreToolUse rules", err);
		return rulesRetryLine("desktop-walkthrough", "the bridge could not confirm the hand-over");
	}
}
/** Synchronous sleep using Atomics.wait (zero CPU spin, works cleanly in Node CLI). */
function defaultSleepMs(ms) {
	const sab = new SharedArrayBuffer(4);
	Atomics.wait(new Int32Array(sab), 0, 0, Math.max(0, ms));
}
/** True when this hook invocation comes from a subagent rather than the root conversation. */
function isSubagent(payload) {
	return typeof payload.rootConversationId === "string" && payload.rootConversationId !== "" && typeof payload.conversationId === "string" && payload.conversationId !== "" && payload.conversationId !== payload.rootConversationId;
}
/** Empty passthrough response per event contract: `PreToolUse`/`PostToolUse` MUST emit empty stdout. */
function passthrough(event) {
	if (event === "PreToolUse" || event === "PostToolUse") return {
		stdout: null,
		exitCode: 0
	};
	return {
		stdout: {},
		exitCode: 0
	};
}
/**
* True when a `control.jsonl` stop record belongs to an ended turn after `bridge/stop` is already off.
*
* Mirrors `isStaleStopCommand` in `hooks/register.ts`: records without `turnId` or arriving while
* `bridge/stop` is still `"on"` are never dropped.
*/
function isStaleStopCommand(cmdTurnId, runningTurn, stopOn) {
	if (stopOn) return false;
	if (typeof cmdTurnId !== "string" || cmdTurnId.trim() === "") return false;
	return cmdTurnId !== runningTurn;
}
/** Read the currently running turn's `turnId` from `bridge/state.json` when this session is busy. */
function readRunningTurnId(p, sid) {
	const state = readBridgeState(p);
	if (!state || state.sessionId !== sid || !state.busy) return void 0;
	return typeof state.turnId === "string" && state.turnId.trim() !== "" ? state.turnId : void 0;
}
/**
* Step 1 of deterministic batch precedence: apply all unread `control.jsonl` entries in file order.
* Last entry wins; drops stale `stop` entries whose `turnId` does not match `runningTurn` once
* `bridge/stop` is off; commits offset and writes `bridge/ack` (`kind: "control"`) if any applied.
*/
function processControlBatch(p, now, runningTurn) {
	const batch = peekUnreadJsonl(p.control, p.controlOffset);
	if (batch.initializedToEnd) {
		commitOffset(p.controlOffset, batch.nextOffset);
		return {
			freshStop: void 0,
			hadControl: false
		};
	}
	if (batch.records.length === 0) {
		if (batch.consumedCompleteBytes) commitOffset(p.controlOffset, batch.nextOffset);
		return {
			freshStop: void 0,
			hadControl: false
		};
	}
	let stopOn = isStopOn(p);
	let freshStop;
	let hadControl = false;
	for (const record of batch.records) if (record.cmd === "stop") {
		if (isStaleStopCommand(record.turnId, runningTurn, stopOn)) continue;
		atomicWrite(p.stop, "on");
		stopOn = true;
		freshStop = { at: typeof record.at === "number" ? record.at : void 0 };
		hadControl = true;
	} else if (record.cmd === "resume") {
		atomicWrite(p.stop, "off");
		stopOn = false;
		freshStop = void 0;
		hadControl = true;
	}
	let offsetCommitted = false;
	try {
		commitOffset(p.controlOffset, batch.nextOffset);
		offsetCommitted = true;
	} catch (err) {
		logBridgeError(p, "processControlBatch commitOffset", err);
	}
	if (hadControl && offsetCommitted) try {
		writeAck(p, "control", batch.nextOffset, now);
	} catch (err) {
		logBridgeError(p, "processControlBatch writeAck", err);
	}
	return {
		freshStop,
		hadControl
	};
}
/**
* Read-only stop check for `PreToolUse` (which runs outside `bridge.lock`).
*
* Inspects any unread complete `control.jsonl` commands first so a newly appended `stop` record
* blocks tool calls immediately even before `bridge/stop` flips or a lifecycle hook drains controls,
* while ignoring stale stops from ended turns once `bridge/stop` is off, without mutating `control.offset`.
*/
function isStopActiveForPreTool(p, runningTurn) {
	let stopOn = isStopOn(p);
	const batch = peekUnreadJsonl(p.control, p.controlOffset);
	if (!batch.initializedToEnd && batch.records.length > 0) {
		let lastCmd;
		for (const record of batch.records) if (record.cmd === "stop") {
			if (isStaleStopCommand(record.turnId, runningTurn, stopOn)) continue;
			stopOn = true;
			lastCmd = "stop";
		} else if (record.cmd === "resume") {
			stopOn = false;
			lastCmd = "resume";
		}
		if (lastCmd !== void 0) return lastCmd === "stop";
	}
	return stopOn;
}
/**
* The texts of a batch of HUD inbox records that reach the session, and the card presses left out.
*
* Why it exists: a press on the Prompt card (a record marked `"card": true`) answers a question asked
* before ⏹ Stop and may be a stray click; delivered, it would lift Stop, which only a typed Prompt
* should (issue 71). While Stop is set such records are left out and the cursor moves past them, as
* `hooks/register.ts` does. Each one with a non-empty text is returned in `dropped` with its span, so
* the caller can list it in `bridge/inbox-failed.json` before that cursor move (issue 140). Called by
* {@link peekInboxPrompts} and {@link handleWatchClaim}.
*
* @param records - The unread records of `inbox.jsonl`, in order.
* @param spans - The byte span of each record's own line, in the same order as `records`.
* @param stopOn - True while `bridge/stop` is `"on"`.
* @returns The trimmed texts to deliver (empty texts are left out too), the last typed Prompt's time
*   (only typing lifts Stop), and the card presses left out because Stop is on. A press on the card delivered
*   while Stop was off leaves `bridge/stop` as it is, so a Stop the user presses while the delivery is on its
*   way stays set.
*/
function deliverableTexts(records, spans, stopOn) {
	const texts = [];
	const dropped = [];
	let typed;
	for (let index = 0; index < records.length; index += 1) {
		const record = records[index];
		if (record === void 0) continue;
		const text = typeof record.text === "string" ? record.text.trim() : "";
		if (text === "") continue;
		if (stopOn && record.card === true) {
			const span = spans[index];
			if (span !== void 0) dropped.push({
				text,
				startOffset: span.start,
				offset: span.end
			});
			continue;
		}
		texts.push(text);
		if (record.card !== true) typed = { at: typeof record.at === "number" ? record.at : void 0 };
	}
	return {
		texts,
		typed,
		dropped
	};
}
/**
* Step 3 of deterministic batch precedence: peek unread `inbox.jsonl` lines without committing
* deliverable prompts yet.
*
* Initializes a missing offset and advances past complete rejected/blank lines (without ack), but
* leaves `inbox.offset`, `stop`, and `bridge/ack` untouched until {@link publishInboxDelivery}
* confirms the hook response was written completely. A card press dropped while Stop is on is
* listed before the cursor moves past it, including when the batch has nothing left to deliver.
*
* @param now - The caller's clock. A dropped press is stamped with `now()`, not `Date.now()`.
*/
function peekInboxPrompts(p, now) {
	const batch = peekUnreadJsonl(p.inbox, p.inboxOffset);
	if (batch.initializedToEnd) {
		commitOffset(p.inboxOffset, batch.nextOffset);
		return;
	}
	if (batch.records.length === 0) {
		if (batch.consumedCompleteBytes) commitOffset(p.inboxOffset, batch.nextOffset);
		return;
	}
	const { texts, typed, dropped } = deliverableTexts(batch.records, batch.spans, isStopOn(p));
	if (texts.length === 0) {
		try {
			noteGivenUp(p, dropped, now());
		} catch (err) {
			logBridgeError(p, "peekInboxPrompts noteGivenUp", err);
		}
		commitOffset(p.inboxOffset, batch.nextOffset);
		return;
	}
	return {
		texts,
		nextOffset: batch.nextOffset,
		typed,
		dropped
	};
}
/** Best-effort Mirror transcript sync that logs errors without replacing a prepared hook response. */
function trySyncTranscript(p, context, sessionId, transcriptPath, overrideBusy, nowMs) {
	try {
		syncTranscript(p, sessionId, transcriptPath, overrideBusy, nowMs);
	} catch (err) {
		logBridgeError(p, `${context} syncTranscript`, err);
	}
}
/** Best-effort `bridge/state.json` write that logs errors without aborting a prepared termination response. */
function tryWriteBridgeState(p, context, state) {
	try {
		writeBridgeState(p, state);
	} catch (err) {
		logBridgeError(p, `${context} writeBridgeState`, err);
	}
}
/**
* Publish an inbox-delivery hook response completely before committing `inbox.offset`, clearing
* `stop`, writing `bridge/ack`, and updating Mirror/state documents.
*
* Guarantees a broken stdout pipe never drops or acknowledges a prompt, an uncommitted cursor is
* never acknowledged, and a Mirror error never replaces a prepared delivery response with `{}`.
*
* @param stopAt - Last active Stop from the control batch, even if the HUD could not write stop-at.
*/
function publishInboxDelivery(p, event, stdoutObj, pending, stopAt, sid, turnId, prevSeq, transcriptPath, hudUp, markOtherClass, deps, now) {
	if (deps.writeStdout) deps.writeStdout(`${JSON.stringify(stdoutObj)}\n`);
	let pressesListed = true;
	try {
		noteGivenUp(p, pending.dropped, now());
	} catch (err) {
		pressesListed = false;
		logBridgeError(p, `${event} noteGivenUp`, err);
	}
	let offsetCommitted = false;
	try {
		commitOffset(p.inboxOffset, pending.nextOffset);
		offsetCommitted = true;
	} catch (err) {
		logBridgeError(p, `${event} commitOffset`, err);
	}
	if (pending.typed) try {
		liftDeliveredPrompt(p, sid, pending.typed.at, stopAt);
	} catch (err) {
		logBridgeError(p, `${event} clearStop`, err);
	}
	if (offsetCommitted && pressesListed) try {
		writeAck(p, "inbox", pending.nextOffset, now());
	} catch (err) {
		logBridgeError(p, `${event} writeAck`, err);
	}
	if (markOtherClass && hudUp) try {
		atomicWrite(p.toolClass, "other");
	} catch (err) {
		logBridgeError(p, `${event} toolClass`, err);
	}
	tryWriteBridgeState(p, event, {
		busy: true,
		turnId,
		stopped: isStopOn(p),
		sessionId: sid,
		at: now(),
		...prevSeq === void 0 ? {} : { syncSeq: prevSeq }
	});
	if (hudUp) trySyncTranscript(p, event, sid, transcriptPath, true, now());
	return {
		stdout: stdoutObj,
		exitCode: 0,
		...deps.writeStdout ? { stdoutWritten: true } : {}
	};
}
/** Format one or more HUD inbox messages for injection into the Antigravity trajectory. */
function formatInjectedPrompts(texts) {
	return INJECTED_PROMPT_PREFIX + texts.join("\n\n");
}
/** Standard stop-termination message displayed in Antigravity when ⏹ Stop halts a loop. */
var STOP_TERMINATE_MESSAGE = "⏹ HUD の停止ボタンが押されたため中断しました。再開するにはチャットまたは HUD ミラーからメッセージを送ってください。";
/**
* Fixed system-level reason returned by `Stop` when unread HUD prompts are queued.
*
* Antigravity injects a `Stop` hook's `reason` in the system role, so the actual user prompt text
* stays unread in `inbox.jsonl` until the continuation's `PreInvocation` injects it as `userMessage`.
*/
var STOP_CONTINUE_REASON = "desktop-walkthrough: unread HUD prompt pending; continue so PreInvocation injects it as a user message.";
/**
* Execute one Antigravity lifecycle hook event against the shared state directory `p`.
*
* @param event - Hook event name (`SessionStart`, `PreInvocation`, `PreToolUse`, `PostToolUse`, `PostInvocation`, `Stop`).
* @param payload - Parsed camelCase JSON payload from stdin.
* @param p - Resolved bridge paths.
* @param deps - Optional clock/sleep/stdout overrides for CLI and deterministic tests.
* @returns Structured stdout payload (`null` for empty stdout) and process exit code.
*/
function handleHookEvent(event, payload, p, deps = {}) {
	const now = deps.now ?? Date.now;
	const promptAt = event === "PreInvocation" && payload.invocationNum === 0 ? deps.promptAt ?? now() : void 0;
	const sleepMs = deps.sleepMs ?? defaultSleepMs;
	const commitHud = deps.commitPreToolHudState ?? commitPreToolHudState;
	const conversationId = payload.conversationId;
	if (event === "PreToolUse") {
		const command = commandOfTool(payload.toolCall?.name ?? "", payload.toolCall?.args ?? {});
		if (command !== "" && startsAWalkthrough(command) && actsOnAnApp(command)) return {
			stdout: {
				decision: "deny",
				reason: rulesOwnCallLine("desktop-walkthrough")
			},
			exitCode: 0
		};
	}
	if (isSubagent(payload)) {
		if (event === "PreToolUse") {
			const command = commandOfTool(payload.toolCall?.name ?? "", payload.toolCall?.args ?? {});
			if (command !== "" && actsOnAnApp(command) && isAntigravityOwner(p, payload.rootConversationId)) return {
				stdout: {
					decision: "deny",
					reason: subagentMayNotAct()
				},
				exitCode: 0
			};
		}
		return passthrough(event);
	}
	if (event === "SessionStart") {
		if (conversationId) appendModLog(p, conversationId, new Date(now()));
		if (isAntigravityOwner(p, conversationId)) {
			clearToolRunning(p);
			if (isHudAlive(p, now())) {
				const existing = readBridgeState(p);
				writeBridgeState(p, {
					busy: false,
					stopped: isStopOn(p),
					sessionId: conversationId,
					at: now(),
					...existing !== void 0 && existing.sessionId === conversationId && existing.syncSeq !== void 0 ? { syncSeq: existing.syncSeq } : {}
				});
				trySyncTranscript(p, event, conversationId, payload.transcriptPath, false, now());
			}
		}
		return {
			stdout: {},
			exitCode: 0
		};
	}
	if (!isAntigravityOwner(p, conversationId)) return passthrough(event);
	const sid = conversationId;
	const hudUp = isHudAlive(p, now());
	if (event === "PreToolUse") {
		const initialGen = readTrimmed(p.watchGen);
		const started = now();
		const remainingLockTimeoutSec = () => {
			const remainingMs = 105e3 - (now() - started);
			return Math.max(1, Math.min(15, Math.ceil(remainingMs / 1e3)));
		};
		let stopUnconfirmed = false;
		/** Confirm ownership, generation, and Stop atomically under bridge.lock before ever returning deny. */
		const checkStopUnderLock = (denyReason) => {
			let stopCheck;
			try {
				stopCheck = commitHud(p, {
					expectedOwner: sid,
					expectedGen: initialGen,
					nowMs: now(),
					useLiveClock: deps.now === void 0,
					checkTyping: false,
					writeHud: false,
					lockTimeoutSec: remainingLockTimeoutSec()
				});
			} catch (err) {
				logBridgeError(p, "PreToolUse confirmStop", err);
				return;
			}
			if (stopCheck === "stale_owner") {
				stopUnconfirmed = true;
				return {
					stdout: null,
					exitCode: 0
				};
			}
			if (stopCheck === "timeout") {
				logBridgeError(p, "PreToolUse confirmStop", "bridge.lock wait timed out");
				stopUnconfirmed = true;
				return {
					stdout: null,
					exitCode: 0
				};
			}
			if (stopCheck === "stopped") return {
				stdout: {
					decision: "deny",
					reason: denyReason
				},
				exitCode: 0
			};
		};
		let unconfirmedStop;
		if (isStopActiveForPreTool(p, readRunningTurnId(p, sid))) {
			const result = checkStopUnderLock("desktop-walkthrough: the user pressed ⏹ Stop on the HUD. Do not continue; wait for their message.");
			if (result && (!stopUnconfirmed || !isAntigravityOwner(p, sid))) return result;
			unconfirmedStop = result;
		}
		const toolName = payload.toolCall?.name ?? "";
		const args = payload.toolCall?.args ?? {};
		const command = commandOfTool(toolName, args);
		const refusal = actionRefusal(command);
		if (refusal !== void 0 && isSameOwnership(p, sid, initialGen)) return {
			stdout: {
				decision: "deny",
				reason: refusal
			},
			exitCode: 0
		};
		if (actsOnAnApp(command)) {
			const held = checkPreToolRules(p, sid, payload.transcriptPath, remainingLockTimeoutSec());
			if (held !== void 0) return {
				stdout: {
					decision: "deny",
					reason: held
				},
				exitCode: 0
			};
		}
		if (unconfirmedStop) return unconfirmedStop;
		const holdsForTyping = holdsWhileTyping(toolName, args);
		const toolClass = classifyAntigravityTool(toolName, args);
		while (true) {
			if (holdsForTyping) {
				while (shouldWait(p, now())) {
					if (!isSameOwnership(p, sid, initialGen)) return {
						stdout: null,
						exitCode: 0
					};
					if (isStopActiveForPreTool(p, readRunningTurnId(p, sid))) {
						const result = checkStopUnderLock("desktop-walkthrough: stopped from the HUD while waiting.");
						if (result) return result;
					}
					if (now() - started >= TYPING_WAIT_LIMIT_MS) break;
					sleepMs(TYPING_POLL_MS);
				}
				if (!isSameOwnership(p, sid, initialGen)) return {
					stdout: null,
					exitCode: 0
				};
				if (isStopActiveForPreTool(p, readRunningTurnId(p, sid))) {
					const result = checkStopUnderLock("desktop-walkthrough: stopped from the HUD while waiting.");
					if (result) return result;
				}
			}
			if (!isSameOwnership(p, sid, initialGen)) return {
				stdout: null,
				exitCode: 0
			};
			const checkTyping = holdsForTyping && now() - started < TYPING_WAIT_LIMIT_MS;
			let commitOutcome = "committed";
			try {
				commitOutcome = commitHud(p, {
					expectedOwner: sid,
					expectedGen: initialGen,
					nowMs: now(),
					useLiveClock: deps.now === void 0,
					checkTyping,
					writeHud: true,
					lockTimeoutSec: remainingLockTimeoutSec(),
					...payload.toolCall?.id ? { toolCallId: payload.toolCall.id } : {},
					...toolClass === void 0 ? {} : { toolClass }
				});
			} catch (err) {
				logBridgeError(p, "PreToolUse commitHud", err);
			}
			if (commitOutcome === "stale_owner") return {
				stdout: null,
				exitCode: 0
			};
			if (commitOutcome === "timeout") {
				logBridgeError(p, "PreToolUse commitHud", "bridge.lock wait timed out");
				return {
					stdout: null,
					exitCode: 0
				};
			}
			if (commitOutcome === "stopped") return {
				stdout: {
					decision: "deny",
					reason: "desktop-walkthrough: the user pressed ⏹ Stop on the HUD. Do not continue; wait for their message."
				},
				exitCode: 0
			};
			if (commitOutcome === "typing" && now() - started < TYPING_WAIT_LIMIT_MS) {
				sleepMs(TYPING_POLL_MS);
				continue;
			}
			break;
		}
		return {
			stdout: null,
			exitCode: 0
		};
	}
	if (event === "PostToolUse") {
		try {
			const finished = finishRunningTool(p, payload.toolCall?.id);
			if (finished?.isSameCall && finished.startedAt > 0) appendTiming(p, sid, readTrimmed(p.watchGen), [{
				event: "tool.start",
				at: finished.startedAt
			}, {
				event: "tool.end",
				at: Math.max(finished.startedAt, now())
			}]);
		} catch (err) {
			logBridgeError(p, "PostToolUse finishRunningTool", err);
		}
		if (hudUp) trySyncTranscript(p, event, sid, payload.transcriptPath, void 0, now());
		return {
			stdout: null,
			exitCode: 0
		};
	}
	if (event === "PreInvocation") {
		appendTiming(p, sid, readTrimmed(p.watchGen), [{
			event: "turn.end",
			at: now()
		}, {
			event: "turn.start",
			at: now()
		}]);
		clearToolRunning(p);
		const existing = readBridgeState(p);
		const prevSeq = existing?.sessionId === sid ? existing.syncSeq : void 0;
		const existingTurnId = existing?.sessionId === sid && existing.busy && typeof existing.turnId === "string" && existing.turnId.trim() !== "" ? existing.turnId : void 0;
		const isNewTurn = payload.invocationNum === 0;
		const activeTurnId = isNewTurn ? randomUUID() : existingTurnId ?? randomUUID();
		const stopBeforeControl = isStopOn(p);
		let control = processControlBatch(p, now(), activeTurnId);
		try {
			retryDeliveredPrompt(p, sid, control.freshStop);
		} catch (err) {
			logBridgeError(p, `${event} retry Stop lift`, err);
		}
		const pendingInbox = peekInboxPrompts(p, now);
		const priorStop = control.freshStop ? promptAt !== void 0 && control.freshStop.at !== void 0 && control.freshStop.at < promptAt : stopBeforeControl;
		let chatAt;
		if (priorStop && promptAt !== void 0) try {
			const stamp = activeStopAt(p);
			if (stamp === void 0 && !control.freshStop && !pendingInbox?.typed) chatAt = promptAt;
			else {
				const at = lastChatPromptAt(payload.transcriptPath);
				const pressed = Math.max(stamp ?? 0, control.freshStop?.at ?? 0);
				if (at !== void 0 && pressed > 0 && at > pressed && at <= promptAt) chatAt = at;
			}
		} catch (err) {
			logBridgeError(p, `${event} activeStopAt`, err);
		}
		if (chatAt !== void 0) {
			try {
				liftStop(p, chatAt);
			} catch (err) {
				logBridgeError(p, `${event} clearStop`, err);
			}
			const next = processControlBatch(p, now(), activeTurnId);
			if (next.hadControl) control = next;
		}
		confirmRulesTold(p, sid);
		if (pendingInbox) {
			const rules = dueRules(p, sid, now(), deps, payload.transcriptPath);
			let delivered;
			try {
				delivered = publishInboxDelivery(p, event, { injectSteps: [...rules === void 0 ? [] : [rules.step], { userMessage: formatInjectedPrompts(pendingInbox.texts) }] }, pendingInbox, control.freshStop?.at, sid, activeTurnId, prevSeq, payload.transcriptPath, hudUp, isNewTurn, deps, now);
			} catch (err) {
				rules?.failed(err);
				throw err;
			}
			rules?.commit();
			return delivered;
		}
		if (isStopOn(p)) {
			clearToolRunning(p);
			tryWriteBridgeState(p, event, {
				busy: false,
				stopped: true,
				sessionId: sid,
				at: now(),
				...prevSeq === void 0 ? {} : { syncSeq: prevSeq }
			});
			if (hudUp) trySyncTranscript(p, event, sid, payload.transcriptPath, false, now());
			return {
				stdout: {
					injectSteps: [{ errorMessage: { userMessage: STOP_TERMINATE_MESSAGE } }],
					terminationBehavior: "terminate"
				},
				exitCode: 0
			};
		}
		const rules = dueRules(p, sid, now(), deps, payload.transcriptPath);
		try {
			if (isNewTurn && hudUp) atomicWrite(p.toolClass, "other");
			writeBridgeState(p, {
				busy: true,
				turnId: activeTurnId,
				stopped: false,
				sessionId: sid,
				at: now(),
				...prevSeq === void 0 ? {} : { syncSeq: prevSeq }
			});
		} catch (err) {
			rules?.failed(err);
			throw err;
		}
		if (hudUp) trySyncTranscript(p, event, sid, payload.transcriptPath, true, now());
		if (rules !== void 0) {
			const stdoutObj = { injectSteps: [rules.step] };
			if (deps.writeStdout) try {
				deps.writeStdout(`${JSON.stringify(stdoutObj)}\n`);
			} catch (err) {
				rules.failed(err);
				throw err;
			}
			rules.commit();
			return {
				stdout: stdoutObj,
				exitCode: 0,
				...deps.writeStdout ? { stdoutWritten: true } : {}
			};
		}
		return {
			stdout: {},
			exitCode: 0
		};
	}
	const existing = readBridgeState(p);
	const prevSeq = existing?.sessionId === sid ? existing.syncSeq : void 0;
	const runningTurnId = existing?.sessionId === sid && existing.busy && typeof existing.turnId === "string" && existing.turnId.trim() !== "" ? existing.turnId : void 0;
	const control = processControlBatch(p, now(), runningTurnId);
	try {
		retryDeliveredPrompt(p, sid, control.freshStop);
	} catch (err) {
		logBridgeError(p, `${event} retry Stop lift`, err);
	}
	if (event === "PostInvocation") {
		const pendingInbox = peekInboxPrompts(p, now);
		if (pendingInbox) return publishInboxDelivery(p, event, {
			injectSteps: [{ userMessage: formatInjectedPrompts(pendingInbox.texts) }],
			terminationBehavior: "force_continue"
		}, pendingInbox, control.freshStop?.at, sid, runningTurnId ?? randomUUID(), prevSeq, payload.transcriptPath, hudUp, false, deps, now);
		if (isStopOn(p)) {
			clearToolRunning(p);
			tryWriteBridgeState(p, event, {
				busy: false,
				stopped: true,
				sessionId: sid,
				at: now(),
				...prevSeq === void 0 ? {} : { syncSeq: prevSeq }
			});
			if (hudUp) trySyncTranscript(p, event, sid, payload.transcriptPath, false, now());
			return {
				stdout: {
					injectSteps: [{ errorMessage: { userMessage: STOP_TERMINATE_MESSAGE } }],
					terminationBehavior: "terminate"
				},
				exitCode: 0
			};
		}
		if (hudUp) trySyncTranscript(p, event, sid, payload.transcriptPath, void 0, now());
		return {
			stdout: {},
			exitCode: 0
		};
	}
	if (payload.continuationActive !== true && !isStopOn(p)) {
		if (peekInboxPrompts(p, now)) {
			writeBridgeState(p, {
				busy: true,
				turnId: runningTurnId ?? randomUUID(),
				stopped: false,
				sessionId: sid,
				at: now(),
				...prevSeq === void 0 ? {} : { syncSeq: prevSeq }
			});
			if (hudUp) trySyncTranscript(p, event, sid, payload.transcriptPath, true, now());
			return {
				stdout: {
					decision: "continue",
					reason: STOP_CONTINUE_REASON
				},
				exitCode: 0
			};
		}
	}
	clearToolRunning(p);
	writeBridgeState(p, {
		busy: false,
		stopped: isStopOn(p),
		sessionId: sid,
		at: now(),
		...prevSeq === void 0 ? {} : { syncSeq: prevSeq }
	});
	try {
		atomicWrite(p.bridge + "/idle-since", String(now()));
	} catch {
		logBridgeError(p, "Stop", "idle-since could not be written");
	}
	if (hudUp) trySyncTranscript(p, event, sid, payload.transcriptPath, false, now());
	return {
		stdout: {},
		exitCode: 0
	};
}
/**
* Attempt one locked claim of unread HUD prompts while the owning Antigravity session is idle.
*
* Must run under `bridge/bridge.lock`. Validates `(harness == "antigravity", owner, watch.gen)`
* and session-matched `state.json` (`busy === false`) before reading. Advances `inbox.offset` and
* writes `bridge/ack` ONLY AFTER `writeStdout` succeeds so a broken pipe never drops a prompt.
*
* @param p - Resolved bridge paths.
* @param expectedOwner - Conversation ID captured when `dw watch-inbox` started.
* @param expectedGen - Generation token from `bridge/watch.gen` captured at watcher startup.
* @param writeStdout - Synchronous output writer (e.g. `writeAllSync(1, text)`).
* @param now - Clock function for tests.
* @returns Exit code guiding `dw watch-inbox`.
*/
function handleWatchClaim(p, expectedOwner, expectedGen, writeStdout, now = Date.now) {
	const owner = readTrimmed(p.owner);
	const harness = readTrimmed(p.harness);
	const gen = readTrimmed(p.watchGen);
	if (harness !== "antigravity" || owner === "" || owner !== expectedOwner || gen === "" || gen !== expectedGen) return {
		exitCode: 2,
		stderr: "watch-inbox: ended (walkthrough closed or owner changed)\n"
	};
	if (!isHudAlive(p, now())) return {
		exitCode: 2,
		stderr: "watch-inbox: ended (HUD is not running)\n"
	};
	const state = readBridgeState(p);
	if (!state || state.sessionId !== expectedOwner || state.busy) return { exitCode: 11 };
	const batch = peekUnreadJsonl(p.inbox, p.inboxOffset);
	if (batch.initializedToEnd) {
		commitOffset(p.inboxOffset, batch.nextOffset);
		return { exitCode: 11 };
	}
	if (batch.records.length === 0) {
		if (batch.consumedCompleteBytes) commitOffset(p.inboxOffset, batch.nextOffset);
		return { exitCode: 11 };
	}
	const { texts, typed, dropped } = deliverableTexts(batch.records, batch.spans, isStopOn(p));
	if (texts.length === 0) {
		const warnings = [];
		try {
			noteGivenUp(p, dropped, now());
		} catch (err) {
			warnings.push(`watch-inbox: inbox-failed write failed: ${String(err)}`);
		}
		commitOffset(p.inboxOffset, batch.nextOffset);
		if (warnings.length > 0) return {
			exitCode: 11,
			stderr: `${warnings.join("\n")}\n`
		};
		return { exitCode: 11 };
	}
	const output = `${texts.join("\n\n")}\n`;
	try {
		writeStdout(output);
	} catch (err) {
		return {
			exitCode: 1,
			stderr: `watch-inbox: stdout write failed: ${String(err)}\n`
		};
	}
	const warnings = [];
	let pressesListed = true;
	try {
		noteGivenUp(p, dropped, now());
	} catch (err) {
		pressesListed = false;
		warnings.push(`watch-inbox: inbox-failed write failed: ${String(err)}`);
	}
	commitOffset(p.inboxOffset, batch.nextOffset);
	if (typed) try {
		const control = processControlBatch(p, now(), void 0);
		liftDeliveredPrompt(p, owner, typed.at, control.freshStop?.at);
	} catch (err) {
		warnings.push(`watch-inbox: stop write failed: ${String(err)}`);
	}
	if (pressesListed) try {
		writeAck(p, "inbox", batch.nextOffset, now());
	} catch (err) {
		warnings.push(`watch-inbox: ack write failed: ${String(err)}`);
	}
	if (warnings.length > 0) return {
		exitCode: 0,
		stderr: `${warnings.join("\n")}\n`
	};
	return { exitCode: 0 };
}
// src/cli.ts
/**
* CLI entry point compiled into `packages/agy-bridge/dist/bridge.mjs`.
*
* Modes:
*   node bridge.mjs <SessionStart|PreInvocation|PreToolUse|PostToolUse|PostInvocation|Stop>
*     Reads Antigravity hook JSON from stdin and writes protocol-compliant stdout.
*   node bridge.mjs watch-claim --owner <id> --gen <token>
*     Single locked claim probe invoked by `scripts/dw watch-inbox`.
*/
var VALID_EVENTS = /* @__PURE__ */ new Set([
	"SessionStart",
	"PreInvocation",
	"PreToolUse",
	"PostToolUse",
	"PostInvocation",
	"Stop"
]);
/** Read stdin fully as UTF-8, returning empty string on error. */
function readStdin() {
	try {
		return fs.readFileSync(0, "utf8");
	} catch {
		return "";
	}
}
/** Parse `--flag value` pairs for PreInvocation and watch-claim. */
function parseFlag(args, name) {
	const idx = args.indexOf(name);
	return idx !== -1 && typeof args[idx + 1] === "string" ? args[idx + 1] : "";
}
/** Best-effort fallback `{}` write on error paths where stdout may already be closed. */
function tryWriteEmptyJson() {
	try {
		writeAllSync(1, "{}\n");
	} catch {}
}
function main() {
	const args = process.argv.slice(2);
	const mode = args[0] ?? "";
	const p = resolvePaths();
	if (mode === "watch-claim") {
		const result = handleWatchClaim(p, parseFlag(args, "--owner"), parseFlag(args, "--gen"), (text) => {
			writeAllSync(1, text);
		});
		if (result.stderr) try {
			writeAllSync(2, result.stderr);
		} catch {}
		process.exit(result.exitCode);
	}
	if (!VALID_EVENTS.has(mode)) process.exit(0);
	const event = mode;
	const promptAt = Number.parseInt(parseFlag(args, "--prompt-at"), 10);
	const raw = readStdin().trim();
	let payload = {};
	if (raw !== "") try {
		const parsed = JSON.parse(raw);
		if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) payload = parsed;
	} catch {
		logBridgeError(p, `${event} invalid stdin JSON`, "malformed JSON on stdin");
		if (event !== "PreToolUse" && event !== "PostToolUse") tryWriteEmptyJson();
		process.exit(0);
	}
	let stdoutStarted = false;
	try {
		const response = handleHookEvent(event, payload, p, {
			...Number.isSafeInteger(promptAt) ? { promptAt } : {},
			writeStdout: (text) => {
				stdoutStarted = true;
				writeAllSync(1, text);
			}
		});
		if (response.stdout !== null && !response.stdoutWritten) {
			stdoutStarted = true;
			writeAllSync(1, `${JSON.stringify(response.stdout)}\n`);
		}
		process.exit(response.exitCode);
	} catch (err) {
		logBridgeError(p, event, err);
		if (!stdoutStarted && event !== "PreToolUse" && event !== "PostToolUse") tryWriteEmptyJson();
		process.exit(0);
	}
}
main();
