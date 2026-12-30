import { spawn, spawnSync } from "node:child_process";
import { Socket } from "node:net";
import { constants, homedir, tmpdir } from "node:os";
import { accessSync, appendFileSync, chmodSync, closeSync, constants as constants$1, copyFileSync, existsSync, fstatSync, ftruncateSync, linkSync, lstatSync, mkdirSync, mkdtempSync, openSync, readFileSync, readSync, readdirSync, realpathSync, renameSync, rmSync, rmdirSync, statSync, utimesSync, writeFileSync, writeSync } from "node:fs";
import { createHash, randomBytes, randomInt, randomUUID } from "node:crypto";
import path from "node:path";
import { isatty } from "node:tty";
import { isUtf8 } from "node:buffer";
// src/os/files.ts
/** The code of a file system error, such as `ENOENT`. Called by every catch that tells one failure from another. */
function errorCode(error) {
	return error instanceof Error && "code" in error && typeof error.code === "string" ? error.code : void 0;
}
/**
* Why a call of the file system failed, such as `ENOSPC: no space left on device`: the error's own text without the paths
* behind it. The name of a page's file is made from its title, which is not printed everywhere.
*/
function reasonOf$1(error) {
	return (error instanceof Error ? error.message : String(error)).split(", ", 1)[0];
}
/**
* Reads a file that has to be a plain one: opened once, no link followed, no pipe waited for.
*
* Why: a look at the path and then an open can meet two different things. What is open is judged here. Called where
* `dw` reads a Record's index, a Note's files and what the HUD or the user could have replaced.
*/
function readPlain(file) {
	return readOpened(file, constants$1.O_NOFOLLOW);
}
/**
* The text of a file, or undefined when no plain file can be read there. A link is followed; a pipe is not waited for.
*
* Called for the state files, where "not there" and "cannot be read" mean the same.
*/
function readText(file) {
	const found = readOpened(file, 0);
	return found.kind === "read" ? found.bytes.toString("utf8") : void 0;
}
function readOpened(file, flags) {
	let opened;
	try {
		opened = openSync(file, constants$1.O_RDONLY | constants$1.O_NONBLOCK | flags);
	} catch (error) {
		const code = errorCode(error);
		if (code === "ENOENT" || code === "ENOTDIR") return { kind: "absent" };
		return { kind: code === "ELOOP" ? "notPlain" : "unreadable" };
	}
	try {
		if (!fstatSync(opened).isFile()) return { kind: "notPlain" };
		return {
			kind: "read",
			bytes: readFileSync(opened)
		};
	} catch {
		return { kind: "unreadable" };
	} finally {
		closeSync(opened);
	}
}
/** The first line of a file without its line end, or '' when there is none: what `read -r` gives a shell. */
function firstLine$1(file) {
	return (readText(file) ?? "").split("\n", 1)[0].replace(/\r$/, "");
}
/** The text of a file without any line break, or '' when there is none. Called for the one-word state files. */
function readWord(file) {
	return (readText(file) ?? "").replace(/[\r\n]/g, "");
}
/** The text of a file without the line breaks at its end, or '': what `$(cat file)` gives a shell. */
function readBody(file) {
	return (readText(file) ?? "").replace(/\n+$/, "");
}
/** The JSON value of a file, or undefined when the file or its JSON cannot be read. The caller checks its shape. */
function readJson(file) {
	const text = readText(file);
	if (text === void 0) return void 0;
	try {
		return JSON.parse(text);
	} catch {
		return;
	}
}
/**
* What LOOK finds at a path, or undefined when nothing can be looked at there: no such entry, a folder that cannot be
* searched, a link that leads back to itself. The tests of a shell answer false to each of them.
*/
function statOf(look) {
	try {
		return look();
	} catch {
		return;
	}
}
/** The entry at a path itself, a link too. */
var entryAt = (file) => statOf(() => lstatSync(file, { throwIfNoEntry: false }));
/** What a path leads to, through links. */
var targetOf$1 = (file) => statOf(() => statSync(file, { throwIfNoEntry: false }));
/** Whether something is at the path, a link that points nowhere included. */
function isThere(file) {
	return entryAt(file) !== void 0;
}
/** `[ -f file ]`: a plain file, or a link to one. */
function isFile(file) {
	return targetOf$1(file)?.isFile() ?? false;
}
/** `[ -d folder ]`: a folder, or a link to one. */
function isFolder(folder) {
	return targetOf$1(folder)?.isDirectory() ?? false;
}
/** `[ -L file ]`. */
function isLink(file) {
	return entryAt(file)?.isSymbolicLink() ?? false;
}
/** `[ one -ef other ]`: whether two paths lead to one file or folder, as `Demo` and `demo` do on this disk. */
function isSamePlace(one, other) {
	const [a, b] = [targetOf$1(one), targetOf$1(other)];
	return a !== void 0 && b !== void 0 && a.dev === b.dev && a.ino === b.ino;
}
/** `cmp -s`: whether two files hold the same bytes; false when one cannot be read. The sizes are compared first. */
function sameBytes(one, other) {
	const [a, b] = [targetOf$1(one), targetOf$1(other)];
	if (!a?.isFile() || !b?.isFile() || a.size !== b.size) return false;
	try {
		return readFileSync(one).equals(readFileSync(other));
	} catch {
		return false;
	}
}
/** `[ -f file ] && [ -x file ]`: a program that can be started. */
function isProgram(file) {
	return isFile(file) && allows(file, constants$1.X_OK);
}
/** `[ -r file ]`. */
function isReadable(file) {
	return allows(file, constants$1.R_OK);
}
/** `[ -w file ]`. */
function isWritable(file) {
	return allows(file, constants$1.W_OK);
}
function allows(file, mode) {
	try {
		accessSync(file, mode);
		return true;
	} catch {
		return false;
	}
}
/**
* Whether the path can be a file of `dw`'s own: nothing there yet, or a plain file that is no link.
*
* Why: a link under one of `dw`'s names would have `dw` write elsewhere, and opening a pipe waits for its other end.
* Called before `dw` opens or replaces such a file.
*/
function plainOrAbsent(file) {
	return entryAt(file)?.isFile() ?? true;
}
/** The size of a file in bytes, 0 when there is none. */
function fileSize(file) {
	const stat = targetOf$1(file);
	return stat?.isFile() ? stat.size : 0;
}
/** When a plain file that is no link was last written, in ms since 1970; undefined for anything else. */
function writtenAt(file) {
	const stat = entryAt(file);
	return stat?.isFile() ? stat.mtimeMs : void 0;
}
/** `touch file`: its time becomes now, and it is made when it is not there. */
function touch(file) {
	if (!touchExisting(file)) closeSync(openSync(file, constants$1.O_WRONLY | constants$1.O_CREAT | constants$1.O_NONBLOCK, 438));
}
/** `touch -c file`: its time becomes now. Never makes the file, so a request the HUD withdrew does not come back. */
function touchExisting(file) {
	const now = /* @__PURE__ */ new Date();
	try {
		utimesSync(file, now, now);
		return true;
	} catch {
		return false;
	}
}
/** Removes files, whether or not they are there. Throws when one that is there cannot be removed. */
function remove(...files) {
	for (const file of files) rmSync(file, { force: true });
}
/** A name beside FILE that nobody else uses, for a part that is renamed into place. */
function partOf(file) {
	return path.join(path.dirname(file), `.${path.basename(file)}.${process.pid}.${randomBytes(3).toString("hex")}`);
}
/**
* Writes a whole file under another name and renames it into place, so no reader sees half of it.
*
* Throws, with nothing left behind, when it cannot. Called for every file the HUD or the Bridge reads.
*
* @param mode - The permission bits of the new file, before the umask.
*/
function replaceFile(file, text, mode = 438) {
	const part = partOf(file);
	try {
		writeFileSync(part, text, {
			flag: "wx",
			mode
		});
		renameSync(part, file);
	} catch (error) {
		rmSync(part, { force: true });
		throw error;
	}
}
/**
* Runs WORK, which writes FILE, and says it when that fails: a line that is lost without a word looks like one that was
* written. Called for the journal, the narration's log and the key display, whose loss does not end the command.
*
* @param say - Standard error of the call.
*/
function writes(file, say, work) {
	if (works(work)) return true;
	say(`dw: ${file} could not be written\n`);
	return false;
}
/** Runs WORK and says whether it threw no error: for a step whose failure the caller answers with words of its own. */
function works(work) {
	try {
		work();
		return true;
	} catch {
		return false;
	}
}
// src/os/process.ts
/** `kill -0 pid`: whether a process of this user runs under the id, given as text out of a state file. */
function isAlive(pid) {
	const id = Number(pid);
	if (!Number.isInteger(id) || id <= 0) return false;
	try {
		process.kill(id, 0);
		return true;
	} catch {
		return false;
	}
}
/**
* Waits until none of the processes runs any more; a negative id is a process group. False when one is left at the end.
*
* Called after a signal, before what the process held is used again.
*/
async function waitGone(dw, limitMs, ...ids) {
	const end = dw.now() + limitMs;
	while (ids.some(exists)) {
		if (dw.now() >= end) return false;
		await dw.sleep(50);
	}
	return true;
}
function exists(id) {
	try {
		process.kill(id, 0);
		return true;
	} catch {
		return false;
	}
}
/** Whether a process is left in the group that PID leads or led. */
function existsInGroup(pid) {
	return pid !== void 0 && exists(-pid);
}
/** The processes of the group that PID leads, itself among them; none when it leads none. */
function groupMembers(pid) {
	const { stdout } = spawnSync("/bin/ps", [
		"-A",
		"-o",
		"pid=,pgid="
	], { encoding: "utf8" });
	return (stdout ?? "").split("\n").flatMap((line) => {
		const [member, group] = line.trim().split(/\s+/).map(Number);
		return member && group === pid ? [member] : [];
	});
}
/**
* Adds every process below the ones in FOUND, as `ps` gives their parents now. One whose parent ended before the first
* call is not found.
*
* Called by `run` in a prepared step, where what a program started shares the group of the step (issue 193).
*/
function withDescendants(found) {
	if (found.size === 0) return;
	const { stdout } = spawnSync("/bin/ps", [
		"-A",
		"-o",
		"pid=,ppid="
	], { encoding: "utf8" });
	const children = /* @__PURE__ */ new Map();
	for (const line of (stdout ?? "").split("\n")) {
		const [pid, parent] = line.trim().split(/\s+/).map(Number);
		if (pid && parent) children.set(parent, [...children.get(parent) ?? [], pid]);
	}
	for (const one of found) for (const child of children.get(one) ?? []) found.add(child);
}
/** Sends a signal to each process that is still there. */
function signalAll(pids, signal) {
	for (const pid of pids) {
		if (!(pid > 0)) continue;
		try {
			process.kill(pid, signal);
		} catch {}
	}
}
// src/os/run.ts
/** How long a program that got TERM has before KILL, or before `dw` ends without it. */
var KILL_AFTER_MS = 1e3;
/**
* Starts a program and waits for its end. Never throws for what the program does.
*
* The event loop runs meanwhile, so a signal to `dw` is heard at once. A program with a limit or a `stopWhen` goes with
* everything it started: at its limit, and when `dw` itself is ended. However `dw` ends, the program is waited for first:
* a clean-up that was set up before it finds its work done. Called through `dw.run`.
*
* What it started is its process group, which it leads. In a prepared step (`DW_WAIT_OWNER`) it stays in the step's group
* instead: the step's end KILLs that group 100 ms after its TERM, `dw` among it, and a group of its own would leave the
* program running (issue 193). What it started is then every process below it, as `ps` gives their parents.
*
* @param onExit - Takes the end of the program into the clean-up of the call.
*/
function run(program, args, options = {}, onExit) {
	if (program === "") return Promise.resolve({
		status: 127,
		stdout: "",
		stderr: "",
		ended: void 0
	});
	const bounded = options.limitMs !== void 0 || options.stopWhen !== void 0;
	const leads = bounded && !options.env?.["DW_WAIT_OWNER"];
	const stdio = [
		options.input === void 0 ? options.stdin ?? "ignore" : "pipe",
		options.stdout ?? "pipe",
		options.stderr ?? "inherit"
	];
	let child;
	try {
		child = spawn(program, args, {
			env: options.env,
			cwd: options.cwd,
			stdio,
			detached: leads
		});
	} catch (error) {
		return Promise.resolve({
			status: 126,
			stdout: "",
			stderr: `${String(error)}\n`,
			ended: void 0
		});
	}
	return new Promise((resolve) => {
		const stdout = [];
		const stderr = [];
		const found = new Set(child.pid === void 0 ? [] : [child.pid]);
		let ended;
		let kill;
		child.stdout?.on("data", (chunk) => {
			stdout.push(chunk);
			options.onStdout?.(Buffer.concat(stdout).toString("utf8"));
		});
		child.stderr?.on("data", (chunk) => stderr.push(chunk));
		child.stdin?.on("error", () => {});
		child.stdin?.end(options.input);
		const signal = (name) => {
			if (leads) return signalGroup(child.pid, name);
			withDescendants(found);
			signalAll(found, name);
		};
		const announceEnd = () => {
			if (child.pid !== void 0) options.beforeEnd?.(child.pid);
		};
		const end = (why) => {
			if (ended) return;
			ended = why;
			announceEnd();
			signal("SIGTERM");
			kill = setTimeout(() => signal("SIGKILL"), KILL_AFTER_MS);
		};
		const limit = options.limitMs === void 0 ? void 0 : setTimeout(() => end("limit"), options.limitMs);
		const look = options.stopWhen === void 0 ? void 0 : setInterval(() => options.stopWhen?.() && end("stopped"), 50);
		/** Gives the program and what it started until the KILL is due to end by themselves. What is left then gets it. */
		const endRest = async () => {
			const until = Date.now() + KILL_AFTER_MS;
			while (Date.now() < until && (leads ? existsInGroup(child.pid) : [...found].some(isAlive))) await new Promise((next) => setTimeout(next, 20));
			signal("SIGKILL");
		};
		const passOn = () => {
			if (!ended) announceEnd();
			signal("SIGTERM");
			return endRest();
		};
		const gone = new Promise((resolveGone) => {
			child.on("error", () => resolveGone());
			child.on("exit", () => resolveGone());
		});
		const passOnToIt = async () => {
			child.kill("SIGTERM");
			await Promise.race([gone, new Promise((next) => setTimeout(next, KILL_AFTER_MS))]);
		};
		const takeBack = options.goesOn ? void 0 : onExit?.(options.finishes ? () => gone : bounded ? passOn : passOnToIt);
		const finish = (status) => {
			clearTimeout(limit);
			clearInterval(look);
			clearTimeout(kill);
			takeBack?.();
			const encoding = options.encoding ?? "utf8";
			resolve({
				status,
				stdout: Buffer.concat(stdout).toString(encoding),
				stderr: Buffer.concat(stderr).toString(encoding),
				ended
			});
		};
		child.on("error", (error) => finish(errorCode(error) === "ENOENT" ? 127 : 126));
		let isRestEnding = false;
		child.on("exit", (code, name) => {
			if (!ended) return;
			isRestEnding = true;
			endRest().then(() => finish(statusOf$1(code, name)));
		});
		child.on("close", (code, name) => {
			if (!isRestEnding) finish(statusOf$1(code, name));
		});
	});
}
/** The status a shell gives for how a program ended. */
function statusOf$1(code, signal) {
	return code ?? 128 + (signal ? constants.signals[signal] : 0);
}
/** Sends a signal to the process group that PID leads; to the process alone when it leads none. */
function signalGroup(pid, signal) {
	if (pid === void 0) return;
	try {
		process.kill(-pid, signal);
	} catch {}
}
// src/exit.ts
/**
* Ends the call of `dw` with a status, from however deep: what `exit` is to a shell.
*
* Thrown by `die`, by the Stop and typing checks and by refusals. `runCall` (call.ts) catches it at the top, and
* `contained` catches it where a caller goes on after a command that ended.
*/
var Exit = class extends Error {
	name = "Exit";
	status;
	/**
	* @param status - The exit status of `dw`.
	* @param message - Printed on standard error as it is; left out, nothing is printed.
	*/
	constructor(status, message = "") {
		super(message);
		this.status = status;
	}
};
/**
* Ends the call with status 1 and one line that begins with `dw: `.
*
* Called wherever a command cannot go on and the agent has to read why.
*/
function die(message) {
	throw new Exit(1, `dw: ${message}`);
}
/**
* Runs WORK and gives its status, also when it ended the call: what `( … )` is to a shell.
*
* Called where a command runs another one and has to clean up or go on after it (dw step after dw say).
*
* @param print - Where the message of an Exit goes; standard error of the call.
*/
async function contained(work, print) {
	try {
		return await work();
	} catch (error) {
		if (!(error instanceof Exit)) throw error;
		if (error.message !== "") print(`${error.message}\n`);
		return error.status;
	}
}
// src/os/lock.ts
/** `open(2)` takes the file's advisory lock with this flag on macOS, the lock `flock(2)` takes. Node has no name for it. */
var O_EXLOCK = 32;
/** How often a lock that another `dw` holds is asked for again. */
var LOOK_MS$4 = 15;
/**
* Holds the lock file while the caller changes what it guards; undefined, with the reason said, when it is not had.
*
* Why: two `dw` calls at the same time would take the same page number, delete each other's page or race on one file.
* It is the lock of `flock`, which an older version of this plugin takes too. No child inherits it: a program that `dw`
* starts never keeps it. Called by every command that changes a file others read.
*/
async function holdLock(dw, file, options = {}) {
	const say = (reason) => {
		if (!options.quiet) dw.err(`dw: ${reason}\n`);
	};
	const notPlain = `${file} is not a plain file (dw makes it): remove it, then run the command again`;
	if (!plainOrAbsent(file)) return say(notPlain);
	const end = dw.now() + seconds$1(dw, options) * 1e3;
	while (true) {
		let held;
		try {
			held = openSync(file, constants$1.O_RDWR | constants$1.O_CREAT | constants$1.O_NONBLOCK | constants$1.O_NOFOLLOW | O_EXLOCK, 438);
		} catch (error) {
			if (errorCode(error) !== "EAGAIN") return say(plainOrAbsent(file) ? `${file} cannot be opened (check the folder's permissions): nothing changed` : notPlain);
		}
		if (held !== void 0) {
			if (!isNamed(held, file)) {
				closeSync(held);
				return say(notPlain);
			}
			const opened = held;
			let released = false;
			return { release: () => {
				if (!released) closeSync(opened);
				released = true;
			} };
		}
		if (dw.now() >= end) return say(`${path.dirname(file)} is being changed by another dw: nothing changed; run the command again`);
		await dw.sleep(LOOK_MS$4);
	}
}
/** Runs WORK under the lock, and lets the lock go however WORK ends. Undefined when the lock is not had. */
async function underLock(dw, file, options, work) {
	const lock = await holdLock(dw, file, options);
	if (!lock) return void 0;
	try {
		return await work();
	} finally {
		lock.release();
	}
}
/** Whole seconds: `DW_LOCK_WAIT` stands over the caller's number, and counts as 10 when it is no number. */
function seconds$1(dw, options) {
	const asked = options.fixed ? void 0 : dw.env["DW_LOCK_WAIT"];
	if (asked) return /^[0-9]+$/.test(asked) ? Number(asked) : 10;
	return options.wait ?? 10;
}
function isNamed(opened, file) {
	const open = fstatSync(opened);
	const named = lstatSync(file, { throwIfNoEntry: false });
	return open.isFile() && named?.isFile() === true && open.dev === named.dev && open.ino === named.ino;
}
// src/session/owner.ts
/**
* The session that owns the walkthrough when it is another one than this call's; undefined when it is this one's or
* nobody's.
*
* '' stands for a walkthrough started outside Claude Code. Compared byte for byte, so a walkthrough started with no
* session takes a call with none. Called by the dispatcher, by a Dialog before it arms a step, at every look of a
* prepared step, and by dw end once it holds bridge.lock (issue 185).
*/
function ownerOfAnother(dw) {
	const text = readText(path.join(dw.paths.bridge, "owner"));
	if (text === void 0) return void 0;
	const owner = text.split("\n", 1)[0].replace(/\r$/, "");
	return owner === dw.session ? void 0 : owner;
}
/**
* Whether the owner's Claude Code has let the walkthrough go: the process of owner.pid has ended, or it is this call's
* own Claude Code, whose session was cleared (/clear gives it a new id).
*
* A Claude Code that restarted under the owning session counts as ended until that session's next `dw` call. With no
* pid on file (dw go ran outside Claude Code) nothing has let it go. Called where a call of another session is judged.
*/
function ownerProcess(dw) {
	const pid = firstLine$1(path.join(dw.paths.home, "owner.pid"));
	if (!/^[0-9]+$/.test(pid)) return { letGo: false };
	if (pid === dw.env["CLAUDE_PID"] || !isAlive(pid)) return { letGo: true };
	return {
		letGo: false,
		pid
	};
}
/**
* The words that say why a call of another session is not taken, and what to do.
*
* @param command - The command, such as `end`.
* @param what - What is not taken: `--then` or `this command`.
* @param owner - The owner `ownerOfAnother` read, '' for a walkthrough started outside Claude Code.
* @param process - The owner's Claude Code. Its pid is named only when quitting it lets this very call through.
*/
function anotherSessionRefused(command, what, owner, process) {
	const quit = owner === "" ? "process" : "that session's Claude Code (process";
	const thenHere = !process.letGo && process.pid ? ` To run this command here, the user must first quit ${quit} ${process.pid}${owner === "" ? "" : ")"}.` : "";
	if (owner === "") return `dw ${command}: the walkthrough was started outside a Claude Code session: ${what} is not taken.\nFix: leave the HUD to whoever started the walkthrough, and answer in this chat.${thenHere}`;
	return `dw ${command}: the walkthrough belongs to session "${owner}", not to this one: ${what} is not taken.\nFix: ${process.letGo ? "that session's Claude Code has let the walkthrough go (it quit, or it is this one after /clear): end it with dw end, or start it here with dw go." : `leave the HUD to that session, and answer in this chat.${thenHere}`}`;
}
/**
* Ends the call, with 2, when another session owns the walkthrough and the command is not for it (issue 185).
*
* A call outside Claude Code (Terminal, scripts/dw-bench) is no session that lost the walkthrough: it is taken, except
* for a step it would arm on the owner's Dialog. Nothing is refused while nobody owns a walkthrough. Called by the
* dispatcher before anything else runs, for every command that does not start a walkthrough.
*
* @param armsStep - The command is a Dialog with `--then`: a prepared step runs for the owner alone.
*/
function refuseAnotherSession(dw, command, access, armsStep = false) {
	const owner = ownerOfAnother(dw);
	if (owner === void 0) return;
	if (armsStep) {
		const { letGo } = ownerProcess(dw);
		throw new Exit(2, anotherSessionRefused("wait-user", "--then", owner, { letGo }));
	}
	if (dw.session === "" || access === "reads") return;
	const process = ownerProcess(dw);
	if (process.letGo && access === "ends") return;
	throw new Exit(2, anotherSessionRefused(command, "this command", owner, access === "ends" ? process : { letGo: process.letGo }));
}
/**
* Keeps the pid of the owning session's Claude Code in owner.pid.
*
* The HUD follows that process and quits 10 minutes after it is gone. Claude Code can restart under the same session
* with a new pid. Written under bridge.lock and only while the owner is still this session: a dw go of another session
* keeps its own pid (issue 185). A held lock leaves it to the next call. Called by the dispatcher for every command but
* the ones that start a walkthrough.
*/
async function noteOwner(dw) {
	const owner = path.join(dw.paths.bridge, "owner");
	const isMine = () => isFile(owner) && ownerOfAnother(dw) === void 0;
	if (dw.session === "" || !isMine()) return;
	const file = path.join(dw.paths.home, "owner.pid");
	const pid = dw.env["CLAUDE_PID"] || await ownerPid(dw);
	if (pid === "" || pid === firstLine$1(file) || !isAlive(pid)) return;
	const lock = await holdLock(dw, path.join(dw.paths.bridge, "bridge.lock"), {
		wait: 0,
		fixed: true,
		quiet: true
	});
	if (!lock) return;
	if (isMine()) writes(file, dw.err, () => writeFileSync(file, pid));
	lock.release();
}
/**
* The process of the agent's CLI that this call belongs to: an ancestor named like one, else the ancestor that a login
* shell started; '' when there is neither.
*
* Called by dw go, and by `noteOwner` when Claude Code gave no `CLAUDE_PID`.
*/
async function ownerPid(dw) {
	let pid = String(process.ppid);
	let fallback = "";
	while (Number(pid) > 1) {
		const command = await processField(dw, "comm", pid);
		const parent = await processField(dw, "ppid", pid);
		if ([
			"claude",
			"codex",
			"opencode",
			"cursor-agent"
		].includes(path.basename(command))) return pid;
		if (fallback === "" && parent !== "" && (await processField(dw, "comm", parent)).startsWith("-")) fallback = pid;
		pid = parent;
	}
	return fallback;
}
/** One field of `ps` for a process, '' when it is gone. */
async function processField(dw, field, pid) {
	const { stdout } = await dw.run("ps", [
		"-o",
		`${field}=`,
		"-p",
		pid
	], { stderr: "ignore" });
	return stdout.trim();
}
// src/session/state.ts
/** Whether the HUD of this walkthrough runs: the process that hud.pid names. */
function hudAlive(dw) {
	return isAlive(firstLine$1(path.join(dw.paths.home, "hud.pid")));
}
/** Whether the user pressed Stop. The Bridge and the HUD write the file. */
function stopOn(dw) {
	return firstLine$1(path.join(dw.paths.bridge, "stop")) === "on";
}
/** Whether the user is typing in the HUD: only a live HUD says so, as a flag left by one that is gone is stale. */
function userTypes(dw) {
	return hudAlive(dw) && isFile(path.join(dw.paths.home, "typing"));
}
/** The size of the Mirror's inbox: a message of the user makes it grow. */
function inboxSize(dw) {
	return fileSize(path.join(dw.paths.bridge, "inbox.jsonl"));
}
/**
* Says that the user has taken the HUD off the screen, with the keys that bring it back; undefined while it is there.
*
* Called by {@link hiddenNote}, and by dw act, which needs the border and the Stop button on the screen.
*
* @returns
* - Undefined while the HUD is in sight, or gone
* - A clause without its full stop: `the user has hidden the HUD (they bring it back with ⌃⌥H)`
*
* @example
* hiddenHud(dw) // => 'the user has hidden the HUD (they bring it back with ⌃⌥H)'
*/
function hiddenHud(dw) {
	const file = path.join(dw.paths.home, "hud-hidden");
	if (!isFile(file) || !hudAlive(dw)) return void 0;
	const keys = readBody(file);
	return `the user has hidden the HUD${keys ? ` (they bring it back with ${keys})` : ""}`;
}
/**
* Tells the agent that what was just shown waits out of sight: the user has taken the HUD off the screen.
*
* Called by the commands that show something, after they did.
*
* @param what - What was shown, such as `the page`.
*/
function hiddenNote(dw, what) {
	const hidden = hiddenHud(dw);
	if (hidden === void 0) return;
	dw.err(`note: ${hidden}: ${what} shows when they do. Leave it hidden; say in the chat what is waiting if it cannot wait.\n`);
}
/** The words of a one-line state file of the Bridge. */
function bridgeWord(dw, name) {
	return readWord(path.join(dw.paths.bridge, name));
}
/**
* Whether the waiter may still run its prepared step: 0, or the status that says why not.
*
* 77: another Dialog, walkthrough or session has taken over, or the waiter is gone. 130: Stop. 75: the user types. 76: a
* new message. A press takes ask.json away, and the waiter's line survives it, but not a Dialog that replaced this one.
* The owner is read at every look too: another session's dw go writes its generation a moment before its name (issue
* 185). The waiter has to be alive: one that KILL ended leaves its line (issue 197). Called by `preparedStepGate` in the
* step, and by the waiter at each look.
*
* @param waiting - The Dialog is still open: a draft in the HUD then ends nothing until the press.
*/
function preparedStepStatus(dw, wait, waiting = false) {
	const { bridge, home } = dw.paths;
	const owner = firstLine$1(path.join(home, "ask-waiter"));
	const [waiter = "", card = ""] = splitOnce(owner);
	if (firstLine$1(path.join(bridge, "watch.gen")) !== wait.generation || owner !== wait.owner || ownerOfAnother(dw) !== void 0 || !isAlive(waiter) || holdsAnotherDialog(dw, card)) return 77;
	if (stopOn(dw)) return 130;
	if (hudAlive(dw) && isFile(path.join(home, "typing")) && (!waiting || isFile(path.join(home, `ask-answer.${card}`)))) return 75;
	return inboxSize(dw) === wait.inbox ? 0 : 76;
}
/** Ends a prepared step whose wait is over. An ordinary command has no waiter. Called at every gate. */
function preparedStepGate(dw) {
	const owner = dw.env["DW_WAIT_OWNER"];
	if (!owner) return;
	const status = preparedStepStatus(dw, {
		owner,
		generation: dw.env["DW_WAIT_GENERATION"] ?? "",
		inbox: Number(dw.env["DW_INBOX_BASE"] ?? 0)
	});
	if (status !== 0) throw new Exit(status);
}
/** Whether ask.json holds another Dialog than this one. One read decides: a press takes the file away by rename. */
function holdsAnotherDialog(dw, card) {
	const ask = readText(path.join(dw.paths.home, "ask.json")) ?? "";
	return ask.trim() !== "" && !ask.includes(`"id": "${card}"`) && !ask.includes(`"id":"${card}"`);
}
function splitOnce(line) {
	const at = line.indexOf(" ");
	return at === -1 ? [line, line] : [line.slice(0, at), line.slice(at + 1)];
}
// src/ask/watcher.ts
/** The first argument that makes the bundle of dw the watcher of a prepared step instead of a command. */
var WATCHER = "--watch-prepared-step";
/** The end of the socket whose other end the wait alone holds. */
var WAITER_SOCKET = 3;
/**
* Runs a prepared step as its child, and ends the step's whole process group once the wait that started it is gone.
*
* Why it exists: a wait that KILL ends runs no clean-up, and its step would run on, through a wait for an IDE, a lock or a
* read of its input (issue 172). The system closes the wait's end of the socket however the wait ends, so this needs no
* look at a clock. It leads the group, leaves the TERM of the wait's own end to the step, and gives the step's status.
* Started by `startStep` alone, as `node dw.mjs --watch-prepared-step <pid of the wait> <program> <arguments>`.
*/
function watchStep([waiter = "", program = "", ...args]) {
	process.on("SIGTERM", () => {});
	if (String(process.ppid) !== waiter) return Promise.resolve(77);
	const socket = new Socket({
		fd: WAITER_SOCKET,
		readable: true,
		writable: false
	});
	return new Promise((resolve) => {
		const step = spawn(program, args, { stdio: "inherit" });
		step.on("error", () => resolve(127));
		step.on("exit", (code, signal) => resolve(statusOf$1(code, signal)));
		const end = () => {
			signalGroup(process.pid, "SIGTERM");
			step.removeAllListeners("exit").on("exit", killOwnGroup);
			setTimeout(killOwnGroup, 100);
		};
		socket.on("error", () => {}).on("close", end);
		socket.resume();
	});
}
var killOwnGroup = () => signalGroup(process.pid, "SIGKILL");
// src/os/json.ts
/** A JSON value as an object whose fields the caller checks; undefined when it is none (a list, a text, null). */
function objectOf(value) {
	return typeof value === "object" && value !== null && !Array.isArray(value) ? value : void 0;
}
/** The fields of a JSON object, none for any other value: the caller checks each field it takes. */
function fieldsOf(value) {
	return objectOf(value) ?? {};
}
/** The JSON object of a file; undefined when the file cannot be read or holds anything else. */
function readObject(file) {
	return objectOf(readJson(file));
}
/** A field that is a text, '' for any other. */
function textOf(value) {
	return typeof value === "string" ? value : "";
}
// src/annotate/request.ts
var requestFolder = (dw) => path.join(dw.paths.bridge, "annotate");
var receiptFile = (dw, id) => path.join(dw.paths.bridge, "annotate-shown", `${id}.json`);
/**
* Hands a request to the HUD, in a file of its own: two callers never write over each other. Gives its id, or undefined
* when the file could not be written.
*/
function askHud(dw, request) {
	const id = `${process.pid}-${randomInt(1e6)}`;
	const file = path.join(requestFolder(dw), `${dw.now()}-${id}.json`);
	return works(() => {
		mkdirSync(requestFolder(dw), { recursive: true });
		replaceFile(file, `${JSON.stringify({
			v: 1,
			id,
			...request
		})}\n`);
	}) ? id : void 0;
}
/** Gives a request up: what is written stays, the rest does not come. */
function cancelRequest(dw, id) {
	works(() => replaceFile(path.join(requestFolder(dw), `${id}.cancel`), ""));
}
/** The receipt of a request; undefined until the HUD took it. */
function readReceipt(dw, id) {
	const receipt = readObject(receiptFile(dw, id));
	if (!receipt) return void 0;
	const missing = Array.isArray(receipt["missing"]) ? receipt["missing"].map(fieldsOf) : [];
	return {
		drawn: Number(receipt["drawn"]) || 0,
		written: Number(receipt["written"]) || 0,
		missing: missing.map((one) => ({
			line: textOf(one["line"]),
			why: textOf(one["why"]),
			near: Array.isArray(one["near"]) ? one["near"].map(textOf) : []
		})),
		state: textOf(receipt["state"]),
		why: textOf(receipt["why"])
	};
}
/** Takes a receipt away once it was read to its end. */
function dropReceipt(dw, id) {
	works(() => remove(receiptFile(dw, id)));
}
/**
* Takes what is out off the screen, without a wait.
*
* Called where something else begins: dw step, dw act, dw clear. A Side answer that was not read yet stays.
*/
function clearAnnotations(dw) {
	if (hudAlive(dw)) askHud(dw, { text: "" });
}
// src/os/clock.ts
var two = (value) => String(value).padStart(2, "0");
/** `HH:MM:SS` in this Mac's time zone, as the journal and narration.log write it. */
function clockTime(ms) {
	const at = new Date(ms);
	return `${two(at.getHours())}:${two(at.getMinutes())}:${two(at.getSeconds())}`;
}
/** `HH:MM` in this Mac's time zone. */
function hourMinute(ms) {
	return clockTime(ms).slice(0, 5);
}
/** `YYYY-MM-DD` in this Mac's time zone. */
function dayOf(ms) {
	const at = new Date(ms);
	return `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}`;
}
/** `YYYYMMDD-HHMMSS` in this Mac's time zone: the name of a folder made at that moment. */
function folderTime(ms) {
	return `${dayOf(ms).replaceAll("-", "")}-${clockTime(ms).replaceAll(":", "")}`;
}
// src/record/store.ts
/** The folder of the Record this walkthrough is kept in; undefined when it is kept in none. */
function recordDir(dw) {
	const folder = readBody(path.join(dw.paths.home, "record_dir"));
	return folder !== "" && isFolder(folder) ? folder : void 0;
}
/**
* Makes a folder the Record of the walkthrough that runs. It becomes the last one too, which dw handout takes when none
* is named; dw end keeps that pointer.
*/
function setRecordDir(dw, folder) {
	writeFileSync(path.join(dw.paths.home, "record_dir"), folder);
	writeFileSync(path.join(dw.paths.home, "last_record"), folder);
}
/** The number a page's file name begins with: 1 and up, nine digits at most; undefined for a name that has none. */
function pageNumber(name) {
	const [, digits] = /^([0-9]{1,9})-/.exec(name) ?? [];
	const number = Number(digits ?? 0);
	return number >= 1 ? number : void 0;
}
/** Whether a number can be a page's: a whole one from 1, with nine digits at most. */
function isPageNumber(number) {
	return Number.isInteger(number) && number >= 1 && number <= 999999999;
}
/**
* The pages of a Record in reading order. Folders (pages/cleared-*) hold no pages.
*
* The one lister for resume, the handbook, records and handout. A page file with a line break in its name is said and
* left out.
*
* @param options.quiet - Say nothing of such a file: for a caller that only looks.
*/
function recordPages(dw, record, options = {}) {
	const folder = path.join(record, "pages");
	let names = [];
	works(() => names = readdirSync(folder));
	const pages = [];
	for (const name of names.toSorted()) {
		const file = path.join(folder, name);
		if (!/^[0-9][^]*-[^]*\.md$/.test(name) || !isFile(file)) continue;
		if (name.includes("\n")) {
			if (!options.quiet) dw.err(`dw: a page file in ${folder} has a line break in its name: rename it\n`);
			continue;
		}
		const number = pageNumber(name);
		if (number !== void 0) pages.push({
			number,
			file
		});
	}
	return pages.toSorted((one, other) => one.number - other.number);
}
/** Writes one line into the journal of the walkthrough's Record; nothing when it is kept in none. */
function journal(dw, line) {
	const record = recordDir(dw);
	if (record !== void 0) journalTo(dw, record, line);
}
/**
* Writes one line into the journal of a Record: for a writer that goes by the Record it read once, whatever the pointer
* to the walkthrough's Record says by then.
*
* False, with the reason said, when the journal is there and cannot take the line. A journal that is a link is said too,
* and is no failure: nothing can write that line until someone puts the file back.
*/
function journalTo(dw, record, line) {
	if (!journalWritable(dw, record)) return true;
	const file = path.join(record, "journal.md");
	return writes(file, dw.err, () => appendFileSync(file, `- ${clockTime(dw.now())} ${line}\n`));
}
/**
* Whether the journal of a Record can take a line: a plain file or none yet, never a link, as the line would land in
* another file. Says why when it cannot. Called by every writer of journal.md.
*/
function journalWritable(dw, record) {
	const file = path.join(record, "journal.md");
	if (plainOrAbsent(file)) return true;
	dw.err(`dw: ${file} is a link or not a plain file: the journal line was not written (put the record's own journal.md there)\n`);
	return false;
}
// ../../node_modules/.pnpm/ts-pattern@5.9.2/node_modules/ts-pattern/dist/index.js
var t = Symbol.for("@ts-pattern/matcher");
var e = Symbol.for("@ts-pattern/isVariadic");
var n = "@ts-pattern/anonymous-select-key";
var r = (t) => Boolean(t && "object" == typeof t);
var i = (e) => e && !!e[t];
var o = (n, s, c) => {
	if (i(n)) {
		const { matched: r, selections: i } = n[t]().match(s);
		return r && i && Object.keys(i).forEach((t) => c(t, i[t])), r;
	}
	if (r(n)) {
		if (!r(s)) return !1;
		if (Array.isArray(n)) {
			if (!Array.isArray(s)) return !1;
			let t = [], r = [], u = [];
			for (const o of n.keys()) {
				const s = n[o];
				i(s) && s[e] ? u.push(s) : u.length ? r.push(s) : t.push(s);
			}
			if (u.length) {
				if (u.length > 1) throw new Error("Pattern error: Using `...P.array(...)` several times in a single pattern is not allowed.");
				if (s.length < t.length + r.length) return !1;
				const e = s.slice(0, t.length), n = 0 === r.length ? [] : s.slice(-r.length), i = s.slice(t.length, 0 === r.length ? Infinity : -r.length);
				return t.every((t, n) => o(t, e[n], c)) && r.every((t, e) => o(t, n[e], c)) && (0 === u.length || o(u[0], i, c));
			}
			return n.length === s.length && n.every((t, e) => o(t, s[e], c));
		}
		return Reflect.ownKeys(n).every((e) => {
			const r = n[e];
			return (e in s || i(u = r) && "optional" === u[t]().matcherType) && o(r, s[e], c);
			var u;
		});
	}
	return Object.is(s, n);
};
var s = (e) => {
	var n, o, u;
	return r(e) ? i(e) ? null != (n = null == (o = (u = e[t]()).getSelectionKeys) ? void 0 : o.call(u)) ? n : [] : Array.isArray(e) ? c(e, s) : c(Object.values(e), s) : [];
};
var c = (t, e) => t.reduce((t, n) => t.concat(e(n)), []);
function a(t) {
	return Object.assign(t, {
		optional: () => h(t),
		and: (e) => d(t, e),
		or: (e) => y(t, e),
		select: (e) => void 0 === e ? v(t) : v(e, t)
	});
}
function h(e) {
	return a({ [t]: () => ({
		match: (t) => {
			let n = {};
			const r = (t, e) => {
				n[t] = e;
			};
			return void 0 === t ? (s(e).forEach((t) => r(t, void 0)), {
				matched: !0,
				selections: n
			}) : {
				matched: o(e, t, r),
				selections: n
			};
		},
		getSelectionKeys: () => s(e),
		matcherType: "optional"
	}) });
}
function d(...e) {
	return a({ [t]: () => ({
		match: (t) => {
			let n = {};
			const r = (t, e) => {
				n[t] = e;
			};
			return {
				matched: e.every((e) => o(e, t, r)),
				selections: n
			};
		},
		getSelectionKeys: () => c(e, s),
		matcherType: "and"
	}) });
}
function y(...e) {
	return a({ [t]: () => ({
		match: (t) => {
			let n = {};
			const r = (t, e) => {
				n[t] = e;
			};
			return c(e, s).forEach((t) => r(t, void 0)), {
				matched: e.some((e) => o(e, t, r)),
				selections: n
			};
		},
		getSelectionKeys: () => c(e, s),
		matcherType: "or"
	}) });
}
function p(e) {
	return { [t]: () => ({ match: (t) => ({ matched: Boolean(e(t)) }) }) };
}
function v(...e) {
	const r = "string" == typeof e[0] ? e[0] : void 0, i = 2 === e.length ? e[1] : "string" == typeof e[0] ? void 0 : e[0];
	return a({ [t]: () => ({
		match: (t) => {
			let e = { [null != r ? r : n]: t };
			return {
				matched: void 0 === i || o(i, t, (t, n) => {
					e[t] = n;
				}),
				selections: e
			};
		},
		getSelectionKeys: () => [null != r ? r : n].concat(void 0 === i ? [] : s(i))
	}) });
}
function b(t) {
	return !0;
}
function w(t) {
	return "number" == typeof t;
}
function S(t) {
	return "string" == typeof t;
}
function j(t) {
	return "bigint" == typeof t;
}
a(p(b));
a(p(b));
var x = (t) => Object.assign(a(t), {
	startsWith: (e) => {
		return x(d(t, (n = e, p((t) => S(t) && t.startsWith(n)))));
		var n;
	},
	endsWith: (e) => {
		return x(d(t, (n = e, p((t) => S(t) && t.endsWith(n)))));
		var n;
	},
	minLength: (e) => x(d(t, ((t) => p((e) => S(e) && e.length >= t))(e))),
	length: (e) => x(d(t, ((t) => p((e) => S(e) && e.length === t))(e))),
	maxLength: (e) => x(d(t, ((t) => p((e) => S(e) && e.length <= t))(e))),
	includes: (e) => {
		return x(d(t, (n = e, p((t) => S(t) && t.includes(n)))));
		var n;
	},
	regex: (e) => {
		return x(d(t, (n = e, p((t) => S(t) && Boolean(t.match(n))))));
		var n;
	}
});
x(p(S));
var N = (t) => Object.assign(a(t), {
	between: (e, n) => N(d(t, ((t, e) => p((n) => w(n) && t <= n && e >= n))(e, n))),
	lt: (e) => N(d(t, ((t) => p((e) => w(e) && e < t))(e))),
	gt: (e) => N(d(t, ((t) => p((e) => w(e) && e > t))(e))),
	lte: (e) => N(d(t, ((t) => p((e) => w(e) && e <= t))(e))),
	gte: (e) => N(d(t, ((t) => p((e) => w(e) && e >= t))(e))),
	int: () => N(d(t, p((t) => w(t) && Number.isInteger(t)))),
	finite: () => N(d(t, p((t) => w(t) && Number.isFinite(t)))),
	positive: () => N(d(t, p((t) => w(t) && t > 0))),
	negative: () => N(d(t, p((t) => w(t) && t < 0)))
});
N(p(w));
var k = (t) => Object.assign(a(t), {
	between: (e, n) => k(d(t, ((t, e) => p((n) => j(n) && t <= n && e >= n))(e, n))),
	lt: (e) => k(d(t, ((t) => p((e) => j(e) && e < t))(e))),
	gt: (e) => k(d(t, ((t) => p((e) => j(e) && e > t))(e))),
	lte: (e) => k(d(t, ((t) => p((e) => j(e) && e <= t))(e))),
	gte: (e) => k(d(t, ((t) => p((e) => j(e) && e >= t))(e))),
	positive: () => k(d(t, p((t) => j(t) && t > 0))),
	negative: () => k(d(t, p((t) => j(t) && t < 0)))
});
k(p(j)), a(p(function(t) {
	return "boolean" == typeof t;
})), a(p(function(t) {
	return "symbol" == typeof t;
})), a(p(function(t) {
	return null == t;
})), a(p(function(t) {
	return null != t;
}));
var I = class extends Error {
	constructor(t) {
		let e;
		try {
			e = JSON.stringify(t);
		} catch (n) {
			e = t;
		}
		super(`Pattern matching error: no pattern matches value ${e}`), this.input = void 0, this.input = t;
	}
};
var L = {
	matched: !1,
	value: void 0
};
function M(t) {
	return new R(t, L);
}
var R = class R {
	constructor(t, e) {
		this.input = void 0, this.state = void 0, this.input = t, this.state = e;
	}
	with(...t) {
		if (this.state.matched) return this;
		const e = t[t.length - 1], r = [t[0]];
		let i;
		3 === t.length && "function" == typeof t[1] ? i = t[1] : t.length > 2 && r.push(...t.slice(1, t.length - 1));
		let s = !1, c = {};
		const u = (t, e) => {
			s = !0, c[t] = e;
		}, a = !r.some((t) => o(t, this.input, u)) || i && !Boolean(i(this.input)) ? L : {
			matched: !0,
			value: e(s ? n in c ? c[n] : c : this.input, this.input)
		};
		return new R(this.input, a);
	}
	when(t, e) {
		if (this.state.matched) return this;
		const n = Boolean(t(this.input));
		return new R(this.input, n ? {
			matched: !0,
			value: e(this.input, this.input)
		} : L);
	}
	otherwise(t) {
		return this.state.matched ? this.state.value : t(this.input);
	}
	exhaustive(t = F) {
		return this.state.matched ? this.state.value : t(this.input);
	}
	run() {
		return this.exhaustive();
	}
	returnType() {
		return this;
	}
	narrow() {
		return this;
	}
};
function F(t) {
	throw new I(t);
}
// src/explain/filter.ts
/**
* Words a page uses for the HUD itself. They mean nothing to a reader of a Handout: outside a hud-only block they give a
* warning. Kept by hand beside the labels in hud/*.swift, with the words that real pages used for the surfaces.
*/
var HUD_WORDS = [
	"HUD",
	"Explainer",
	"Status bar",
	"Mirror",
	"Settings card",
	"Screen border",
	"解説パネル",
	"このパネル",
	"右のパネル",
	"左のパネル",
	"ステータスバー",
	"カードの",
	"ミラー",
	"緑の枠",
	"青い枠",
	"Claude using Mac",
	"Claude preparing",
	"読んだ ▼",
	"先へ ▼",
	"理解した",
	"完了しました",
	"できない・中断",
	"質問・中断",
	"本のボタン"
];
var OPENS = /^ {0,3}<!-- (hud|handout)-only -->[ \t]*$/;
var CLOSES = /^ {0,3}<!-- \/(hud|handout)-only -->[ \t]*$/;
/** A marker written another way: no spaces, capitals, "hud only", beside text */
var NEARLY = /<!--[ \t]*\/?[ \t]*(?:hud|handout)[-_ ]?only[ \t]*-->/i;
var QUOTES = /^(?: {0,3}>[ ]?)+/;
/** The markers of quotes and list items that a line begins with */
var CONTAINERS = /^(?:(?: {0,3}>[ ]?)|(?: {0,3}(?:[-*+]|[0-9][0-9]*[.)])[ \t]+))+/;
/**
* The text of a page that one audience reads: the other's blocks and all marker lines are left out.
*
* A block stands between two lines that hold a marker alone, indented less than 4 spaces, outside a code block:
* `<!-- hud-only -->` … `<!-- /hud-only -->` (not in a Handout), `<!-- handout-only -->` … (only in a Handout).
*
* Code blocks are ``` or ~~~, at the left edge, on a list item's line or in a quote, as
* packages/handout/src/utils/mermaidFenceLines.ts reads them. A code span over several lines is not followed: a marker in
* one stops the page like a marker written another way. A code block that this misreads is caught when the Handout's page
* meets a marker as HTML (HANDOUT_MARKER). Called wherever a page is built, checked or read for its links and names.
*
* @param options.keepLines - An empty line stands for every line that is left out: line numbers stay the source's, which
*   the Handout's scan for secrets needs (issue 113).
*/
function filterMarkdown(source, audience, options = {}) {
	const lines = source.split("\n");
	const endsWithBreak = lines.at(-1) === "";
	if (endsWithBreak) lines.pop();
	const kept = [];
	const problems = [];
	let block;
	let fence;
	const leaveOut = () => {
		if (options.keepLines) kept.push("");
	};
	const put = (line) => {
		if (!block || block.audience === audience) kept.push(line);
		else leaveOut();
	};
	lines.forEach((raw, index) => {
		const line = raw.replace(/\r$/, "");
		const number = index + 1;
		const error = (text) => void problems.push({
			kind: "error",
			line: number,
			text
		});
		if (fence && hasLeft(fence, line)) fence = void 0;
		if (fence) {
			if (closes$1(fence, line)) fence = void 0;
			put(line);
			return;
		}
		fence = opened(line);
		if (fence) {
			put(line);
			return;
		}
		const [, opens] = OPENS.exec(line) ?? [];
		if (opens) {
			if (block) error(`<!-- ${opens}-only --> inside the <!-- ${block.audience}-only --> block of line ${block.line}`);
			else block = {
				audience: opens,
				line: number
			};
			leaveOut();
			return;
		}
		const [, closed] = CLOSES.exec(line) ?? [];
		if (closed) {
			if (block?.audience === closed) block = void 0;
			else if (!block) error(`<!-- /${closed}-only --> closes no open block`);
			else error(`<!-- /${closed}-only --> closes the <!-- ${block.audience}-only --> block of line ${block.line}`);
			leaveOut();
			return;
		}
		if (!/^(?: {4}|\t)/.test(line) && NEARLY.test(withoutCodeSpans(line))) {
			error("an audience marker is written <!-- hud-only --> … <!-- /hud-only --> (or handout-only), each on a line of its own");
			leaveOut();
			return;
		}
		if (audience === "handout" && block?.audience !== "hud") {
			for (const word of HUD_WORDS) if (line.includes(word)) problems.push({
				kind: "warning",
				line: number,
				text: word
			});
		}
		put(line);
	});
	if (block) problems.push({
		kind: "error",
		line: block.line,
		text: `<!-- ${block.audience}-only --> is never closed`
	});
	const text = kept.map((line) => `${line}\n`).join("");
	return {
		text: endsWithBreak ? text : text.replace(options.keepLines ? /\n$/ : /\n+$/, ""),
		problems,
		failed: problems.some(({ kind }) => kind === "error")
	};
}
/** The first level-1 heading that an audience reads, '' when there is none or the markers do not pair. */
function firstHeading(source, audience) {
	const { text } = filterMarkdown(source, audience);
	return (text.split("\n").find((line) => /^# +/.test(line)) ?? "").replace(/^# +/, "").replace(/\r$/, "");
}
/**
* One line for each marker error: `dw: <where>:<line>: …`. Warnings are not said here.
*
* @param where - The file or the page the agent has to correct.
*/
function problemLines(where, problems) {
	return problems.filter(({ kind }) => kind === "error").map(({ line, text }) => `dw: ${where}:${line}: ${text}\n`).join("");
}
/** A code block ends where its container does: at a line with fewer quote markers, or one left of the list item's text. */
function hasLeft(fence, line) {
	if (fence.quotes > 0) return quoteDepth(line) < fence.quotes;
	return fence.indent > 0 && !/^[ \t]*$/.test(line) && columns$1(/^[ \t]*/.exec(line)[0]) < fence.indent;
}
function closes$1(fence, line) {
	let inner = line;
	for (let quote = 0; quote < fence.quotes; quote++) inner = inner.replace(/^ {0,3}>[ ]?/, "");
	const [, lead, mark] = /^([ \t]*)(`{3,}|~{3,})[ \t]*$/.exec(inner) ?? [];
	if (lead === void 0 || mark === void 0) return false;
	return columns$1(lead) <= fence.indent + 3 && mark[0] === fence.mark[0] && mark.length >= fence.mark.length;
}
/** The code block that a line opens. "```x```" is code inside a line of text: it would hide every marker after it. */
function opened(line) {
	const prefix = CONTAINERS.exec(line)?.[0] ?? "";
	const [, mark, info = ""] = /^ {0,3}(`{3,}|~{3,})([^]*)$/.exec(line.slice(prefix.length)) ?? [];
	if (mark === void 0 || mark.startsWith("`") && info.includes("`")) return void 0;
	const quotes = [...prefix].filter((one) => one === ">").length;
	return {
		mark,
		quotes,
		indent: columns$1(quotes > 0 ? prefix.replace(QUOTES, "") : prefix)
	};
}
function quoteDepth(line) {
	return [...QUOTES.exec(line)?.[0] ?? ""].filter((one) => one === ">").length;
}
/** The columns a text takes: a tab reaches the next multiple of 4, anything else one (CommonMark). */
function columns$1(text) {
	let width = 0;
	for (const one of text) width += one === "	" ? 4 - width % 4 : 1;
	return width;
}
/**
* A line without its code spans. A run of N backticks opens one, and the next run of exactly N closes it; a run without
* such a partner is backticks shown as they are.
*/
function withoutCodeSpans(line) {
	let out = "";
	let rest = line;
	while (true) {
		const run = /`+/.exec(rest);
		if (!run) return out + rest;
		out += rest.slice(0, run.index);
		const after = rest.slice(run.index + run[0].length);
		const partner = [...after.matchAll(/`+/g)].find(([one]) => one.length === run[0].length);
		if (partner) rest = after.slice(partner.index + partner[0].length);
		else {
			out += run[0];
			rest = after;
		}
	}
}
// src/codeLinks/links.ts
var GITHUB = "https://github.com/";
/** What ends a link in a text. `\s` holds every Unicode space but U+0085 */
var ENDS_LINK = /[\s\u0085<>"`]/;
/** `L<a>[C<n>][-L<b>[C<n>]]`. A number of more than 9 digits, or 0, names no line */
var LINES = /^L0*([1-9][0-9]{0,8})(?:C[0-9]+)?(?:-L0*([1-9][0-9]{0,8})(?:C[0-9]+)?)?$/;
/**
* The code links of a text, each once for a file and its lines, in the order of the text.
*
* A code link reads `https://github.com/<owner>/<repo>/blob/<ref>/<path>[?<query>][#L<a>[-L<b>]]`. The scan reads text and
* not Markdown: a link inside code counts too. It never parses a URL, which would resolve `..` or refuse `[`.
*
* The HUD (hud/CodePreviewRules.swift) and the page (explainer/page.html) read the same form, and
* fixtures/code-links/links.tsv holds it for the three. Called by `readCode` and `localPair`, and wherever `dw` asks
* whether a text has a code link.
*/
function codeLinks(markdown) {
	const found = /* @__PURE__ */ new Map();
	let at = 0;
	while (true) {
		const start = markdown.indexOf(GITHUB, at);
		if (start === -1) return [...found.values()];
		at = endOfLink(markdown, start);
		const link = codeLink(markdown.slice(start, at));
		if (!link) continue;
		const place = `${link.key}\t${link.lines?.first}-${link.lines?.last}`;
		if (!found.has(place)) found.set(place, link);
	}
}
/**
* Where a link in a text ends: at a space, `<`, `>`, `"` or a backtick, or at the first `)` or `]` that closes no `(` or
* `[` of the link itself. So `[url](url)` and a link alone in `[ ]` keep their lines. In `(…)` a `]` ends nothing.
*/
function endOfLink(text, start) {
	const inParentheses = text[start - 1] === "(";
	let round = 0;
	let square = 0;
	for (let at = start + 19; at < text.length; at++) {
		const one = text[at];
		if (one === "(") round++;
		else if (one === "[") square++;
		else if (one === ")") {
			if (round === 0) return at;
			round--;
		} else if (one === "]") {
			if (square === 0 && !inParentheses) return at;
			if (square > 0) square--;
		} else if (ENDS_LINK.test(one)) return at;
	}
	return text.length;
}
/** The parts of a link; undefined when it is no code link. */
function codeLink(written) {
	const url = written.replace(/[.,;:!?'*]+$/, "").replaceAll("&amp;", "&");
	const [, owner = "", repo = "", ref = "", rawPath = "", fragment = ""] = /^https:\/\/github\.com\/([^/?#]+)\/([^/?#]+)\/blob\/([^/?#]+)\/([^?#]+)(?:\?[^#]*)?(?:#(.*))?$/.exec(url) ?? [];
	if (!/^[A-Za-z0-9][A-Za-z0-9-]*$/.test(owner)) return void 0;
	if (!/^[A-Za-z0-9_.-]+$/.test(repo) || repo === "." || repo === "..") return void 0;
	if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(ref)) return void 0;
	const path = decodedPath(rawPath);
	if (path === void 0) return void 0;
	const [, from, to = from] = LINES.exec(fragment) ?? [];
	const ends = from === void 0 ? void 0 : [Number(from), Number(to)].toSorted((a, b) => a - b);
	const [ownerName, repoName] = [owner.toLowerCase(), repo.toLowerCase()];
	return {
		key: `${ownerName}/${repoName}@${ref}:${path}`,
		owner: ownerName,
		repo: repoName,
		ref,
		path,
		lines: ends && {
			first: ends[0],
			last: ends[1]
		}
	};
}
/** The path with its `%XX` read as UTF-8; undefined for one that is no path: its segments are judged once decoded. */
function decodedPath(written) {
	let path;
	try {
		path = decodeURIComponent(written);
	} catch {
		return;
	}
	if (hasControlCharacter(path)) return void 0;
	return path.split("/").some((segment) => [
		"",
		".",
		".."
	].includes(segment)) ? void 0 : path;
}
/** Whether a text holds a character below the space, or DEL: such a text is no path, and no field of a table. */
function hasControlCharacter(text) {
	return [...text].some((one) => one < " " || one === "");
}
/** Whether a ref is a full commit. A tag or a branch can move, so what was read for one is read again. */
function isCommit(ref) {
	return /^[0-9A-Fa-f]{40}$/.test(ref);
}
/** Every byte but the letters, digits, `-._~` and the `/` between segments as `%XX`: a path in a URL. */
function percentEncoded(text) {
	return encodeURIComponent(text).replace(/[!'()*]/g, (one) => `%${one.charCodeAt(0).toString(16).toUpperCase()}`).replaceAll("%2F", "/");
}
/** The lines of a link as GitHub writes them: `#L3-L5`, `#L3`, or '' for none. */
function linesLabel(lines) {
	if (!lines) return "";
	return lines.first === lines.last ? `#L${lines.first}` : `#L${lines.first}-L${lines.last}`;
}
// src/session/settings.ts
/**
* Whether a switch of the HUD's settings card is on, as the HUD keeps it in settings.json.
*
* Called by the commands that do something else when the user switched a surface off (or did not switch it on).
*
* @param id - The id of the setting in `SettingsStore.registry` (hud/Settings.swift).
* @param usual - The default of the registry: what counts when the file or the value is absent or cannot be read.
* @returns The value the user chose, else `usual`.
* @example
* settingOn(dw, 'text.stream', false) // => false until the user has texts written out
*/
function settingOn(dw, id, usual) {
	const found = readPlain(path.join(dw.paths.home, "settings.json"));
	if (found.kind !== "read") return usual;
	try {
		const settings = JSON.parse(found.bytes.toString("utf8"));
		if (typeof settings !== "object" || settings === null) return usual;
		const chosen = Reflect.get(settings, id);
		if (typeof chosen === "boolean") return chosen;
		return typeof chosen === "number" ? chosen >= .5 : usual;
	} catch {
		return usual;
	}
}
// src/codeLinks/limits.ts
/** The longest limit that is taken, in seconds */
var LONGEST = 300;
/**
* A limit out of the environment, in ms: digits, or digits after a point as well, above 0 and at most 300 s. FALLBACK
* stands for anything else: a limit of 0 would end every call before it began.
*/
function limit(dw, name, fallback) {
	const given = dw.env[name] ?? "";
	const seconds = /^[0-9]{1,6}(?:\.[0-9]{1,6})?$/.test(given) ? Number(given) : 0;
	return (seconds > 0 && seconds <= LONGEST ? seconds : fallback) * 1e3;
}
/** How long one gh call may take. */
function githubLimit(dw) {
	return limit(dw, "DW_CODE_WAIT", 10);
}
/** How long one git call may take. */
function gitLimit(dw) {
	return limit(dw, "DW_CODE_GIT_WAIT", 5);
}
/**
* How long the search for the names that a text leaves plain may take. The agent waits for it at every Note and page, and
* issue 80 allows `dw` and the HUD 1 s in a bench sample. The usual search takes 0.3 s.
*/
function namesLimit(dw) {
	return limit(dw, "DW_CODE_NAMES_WAIT", 1);
}
/**
* When the reading of code that starts now has to end, in ms since 1970 (`DW_CODE_BUDGET`, 20 s).
*
* A command that reads several pages takes it once, for all of them: dw explain --rebuild and dw resume.
*/
function codeDeadline(dw) {
	return dw.now() + limit(dw, "DW_CODE_BUDGET", 20);
}
/** Whether Code previews are on: `explain.codePreview` in settings.json, on when it is absent or cannot be read. */
var codePreviewsOn = (dw) => settingOn(dw, "explain.codePreview", true);
// src/codeLinks/reading.ts
/** Ends the search for plain names, from however deep. The message says why, as the report has it. */
var SearchEnded = class extends Error {
	name = "SearchEnded";
};
/** Why a search ended at its limit */
var TIME_OVER = "the time for it was over";
/** Ends the search for plain names once its time is over. Called at each of its steps. */
function checkTime({ dw, until }) {
	if (until !== void 0 && dw.now() >= until) throw new SearchEnded(TIME_OVER);
}
/** How the code lock is waited for: quietly, and in the search for plain names no longer than that search may take. */
function lockOptions({ dw, until }) {
	if (until === void 0) return { quiet: true };
	return {
		quiet: true,
		fixed: true,
		wait: Math.max(0, until - dw.now()) / 1e3
	};
}
/** Runs a program for LIMIT ms at most. In the search for plain names it ends with that search. */
async function runFor(reading, program, args, options) {
	const { dw, until = Infinity } = reading;
	checkTime(reading);
	const left = until - dw.now();
	const result = await dw.run(program, args, {
		...options,
		limitMs: Math.min(options.limitMs, left)
	});
	if (result.ended && left <= options.limitMs) throw new SearchEnded(TIME_OVER);
	return result;
}
/**
* Asks git in a folder, for `DW_CODE_GIT_WAIT` seconds at most. What it complains about is dropped.
*
* It never fetches: a clone made with a filter would bring a file it lacks from its remote, with no limit. A git before
* 2.44 does not know `GIT_NO_LAZY_FETCH`; `GIT_ALLOW_PROTOCOL` stops that one.
*/
function git(reading, folder, args, encoding = "utf8") {
	const { dw } = reading;
	return runFor(reading, dw.tools.GIT_BIN, [
		"-C",
		folder,
		...args
	], {
		env: {
			GIT_NO_LAZY_FETCH: "1",
			GIT_ALLOW_PROTOCOL: "none"
		},
		stderr: "ignore",
		limitMs: gitLimit(dw),
		encoding
	});
}
/** What git answers, without the line breaks at its end; '' when it fails or has nothing to say. */
async function gitWord(reading, folder, args) {
	const { status, stdout } = await git(reading, folder, args);
	return status === 0 ? stdout.replace(/\n+$/, "") : "";
}
// src/codeLinks/cache.ts
/**
* explain/code/: the code that the links of the pages and Notes point at. A page can fetch nothing (its policy allows no
* network), so `dw` reads the files and the HUD's Code preview shows them. The folder is its owner's alone.
*
* - `index.json`: `<owner>/<repo>@<ref>:<path>` to its status; an `ok` entry also names its file, lines, bytes and source
* - `files/NNNN.txt`: what was read, byte for byte
* - `clones.tsv`: the folder each `<owner>/<repo>` was found in, tried first the next time
* - `worktrees.tsv`: the checkouts of a clone for a commit, best first: `<owner>/<repo>@<commit>`, the folder, and what it
*   has checked out. The HUD looks there before the clone; a row counts while its folder still has that checked out
* - `local.tsv`: the last file `--local` gave for a link's file
* - `local/<origin>.tsv`: the `--local` pairs of one Note or page, which the HUD reads first for its links (issue 176)
*/
function codeFolder(dw) {
	return path.join(dw.paths.explain, "code");
}
var lockFile = (dw) => path.join(dw.paths.explain, ".dw-code-lock");
var generationFile = (dw) => path.join(dw.paths.explain, ".dw-code-gen");
/** Files and folders of the cache are their owner's alone, whatever the umask of the caller */
var PRIVATE_FILE = 384;
var PRIVATE_FOLDER = 448;
/** The number of the cache: `clearCode` gives it another one, so that a read under way cannot undo the clear. */
function codeGeneration(dw) {
	const found = readPlain(generationFile(dw));
	const word = found.kind === "read" ? found.bytes.toString("utf8").replace(/\n+$/, "") : "";
	return word === "" ? "0" : word;
}
/**
* Runs WORK under the code lock: nothing when another `dw` holds it (`locked`) or the cache was cleared since the reading
* began (`cleared`).
*/
async function changeCache(reading, work) {
	const { dw, generation } = reading;
	const options = lockOptions(reading);
	return await underLock(dw, lockFile(dw), options, () => {
		if (generation !== void 0 && codeGeneration(dw) !== generation) return "cleared";
		work(codeFolder(dw));
		return "changed";
	}) ?? "locked";
}
/** Writes a table of the cache through CHANGE. Nothing is written through a link, and a failure leaves it as it was. */
function changeTable(file, folders, change) {
	if (folders.some(isLink) || !plainOrAbsent(file)) return;
	works(() => {
		mkdirSync(path.dirname(file), {
			recursive: true,
			mode: PRIVATE_FOLDER
		});
		replaceFile(file, change(rowsOf(file)).map((row) => `${row}\n`).join(""), PRIVATE_FILE);
	});
}
/** The rows of a table, none for one that is not there or is no plain file. */
function rowsOf(file) {
	const found = readPlain(file);
	return found.kind === "read" ? found.bytes.toString("utf8").split("\n").filter((row) => row !== "") : [];
}
var keyOf = (row) => row.split("	", 1)[0];
/** Remembers the folder of a clone, or the file of a `--local` pair: one row for each key. */
async function rememberPlace(reading, table, key, place) {
	if (hasControlCharacter(place)) return;
	await changeCache(reading, (folder) => changeTable(path.join(folder, table), [folder], (rows) => [...rows.filter((row) => keyOf(row) !== key), `${key}\t${place}`]));
}
/** The folder that clones.tsv remembers for `<owner>/<repo>`. */
function rememberedClone(dw, repository) {
	return rowsOf(path.join(codeFolder(dw), "clones.tsv")).find((one) => keyOf(one) === repository)?.split("	")[1] || void 0;
}
/** The keys that a table of the cache has a row for. */
function rememberedKeys(dw, table) {
	return new Set(rowsOf(path.join(codeFolder(dw), table)).map(keyOf));
}
/**
* Puts the rows of a repository's checkouts into worktrees.tsv. The rows of other repositories stay.
*
* A row of another commit of this one stays while its folder still has the same thing checked out: the branch that had the
* commit has it still, or a newer version of that work. Called after a listing (`rememberCheckouts` in checkouts.ts).
*
* @param rows - `<owner>/<repo>@<commit>`, the folder and what it has checked out, between tabs.
*/
async function rememberRows(reading, repository, rows, checkouts) {
	const table = "worktrees.tsv";
	if (rows.length === 0 && !isThere(path.join(codeFolder(reading.dw), table))) return;
	const fresh = new Set(rows.map(keyOf));
	const now = new Set(checkouts.map(({ folder, head }) => `${folder}\t${head}`));
	const stays = (row) => {
		const key = keyOf(row);
		if (!key.startsWith(`${repository}@`)) return true;
		return !fresh.has(key) && now.has(row.slice(key.length + 1));
	};
	await changeCache(reading, (folder) => changeTable(path.join(folder, table), [folder], (old) => [...old.filter(stays), ...rows]));
}
/**
* Keeps the `--local` pairs that a Note (`note-<id>`) or a page (`page-<n>`) gave, in place of the ones it gave before.
*
* With no pair its table goes: a page that gave none has none of the page that had its number before. The HUD looks a
* link's file up there first, then in local.tsv (issue 176).
*
* @param generation - Undefined for a change that no clear can come before: the table goes either way.
*/
async function rememberPairs(dw, origin, pairs, generation) {
	if (!/^(?:note-[0-9A-Za-z-]{1,64}|page-[0-9]{1,9})$/.test(origin)) return;
	await changeCache({
		dw,
		...generation === void 0 ? {} : { generation }
	}, (folder) => {
		const tables = path.join(folder, "local");
		const file = path.join(tables, `${origin}.tsv`);
		if (pairs.size > 0) changeTable(file, [folder, tables], () => [...pairs].map(([key, given]) => `${key}\t${given}`));
		else if (![folder, tables].some(isLink) && plainOrAbsent(file)) works(() => remove(file));
	});
}
function readIndex(dw) {
	const found = readPlain(path.join(codeFolder(dw), "index.json"));
	if (found.kind !== "read") return void 0;
	let index;
	works(() => index = JSON.parse(found.bytes.toString("utf8")));
	if (!isObject(index) || !isObject(index["files"])) return void 0;
	return {
		...index,
		files: index["files"]
	};
}
function isObject(value) {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}
/** The entries of the index, read once for a run. */
function keptFiles(dw) {
	const kept = /* @__PURE__ */ new Map();
	for (const [key, entry] of Object.entries(readIndex(dw)?.files ?? {})) {
		const file = keptFile(entry);
		if (file) kept.set(key, file);
	}
	return kept;
}
/** An entry of the index with its fields checked; undefined for something that is no entry. */
function keptFile(entry) {
	if (!isObject(entry) || typeof entry["status"] !== "string") return void 0;
	const { status, file, lines, reason } = entry;
	return {
		status,
		file: typeof file === "string" ? file : "",
		lines: typeof lines === "number" ? lines : 0,
		reason: typeof reason === "string" ? reason : ""
	};
}
/** Whether the file an entry names is there, as a plain file of explain/code/files/ and no link. */
function isKept(dw, name) {
	if (!/^[0-9]{4}\.txt$/.test(name)) return false;
	const file = path.join(codeFolder(dw), "files", name);
	return !isLink(file) && isFile(file);
}
var NOT_SAVED = {
	status: "unread",
	file: "",
	lines: 0,
	reason: "could not be saved"
};
/**
* Keeps what was read for a file and gives what the reading then knows of it.
*
* A read that failed never replaces an `ok` entry: another command may have put it there meanwhile. A file that is read
* again takes a new name, and the one before goes. After a clear nothing is kept. Called by `readCode` for every file it
* read.
*/
async function keepFile(reading, key, read) {
	if (reading.lockMissed) return NOT_SAVED;
	let kept = NOT_SAVED;
	const outcome = await changeCache(reading, (folder) => {
		kept = putFile(reading.dw, folder, key, read) ?? NOT_SAVED;
	});
	if (outcome === "locked") reading.lockMissed = true;
	if (outcome === "cleared") return keptFile({
		...read,
		file: ""
	}) ?? NOT_SAVED;
	return kept;
}
/** Writes a file and its entry; undefined when they could not be written. Called under the code lock. */
function putFile(dw, folder, key, read) {
	const files = path.join(folder, "files");
	const place = path.join(folder, "index.json");
	if (isLink(folder) || isLink(files) || !plainOrAbsent(place)) return void 0;
	if (!works(() => mkdirSync(files, {
		recursive: true,
		mode: PRIVATE_FOLDER
	}))) return void 0;
	const index = readIndex(dw) ?? {
		v: 1,
		files: {}
	};
	const before = keptFile(index.files[key]);
	const earlier = before?.status === "ok" && isKept(dw, before.file) ? before : void 0;
	if (read.status === "unread" && earlier) return earlier;
	const { entry, name } = entryFor(files, read);
	if (!((read.status !== "ok" || name === void 0 || works(() => replaceFile(path.join(files, name), read.bytes, PRIVATE_FILE))) && works(() => {
		const next = {
			...index,
			v: 1,
			files: {
				...index.files,
				[key]: entry
			}
		};
		replaceFile(place, `${JSON.stringify(next, null, 2)}\n`, PRIVATE_FILE);
	}))) {
		if (name !== void 0) works(() => remove(path.join(files, name)));
		return;
	}
	if (earlier) {
		if (!Object.entries(index.files).filter(([other]) => other !== key).some(([, other]) => isObject(other) && other["file"] === earlier.file)) works(() => remove(path.join(files, earlier.file)));
	}
	return keptFile(entry);
}
/** The entry of a file that was read, and the name its bytes take: one past the highest there is. */
function entryFor(files, read) {
	if (read.status !== "ok") return { entry: {
		status: read.status,
		reason: read.reason
	} };
	const taken = readdirSync(files).filter((one) => /^[0-9]{4}\.txt$/.test(one) && isFile(path.join(files, one)));
	const number = Math.max(0, ...taken.map((one) => Number(one.slice(0, 4)))) + 1;
	if (number > 9999) return { entry: {
		status: "unread",
		reason: "the cache is full: dw explain --clear-code empties it"
	} };
	const name = `${String(number).padStart(4, "0")}.txt`;
	return {
		name,
		entry: {
			status: "ok",
			file: name,
			lines: read.lines,
			bytes: read.bytes.length,
			source: read.source
		}
	};
}
/**
* Removes explain/code/ and gives the cache another generation: what a read under way finds is then dropped. Says so when
* the folder stays.
*
* Called by dw explain --clear and --clear-code, and as a walkthrough starts and ends.
*/
async function clearCode(dw) {
	works(() => mkdirSync(dw.paths.explain, { recursive: true }));
	await changeCache({ dw }, (folder) => {
		const file = generationFile(dw);
		const generation = `${Math.floor(dw.now() / 1e3)}-${process.pid}-${randomInt(32768)}`;
		if (plainOrAbsent(file)) works(() => replaceFile(file, `${generation}\n`, PRIVATE_FILE));
		works(() => rmSync(folder, {
			recursive: true,
			force: true
		}));
	});
	const folder = codeFolder(dw);
	if (isThere(folder)) dw.err(`dw: note: ${folder} (the code read for the pages' links) could not be removed: remove it by hand\n`);
}
// src/codeLinks/clones.ts
/** The parts of a remote URL, in both forms git takes; undefined for one that cannot be GitHub's (a folder, `file:`). */
function remoteOf(url) {
	const [, scheme, address] = /^([^:]*):\/\/(.*)$/.exec(url) ?? [];
	if (scheme !== void 0 && address !== void 0) {
		const kind = scheme.toLowerCase();
		const slash = address.indexOf("/");
		if (![
			"https",
			"http",
			"git",
			"ssh"
		].includes(kind) || slash === -1) return void 0;
		return {
			host: address.slice(0, slash).replace(/^.*@/, "").replace(/:.*$/, ""),
			path: address.slice(slash + 1),
			isSsh: kind === "ssh"
		};
	}
	const colon = url.indexOf(":");
	if (colon === -1) return void 0;
	return {
		host: url.slice(0, colon).replace(/^.*@/, ""),
		path: url.slice(colon + 1).replace(/^\//, ""),
		isSsh: true
	};
}
/**
* Whether the remote URL of a clone is GitHub's and names exactly `<owner>/<repo>`: no other host, no longer path.
*
* Called for every folder that may be the clone, and for the repository a text without a link is held to.
*/
async function isRemoteOf(reading, url, owner, repo) {
	const remote = remoteOf(url);
	if (!remote) return false;
	if (remote.path.toLowerCase().replace(/\/+$/, "").replace(/\.git$/, "").replace(/\/+$/, "") !== `${owner}/${repo}`.toLowerCase()) return false;
	if (remote.host.toLowerCase() === "github.com") return true;
	return remote.isSsh && await isGithubOverSsh(reading, remote.host);
}
/**
* Whether an SSH host is GitHub, or a name for it in ~/.ssh/config. The name goes to ssh as it is written: its `Host`
* patterns tell capitals apart.
*/
async function isGithubOverSsh(reading, host) {
	const { dw } = reading;
	if (host === "" || host.startsWith("-") || /\s/.test(host)) return false;
	if (isGithub(host)) return true;
	const config = dw.env["DW_SSH_CONFIG"];
	const args = [
		...config ? ["-F", config] : [],
		"-G",
		host
	];
	const { stdout } = await runFor(reading, dw.tools.SSH_BIN, args, {
		stderr: "ignore",
		limitMs: gitLimit(dw)
	});
	return isGithub(/^hostname\s+(\S+)/im.exec(stdout)?.[1] ?? "");
}
var isGithub = (host) => ["github.com", "ssh.github.com"].includes(host.toLowerCase());
/** What the origin of the repository in a folder is, '' for none. */
function originOf(reading, folder) {
	return gitWord(reading, folder, [
		"config",
		"--get",
		"remote.origin.url"
	]);
}
/**
* The folders a clone may be in around a folder: the main working tree of the repository it is in, then each folder
* beside that one that holds a .git, by name.
*
* A linked worktree leads to its main working tree, whose .git folder they share. Called once for a reading and folder.
*/
async function candidates(reading, folder) {
	const shared = await gitWord(reading, folder, [
		"rev-parse",
		"--path-format=absolute",
		"--git-common-dir"
	]);
	if (!path.isAbsolute(shared)) return [];
	const main = path.dirname(shared);
	const beside = path.dirname(main);
	if (main === "/") return [];
	if (beside === "/") return [main];
	let names = [];
	works(() => names = readdirSync(beside));
	return [main, ...names.filter((name) => !name.startsWith(".") && !name.includes("\n")).map((name) => path.join(beside, name)).filter((one) => one !== main && isFolder(one) && isThere(path.join(one, ".git"))).toSorted()];
}
/**
* The clone of `<owner>/<repo>` on this Mac, looked for once in a reading; undefined when there is none.
*
* It is the first whose origin names the repository, of: the clone that holds the file a Note marks (the reader has that
* file open, and `dw` may run far from it), the one remembered, then the folders around that file and around the current
* folder. The one found is remembered.
*/
async function cloneOf(reading, owner, repo) {
	const repository = `${owner}/${repo}`;
	if (!reading.clones.has(repository)) reading.clones.set(repository, await findClone(reading, owner, repo));
	return reading.clones.get(repository);
}
async function findClone(reading, owner, repo) {
	const { dw, marked } = reading;
	const repository = `${owner}/${repo}`;
	const remembered = rememberedClone(dw, repository);
	reading.around ??= await candidates(reading, ".");
	const first = [marked[0], remembered].filter((one) => one !== void 0);
	for (const folder of /* @__PURE__ */ new Set([
		...first,
		...marked,
		...reading.around
	])) {
		if (!await isRemoteOf(reading, await originOf(reading, folder), owner, repo)) continue;
		if (folder !== remembered) await rememberPlace(reading, "clones.tsv", repository, folder);
		return folder;
	}
}
/**
* The commit a ref names in a clone, '' for one it does not have.
*
* A tag or a branch is origin's: a local branch with commits that were not pushed never stands for GitHub's.
*/
async function commitIn(reading, clone, ref) {
	const names = isCommit(ref) ? [ref] : [`refs/remotes/origin/${ref}`, `refs/tags/${ref}`];
	for (const name of names) {
		const commit = await gitWord(reading, clone, [
			"rev-parse",
			"--verify",
			"--quiet",
			`${name}^{commit}`
		]);
		if (commit !== "") return commit;
	}
	return "";
}
/** Whether a clone was made with a filter: it holds a commit without all its files. git records the remote with the rest. */
async function isFiltered(reading, clone) {
	const { stdout } = await git(reading, clone, [
		"config",
		"--get-regexp",
		String.raw`^(extensions\.partialclone|remote\..*\.promisor)$`
	]);
	return stdout !== "";
}
// src/codeLinks/checkouts.ts
/**
* Writes the rows of worktrees.tsv for a link at a full commit: which checkouts of its clone have the commit, so that the
* HUD opens the file of the worktree a pull request is checked out in, and not the clone's, which may be on another
* branch (issue 216).
*
* The rows, best first, as the HUD takes the first that counts and has the file:
*
* - for each commit that is checked out somewhere: the checkout `dw` runs in, then the others as git lists them, the
*   clone's main working tree first;
* - for the link's commit when no checkout is at it: the clone alone when its branch holds the commit (a link to the code
*   before a change is no reason to open a task's worktree), else the worktrees whose branch holds it: the one `dw` runs
*   in, then the one with the fewest commits past it.
*
* git lists the checkouts once for a clone, and is asked for the branches once for a commit, never under the code lock. A
* clone that git cannot list changes nothing. A tag or a branch moves: a link to one asks for nothing. Called by
* `readCode` after it read a file from a clone, and by `rememberKeptCheckouts`.
*/
async function rememberCheckouts(reading, clone, link) {
	if (!isCommit(link.ref)) return;
	const commit = link.ref.toLowerCase();
	const repository = `${link.owner}/${link.repo}`;
	if (reading.asked.has(`${repository}@${commit}`)) return;
	reading.asked.add(`${repository}@${commit}`);
	if (!reading.checkouts.has(repository)) reading.checkouts.set(repository, await listCheckouts(reading, clone));
	const checkouts = reading.checkouts.get(repository);
	if (!checkouts) return;
	const row = (at, { folder, head }) => `${repository}@${at}\t${folder}\t${head}`;
	const rows = [];
	for (const at of new Set(checkouts.map((one) => one.commit))) {
		const here = checkouts.filter((one) => one.commit === at);
		rows.push(...here.toSorted((one, other) => hereFirst(one, other)).map((one) => row(at, one)));
	}
	if (!checkouts.some((one) => one.commit === commit)) rows.push(...(await holdersOf(reading, clone, commit, checkouts)).map((one) => row(commit, one)));
	await rememberRows(reading, repository, rows, checkouts);
}
/**
* Looks for the checkouts of the links whose code was kept already, for which git was asked nothing. Two kinds want it:
*
* - a link of the repository that the marked lines are in: its code may have come from GitHub or from another clone, and
*   the file the HUD opens is the one in the clone the reader has open;
* - a link whose commit has no row though a clone is remembered: a listing drops a row while its folder has another branch
*   checked out, a worktree can be made later, and another link of this reading can have been the first to find the clone.
*
* Called by `readCode` once its files are read. Nothing is asked past the deadline.
*/
async function rememberKeptCheckouts(reading, links) {
	const { deadline, dw, markedUrl } = reading;
	const clones = rememberedKeys(dw, "clones.tsv");
	const rows = rememberedKeys(dw, "worktrees.tsv");
	const commits = new Map(links.map((link) => [`${link.owner}/${link.repo}@${link.ref}`, link]));
	for (const link of commits.values()) {
		if (!isCommit(link.ref)) continue;
		const repository = `${link.owner}/${link.repo}`;
		const isLost = clones.has(repository) && !rows.has(`${repository}@${link.ref.toLowerCase()}`);
		const isMarked = () => isRemoteOf(reading, markedUrl, link.owner, link.repo);
		if (!isLost && !(markedUrl !== "" && await isMarked())) continue;
		if (dw.now() >= deadline) return;
		const clone = await cloneOf(reading, link.owner, link.repo);
		if (clone !== void 0) await rememberCheckouts(reading, clone, link);
	}
}
/**
* The checkouts of a clone, as git lists them; undefined when git cannot.
*
* A folder that cannot be opened is no checkout, whatever git still records of it: a worktree whose folder is gone (git
* never calls a locked one prunable), a bare repository, one on a branch with no commit yet, and one whose name holds a
* tab or a line break, as it cannot be a row (issue 217).
*/
async function listCheckouts(reading, clone) {
	const { status, stdout } = await git(reading, clone, [
		"worktree",
		"list",
		"--porcelain",
		"-z"
	]);
	if (status !== 0 || stdout === "") return void 0;
	const here = `${process.cwd()}/`;
	const listed = stdout.split("\0\0").flatMap((record) => {
		const checkout = checkoutOf(record.split("\0"));
		return checkout ? [{
			...checkout,
			real: realFolder(checkout.folder)
		}] : [];
	});
	const [own] = listed.filter(({ real }) => here.startsWith(`${real}/`)).toSorted((one, other) => other.real.length - one.real.length);
	return listed.map(({ folder, head, commit, real }) => ({
		folder,
		head,
		commit,
		isHere: real === own?.real,
		isClone: real === realFolder(clone)
	}));
}
/** One record of the listing: `worktree <folder>`, `HEAD <commit>`, then branch, detached, bare, locked or prunable. */
function checkoutOf(lines) {
	const field = (name) => lines.find((line) => line.startsWith(`${name} `))?.slice(name.length + 1);
	const folder = field("worktree");
	const commit = field("HEAD");
	if (lines.some((line) => /^prunable(?: |$)/.test(line))) return void 0;
	if (folder === void 0 || hasControlCharacter(folder) || !isFolder(folder)) return void 0;
	if (commit === void 0 || !/^[0-9a-f]{40}$/.test(commit) || /^0+$/.test(commit)) return void 0;
	return {
		folder,
		commit,
		head: field("branch") ?? commit
	};
}
function realFolder(folder) {
	let real = folder;
	works(() => real = realpathSync(folder));
	return real;
}
var hereFirst = (one, other) => Number(other.isHere) - Number(one.isHere);
/** The checkouts whose branch holds a commit that none of them is at, best first (`rememberCheckouts`). */
async function holdersOf(reading, clone, commit, checkouts) {
	const form = `%(ahead-behind:${commit}) %(refname)`;
	const { status, stdout } = await git(reading, clone, [
		"for-each-ref",
		`--contains=${commit}`,
		`--format=${form}`,
		"refs/heads"
	]);
	const past = /* @__PURE__ */ new Map();
	for (const line of status === 0 ? stdout.split("\n") : []) {
		const [, ahead, branch] = /^(\d+) \d+ (.+)$/.exec(line) ?? [];
		if (branch !== void 0) past.set(branch, Number(ahead));
	}
	const holders = checkouts.filter(({ head }) => past.has(head));
	const clones = holders.filter(({ isClone }) => isClone);
	if (clones.length > 0) return clones;
	return holders.toSorted((one, other) => hereFirst(one, other) || past.get(one.head) - past.get(other.head));
}
/** A NUL among the first bytes makes a file binary, as git judges it */
var BINARY_BYTES = 8e3;
var NOT_IN_COMMIT = {
	status: "missing",
	reason: "the path is not in that commit"
};
var NOT_A_FILE = {
	status: "not-a-file",
	reason: "the path is not a file (a folder, a submodule or a link)"
};
var TOO_LARGE = {
	status: "too-large",
	reason: "the file is larger than 1 MiB (1,048,576 bytes)"
};
/** A file that nothing could read, and why. It is read again the next time. */
function unread(reason) {
	return {
		status: "unread",
		reason
	};
}
/** Whether the bytes of a file are text that the Code preview can show, and how many lines it has. */
function judged(bytes, source) {
	if (bytes.length === 0) return {
		status: "empty",
		reason: "the file is empty"
	};
	if (bytes.subarray(0, BINARY_BYTES).includes(0)) return {
		status: "binary",
		reason: "the file is binary (a NUL byte in its first 8,000 bytes)"
	};
	if (!isUtf8(bytes)) return {
		status: "not-utf8",
		reason: "the file is not valid UTF-8 text"
	};
	let lines = bytes.at(-1) === 10 ? 0 : 1;
	for (const byte of bytes) if (byte === 10) lines++;
	return {
		status: "ok",
		bytes,
		lines,
		source
	};
}
// src/codeLinks/github.ts
var NO_ANSWER = unread("GitHub did not answer");
var FAILED = unread("gh could not read it: check gh auth status and the network");
/**
* Asks GitHub through gh, for `DW_CODE_WAIT` seconds at most, with its prompts off.
*
* Once a call hit the limit, this call of `dw` asks no more, also for its other pages. What gh says on its error output is
* read here and never shown or kept: it can hold a token.
*/
async function ask$1(reading, endpoint) {
	const { dw } = reading;
	const result = await runFor(reading, dw.tools.GH_BIN, ["api", endpoint], {
		env: {
			GH_PROMPT_DISABLED: "1",
			GH_NO_UPDATE_NOTIFIER: "1",
			GH_HOST: "github.com"
		},
		stderr: "pipe",
		limitMs: githubLimit(dw)
	});
	if (result.ended) dw.call.githubStopped = true;
	return result;
}
var repositoryPath = ({ owner, repo }) => `repos/${percentEncoded(owner)}/${percentEncoded(repo)}`;
/** Reads the file of a link from GitHub. Called where no clone on this Mac gives it. */
async function readFromGithub(reading, link) {
	const { dw } = reading;
	if (dw.call.githubStopped) return NO_ANSWER;
	const answer = await ask$1(reading, `${repositoryPath(link)}/contents/${percentEncoded(link.path)}?ref=${percentEncoded(link.ref)}`);
	if (answer.ended) return NO_ANSWER;
	if (answer.status === 127) return unread(`missing ${dw.tools.GH_BIN} (GH_BIN in scripts/tools)`);
	if (answer.status === 126) return unread(`cannot run ${dw.tools.GH_BIN} (GH_BIN in scripts/tools)`);
	return answer.status === 0 ? fileIn(answer.stdout) : refused(reading, link, answer);
}
/** Why gh gave no file. */
async function refused(reading, link, { stdout, stderr }) {
	const said = `${stdout}\n${stderr}`;
	if (said.includes("too_large") || stderr.includes("HTTP 403") && /too large/i.test(said)) return TOO_LARGE;
	if (!stderr.includes("HTTP 404")) return FAILED;
	if (!said.includes("No commit found for the ref")) {
		const hasCommit = await isOnGithub(reading, link);
		if (reading.dw.call.githubStopped) return NO_ANSWER;
		if (hasCommit) return NOT_IN_COMMIT;
	}
	return unread("GitHub answered 404: the path or the commit is not there, or the account gh uses cannot read the repository");
}
/** Whether GitHub has the commit of a link: a 404 for its file then means that the path is not in it, as in a clone. */
async function isOnGithub(reading, link) {
	const key = `${link.owner}/${link.repo}@${link.ref}`;
	const known = reading.commits.get(key);
	if (known !== void 0) return known;
	const { status } = await ask$1(reading, `${repositoryPath(link)}/commits/${percentEncoded(link.ref)}`);
	reading.commits.set(key, status === 0);
	return status === 0;
}
/** The file in an answer of GitHub's contents API: an object of type file. A folder is an array, a link another type. */
function fileIn(answer) {
	let given;
	try {
		given = JSON.parse(answer);
	} catch {
		return FAILED;
	}
	if (typeof given !== "object" || given === null || !("type" in given) || given.type !== "file") return NOT_A_FILE;
	const { size, encoding, content } = given;
	const isSized = typeof size === "number" && Number.isInteger(size);
	if (isSized && size > 1048576) return TOO_LARGE;
	if (isSized && size > 0 && encoding !== "base64") return FAILED;
	if (typeof content !== "string") return FAILED;
	const text = content.replace(/\s+/g, "");
	const bytes = Buffer.from(text, "base64");
	if (bytes.toString("base64") !== text || isSized && size >= 0 && bytes.length !== size) return FAILED;
	return judged(bytes, "gh");
}
// src/codeLinks/file.ts
/**
* Reads the file of a link: from a clone on this Mac that has its commit, else from GitHub.
*
* Called by `readCode` for each file it does not have. Gives the clone too when it has the commit, whether or not it has
* the path: its checkouts are looked for (`rememberCheckouts`).
*/
async function readFile$1(reading, link) {
	const clone = await cloneOf(reading, link.owner, link.repo);
	const commit = clone === void 0 ? "" : await commitIn(reading, clone, link.ref);
	if (clone === void 0 || commit === "") return {
		read: await readFromGithub(reading, link),
		clone: void 0
	};
	return {
		read: await readFromClone(reading, clone, commit, link.path) ?? await readFromGithub(reading, link),
		clone
	};
}
/** Reads a file at a commit by its object; undefined when the clone cannot give it, and GitHub is asked. */
async function readFromClone(reading, clone, commit, path) {
	const listed = await git(reading, clone, [
		"ls-tree",
		commit,
		"--",
		`:(literal)${path}`
	]);
	if (listed.status !== 0) return void 0;
	if (listed.stdout === "") return await isFiltered(reading, clone) ? void 0 : NOT_IN_COMMIT;
	const [mode = "", , object = ""] = listed.stdout.split(/[ \t\n]/);
	if (!["100644", "100755"].includes(mode)) return NOT_A_FILE;
	const size = await gitWord(reading, clone, [
		"cat-file",
		"-s",
		object
	]);
	if (!/^[0-9]+$/.test(size)) return void 0;
	if (Number(size) > 1048576) return TOO_LARGE;
	const blob = await git(reading, clone, [
		"cat-file",
		"blob",
		object
	], "latin1");
	return blob.status === 0 ? judged(Buffer.from(blob.stdout, "latin1"), "clone") : void 0;
}
// src/codeLinks/names.ts
var ID$1 = "[A-Za-z_][A-Za-z0-9_]*";
/** Between a type or a variable and its member */
var BETWEEN = String.raw`(?:::|\?->|->|\?\.|\.|#)`;
/** A namespace of PHP */
var SPACE = String.raw`\\?(?:${ID$1}\\)*`;
/** One part of a file's path */
var PART = String.raw`[^\s/:#${"`"}<>"|*?\\(),;]+`;
var CALL = new RegExp(String.raw`^((?:${SPACE}\$?${ID$1}(?:\(\))?${BETWEEN})*)#?(${ID$1})\(\)$`);
var CLASS = new RegExp(String.raw`^${SPACE}([A-Z]\w*)::class$`);
var PASCAL = new RegExp(String.raw`^${SPACE}((?=\w*[a-z])[A-Z]\w*[A-Z]\w*)$`);
var MEMBER = new RegExp(String.raw`^${SPACE}([A-Z]\w*)::\$?(${ID$1})$`);
var FILE = new RegExp(String.raw`^(?:\./)?((?:${PART}/)*${PART}\.[A-Za-z][A-Za-z0-9]*)` + String.raw`(?::(\d{1,9})(?:[-–](\d{1,9}))?|#L(\d{1,9})(?:-L?(\d{1,9}))?)?$`);
/**
* The names a text writes as plain inline code and not as the text of a link (issue 203), each once and in the order of
* the text.
*
* No other inline code is a name: a flag, a value, a variable, a command. A code block and an HTML comment are left out.
* Whether a repository declares the name is the question of `plainNamesReport`, which calls this.
*/
function plainNames(markdown) {
	const text = withoutLinks(withoutCodeBlocks(markdown));
	const names = /* @__PURE__ */ new Map();
	for (const [, , inside = ""] of text.matchAll(/(?<!`)(`+)(?!`)((?:(?!\n[ \t]*\n).)+?)(?<!`)\1(?!`)/gs)) {
		const written = inside.trim();
		if (!names.has(written)) names.set(written, nameOf(written));
	}
	return [...names.values()].filter((name) => name !== void 0);
}
function nameOf(written) {
	const call = CALL.exec(written);
	if (call) {
		const types = call[1].split(new RegExp(BETWEEN)).map((one) => one.replace(/\(\)$/, "").replace(/^.*\\/, "")).filter((one) => /^[A-Z]/.test(one) && one !== "Self");
		return {
			written,
			kind: "call",
			name: call[2],
			types,
			lines: ""
		};
	}
	const type = CLASS.exec(written) ?? PASCAL.exec(written);
	if (type) return {
		written,
		kind: "type",
		name: type[1],
		types: [],
		lines: ""
	};
	const member = MEMBER.exec(written);
	if (member) return {
		written,
		kind: "member",
		name: member[2],
		types: [member[1]],
		lines: ""
	};
	const file = FILE.exec(written);
	if (!file) return void 0;
	const [first, last] = [file[2] ?? file[4], file[3] ?? file[5]];
	const lines = first === void 0 ? "" : `#L${first}${last === void 0 ? "" : `-L${last}`}`;
	return {
		written,
		kind: "file",
		name: file[1],
		types: [],
		lines
	};
}
/** The text with an empty line for each line of a code block: ``` or ~~~, also in a quote or on a list item's line. */
function withoutCodeBlocks(markdown) {
	let fence = "";
	return markdown.split(/\r?\n/).map((line) => {
		if (fence !== "") {
			if (/^[\s>]*(`{3,}|~{3,})\s*$/.exec(line)?.[1]?.startsWith(fence)) fence = "";
			return "";
		}
		const [, mark, info = ""] = /^(?:\s*(?:>|(?:[-*+]|\d+[.)])\s))*\s*(`{3,}|~{3,})(.*)$/s.exec(line) ?? [];
		if (mark === void 0 || mark.startsWith("`") && info.includes("`")) return line;
		fence = mark;
		return "";
	}).join("\n");
}
/** The text without its comments and links, in Markdown and in HTML. */
function withoutLinks(text) {
	const span = "`[^`\\n]*`";
	const label = String.raw`\[(?:[^\[\]${"`"}]|${span}|\[(?:[^\[\]${"`"}]|${span})*\])*\]`;
	const address = String.raw`\((?:[^()\s]|\([^()\s]*\))*(?:\s+"[^"]*")?\s*\)`;
	return text.replace(/<!--.*?-->/gs, " ").replace(/<a\s[^>]*>.*?<\/a>/gis, " ").replace(new RegExp(String.raw`${label}(?:${address}|\[[^\[\]]*\])`, "g"), " ");
}
// src/codeLinks/declarationForms.ts
/** What may stand before a declaration */
var LEAD = String.raw`^\h*+(?:(?:export|default|declare|public|private|protected|internal|fileprivate|static|async|final|override|abstract|open|sealed|data|readonly|inline|virtual|unsafe|extern|partial|mutating|nonisolated|pub(?:\([^)\n]*+\))?|\@\w++(?:\([^)\n]*+\))?)\h++)*`;
var TYPE = String.raw`(?:class|interface|trait|enum|struct|protocol|actor|object|record|type|typealias|namespace|module)`;
var FUNCTION = String.raw`(?:function|func|fun|fn|def|sub)\b\h*(?:<[^>\n]*+>\h*)?(?:\([^)\n]*+\)\h*)?[*&]?\h*(?:\w++\.)?`;
var VALUE = String.raw`(?:const|let|var|val)`;
/** Parentheses with two more pairs in them, one in the other */
var ROUND = String.raw`\((?:[^()\n]++|\((?:[^()\n]++|\([^()\n]*+\))*+\))*+\)`;
/** One that stays open at the end of the line, with a parameter after it: most others hold a value */
var UNCLOSED = String.raw`\(\h*(?=[{\[]|\.\.\.|\w+\??\h*[:,])(?:[^()\n]++|\((?:[^()\n]++|\([^()\n]*+\))*+\))*+`;
/**
* A call that is known to give a function. Any other call counts as a value, also one that takes a function: its line
* cannot show what it gives, and a name left unsaid is better than a wrong link.
*/
var MAKER = String.raw`(?:(?:React|_|lodash)\.)?(?:useCallback|useEffectEvent|memo|forwardRef|observer|debounce|throttle|once|memoize|cache|createSelector|createAsyncThunk)(?:<[^\n]{0,200}>)?\((?!\h*\))`;
var CLOSURE = String.raw`(?:async\h*)?(?:function\b|(?:<[^>\n]*+>\h*)?(?:${ROUND}\h*(?::[^=\n]*+)?=>|${UNCLOSED}$)|[\w\$]+\h*=>)`;
/** `while (…) {` declares nothing */
var STATEMENT = String.raw`(?:if|for|foreach|while|switch|catch|try|synchronized|return|function|async)\b`;
var ACCESS = String.raw`(?:public|private|protected|internal|static|final|abstract|virtual|override|synchronized)`;
/** The pattern of a form for a name, itself a pattern, in the syntax of git grep -P. */
function form(kind, name) {
	return {
		type: String.raw`${LEAD}(?:enum\h+)?${TYPE}\h+${name}|${LEAD}${VALUE}\h+${name}\h*(?::.*?)?=`,
		owner: String.raw`${LEAD}(?:extension|impl(?:<[^>\n]*+>)?(?:\h+[\w:<>]{1,400}\h+for)?)\h+${name}`,
		function: [
			String.raw`${LEAD}${FUNCTION}${name}`,
			String.raw`${LEAD}${VALUE}\h+${name}\h*(?::.*?)?=\h*(?:${MAKER}|${CLOSURE})`,
			String.raw`${LEAD}${VALUE}\h+(?=use[A-Z])${name}\h*(?::.*?)?=\h*[\w\$]++(?:<[^>\n]*+>)?\(`,
			String.raw`${LEAD}${name}\h*=\h*(?:${MAKER}|${CLOSURE})`,
			String.raw`^\h*(?:${ACCESS}\h+)+[\w<>\[\],.?&*: ]{1,400}\h+[*&]?${name}\h*\(`
		].join("|"),
		block: String.raw`${LEAD}(?:get\h+|set\h+|\*\h*|#)?(?!${STATEMENT})${name}\h*(?:<[^>\n]*+>)?${ROUND}\h*(?::[^{;\n]*+)?\{`,
		member: String.raw`${LEAD}(?:const|case|let|var|val)\h+(?:[\w?|\\]{1,400}\h+)?\$?${name}|${LEAD}(?:[\w?|\\]{1,400}\h+)?\$${name}`
	}[kind];
}
var KINDS = [
	"block",
	"function",
	"member",
	"owner",
	"type"
];
/**
* The one pattern git grep -P is asked for: a line that declares one of the names, in any form.
*
* Why one: what git gives is then the declarations. A use of a name like `id` is on a hundred thousand lines of a large
* repository, and none of them comes back. Each name stands once in it, however many forms name it.
*/
function declarationPattern(names) {
	return `${KINDS.map((kind) => form(kind, "(?&NAME)")).join("|")}(?(DEFINE)(?<NAME>(?:${[...names].toSorted().join("|")})\\b))`;
}
/** The forms of a name as patterns of this program. Called once for a name: a match compiles nothing again. */
function declares(name) {
	const whole = String.raw`${name}\b(?![^\x00-\x7F])`;
	const pattern = (kind) => new RegExp(forJavaScript(form(kind, whole)));
	return {
		block: pattern("block"),
		function: pattern("function"),
		member: pattern("member"),
		owner: pattern("owner"),
		type: pattern("type")
	};
}
/**
* A pattern of git grep -P in the syntax of JavaScript, which has no `\h` and no repeat that gives nothing back (`*+`,
* `++`): `(?=(…))` with a reference to what it holds gives nothing back either.
*/
function forJavaScript(pattern) {
	let at = 0;
	let kept = 0;
	const next = (part) => {
		part.lastIndex = at;
		const [found = ""] = part.exec(pattern) ?? [];
		at += found.length;
		return found;
	};
	/** One group, class, escape or character */
	const atom = () => {
		const opened = next(/\((?:\?(?:[:=!]))?/y);
		if (opened !== "") {
			const inside = sequence();
			at++;
			return `${opened}${inside})`;
		}
		const one = next(/\[\^?(?:\\.|[^\]\\])*\]|\\.|[^]/y);
		return one === "\\h" ? "[ \\t]" : one;
	};
	/** Atoms and their repeats up to the end of the group */
	const sequence = () => {
		let out = "";
		while (at < pattern.length && pattern[at] !== ")") {
			const repeated = atom() + next(/[*+?]|\{[0-9]+,?[0-9]*\}/y);
			const givesNothingBack = /[*+}]$/.test(repeated) && next(/\+/y) !== "";
			if (givesNothingBack) kept++;
			out += givesNothingBack ? `(?=(?<k${kept}>${repeated}))\\k<k${kept}>` : repeated + next(/\?/y);
		}
		return out;
	};
	return sequence();
}
// src/codeLinks/declarations.ts
/** Texts, and built or foreign code: a class that only a text shows is no declaration */
var NOT_SEARCHED = [...[
	"*.md",
	"*.mdx",
	"*.txt",
	"*.min.*"
].map((form) => `:(exclude)${form}`), ...[
	"dist",
	"vendor",
	"node_modules"
].map((folder) => `:(exclude,glob)**/${folder}/**`)];
var COPIES = /(?:^|\/)(?:dist|vendor|node_modules)\//;
/** Where each function has a word of its own, "name(…) {" is a call with a block */
var HAS_FUNCTION_WORD = /\.(?:swift|kts?|rb|php|py|go|rs)$/;
/** `func (q *OrderQueue) Push(`, `fun OrderView.title(`, `def OrderBox.empty` */
var RECEIVER = /^[ \t]*func[ \t]*\([ \t]*(?:\w+[ \t]+)?\*?(\w+)|^[ \t]*(?:@?\w+(?:\([^)\n]*\))?[ \t]+)*fun[ \t]+(?:<[^>\n]*>[ \t]*)?([A-Z]\w*)\.|^[ \t]*def[ \t]+([A-Z]\w*)\./;
/** A declaration starts its line: the rest of a built file of one line does not matter */
var LINE_START = 400;
/**
* Looks for the declarations of names in a repository at a commit, in its clone.
*
* A name is said as the link to write: to its one declaration, or to the one in a file the text links. A name with several
* gets their number, as only the writer knows which is meant. A product, a flag or a function of a framework is declared
* in no linked repository, so none is said and no list of them is needed.
*
* Called by `plainNamesReport` for each commit the text links. Throws `SearchEnded` when git fails or the time is over.
*/
async function lookFor$1(reading, names, at) {
	const declared = await declarationsOf(reading, names, at);
	const paths = names.some(({ kind }) => kind === "file") ? await pathsOf(reading, at) : [];
	const found = {
		said: [],
		left: []
	};
	for (const name of names) {
		checkTime(reading);
		const places = name.kind === "file" ? filesNamed(name.name, paths) : placesOf$1(name, declared);
		if (places.length === 0) {
			found.left.push(name);
			continue;
		}
		const near = places.filter(({ path }) => at.linked.has(path));
		const [one] = near.length === 1 ? near : places;
		if (near.length !== 1 && places.length > 1) {
			const several = name.kind === "file" ? `${places.length} files have this name` : `declared in ${places.length} places`;
			found.said.push(`\`${name.written}\`: ${several}`);
			continue;
		}
		const lines = name.kind === "file" ? name.lines : `#L${one.line}`;
		const url = `https://github.com/${at.repository}/blob/${at.commit}/${percentEncoded(one.path)}${lines}`;
		found.said.push(`[\`${name.written}\`](${url})`);
	}
	return found;
}
/** Asks git for the lines that declare one of the names, and reads what each one declares. */
async function declarationsOf(reading, names, { clone, commit }) {
	const declared = {
		types: /* @__PURE__ */ new Map(),
		functions: /* @__PURE__ */ new Map(),
		members: /* @__PURE__ */ new Map(),
		starts: /* @__PURE__ */ new Map()
	};
	const inLines = names.filter(({ kind }) => kind !== "file");
	const wanted = /* @__PURE__ */ new Map();
	for (const { name, types } of inLines) for (const one of [name, ...types]) wanted.set(one, declares(one));
	if (wanted.size === 0) return declared;
	const given = await git(reading, clone, [
		"grep",
		..."--no-color --no-column --full-name -I -n -z -P -e".split(" "),
		declarationPattern(wanted.keys()),
		commit,
		"--",
		...NOT_SEARCHED
	]);
	if (given.status > 1) throw new SearchEnded("git failed");
	const typed = new Set(inLines.flatMap(({ kind, name, types }) => kind === "type" || kind === "call" && startsLarge(name) ? [...types, name] : types));
	for (const row of given.stdout.split("\n")) {
		checkTime(reading);
		const [file = "", number, ...rest] = row.split("\0");
		if (number === void 0 || rest.length === 0) continue;
		readLine(declared, file.slice(file.indexOf(":") + 1), Number(number), rest.join("\0").slice(0, LINE_START), wanted, typed);
	}
	return declared;
}
/** Adds what one line declares. */
function readLine({ types, functions, members, starts }, path, line, text, wanted, typed) {
	const indent = /^[ \t]*/.exec(text)[0].length;
	const [, go, kotlin, ruby] = RECEIVER.exec(text) ?? [];
	const place = {
		path,
		line,
		indent,
		receiver: go ?? kotlin ?? ruby
	};
	for (const [name, is] of wanted) {
		if (!text.includes(name)) continue;
		const isType = is.type.test(text);
		if (isType) add(types, name, place);
		if (typed.has(name) && (isType || is.owner.test(text))) add(starts, path, {
			type: name,
			line,
			indent
		});
		if (is.function.test(text) || !HAS_FUNCTION_WORD.test(path) && is.block.test(text)) add(functions, name, place);
		else if (is.member.test(text)) add(members, name, place);
	}
}
function add(to, key, value) {
	const there = to.get(key);
	if (there) there.push(value);
	else to.set(key, [value]);
}
var startsLarge = (name) => /^[A-Z]/.test(name);
/** The declarations a name can mean. */
function placesOf$1({ kind, name, types: before }, declared) {
	const { types, functions, members } = declared;
	if (kind === "type") return once(types.get(name) ?? functions.get(name) ?? []);
	const places = [...functions.get(name) ?? [], ...kind === "member" ? members.get(name) ?? [] : []];
	if (before.length === 0 && kind === "call" && startsLarge(name)) places.push(...types.get(name) ?? []);
	if (before.length === 0) return once(places);
	if (before.some((type) => !types.has(type))) return [];
	return once(places.filter((place) => typeAround(place, declared) === before.at(-1)));
}
/**
* The type that a declaration stands in: the one it names itself, else the nearest above that is indented less, as a type
* that ended inside it is not. Only the types that the text names are seen.
*/
function typeAround({ path, line, indent, receiver }, { starts }) {
	if (receiver !== void 0) return receiver;
	return starts.get(path)?.findLast((start) => start.line < line && start.indent < indent)?.type;
}
function once(places) {
	return [...new Map(places.map((place) => [`${place.path}\t${place.line}`, place])).values()];
}
/** Every file of the commit. */
async function pathsOf(reading, { clone, commit }) {
	const { status, stdout } = await git(reading, clone, [
		"ls-tree",
		"-r",
		"--name-only",
		"-z",
		commit
	]);
	if (status !== 0) throw new SearchEnded("git failed");
	return stdout.split("\0");
}
/** The files a name can mean: the one with this path, else each one that ends with it. */
function filesNamed(name, paths) {
	const isMeant = (path) => COPIES.test(name) || !COPIES.test(path);
	const named = paths.filter((path) => (path === name || path.endsWith(`/${name}`)) && isMeant(path));
	return (named.includes(name) ? [name] : named).map((path) => ({
		path,
		line: 0,
		indent: 0,
		receiver: void 0
	}));
}
// src/codeLinks/namesReport.ts
/**
* Says which names a text leaves as plain inline code though the repository it is about declares them (issue 203):
*
*     note: 2 names of acme/shop are plain inline code, not code links. Show the text again with each as a link:
*       - [`OrderExport`](https://github.com/acme/shop/blob/<commit>/src/Export/OrderExport.php#L12)
*       - `authorize()`: declared in 14 places
*
* SKILL.md asks for a code link at every mention, and a walkthrough showed a Note without one that `dw` had nothing to say
* about. It is a report: a name it misses (a dependency's, a form it does not know) still wants its link.
*
* The agent waits for it at every Note and page: the whole search ends at `DW_CODE_NAMES_WAIT`, or with the time for code
* reads when that comes first, whatever part of it is slow. A search that did not end, or that git failed, says so in one
* line and shows nothing it had: half a report would read as a whole one. Called by `readCode` once the links are read.
*/
async function plainNamesReport(reading, names, links, asked) {
	const { dw, deadline } = reading;
	const until = Math.min(dw.now() + namesLimit(dw), deadline);
	try {
		return await search({
			...reading,
			until
		}, names, links, asked);
	} catch (error) {
		if (!(error instanceof SearchEnded)) throw error;
		return `${asked.where}: names left as plain inline code were not looked for (${error.message}): look for them yourself\n`;
	}
}
/**
* Looks for the names at each commit the text links code of. A text without a code link is held to the repository of the
* lines it marks, else to the one `dw` runs in, both at the commit that is checked out.
*
* Only a clone on this Mac is searched, and a name one commit declares is not looked for in the next: the search has no
* time for more, and its report says which commits were not asked.
*/
async function search(reading, names, links, asked) {
	checkTime(reading);
	if (links.length === 0) return searchCheckedOut(reading, names, asked);
	const commits = new Map(links.map((link) => [`${link.owner}/${link.repo}@${link.ref}`, link]));
	const notAsked = new Set(commits.keys());
	let report = "";
	let left = names;
	for (const [key, link] of commits) {
		if (left.length === 0) break;
		const clone = await cloneOf(reading, link.owner, link.repo);
		const commit = clone === void 0 ? "" : await commitIn(reading, clone, link.ref);
		if (clone === void 0 || commit === "") continue;
		notAsked.delete(key);
		const repository = `${link.owner}/${link.repo}`;
		const linked = new Set(links.filter((one) => `${one.owner}/${one.repo}` === repository).map((one) => one.path));
		const found = await lookFor$1(reading, left, {
			clone,
			repository,
			commit,
			linked
		});
		const others = [...notAsked].map((one) => shortCommit(commits.get(one)));
		report += reportOf(found, repository, asked, others);
		left = found.left;
	}
	return report;
}
async function searchCheckedOut(reading, names, asked) {
	const clone = await gitWord(reading, asked.markedFile === void 0 ? "." : path.dirname(asked.markedFile), ["rev-parse", "--show-toplevel"]);
	if (clone === "") return "";
	const url = (await originOf(reading, clone)).replace(/\/$/, "");
	const [, owner = "", repo = ""] = /([^/:]+)\/([^/]+?)(?:\.git)?$/.exec(url) ?? [];
	if (!await isRemoteOf(reading, url, owner, repo)) return "";
	const commit = await gitWord(reading, clone, [
		"rev-parse",
		"--verify",
		"--quiet",
		"HEAD^{commit}"
	]);
	if (commit === "") return "";
	const repository = `${owner}/${repo}`.toLowerCase();
	return reportOf(await lookFor$1(reading, names, {
		clone,
		repository,
		commit,
		linked: /* @__PURE__ */ new Set()
	}), repository, asked, []);
}
var shortCommit = ({ owner, repo, ref }) => `${owner}/${repo} at ${isCommit(ref) ? ref.slice(0, 7) : ref}`;
/**
* What the search at one commit has to say, '' for nothing.
*
* @param others - The linked commits that were not asked: one of them can declare a name too, and the text can mean it.
*/
function reportOf({ said }, repository, asked, others) {
	if (said.length === 0) return "";
	const [names, links, each] = said.length > 1 ? [
		`${said.length} names of ${repository} are`,
		"code links",
		"each"
	] : [
		`1 name of ${repository} is`,
		"a code link",
		"it"
	];
	const missing = others.length === 0 ? "" : ` (not looked for in ${others.join(", ")}, which the text links too: link the one you mean)`;
	return [`${asked.where}: ${names} plain inline code, not ${links}. Show the ${asked.again} with ${each} as a link${missing}:\n`, ...said.map((one) => `  - ${one}\n`)].join("");
}
// src/codeLinks/report.ts
/**
* Says which links of a text show no preview, which ones point past the end of their file, and how many were not read;
* '' when there is nothing to say:
*
*     explainer: page 12: 2 of 9 code links show no preview
*       - src/board/Gone.tsx#L10-L20: the path is not in that commit (0123456)
*     explainer: page 12: 1 code link points past the end of its file
*       - src/board/Board.tsx#L600-L620: the file has 581 lines
*
* Control characters are left out: a path or a reason would steer the terminal. Called by `readCode`.
*
* @param where - `note` or `explainer: page 12`.
*/
function linksReport(where, links, outcomes) {
	const unshown = [];
	const past = [];
	let skipped = 0;
	for (const { key, path, ref, lines } of links) {
		const outcome = outcomes.get(key);
		const label = `${path}${linesLabel(lines)}`;
		if (outcome === "budget") skipped++;
		else if (outcome?.status === "ok") {
			if (lines && lines.last > outcome.lines) past.push(`${label}: the file has ${outcome.lines} line${outcome.lines === 1 ? "" : "s"}`);
		} else {
			const commit = isCommit(ref) ? ` (${ref.slice(0, 7)})` : "";
			unshown.push(`${label}: ${outcome?.reason || "it was not read"}${commit}`);
		}
	}
	const all = `${links.length} code link${links.length === 1 ? "" : "s"}`;
	const ends = past.length === 1 ? " points past the end of its file" : "s point past the end of their files";
	return [
		...headed(`${where}: ${unshown.length} of ${all} ${unshown.length === 1 ? "shows" : "show"} no preview`, unshown),
		...headed(`${where}: ${past.length} code link${ends}`, past),
		...skipped === 0 ? [] : [`${where}: ${skipped} code link${skipped === 1 ? "" : "s"} not read (time budget reached)`]
	].map((line) => `${withoutControls(line)}\n`).join("");
}
/** A line and what it counts, one below the other; nothing when it counts nothing. */
function headed(line, items) {
	return items.length === 0 ? [] : [line, ...items.map((item) => `  - ${item}`)];
}
/** The text without C0 (a tab stays), DEL and C1 characters. */
function withoutControls(text) {
	return [...text].filter((one) => one === "	" || !/\p{Cc}/u.test(one)).join("");
}
// src/codeLinks/index.ts
/**
* Checks one `--local` pair. Ends the call when it is none.
*
* Called for each pair before a page or a Note is written, and by the check of a prepared step. Only a link in the text
* can use the file, and its path never becomes a part of the page, the Note, the Record or a Handout.
*/
function localPair(_dw, url, file) {
	if (!url || !/^https:\/\/github\.com\/[^]*\/blob\//.test(url)) die("--local needs a GitHub blob URL and a local file");
	if (hasControlCharacter(`${url}${file ?? ""}`)) die("--local takes one URL and one path without control characters");
	if (/\s/.test(url)) die("--local needs a GitHub blob URL with spaces encoded as %20");
	const [link] = codeLinks(url);
	if (!link || !file || !isFile(file) || !isReadable(file)) die("--local needs a GitHub blob URL and a readable local file");
	return {
		key: link.key,
		file: path.isAbsolute(file) ? file : `${process.cwd()}/${file}`
	};
}
/**
* Reads the code that the links of a page or a Note point at into explain/code/, where the HUD's Code preview finds it.
*
* Gives the report, line by line with its line breaks, '' when there is nothing to say: which links show no preview, which
* point past the end of their file, and which names the text leaves as plain inline code. It never ends the command it
* runs for: a file that cannot be read is a line of the report, and an error of its own is said on standard error.
*
* A page or a Note is on the screen before this runs, as gh can take its time. Called by dw explain, its --rebuild, dw
* resume and dw note.
*/
async function readCode(dw, read) {
	try {
		return await readLinks(dw, read);
	} catch (error) {
		const text = read.text === "note" ? "the Note" : `page ${read.text}`;
		const why = error instanceof Error ? error.message : String(error);
		dw.err(`dw: note: the code of ${text}'s links was not read (${why})\n`);
		return "";
	}
}
async function readLinks(dw, read) {
	const { origin, mode, markedFile, locals = [] } = read;
	const forget = async () => {
		if (origin !== void 0) await rememberPairs(dw, origin, /* @__PURE__ */ new Map());
	};
	if (!codePreviewsOn(dw)) {
		await forget();
		return "";
	}
	const markdown = shownText(read);
	const links = codeLinks(markdown);
	const names = mode === "names" && !read.byDw ? plainNames(markdown) : [];
	if (links.length === 0 && locals.length === 0) {
		await forget();
		if (names.length === 0) return "";
	}
	const generation = codeGeneration(dw);
	if (read.generation !== void 0 && read.generation !== generation) return "";
	const reading = await startReading(dw, generation, read.deadline ?? codeDeadline(dw), links.length > 0 ? markedFile : void 0);
	await keepPairs(reading, read, links);
	if (mode === "pairs" || mode === "shown") return "";
	const outcomes = await readFiles(reading, links);
	await rememberKeptCheckouts(reading, links);
	const where = read.text === "note" ? "note" : `explainer: page ${read.text}`;
	const report = linksReport(where, links, outcomes);
	if (names.length === 0) return report;
	return report + await plainNamesReport(reading, names, links, {
		where,
		again: read.again ?? "text again",
		markedFile
	});
}
/** The text as the HUD shows it: a link that only a Handout shows is left out. A Note has no audience markers. */
function shownText({ text, file }) {
	const source = readText(file) ?? "";
	return text === "note" ? source : filterMarkdown(source, "hud").text;
}
async function startReading(dw, generation, deadline, markedFile) {
	const reading = {
		dw,
		generation,
		deadline,
		marked: [],
		markedUrl: "",
		clones: /* @__PURE__ */ new Map(),
		around: void 0,
		checkouts: /* @__PURE__ */ new Map(),
		asked: /* @__PURE__ */ new Set(),
		commits: /* @__PURE__ */ new Map(),
		lockMissed: false
	};
	if (markedFile === void 0) return reading;
	const marked = await candidates(reading, path.dirname(markedFile));
	return {
		...reading,
		marked,
		markedUrl: marked[0] === void 0 ? "" : await originOf(reading, marked[0])
	};
}
/** Keeps the `--local` pairs that a link of the text uses, and says which are used by none. */
async function keepPairs(reading, { origin, mode, locals = [] }, links) {
	const { dw, generation } = reading;
	const isNote = origin?.startsWith("note-") ?? false;
	const isQuiet = isNote && mode !== "names";
	const pairs = /* @__PURE__ */ new Map();
	for (const { key, file } of locals) {
		if (!links.some((link) => link.key === key)) {
			if (!isQuiet) dw.err(`dw: --local ignored: no matching link for ${key}\n`);
			continue;
		}
		if (!isNote || mode === "shown") await rememberPlace(reading, "local.tsv", key, file);
		pairs.set(key, file);
	}
	if (origin !== void 0) await rememberPairs(dw, origin, pairs, generation);
}
/** Reads each file of the links once, in the order of its first link, unless the index has an answer that stays. */
async function readFiles(reading, links) {
	const { dw, deadline } = reading;
	const kept = keptFiles(dw);
	const outcomes = /* @__PURE__ */ new Map();
	for (const link of links) {
		if (outcomes.has(link.key)) continue;
		const known = kept.get(link.key);
		if (known && stays(dw, link, known)) outcomes.set(link.key, known);
		else if (dw.now() >= deadline) outcomes.set(link.key, "budget");
		else {
			const { read, clone } = await readFile$1(reading, link);
			if (clone !== void 0) await rememberCheckouts(reading, clone, link);
			outcomes.set(link.key, await keepFile(reading, link.key, read));
		}
	}
	return outcomes;
}
/** Whether an answer stays: one for a commit does, unless nothing could read the file or its copy is gone. */
function stays(dw, { ref }, { status, file }) {
	if (!isCommit(ref) || status === "unread" || status === "") return false;
	return status !== "ok" || isKept(dw, file);
}
// src/debug/state.ts
/** A file of dw debug's state. */
var debugFile = (dw, name) => path.join(dw.paths.home, "debug", name);
/** Every Debug session on file by its name, in the order they were attached. */
function sessionRecords(dw) {
	const records = /* @__PURE__ */ new Map();
	for (const [name, value] of Object.entries(readObject(debugFile(dw, "sessions.json")) ?? {})) {
		const session = objectOf(value);
		if (!session) continue;
		records.set(name, {
			ide: textOf(session["ide"]),
			project: textOf(session["project"]),
			pageUrl: textOf(session["pageUrl"]),
			browserProfile: textOf(session["ideBrowserProfile"]),
			isWatched: (session["sessionId"] ?? null) !== null
		});
	}
	return records;
}
// src/debug/pauseArguments.ts
var FORM = "Fix: dw pause <session> --at <file>:<line> --title \"<name>\" --meaning <file>.";
/** The words that a session's name may have, as packages/debug takes them (SESSION_NAME). */
var SESSION_NAME = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;
var refuse$1 = (reason, fix) => {
	throw new Exit(2, `dw pause: ${reason}\n${fix}`);
};
/**
* Reads and checks what stands after `dw pause`, before anything is asked of the IDE. Ends the command with 2, and the line
* that says what to fix, for arguments that dw pause cannot run with.
*
* One check for dw pause, and for a Dialog that is asked to run a prepared Pause at 次へ (issue 172).
*/
function pauseArguments(dw, args) {
	const [session = "", ...rest] = args;
	if (session !== "" && !SESSION_NAME.test(session)) refuse$1(`"${session}" is no session's name: the session comes first.`, FORM);
	const values = {
		"--at": "",
		"--title": "",
		"--meaning": ""
	};
	const flags = /* @__PURE__ */ new Set();
	for (let at = 0; at < rest.length; at++) {
		const word = rest[at];
		if (word === "--first" || word === "--no-page") flags.add(word);
		else if (word === "--at" || word === "--title" || word === "--meaning") {
			if (at + 1 >= rest.length) throw new Exit(2, `dw pause: ${word} needs a value. Fix: supply it before continuing.`);
			values[word] = rest[++at];
		} else throw new Exit(2, `dw pause: unexpected argument ${word}. Fix: run dw for usage.`);
	}
	const { "--at": at, "--title": title, "--meaning": meaning } = values;
	if (session === "" || title === "" || meaning === "") refuse$1("--title and --meaning are needed (dw debug show needs both).", FORM);
	if (!/^.+:[1-9][0-9]*$/.test(at) || !isFile(meaning) || fileSize(meaning) === 0) throw new Exit(2, `dw pause: invalid place (${at}) or empty meaning file (${meaning}). Fix: check --at <file>:<line> and --meaning <file>.`);
	const flagged = {
		first: flags.has("--first"),
		noPage: flags.has("--no-page")
	};
	return {
		session,
		title,
		meaning,
		at,
		atFull: fullPlace(dw, at),
		...flagged
	};
}
/**
* The place with the file's full path: as it is given, or in the one watched project whose folder holds the file.
*
* Undefined when no folder holds it: the IDE can report a file that is not on this Mac. Refused when the folders of two
* projects do, as --at then cannot tell which.
*/
function fullPlace(dw, at) {
	if (at.startsWith("/")) return at;
	const file = at.slice(0, at.lastIndexOf(":"));
	const holders = /* @__PURE__ */ new Map();
	for (const [session, { project, isWatched }] of sessionRecords(dw)) if (isWatched && project !== "" && !holders.has(project) && isFile(`${project}/${file}`)) holders.set(project, session);
	const [first] = holders.keys();
	if (first === void 0) return void 0;
	if (holders.size > 1) refuse$1(`${file} is a file of more than one watched project (${[...holders].map(([project, session]) => `${session}: ${project}`).join(", ")}): --at cannot tell which.`, `Fix: give its full path: --at ${first}/${at}, or the other project's.`);
	return `${first}/${at}`;
}
/**
* Whether a session is paused where a prepared explanation was written for. Says it when not: the user may have resumed, or
* another breakpoint came first.
*
* A place that is known in full is compared in full: the files of two projects at one relative place are two (issue 172).
*
* @param place - As the IDE's side reports it: relative to the session's project, or in full for a file outside it.
* @param full - The same with the file's full path.
*/
function isAtPlace(dw, session, { place, full }, { at, atFull }) {
	if (atFull === void 0 ? place === at : full === atFull) return true;
	const [paused, expected] = atFull !== void 0 && place === at ? [full, atFull] : [place, at];
	dw.err(`dw pause ${session}: paused at ${paused}, expected ${expected}; no Note shown.\nFix: write the Note for ${paused}, or dw pause ${session} --first --at … again.\n`);
	return false;
}
// src/note/options.ts
/** The options of dw note that take a value: what is said when it is missing. */
var VALUED$2 = {
	"--title": "--title needs a value",
	"--anchor": "--anchor needs X,Y,W,H",
	"--width": "--width needs a number",
	"--code": "--code needs <file>[:<from>[-<to>]]",
	"--in": "--in needs a w-ID",
	"--match": "--match needs a text file",
	"--step": "--step needs the step's name",
	"--replace": "--replace needs the number of a step",
	"--place": "--place needs where the code is (File.php:74)",
	"--planned": "--planned needs a file with the step names",
	"--step-key": "--step-key needs a key",
	"--step-expect": "--step-expect needs a number"
};
/** Reads the arguments of dw note. Ends the command for an option without its value, and for one it does not know. */
function noteAsk(dw, args) {
	const values = {
		"--title": "",
		"--anchor": "",
		"--width": "",
		"--code": "",
		"--in": "",
		"--match": "",
		"--step": "",
		"--replace": "",
		"--place": "",
		"--planned": "",
		"--step-key": "",
		"--step-expect": ""
	};
	const flags = /* @__PURE__ */ new Set();
	const locals = [];
	let source = "";
	let clear;
	for (let at = 0; at < args.length; at++) {
		const word = args[at];
		const next = args[at + 1];
		if (isValued$1(word)) {
			if (!next) die(VALUED$2[word]);
			values[word] = next;
			at++;
		} else if (word === "--local") {
			locals.push(localPair(dw, next, args[at + 2]));
			at += 2;
		} else if (word === "--clear") {
			const hasId = next !== void 0 && !next.startsWith("--");
			clear = hasId ? next : "";
			if (hasId) at++;
		} else if ([
			"--keep",
			"--first",
			"--no-anchor"
		].includes(word)) flags.add(word);
		else {
			const unknown = unknownOption(word);
			if (unknown !== void 0) die(`dw note: ${unknown}`);
			source = word;
		}
	}
	return {
		source,
		title: values["--title"],
		anchor: values["--anchor"],
		noAnchor: flags.has("--no-anchor"),
		width: values["--width"],
		keep: flags.has("--keep"),
		code: values["--code"],
		in: values["--in"],
		match: values["--match"],
		step: oneLine(values["--step"]),
		first: flags.has("--first"),
		replace: values["--replace"],
		place: oneLine(values["--place"]),
		planned: values["--planned"],
		stepKey: values["--step-key"],
		stepExpect: values["--step-expect"],
		locals,
		clear
	};
}
/**
* What dw note says to an option it does not know; undefined for a word that can be the Note's text or its file.
*
* Why it exists: `--code=a.ts:3` once took the place of the file named before it, and the Note showed the option (issue 300).
* A text that only begins as an option does (`--color=always keeps the colours`) is a text. Called for each word that is none of
* dw note's options, also for a prepared Note before its Dialog opens.
*/
function unknownOption(word) {
	const [, name = "", value] = /^(--[a-z][a-z-]*)(=.*)?$/s.exec(word) ?? [];
	if (name === "") return void 0;
	if (isValued$1(name) || name === "--local") return `no such option: ${word} (${name} takes its value as the next word)`;
	return value === void 0 || !/\s/.test(value) ? `no such option: ${word}` : void 0;
}
var isValued$1 = (word) => Object.hasOwn(VALUED$2, word);
/** A step's name and place show in a row, on the Next dialog and in a list on a Pause's page. */
var oneLine = (text) => text.replace(/[\r\n\t]/g, " ");
/** A step's name is its Note's title unless one is given. */
var titleOf = (ask) => ask.title || ask.step;
/**
* What dw note refuses among its options before it reads anything; undefined when they can go together.
*
* One rule for dw note, and for the check of a prepared Note before its Dialog opens (issue 172).
*/
function noteOptionsRefusal(options) {
	const { step, keep, first, replace, place, planned, stepKey, stepExpect, anchor, width, code } = options;
	if (anchor !== "" && !/^-?[0-9]+(?:\.[0-9]+)?(?:,-?[0-9]+(?:\.[0-9]+)?){3}$/.test(anchor)) return "--anchor takes X,Y,W,H: screen points from the top-left corner";
	if (options.noAnchor && (anchor !== "" || code !== "")) return "--no-anchor says that the text is about nothing on the screen: leave out --anchor and --code, or leave out --no-anchor";
	if (width !== "" && !/^[0-9]{1,5}$/.test(width)) return "--width takes a number of points";
	if (step === "") return first || [
		replace,
		place,
		planned,
		stepKey,
		stepExpect
	].some((value) => value !== "") ? "--first, --replace, --place and --planned go with --step \"<the step's name>\"" : void 0;
	if (keep) return "--step and --keep do not go together: a step gives way to the next step (the Stepper shows it again), an answer to a question is kept";
	if (place !== "" && code !== "") return "--code gives the step its place (the lines dw marks): leave out --place";
	if (replace !== "" && !/^[1-9][0-9]?$/.test(replace)) return `--replace takes the number of a step of this run, not "${replace}"`;
	if (replace !== "" && first) return "--first starts a new run, which has no step to --replace";
	if (replace !== "" && planned !== "") return "--planned goes with the first step of a run, which has no step to --replace";
}
/**
* Whether this dw note marks lines in an IDE, which takes the keyboard and needs a demonstration.
*
* It reads the words as `noteAsk` does: a title that says `--code` is a title. Called by the dispatcher and by a Dialog that
* is asked to run a prepared Note.
*
* @param args - What stands after `note`.
*/
function opensCode(args) {
	for (let at = 0; at < args.length; at++) {
		const word = args[at];
		if (word === "--code") return true;
		if (word === "--local") at += 2;
		else if (isValued$1(word)) at++;
	}
	return false;
}
// src/os/stdin.ts
/**
* Everything on standard input, to its end; undefined when it cannot be read.
*
* Read as it comes, so that Stop's signal is heard while the writer takes its time. Called by the commands whose source
* may be `-`.
*/
async function readStandardInput() {
	const chunks = [];
	try {
		for await (const chunk of process.stdin) chunks.push(typeof chunk === "string" ? Buffer.from(chunk, "utf8") : chunk);
	} catch {
		return;
	}
	return Buffer.concat(chunks);
}
/**
* The first line of standard input without its line break, '' for none: what `read -r` gives a shell.
*
* It does not wait for the end of the input, as whoever writes it may keep the pipe open. Called for a cookie's value.
*/
async function readInputLine() {
	let text = Buffer.alloc(0);
	for await (const chunk of process.stdin.iterator({ destroyOnReturn: false })) {
		text = Buffer.concat([text, Buffer.from(chunk)]);
		if (text.includes("\n")) break;
	}
	return text.toString("utf8").split("\n", 1)[0];
}
// src/session/surfaces.ts
/**
* The surfaces that explain with text to read, and that the user switches on and off in the HUD's settings (issue 354).
*
* `usual` is the default of the registry (`SettingsStore.registry` in hud/Settings.swift): what counts until the user
* chose, and when settings.json cannot be read.
*/
var SURFACES = {
	note: {
		setting: "note.on",
		usual: false,
		name: "Note"
	},
	explainer: {
		setting: "explain.on",
		usual: true,
		name: "Explainer"
	},
	annotation: {
		setting: "annotation.on",
		usual: true,
		name: "Annotation"
	}
};
/** Never a way round the user's choice: the agent goes on with what is ON. */
var NO_ASKING = "and go on. Do not ask the user to switch it on";
/** The one question about the Note that there is. */
var EXCEPT_FOR_CODE = ", unless code needs more words than that: then dw ask --note";
/**
* Where the agent writes what it explains, by the switches as they are now: the words of every `Fix:` line.
*
* Beside the thing with Annotations, as usual. With those OFF in a Note. Without either on a page, or in the agent's reply,
* which the Mirror shows: only the agent knows whether the user chose pages, so the line says both.
*
* @param text - What is written.
* @param thing - What it is about.
* @returns Words that follow `Fix: `, without an end.
* @example
* writeWhere(dw) // => 'write it beside the thing with dw annotate'
*/
function writeWhere(dw, text = "it", thing = "the thing") {
	if (surfaceOn(dw, "annotation")) return `write ${text} beside ${thing} with dw annotate`;
	if (surfaceOn(dw, "note")) return `write ${text} beside ${thing} with dw note`;
	const inReply = "in your reply, which the Mirror shows, with one line of dw say that says where to look";
	if (!surfaceOn(dw, "explainer")) return `write ${text} ${inReply}`;
	return `write ${text} on a page with dw explain if the user chose pages, else ${inReply}`;
}
/** Whether the user lets a surface show. Read anew by every command: the user can press the switch at any moment. */
function surfaceOn(dw, surface) {
	const { setting, usual } = SURFACES[surface];
	if (surface === "note" && isGrantOver(dw)) return false;
	return settingOn(dw, setting, usual);
}
/**
* Whether the Note is on by the user's yes to `dw ask --note` in a walkthrough that has ended since.
*
* The HUD keeps that yes as the setting `note.granted`, with the name of the walkthrough in the file note-granted. A
* start and an end take the file away (lifecycle/leftovers.ts), and the HUD then moves the switch back. Until it has, the
* switch says too much.
*/
function isGrantOver(dw) {
	if (!settingOn(dw, "note.granted", false)) return false;
	const granted = firstLine$1(path.join(dw.paths.home, "note-granted"));
	return granted === "" || granted !== walkthroughNow(dw);
}
/** The name of the walkthrough that runs: each `dw go` writes a new one. */
var walkthroughNow = (dw) => firstLine$1(path.join(dw.paths.bridge, "watch.gen"));
/**
* Ends the command before it showed or saved anything, when its surface is switched off.
*
* Called first by every command that shows a Note or a page, and by a step behind --then before its Dialog shows.
*
* @param command - What the agent typed, such as `dw note`.
* @throws Exit 78 while the surface is off.
*/
function refuseWhenOff(dw, command, surface) {
	if (surfaceOn(dw, surface)) return;
	throw new Exit(78, offLine(dw, command, [surface], "nothing was shown or saved"));
}
/**
* Ends the command when a Pause has neither of its two surfaces: 78, as `refuseWhenOff`.
*
* @param noPage - The agent left the page out itself (--no-page): the Note alone counts.
*/
function refuseWhenBothOff(dw, command, noPage) {
	if (surfaceOn(dw, "note") || !noPage && surfaceOn(dw, "explainer")) return;
	throw new Exit(78, offLine(dw, command, noPage ? ["note"] : ["explainer", "note"], "nothing was shown or saved"));
}
/**
* The line for a surface that is off.
*
* @param saved - What became of the text: `nothing was shown or saved`, or where it is.
* @example
* offLine(dw, 'dw note', ['note'], 'nothing was shown or saved')
* // => "dw note: Note is OFF in the user's settings: nothing was shown or saved. Fix: write it beside …"
*/
function offLine(dw, command, surfaces, saved) {
	return `${command}: ${surfaces.map((surface) => SURFACES[surface].name).join(" and ")} ${surfaces.length > 1 ? "are" : "is"} OFF in the user's settings: ${saved}. Fix: ${writeWhere(dw)}, ${NO_ASKING}${surfaces.includes("note") ? EXCEPT_FOR_CODE : ""}.`;
}
/** The switches as `dw go` prints them: `Explainer ON, Note OFF, Annotation ON`. */
function surfacesText(dw) {
	return [
		"explainer",
		"note",
		"annotation"
	].map((surface) => `${SURFACES[surface].name} ${surfaceOn(dw, surface) ? "ON" : "OFF"}`).join(", ");
}
var toldFile = (dw) => path.join(dw.paths.home, "surfaces-told");
/**
* Keeps what the agent has been told of the switches, for `sayChangedSurfaces`: the walkthrough and its session in the
* first line, the switches in the second. Called when dw go has printed them.
*
* @param told - The very words it printed: a switch that moved since is news.
*/
function keepToldSurfaces(dw, generation, told) {
	works(() => replaceFile(toldFile(dw), `${generation} ${dw.session}\n${told}\n`));
}
/**
* Keeps the switches as they are now as told: the command that calls it says them itself.
*
* Only over what this session was told in this walkthrough: another one may have begun while the command waited.
*/
function tellSurfaces(dw) {
	const walkthrough = walkthroughNow(dw);
	if (firstLine$1(toldFile(dw)) !== `${walkthrough} ${dw.session}`) return;
	keepToldSurfaces(dw, walkthrough, surfacesText(dw));
}
/**
* Says once that the user pressed a switch since the agent was last told: `settings: Note ON (the user switched it)`.
*
* The file is taken by rename and judged by what was taken, so of two commands at once only one says it. Another session
* leaves it alone. Called by the dispatcher before every command of a walkthrough, in the words of `goNotice`.
*/
function sayChangedSurfaces(dw) {
	const file = toldFile(dw);
	const now = surfacesText(dw);
	const header = `${walkthroughNow(dw)} ${dw.session}`;
	const isChanged = (text) => {
		const [whose, told] = text.split("\n");
		return whose === header && told !== now;
	};
	if (!isChanged(readText(file) ?? "")) return;
	const claimed = path.join(dw.paths.home, `.surfaces-told.${process.pid}`);
	if (!works(() => renameSync(file, claimed))) return;
	const taken = readText(claimed) ?? "";
	if (isChanged(taken)) {
		const before = taken.split("\n")[1]?.split(", ") ?? [];
		const nameOf = (word) => word.replace(/ (?:ON|OFF)$/, "");
		const changed = now.split(", ").filter((word) => !before.includes(word) && before.some((told) => nameOf(told) === nameOf(word)));
		const press = `settings: ${changed.join(", ")} (the user switched ${changed.length > 1 ? "them" : "it"})`;
		const isNoteNew = changed.includes(`${SURFACES.note.name} ON`);
		const goOn = surfaceOn(dw, "annotation") ? "go on with both" : "go on";
		const beside = isNoteNew ? `: put a Note beside what you explain now, and ${goOn}` : "";
		if (changed.length > 0) dw.err(`${press}${beside}\n`);
	}
	works(() => replaceFile(file, `${header}\n${now}\n`));
	works(() => remove(claimed));
}
// src/ask/values.ts
/** The values a page takes at most (VALUE_PAGE_LIMIT of explainer/page.html). */
var MOST_VALUES = 500;
/** Bytes and line ends that the page's JavaScript reads in another way than this check does. */
var READ_ANOTHER_WAY = /[\0\r\u{85}\u{2028}\u{2029}\u{feff}\u{fffd}]/u;
/** Languages whose block is drawn as something else than code. */
var DRAWN = /^(?:mermaid|record|diff-page)$/;
var BLOB_URL = /^https:\/\/github\.com\/[^/\s#?]+\/[^/\s#?]+\/blob\/[^/\s#?]+\/[^\s#?]+$/i;
/**
* The faults of the ```values blocks of a page, in the words and the order in which explainer/page.html reports them.
*
* Why it exists: a page prepared for 次へ came up wrong in four of twelve cases, and the user waited half a minute more for
* the right one (issue 80). Called before the Next dialog opens; not again at 次へ, where a page with a problem is better
* than none.
*
* The rules are the page's own (parseValues and drawValues): fixtures/values-blocks/pages.json holds both to them. Only
* fences of backticks at column 0 are read, each with the last line before it: such a fence ends every list, quote and
* paragraph above it. The reading ends at the first line that could take such a fence in: any other fence, a tag, a link
* definition. So a right page is never refused, and what is not read here the page still reports at 次へ.
*
* @param page - What the HUD reads of it (`filterMarkdown`).
*/
function valuesProblems(page) {
	if (!page.includes("values") || READ_ANOTHER_WAY.test(page)) return [];
	const problems = [];
	const room = {
		left: MOST_VALUES,
		isSaid: false
	};
	let before = { kind: "none" };
	let block;
	for (const line of [...page.replace(/\n+$/, "").split("\n"), void 0]) {
		if (block) {
			if (line !== void 0 && !closes(block, line)) {
				block.lines.push(line);
				continue;
			}
			if (block.language === "values") problems.push(...blockProblems(block.lines, before, room));
			else before = asBefore(block);
			block = void 0;
			continue;
		}
		if (line === void 0) break;
		if (!/[^ \t]/.test(line)) continue;
		const [, mark, info = ""] = /^(`{3,})([^`]*)$/.exec(line) ?? [];
		if (mark !== void 0) {
			block = {
				mark,
				language: /^\s*(\S*)/.exec(info)?.[1] ?? "",
				lines: []
			};
			continue;
		}
		if (mayTakeFencesIn(line)) break;
		before = /^\S/.test(line) ? { kind: "none" } : { kind: "unknown" };
	}
	return problems;
}
/** Another fence, a tag outside of a code span or a link definition: what stands at column 0 below may be a part of it. */
function mayTakeFencesIn(line) {
	if (/`{3}|~{3}|\\`|^\s*\[(?:[^\]]*$|.*\]:)/.test(line)) return true;
	return /<[A-Za-z!?/]/.test(line.replace(/`[^`]*`/g, ""));
}
function closes(block, line) {
	const [, mark] = /^ {0,3}(`{3,}) *$/.exec(line) ?? [];
	return mark !== void 0 && mark.length >= block.mark.length;
}
function asBefore({ language, lines }) {
	if (DRAWN.test(language)) return { kind: "unknown" };
	const code = lines.join("\n");
	return {
		kind: "code",
		rows: code === "" ? 0 : code.replace(/\n$/, "").split("\n").length
	};
}
/** The faults of one values block. ROOM: how many values the page still takes, and whether it said that there are more. */
function blockProblems(lines, before, room) {
	const problems = [];
	const rows = [];
	let target;
	let hasSource = false;
	let isWrong = false;
	let isFirst = true;
	for (const [at, raw] of lines.entries()) {
		const entry = raw.trim();
		if (entry === "") continue;
		const [, link] = isFirst && /^@\s+(.+)$/.exec(entry) || [];
		isFirst = false;
		const [, row] = /^([0-9]+):[ \t]+./.exec(entry) ?? [];
		if (link !== void 0) {
			target = link.replace(/[?#].*$/, "");
			isWrong = !BLOB_URL.test(target);
			if (isWrong) problems.push(`values: "@ ${target}" is not a GitHub blob URL`);
		} else if (/^source:\s*(?:run|test|example)$/.test(entry)) hasSource = true;
		else if (row === void 0 || Number(row) > Number.MAX_SAFE_INTEGER) problems.push(`values: line ${at + 1} is not "<row>: <text>"`);
		else if (Number(row) === 0) problems.push("values: row 0 is not a row (rows count from 1)");
		else rows.push(Number(row));
	}
	if (rows.length > 0 && !hasSource) problems.push("values: no source line (source: run | test | example)");
	if (target === void 0 && before.kind === "none") problems.push("values: no code block before it");
	if (isWrong || target === void 0 && before.kind !== "code") return problems;
	if (rows.length > room.left && !room.isSaid) {
		problems.push(`values: more than ${MOST_VALUES} entries`);
		room.isSaid = true;
	}
	const taken = rows.slice(0, room.left);
	room.left -= taken.length;
	if (target === void 0 && before.kind === "code") {
		for (const row of taken) if (row > before.rows) problems.push(`values: row ${row} is past the block's ${before.rows} rows`);
	}
	return problems;
}
// src/ask/step.ts
var isStepKind = (word) => word === "pause" || word === "note" || word === "explain";
/** The words of the step, as the user would type them behind `dw`. */
var wordsOf = ({ kind, args }) => [kind, ...args].join(" ");
/**
* Reads the words behind --then before the Dialog opens. Ends the command with 2 for a step that 次へ could not run: said now,
* while the user has not read for it (issue 172).
*/
async function preparedStep(dw, command, words) {
	const [kind, ...args] = words;
	if (kind === "note" && opensCode(args)) throw new Exit(2, "dw wait-user: --then note cannot open code. Fix: after the wait, run dw act before dw note --code.");
	if (command !== "wait-user" || !isStepKind(kind)) throw new Exit(2, notAStep(words.join(" ")));
	M(kind).with("note", () => refuseWhenOff(dw, "dw wait-user --then note", "note")).with("explain", () => refuseWhenOff(dw, "dw wait-user --then explain", "explainer")).with("pause", () => refuseWhenBothOff(dw, "dw wait-user --then pause", args.includes("--no-page"))).exhaustive();
	const source = await stepSource(dw, {
		kind,
		args,
		wasFile: false
	}, {
		words: "Fix: correct the step.\n",
		source: `Fix: correct the step, or give its text inline: --then ${kind} - <<'MD'.\n`
	});
	if (source === void 0) throw new Exit(2);
	if (source === "-" && isatty(0)) throw new Exit(2, `dw wait-user: --then ${kind} - needs redirected input. Fix: use a pipe, a heredoc or a Markdown file.`);
	const input = source === "-" ? await stepInput(kind) : "none";
	if (kind === "explain") checkPage(dw, source, input);
	return {
		kind,
		args,
		source,
		wasFile: isFile(source),
		input
	};
}
var notAStep = (words) => `dw wait-user: --then takes pause, note or explain, not "${words}".\nFix: run it after the answer yourself.`;
/**
* What the step gets on its standard input.
*
* A page that comes from a file (a heredoc is one in zsh and in macOS's bash) is read now, for `checkPage`, and handed on.
* A pipe is left to the step: its writer may never end.
*/
async function stepInput(kind) {
	let isFileGiven = false;
	works(() => isFileGiven = fstatSync(0).isFile());
	return kind === "explain" && isFileGiven ? await readStandardInput() ?? "given" : "given";
}
/** Options that clear, rebuild, hide, show or read progress, and a second --then: no prepared step takes them. */
var NOT_PREPARED = /* @__PURE__ */ new Set([
	"--clear",
	"--clear-code",
	"--rebuild",
	"--hide",
	"--show",
	"--then",
	"--progress"
]);
/** The options that take a value, by the command they belong to. */
var VALUED$1 = {
	note: /* @__PURE__ */ new Set([
		"--title",
		"--anchor",
		"--width",
		"--step",
		"--replace",
		"--place",
		"--planned",
		"--step-key",
		"--step-expect"
	]),
	explain: /* @__PURE__ */ new Set([
		"--title",
		"--page",
		"--record",
		"--over"
	])
};
var FLAGS = {
	note: /* @__PURE__ */ new Set([
		"--keep",
		"--no-anchor",
		"--first"
	]),
	explain: /* @__PURE__ */ new Set(["--replace", "--back"])
};
/**
* Checks a step's own words, and gives its source: `-`, a file, a Note's text, '' for a Pause. Undefined for a step that
* cannot run as given, once that was said.
*
* The words are read as dw note and dw explain read them: a word an option takes as its value is never an option or the
* source. The form of a page's --page is left to dw explain. Called before the Dialog opens, and again at 次へ, right before
* the step starts: a file gone since then is no Note that shows its name (issue 172).
*
* @param fix - The line that says what to do: for a step whose words cannot run, and for one whose source cannot.
*/
async function stepSource(dw, step, fix) {
	const { kind, args } = step;
	if (kind === "pause") return await isTaken$1(dw, () => pauseArguments(dw, args)) ? "" : void 0;
	const refuse = (why, what) => {
		dw.err(`dw wait-user: --then ${kind} cannot run as given: ${why}.\n${what}`);
	};
	let source = "";
	for (let at = 0; at < args.length; at++) {
		const word = args[at];
		if (NOT_PREPARED.has(word)) {
			dw.err(`${notAStep(wordsOf(step))}\n`);
			return;
		}
		if (word === "--local") {
			const [url, file] = [args[at + 1], args[at + 2]];
			if (file === void 0) return refuse("--local needs a GitHub blob URL and a local file", fix.words);
			if (!await isTaken$1(dw, () => localPair(dw, url, file))) return refuse("the --local pair above cannot be read", fix.words);
			at += 2;
		} else if (kind === "note" && (word === "--in" || word === "--match")) return refuse(`${word} goes with --code, which a prepared Note does not take`, fix.words);
		else if (VALUED$1[kind].has(word)) {
			const value = args[++at];
			if (!value) return refuse(`${word} needs a value`, fix.words);
			if (word === "--planned" && !isFile(value)) return refuse(`no such file: ${value}`, fix.words);
		} else if (!FLAGS[kind].has(word)) {
			const unknown = kind === "note" ? unknownOption(word) : void 0;
			if (unknown !== void 0) return refuse(unknown, fix.words);
			source = word;
		}
	}
	const refusal = kind === "note" ? noteOptionsRefusal(noteAsk(dw, args)) : void 0;
	if (refusal !== void 0) return refuse(refusal, fix.words);
	if (source === "") return refuse("no source: neither its text, a file nor -", fix.source);
	if (source !== "-" && !isFile(source) && (kind === "explain" || step.wasFile || looksLikeFile(source))) return refuse(`no such file: ${source}`, fix.source);
	return source;
}
/** Whether a check lets the words through. What it refuses them with is said. */
async function isTaken$1(dw, check) {
	return await contained(() => {
		check();
		return 0;
	}, dw.err) === 0;
}
/**
* Whether a Note's source that is no file names one: a line that ends in .md and holds no white space (next.md), or begins
* with / (drafts are kept in a Record's folder, whose name has spaces). Any other source is the Note's text, as dw note
* reads it, also a line such as `# README.md`.
*/
var looksLikeFile = (source) => !source.includes("\n") && source.endsWith(".md") && (!/\s/.test(source) || source.startsWith("/"));
/**
* Reads the audience markers and the values blocks of a prepared page, and ends the command with 2 for a page that dw
* explain would refuse or that would show with a problem (issue 80).
*/
function checkPage(dw, source, input) {
	const file = source === "-" ? void 0 : readText(source);
	const text = Buffer.isBuffer(input) ? input.toString("utf8") : file;
	if (text === void 0) return;
	const page = filterMarkdown(text, "hud");
	if (page.failed) {
		dw.err(problemLines("the page of --then explain", page.problems));
		throw new Exit(2, "Fix: correct the audience markers, then run the command again.");
	}
	const problems = valuesProblems(page.text);
	if (problems.length === 0) return;
	throw new Exit(2, `dw wait-user: the page of --then explain would show with ${problems.length} problem(s):\n${problems.map((one) => `  - ${one}\n`).join("")}Fix: correct the page, then run the command again. A values block stands right after its code block, and its rows count from 1 in that block; for a code link it starts with "@ <GitHub blob URL>".`);
}
/**
* Keeps a prepared Note's source that is a file with its Dialog, in ask-step-file (`<Dialog id> <source>`).
*
* Why: armed again with --wait after a message, the step still needs that file at 次へ, gone or not by then. A new Dialog
* without such a file removes the line of the Dialog it replaces; dw start and dw end remove the file. Called under
* .ask-lock by the dw that holds the open Dialog, before its Dialog or its waiter goes out, so a dw whose Dialog a newer one
* replaced never writes over the newer Dialog's line.
*/
function keepSource(dw, dialog, step) {
	const file = path.join(dw.paths.home, "ask-step-file");
	const line = `${dialog.id} ${step?.source ?? ""}`;
	const isNote = step?.kind === "note";
	if (isNote && step.wasFile) return works(() => replaceFile(file, line)) ? { wasFile: true } : "not kept";
	if (dialog.isNew) works(() => remove(file));
	return { wasFile: !dialog.isNew && isNote && readText(file) === line };
}
// src/ask/waiter.ts
var waiterFile = (dw) => path.join(dw.paths.home, "ask-waiter");
/**
* Says that this process waits for the Dialog. Gives the line it wrote; undefined when it cannot.
*
* Called under .ask-lock, for a new Dialog before the Dialog itself goes out: a Dialog the HUD showed before its waiter was there
* would find nobody waiting.
*/
function publishWaiter(dw, dialog) {
	const line = `${process.pid} ${dialog}`;
	return works(() => replaceFile(waiterFile(dw), line)) ? line : void 0;
}
/** Takes the line away again, for a Dialog that could not go out. Called under .ask-lock. */
var withdrawWaiter = (dw) => void works(() => remove(waiterFile(dw)));
/**
* Takes this process's own line away: from here on the HUD sends a press as a message. The caller looks for the answer once
* more after it, so a press that came while the line was there is never lost.
*
* Under the lock that a dw publishes its Dialog and its line under: without it, the line could be another dw's by the time it
* is removed. A lock that is not had leaves the line: the HUD takes a line whose process is gone for nobody waiting.
*
* @param line - What `publishWaiter` gave; undefined for a wait whose Dialog was replaced before it began.
*/
async function releaseWaiter(dw, line) {
	if (line === void 0) return;
	const lock = await holdLock(dw, path.join(dw.paths.home, ".ask-lock"), {
		wait: 2,
		quiet: true
	});
	if (!lock) return;
	try {
		if (firstLine$1(waiterFile(dw)) === line) withdrawWaiter(dw);
	} finally {
		lock.release();
	}
}
// src/ask/dialog.ts
/** How long a dw waits for another one that opens a Dialog. */
var LOCK_S = 5;
/** The Dialog as the HUD reads it from ask.json. */
function askJson(id, dialog) {
	const { text, ok, no, icon, buttons, anchor = null, next, forPage, grantsNote } = dialog;
	const shown = {
		id,
		text,
		ok,
		no,
		icon,
		buttons,
		line: dialog.kind === "ask" ? `${icon} 確認待ち：${text}（HUDの ${ok}／${no} で答えてください）` : `${icon} あなたの番：${text}（終わったらHUDの「${ok}」）`,
		anchor,
		...next && { read: true },
		...forPage && { page: true },
		...grantsNote && { grants: "note.on" }
	};
	return `${JSON.stringify(shown, null, 2)}\n`;
}
/** Ends the command for a Dialog of a step whose session does not own the walkthrough (issue 185). */
function refuseStepOfAnother(dw) {
	const owner = ownerOfAnother(dw);
	if (owner !== void 0) throw new Exit(2, anotherSessionRefused("wait-user", "--then", owner, { letGo: false }));
}
/** Holds the lock of the Dialog's files, or ends the command: a dw opens its Dialog and its waiter at once. */
async function holdDialogFiles(dw) {
	const lock = await holdLock(dw, path.join(dw.paths.home, ".ask-lock"), { wait: LOCK_S });
	if (!lock) throw new Exit(1);
	return lock;
}
/**
* Puts a new Dialog on the HUD, with this process as its waiter.
*
* Its order is what the HUD relies on: the waiter before the Dialog, as the HUD reads both without the lock. A Dialog that cannot
* go out leaves the open one its kept file (issue 185).
*/
async function openDialog(dw, dialog, step) {
	const { home } = dw.paths;
	const id = `${Math.floor(dw.now() / 1e3)}-${process.pid}`;
	const part = partOf(path.join(home, "ask.json"));
	const drop = () => void works(() => remove(part));
	const forget = dw.onExit(drop);
	let waiter;
	try {
		if (!works(() => writeFileSync(part, askJson(id, dialog)))) die(`the question could not be written to ${home}/ask.json`);
		const lock = await holdDialogFiles(dw);
		try {
			if (step) refuseStepOfAnother(dw);
			waiter = publish$1(dw, id, part, step);
		} finally {
			lock.release();
		}
	} finally {
		drop();
		forget();
	}
	logDialog(dw, dialog);
	const { kind, ok, no, next, grantsNote } = dialog;
	return {
		dialog: {
			id,
			kind,
			ok,
			no,
			next,
			...grantsNote && { grantsNote }
		},
		waiter
	};
}
/** Puts the written Dialog PART, its waiter and what goes with them in place. Gives the waiter's line. Under the lock. */
function publish$1(dw, id, part, step) {
	const { home, bridge } = dw.paths;
	const waiter = publishWaiter(dw, id);
	const giveUp = (reason) => {
		if (waiter !== void 0) withdrawWaiter(dw);
		return die(reason);
	};
	if (waiter === void 0) return giveUp(`the question could not be written to ${home}/ask-waiter`);
	if (keepSource(dw, {
		id,
		isNew: true
	}, step) === "not kept") giveUp(`the step's file could not be kept with its Dialog in ${home}/ask-step-file`);
	works(() => remove(path.join(bridge, "answered.json")));
	const statusDialog = path.join(bridge, "status-card");
	works(() => writeFileSync(statusDialog, id));
	if (!works(() => renameSync(part, path.join(home, "ask.json")))) {
		works(() => remove(statusDialog));
		giveUp(`the question could not be published to ${home}/ask.json`);
	}
	return waiter;
}
/**
* Takes the Dialog that is open away, whichever it is, with all that goes with it.
*
* A dw that waits for it ends by itself: 77 for a wait without a limit or with a step, 75 at its limit for another one.
* Called by dw act: the HUD shows no demonstration beside a Dialog, and another screen comes now.
*
* @throws Exit with 1 when another session has the walkthrough by now, or a file stays. Nothing is taken away for the first.
*/
async function withdrawDialog(dw) {
	const { home, bridge } = dw.paths;
	const lock = await holdDialogFiles(dw);
	try {
		if (ownerOfAnother(dw) !== void 0) die("another session has the walkthrough now: its Dialog stays");
		const files = [
			path.join(home, "ask.json"),
			path.join(home, "ask-waiter"),
			path.join(home, "ask-step-file"),
			path.join(bridge, "answered.json"),
			path.join(bridge, "status-card")
		];
		if (!works(() => remove(...files))) die("the open Dialog could not be taken away");
	} finally {
		lock.release();
	}
}
/** Writes the Dialog into the narration's log and the Record's journal. */
function logDialog(dw, { kind, text, icon, ok, no, buttons }) {
	const log = path.join(dw.paths.home, "narration.log");
	writes(log, dw.err, () => appendFileSync(log, `${clockTime(dw.now())} ${kind}: ${text}\n`));
	journal(dw, `${icon} ${text}（${[
		ok,
		no,
		...buttons
	].filter((label) => label !== "").join("／")}）`);
}
/**
* Makes this process the waiter of the Dialog that is open (--wait).
*
* Another dw may have opened its own Dialog since this one was read: that one keeps its waiter and its kept file. What the
* open Dialog kept of a prepared Note's file is read back into STEP.
*/
async function takeUpDialog(dw, dialog, isOpen, step) {
	const { home } = dw.paths;
	const lock = await holdDialogFiles(dw);
	try {
		if (step) refuseStepOfAnother(dw);
		if (!isOpen()) return {
			dialog,
			waiter: void 0
		};
		const kept = keepSource(dw, {
			id: dialog.id,
			isNew: false
		}, step);
		if (kept === "not kept") die(`the step's file could not be kept with its Dialog in ${home}/ask-step-file`);
		if (step) step.wasFile = kept.wasFile;
		return {
			dialog,
			waiter: publishWaiter(dw, dialog.id) ?? die(`the question could not be written to ${home}/ask-waiter`)
		};
	} finally {
		lock.release();
	}
}
// src/pluginVersion.ts
/**
* The version of the plugin in a folder. Called by dw doctor, and by a launch for the About window of the HUD.
*
* @param folder - The plugin's folder.
* @returns `version` of its .claude-plugin/plugin.json, or '?' when the file cannot be read or has none.
* @example
* pluginVersion('/plugins/desktop-walkthrough') // => '0.22.50'
*/
function pluginVersion(folder) {
	return textOf(readObject(path.join(folder, ".claude-plugin/plugin.json"))?.["version"]) || "?";
}
// src/session/timing.ts
var EVENTS = new Set("dw.start dw.hud dw.page dw.note dw.annotate dw.in dw.out hud.page hud.shown note.shown card.press mirror.sent side.sent side.look side.text prompt turn.start turn.end tool.start tool.end question.asked question.answered reply.first".split(" "));
var DETAILS = /* @__PURE__ */ new Set([
	"",
	"skill",
	"waiting",
	"other",
	"front",
	"keep",
	"step",
	"plain",
	"front problem",
	"ok read",
	"ok card",
	"no read",
	"no card"
]);
/**
* The tag of a walkthrough in the names of its files: eight hex digits (FNV-1a, 32 bits, of session and generation).
*
* `timingTag` in hooks/timing.ts computes the same. The log holds neither id.
*/
function timingTag(session, generation) {
	let hash = 2166136261;
	for (const byte of Buffer.from(`${session}\n${generation}`, "utf8")) hash = Math.imul(hash ^ byte, 16777619) >>> 0;
	return hash.toString(16).padStart(8, "0");
}
/**
* Writes one line of `dw`'s own. Never fails its caller and never waits: no link is followed, and a pipe put under the
* name does not hold `dw` up. Without a log (outside a walkthrough) it does nothing.
*
* @param at - When it happened, in ms; now when left out.
*/
function timingMark(dw, event, detail = "", at) {
	if (!isFolder(dw.paths.timing)) return;
	const { O_WRONLY, O_APPEND, O_CREAT, O_NONBLOCK, O_NOFOLLOW } = constants$1;
	works(() => {
		const flags = O_WRONLY | O_APPEND | O_CREAT | O_NONBLOCK | O_NOFOLLOW;
		const file = openSync(path.join(dw.paths.timing, "dw.tsv"), flags, 384);
		try {
			if (fstatSync(file).isFile()) writeSync(file, `${Math.round(at ?? dw.now())}\t${event}\t${detail}\n`);
		} finally {
			closeSync(file);
		}
	});
}
/** Writes `dw.in` as a command of a walkthrough begins. Called by the dispatcher, and by `timingBegin` for dw go. */
function timingCommandBegin(dw, at) {
	if (!isFolder(dw.paths.timing)) return;
	dw.call.timing = "running";
	timingMark(dw, "dw.in", "", at);
}
/** Writes `dw.out` for a command that is counted as running. Called at the end of the call, however it ends. */
function timingCommandEnd(dw) {
	if (dw.call.timing !== "running") return;
	dw.call.timing = "off";
	timingMark(dw, "dw.out");
}
/** A Dialog is on screen: `dw` does not run while the user reads. Called once the Dialog is there. */
function timingUserAway(dw) {
	if (dw.call.timing !== "running") return;
	dw.call.timing = "user";
	timingMark(dw, "dw.out");
}
/** The user answered, pressed Stop, or the time limit came: `dw` runs again until the command ends. */
function timingUserBack(dw) {
	if (dw.call.timing !== "user") return;
	dw.call.timing = "running";
	timingMark(dw, "dw.in");
}
/**
* Writes that the page of a dw explain came on screen, at the moment the HUD left as the time of a mark.
*
* The HUD leaves `timing/pages/<build>.in` as it hands the build to the page's web view and `timing/pages/<build>` at its
* first render. Both go here. Without a render mark there is no line: a page rewritten while the reader is on another
* one renders nothing. Called once dw explain has ended its work.
*
* @param place - `back` for a page behind the app's window, which is not on screen.
* @param report - The path of the HUD's report of this build: its name is the build's id.
* @param status - What dw explain ends with; 1 is a page with a problem, which the user reads too.
*/
async function timingPageShown(dw, place, report, status) {
	const build = path.basename(report, ".json");
	if (!/^[0-9A-Fa-f-]{1,64}$/.test(build)) return;
	const pages = path.join(dw.paths.timing, "pages");
	const rendered = path.join(pages, build);
	if (place === "front" && status === 1 && isFolder(pages)) for (let look = 0; look < 40 && !isThere(rendered); look++) await dw.sleep(50);
	const at = writtenAt(rendered);
	const handed = writtenAt(`${rendered}.in`);
	works(() => remove(rendered, `${rendered}.in`));
	if (place !== "front" || at === void 0) return;
	if (handed !== void 0) timingMark(dw, "hud.page", "", handed);
	timingMark(dw, "dw.page", status === 1 ? "front problem" : "front", at);
}
/**
* Starts the log of a walkthrough. Called by dw start under bridge.lock, once the session is named the owner: the folder
* then appears to the new owner's Bridge alone.
*
* @param began - When dw go or dw start began, in ms.
*/
function timingBegin(dw, began, session, generation) {
	const { timing } = dw.paths;
	if (isThere(path.join(timing, "walkthrough")) || isThere(path.join(timing, "dw.tsv"))) {
		dw.err(`dw: the timing log of the walkthrough before is still in ${timing}: this walkthrough keeps none\n`);
		return;
	}
	works(() => rmSync(timing, {
		recursive: true,
		force: true
	}));
	if (!works(() => mkdirSync(timing, {
		recursive: true,
		mode: 448
	}))) return;
	works(() => chmodSync(timing, 448));
	works(() => writeFileSync(path.join(timing, "walkthrough"), timingTag(session, generation), { mode: 384 }));
	timingMark(dw, "dw.start", "", began);
	timingCommandBegin(dw, began);
}
/**
* Moves the log into the Record it belongs to, or removes it when it belongs to none. False only when it is still there.
*
* A log of a Record is never thrown away: one that the Record cannot take is kept beside the state, and that is said.
* Called by dw start and dw end under bridge.lock, before the Record's name is forgotten.
*/
function timingArchive(dw) {
	const { timing, home } = dw.paths;
	if (!isFolder(timing)) return true;
	works(() => rmSync(path.join(timing, "pages"), {
		recursive: true,
		force: true
	}));
	const record = recordDir(dw);
	const [first] = timingLines(timing);
	if (record === void 0 || first === void 0) {
		works(() => rmSync(timing, {
			recursive: true,
			force: true
		}));
		return true;
	}
	const name = folderTime(Math.floor(first.at / 1e3) * 1e3);
	let kept = path.join(record, "timing", name);
	for (let n = 2; isThere(kept); n++) kept = path.join(record, "timing", `${name}-${n}`);
	const move = (to) => works(() => {
		mkdirSync(path.dirname(to), { recursive: true });
		renameSync(timing, to);
	});
	if (move(kept)) return true;
	for (const aside of [path.join(home, "timing-unfiled", `${name}-${process.pid}`), `${timing}.unfiled-${name}-${process.pid}`]) {
		if (!move(aside)) continue;
		dw.err(`dw: the timing log could not be moved into the record (${record}/timing): it is kept in ${aside}\n`);
		return true;
	}
	dw.err(`dw: the timing log could not be moved into the record (${record}/timing) nor aside: it stays in ${timing}\n`);
	return false;
}
/**
* The lines of a log in the order they happened. Only a line with a time, an event and a detail of the closed lists
* passes: whatever else got into a file is not printed.
*/
function timingLines(folder) {
	const text = (name) => {
		const found = readPlain(path.join(folder, name));
		return found.kind === "read" ? found.bytes.toString("utf8") : "";
	};
	const files = ["dw.tsv", "hud.tsv"];
	const [, tag] = /^([0-9a-f]{8})\s*$/.exec(text("walkthrough")) ?? [];
	if (tag) files.push(...turnFiles(folder, tag));
	const lines = [];
	for (const line of files.flatMap((name) => text(name).split("\n"))) {
		const [at = "", event = "", detail = "", ...more] = line.split("	");
		if (line.split("	").length !== 3 || more.length > 0 || !/^[0-9]{1,15}$/.test(at)) continue;
		if (EVENTS.has(event) && DETAILS.has(detail)) lines.push({
			at: Number(at),
			event,
			detail
		});
	}
	return lines.toSorted((one, other) => one.at - other.at);
}
/** The Bridge's files of one walkthrough. A turn goes on in <turn>-1.tsv, <turn>-2.tsv…, read in that order. */
function turnFiles(folder, tag) {
	const order = (name) => {
		const turn = name.slice(`turn-${tag}-`.length, -4);
		const [, first, part] = /^([0-9]+-[0-9]+)(?:-([0-9]+))?$/.exec(turn) ?? [];
		return first === void 0 ? [turn, 0] : [first, Number(part ?? 0)];
	};
	let names = [];
	works(() => names = readdirSync(folder));
	return names.filter((name) => name.startsWith(`turn-${tag}-`) && name.endsWith(".tsv")).toSorted().toSorted((one, other) => {
		const [a, partA] = order(one);
		const [b, partB] = order(other);
		return a < b ? -1 : a > b ? 1 : partA - partB;
	});
}
// src/hud/app.ts
/**
* The program to start the HUD with: the one in StatusHUD.app beside the built program, made first when it is not there or
* is of another program, Info.plist or icon.
*
* Why: macOS gives a notification with buttons, an icon and the details of the About window to an app alone. The app holds
* a copy, so every caller of a windowless mode goes on with the built program. Called by a launch, under build.lock.
*
* @param program - The built program, `<state>/bin/<12 characters>/StatusHUD`.
* @returns
* - the program inside the app
* - `program` itself for a folder of sources without an Info.plist, or when the app could not be made, which is said
* @example
* await hudAppProgram(dw, '/state/bin/0123456789ab/StatusHUD')
* // => '/state/bin/0123456789ab/StatusHUD.app/Contents/MacOS/StatusHUD'
*/
async function hudAppProgram(dw, program) {
	const sources = path.join(dw.paths.plugin, "hud");
	const info = path.join(sources, "Info.plist");
	if (!isFile(info)) return program;
	const app = `${program}.app`;
	const inApp = path.join(app, "Contents/MacOS/StatusHUD");
	const part = `${program}.part.${process.pid}`;
	const forget = dw.onExit(() => removeFolder(part));
	try {
		const contents = [
			[program, "MacOS/StatusHUD"],
			[info, "Info.plist"],
			...resources(path.join(sources, "Resources"))
		];
		const digest = contentsDigest(contents);
		if (isProgram(inApp) && firstLine$1(`${app}.sources`) === digest) return inApp;
		removeFolder(part);
		for (const [from, to] of contents) {
			const file = path.join(part, "StatusHUD.app/Contents", to);
			mkdirSync(path.dirname(file), { recursive: true });
			copyFileSync(from, file);
		}
		const signed = await dw.run(dw.tools.CODESIGN_BIN, [
			"--force",
			"--sign",
			"-",
			path.join(part, "StatusHUD.app")
		], {
			stderr: "pipe",
			stdout: "ignore"
		});
		if (signed.status !== 0) throw new Error(signed.stderr.trim() || `codesign ended with ${signed.status}`);
		remove(`${app}.sources`);
		removeFolder(app);
		renameSync(path.join(part, "StatusHUD.app"), app);
		writeFileSync(`${app}.sources`, `${digest}\n`);
		return inApp;
	} catch (error) {
		dw.err(`dw: ${app} could not be made (${reasonOf$1(error)}): the HUD runs without its icon and buttons on notifications\n`);
		return program;
	} finally {
		works(() => removeFolder(part));
		forget();
	}
}
/** Lets the next launch make the app of a program anew. Called when a HUD did not start in it. */
function forgetHudApp(program) {
	works(() => remove(`${program}.app.sources`));
}
var removeFolder = (folder) => rmSync(folder, {
	recursive: true,
	force: true
});
/** The files of hud/Resources and their places in the app: the icon, as `actool` made it from hud/AppIcon.icon. */
function resources(folder) {
	if (!isFolder(folder)) return [];
	return readdirSync(folder).filter((name) => !name.startsWith(".")).toSorted().map((name) => [path.join(folder, name), `Resources/${name}`]);
}
/** The digest of everything that goes into the app, by the bytes: two plugins with one HUD can have two icons. */
function contentsDigest(contents) {
	const digest = createHash("md5");
	for (const [from, to] of contents) digest.update(`${to}\n`).update(readFileSync(from));
	return digest.digest("hex");
}
// src/hud/assets.ts
/**
* Puts in place what the HUD shows and plays besides its own code: the effects page, the Note's warm page, the page the
* Code preview draws a file in, and the sounds.
*
* The pages come from the plugin, so the HUD and its pages are of one version. The Mirror's page is `launchHud`'s. Called
* by `launchHud` under build.lock: two versions' launches never render the sounds into one folder.
*/
async function prepareAssets(dw) {
	const { explain, home, plugin } = dw.paths;
	mkdirSync(explain, { recursive: true });
	mkdirSync(path.join(home, "mirror"), { recursive: true });
	works(() => copyFileSync(path.join(plugin, "explainer/effects.html"), path.join(explain, "effects.html")));
	const warm = path.join(explain, "note-preload.html");
	if (plainOrAbsent(warm)) works(() => {
		const page = readFileSync(path.join(plugin, "explainer/note.html"), "utf8");
		writeFileSync(warm, page.replace("<!--DW_DATA-->", "{ \"id\": \"\", \"markdown\": \"\" }"));
	});
	const code = path.join(explain, "code.html");
	if (plainOrAbsent(code)) works(() => copyFileSync(path.join(plugin, "explainer/code.html"), code));
	await prepareSounds(dw);
}
/**
* Renders the sounds when they are missing or came from another script.
*
* sounds/synth.sources keeps the MD5 of the script they came from: a file's time cannot tell two versions apart (issue
* 192). A render that fails leaves the sounds before it. Without them the HUD is silent, and everything else works.
*/
async function prepareSounds(dw) {
	const { home, plugin } = dw.paths;
	const script = path.join(plugin, "sounds/synth.py");
	const sounds = path.join(home, "sounds");
	const part = path.join(home, "sounds.part");
	const log = path.join(home, "sounds-build.log");
	const there = () => isFile(path.join(sounds, "sounds.json"));
	let digest = "";
	works(() => digest = createHash("md5").update(readFileSync(script)).digest("hex"));
	if (digest !== "" && there() && readWord(path.join(sounds, "synth.sources")) === digest) return;
	const python = dw.tools.PYTHON_BIN;
	if (!isProgram(python)) die(`missing executable: ${python} (check scripts/tools)`);
	works(() => rmSync(part, {
		recursive: true,
		force: true
	}));
	let rendered = false;
	if (digest !== "") {
		const { status, stderr } = await dw.run(python, [
			"-I",
			script,
			part
		], {
			stdout: "ignore",
			stderr: "pipe"
		});
		works(() => writeFileSync(log, stderr));
		rendered = status === 0 && works(() => writeFileSync(path.join(part, "synth.sources"), `${digest}\n`));
	}
	if (rendered) {
		works(() => {
			rmSync(sounds, {
				recursive: true,
				force: true
			});
			renameSync(part, sounds);
		});
		return;
	}
	works(() => rmSync(part, {
		recursive: true,
		force: true
	}));
	dw.err(`dw: note: the sounds could not be rendered (see ${log}): the HUD ${there() ? "plays the ones it had" : "stays silent"}\n`);
}
// src/hud/sources.ts
/** swiftc's flags for the HUD. They count in its digest, so a `dw` with another target or flag builds it again. */
var HUD_SWIFTC_FLAGS = [
	"-O",
	"-wmo",
	"-num-threads",
	"4",
	"-target",
	"arm64-apple-macos26.0",
	"-swift-version",
	"5"
];
/** The name of the file in hud/ that says why the HUD wants the microphone (issue 323). */
var INFO = "Info.plist";
/**
* swiftc's flags that put a folder's Info.plist into the program itself, as the HUD is no .app; none for a folder without one.
*
* macOS reads the text of its question about the microphone there. Called by dw's build and by that of the checks. The
* path is no part of the digest: `swiftSourcesDigest` counts the file.
*/
function infoFlags(folder) {
	const info = path.join(folder, INFO);
	if (!isFile(info)) return [];
	return [
		"-sectcreate",
		"__TEXT",
		"__info_plist",
		info
	].flatMap((word) => ["-Xlinker", word]);
}
var md5 = (bytes) => createHash("md5").update(bytes).digest("hex");
/**
* The digest of what a program is built from: the MD5 of its flags and of the names and contents of the folder's
* *.swift and its Info.plist. The folder's own path does not count. Undefined when a file cannot be read.
*
* Called for the HUD and for the Handout's renderer (issues 178, 192).
*/
function swiftSourcesDigest(folder, flags) {
	let sums = "";
	return works(() => {
		const all = readdirSync(folder).filter((name) => !name.startsWith("."));
		if (!all.some((name) => name.endsWith(".swift"))) throw new Error("no sources");
		const names = all.filter((name) => name.endsWith(".swift") || name === INFO);
		names.sort((one, other) => Buffer.compare(Buffer.from(one), Buffer.from(other)));
		sums = names.map((name) => `${md5(readFileSync(path.join(folder, name)))} ${name}`).join("\n");
	}) ? md5(`${flags.join(" ")}\n${sums}\n`) : void 0;
}
// src/hud/program.ts
/** Programs that started no HUD for this long go: Claude Code keeps an older version of the plugin as long. */
var UNUSED_MS = 12096e5;
/** Where the HUD of this version's sources belongs; undefined when their digest cannot be taken. */
function hudProgram(dw) {
	const digest = swiftSourcesDigest(path.join(dw.paths.plugin, "hud"), HUD_SWIFTC_FLAGS);
	if (digest === void 0) return void 0;
	return {
		file: path.join(dw.paths.home, "bin", digest.slice(0, 12), "StatusHUD"),
		digest
	};
}
/**
* Whether a program was built from the sources and flags of the digest.
*
* A file's time cannot tell two checkouts' sources apart (issue 178): `<program>.sources` has to be there, no older than
* the program, and hold the digest.
*/
function isBuiltFrom(program, digest) {
	const sources = `${program}.sources`;
	if (!isProgram(program) || !isFile(sources)) return false;
	return statSync(program).mtimeMs <= statSync(sources).mtimeMs && firstLine$1(sources) === digest;
}
/** This version's HUD when it is built. */
function builtHud(dw) {
	const program = hudProgram(dw);
	return program && isBuiltFrom(program.file, program.digest) ? program : void 0;
}
/**
* The digest of the program of the HUD that runs, from the line that its launch wrote into hud.sources; '' when none
* runs or the line is another HUD's. Called before the Mirror's page is copied and before old programs go.
*/
function runningHudDigest(dw) {
	if (!hudAlive(dw)) return "";
	const found = readPlain(path.join(dw.paths.home, "hud.sources"));
	if (found.kind !== "read") return "";
	const [pid, digest = ""] = found.bytes.toString("utf8").split("\n", 1)[0].split(" ");
	return pid === readWord(path.join(dw.paths.home, "hud.pid")) ? digest : "";
}
/**
* A HUD program that is there now, for a caller that builds nothing in the middle of a demonstration: this version's, else
* the one the HUD on screen runs, else this version's though a source changed while it was built. Undefined with none.
*
* Why the second: /reload-plugins brings a new `dw` and leaves the HUD and its program until dw go. The process itself says
* which one: hud.sources has no line for a HUD whose source changed while it was built.
*/
async function hudProgramThere(dw) {
	const own = hudProgram(dw);
	if (own && isBuiltFrom(own.file, own.digest)) return own.file;
	return (hudAlive(dw) ? await programOfRunningHud(dw) : void 0) ?? (own && isProgram(own.file) ? own.file : void 0);
}
async function programOfRunningHud(dw) {
	const command = await processField(dw, "command", readWord(path.join(dw.paths.home, "hud.pid")));
	const bin = `${path.join(dw.paths.home, "bin")}/`;
	const [, name] = command.split(bin);
	if (name === void 0 || !name.includes("StatusHUD")) return void 0;
	const program = `${bin}${name.slice(0, name.indexOf("StatusHUD"))}StatusHUD`;
	return isProgram(program) ? program : void 0;
}
/**
* Whether a HUD program knows a windowless mode such as `--windows-over`.
*
* One built before the mode would take the flag for no state folder and start a second HUD, so it is never run with it.
*/
function knowsMode(program, mode) {
	return works(() => {
		if (!readFileSync(program).includes(mode)) throw new Error("unknown mode");
	});
}
/**
* Builds a program from a folder's *.swift, beside its digest. The log says why it did not.
*
* It is built under another name and renamed into place, so a build that is cut off leaves the program before it. The
* digest is taken before swiftc reads the sources and again after: when they differ, a source changed meanwhile, no
* digest is written, and the next look builds again. Called under the build lock of the program.
*/
async function buildSwift(dw, program, log, folder, flags) {
	const sources = `${program}.sources`;
	const part = `${program}.part.${process.pid}`;
	const note = (text) => void works(() => writeFileSync(log, text, { flag: "a" }));
	works(() => writeFileSync(log, ""));
	if (!plainOrAbsent(program)) {
		works(() => remove(sources));
		note(`${program} is not a plain file: remove it, then build again\n`);
		return { kind: "notPlain" };
	}
	const digest = swiftSourcesDigest(folder, flags);
	if (digest === void 0) {
		note(`the digest of ${folder}/*.swift could not be taken (md5)\n`);
		return { kind: "noDigest" };
	}
	const forget = dw.onExit(() => remove(part));
	try {
		const files = readdirSync(folder).filter((name) => name.endsWith(".swift") && !name.startsWith("."));
		const built = await dw.run(dw.tools.SWIFTC_BIN, [
			...flags,
			...infoFlags(folder),
			...files.toSorted().map((name) => path.join(folder, name)),
			"-o",
			part
		], {
			stderr: "pipe",
			stdout: "inherit"
		});
		note(built.stderr);
		if (built.status !== 0) {
			const what = `${dw.tools.SWIFTC_BIN || "swiftc"} ended with status ${built.status}`;
			if (built.stderr === "") note(`${what}${built.status === 127 ? ": there is no such program" : ""}\n`);
			return { kind: "failed" };
		}
		works(() => remove(sources));
		try {
			renameSync(part, program);
		} catch (error) {
			note(`${reasonOf$1(error)}: ${program} could not be put in place\n`);
			return { kind: "failed" };
		}
	} finally {
		works(() => remove(part));
		forget();
	}
	const after = swiftSourcesDigest(folder, flags);
	if (after === void 0) {
		note(`the digest of ${folder}/*.swift could not be taken again after the build (md5)\n`);
		return { kind: "noDigestAfter" };
	}
	if (after !== digest) return { kind: "built" };
	if (works(() => writeFileSync(sources, `${digest}\n`))) return { kind: "built" };
	note(`${sources} could not be written\n`);
	return { kind: "digestNotWritten" };
}
/**
* This version's HUD, built first when it is not there; undefined, with the reason said, when that fails.
*
* The lock and the log lie beside the program: another version's build, which a session start leaves in the background
* for about 30 s, holds up no launch of this one, and a second `dw` that wants this program waits and takes it (issues
* 209, 223). Called by dw build and dw go, by a launch, and by the commands that need one of the HUD's modes.
*/
async function buildHud(dw) {
	const sources = path.join(dw.paths.plugin, "hud");
	const failed = (what, fix) => void dw.err(`dw: ${what}\nFix: ${fix}\n`);
	const program = hudProgram(dw);
	if (!program) return failed(`the digest of ${sources}/*.swift could not be taken (md5)`, "check that the folder can be read, then run dw build again.");
	if (isBuiltFrom(program.file, program.digest)) return program;
	const folder = path.dirname(program.file);
	const log = path.join(folder, "build.log");
	dw.err("dw: this version's HUD is not built yet: building it first (about 30 s)\n");
	works(() => mkdirSync(path.join(dw.paths.home, "bin"), { recursive: true }));
	const tidy = await holdLock(dw, path.join(dw.paths.home, "bin/.tidy-lock"));
	if (!tidy) return void 0;
	const dated = works(() => {
		mkdirSync(folder, { recursive: true });
		utimesSync(folder, /* @__PURE__ */ new Date(), /* @__PURE__ */ new Date());
	});
	tidy.release();
	if (!dated) return failed(`the folder of the HUD's program could not be made or dated: ${folder}`, "check its permissions and the space on the disk, then run dw build again.");
	const lock = await holdLock(dw, path.join(folder, "build.lock"), { wait: 120 });
	if (!lock) return void 0;
	try {
		if (isBuiltFrom(program.file, program.digest)) return program;
		return M(await buildSwift(dw, program.file, log, sources, HUD_SWIFTC_FLAGS)).with({ kind: "built" }, () => program).with({ kind: "noDigest" }, () => failed(`the digest of ${sources}/*.swift could not be taken (md5)`, "check that the folder can be read, then run dw build again.")).with({ kind: "failed" }, () => {
			const lines = (readText(log) ?? "").split("\n");
			const why = lines.find((line) => line.includes("error:")) ?? lines[0] ?? "";
			if (why !== "") dw.err(`${why}\n`);
			return failed(`full log: ${log}`, "correct the source and run dw build again.");
		}).with({ kind: "noDigestAfter" }, () => failed(`the HUD was built, but the digest of ${sources}/*.swift could not be taken again (md5)`, "check that the folder can be read, then run dw build again.")).with({ kind: "notPlain" }, () => failed(`${program.file} is not a plain file`, "remove it, then run dw build again.")).with({ kind: "digestNotWritten" }, () => failed(`the HUD was built, but ${program.file}.sources could not be written: every command would build it again`, "make that path a writable file, then run dw build again.")).exhaustive();
	} finally {
		lock.release();
	}
}
/**
* Takes away the programs that started no HUD for 14 days. This version's stays, and so does that of the HUD that runs.
*
* Not while a launch holds build.lock, which may have found its program a moment ago, or while a build dates its folder.
* Called by dw build.
*/
async function tidyHudPrograms(dw) {
	const { home } = dw.paths;
	const launch = await holdLock(dw, path.join(home, "build.lock"), {
		wait: 0,
		quiet: true
	});
	if (!launch) return;
	const tidy = await holdLock(dw, path.join(home, "bin/.tidy-lock"), {
		wait: 0,
		quiet: true
	});
	try {
		const mine = tidy ? hudProgram(dw) : void 0;
		if (!mine) return;
		const kept = /* @__PURE__ */ new Set([mine.digest.slice(0, 12), runningHudDigest(dw).slice(0, 12)]);
		for (const name of readdirSync(path.join(home, "bin"))) {
			const folder = path.join(home, "bin", name);
			if (!/^[0-9a-f]{12}$/.test(name) || kept.has(name) || !isFolder(folder)) continue;
			if (dw.now() - statSync(folder).mtimeMs > UNUSED_MS) rmSync(folder, {
				recursive: true,
				force: true
			});
		}
	} finally {
		tidy?.release();
		launch.release();
	}
}
// src/hud/launch.ts
/** How long a new HUD has for its first heartbeat. */
var HEARTBEAT_MS = 1e4;
/**
* Starts the HUD again when a walkthrough runs and its HUD is gone. False when its program could not be built: going on
* would build it again at every command.
*
* A HUD that the user quit from its settings stays closed until dw go. Called by every command that shows something.
*/
async function ensureHud(dw) {
	if (!isFile(path.join(dw.paths.bridge, "owner"))) return true;
	await syncMirrorPage(dw);
	if (hudAlive(dw)) return true;
	if (isFile(path.join(dw.paths.home, "hud-closed-by-user"))) {
		dw.err("dw: note: the user quit the HUD from its settings; it stays closed until 'dw go'\n");
		return true;
	}
	return M(await launchHud(dw, "join")).with({ kind: "up" }, () => {
		dw.err("dw: the HUD was not running: relaunched it\n");
		return true;
	}).with({ kind: "ended" }, { kind: "silent" }, () => true).with({ kind: "notBuilt" }, () => false).exhaustive();
}
/**
* Copies the Mirror's page when this version's differs from the one the HUD loads; the running HUD then loads it anew.
*
* Only for a HUD of this version's sources: a page and a HUD are made for each other (issue 98), and hud.sources says
* which HUD runs (issue 192). The look and the copy are made under build.lock, which a launch holds until its new HUD's
* first heartbeat (issue 209); held, the next command looks again.
*/
async function syncMirrorPage(dw) {
	const built = path.join(dw.paths.plugin, "packages/mirror/dist/index.html");
	const shown = path.join(dw.paths.home, "mirror/index.html");
	if (!isFile(built) || !isFolder(path.dirname(shown)) || sameBytes(built, shown)) return;
	const lock = await holdLock(dw, path.join(dw.paths.home, "build.lock"), {
		wait: 0,
		quiet: true
	});
	if (!lock) return;
	try {
		if (hudAlive(dw)) {
			const digest = runningHudDigest(dw);
			if (digest === "" || digest !== hudProgram(dw)?.digest) return;
		}
		works(() => copyFileSync(built, shown));
	} finally {
		lock.release();
	}
}
/**
* Starts the HUD, built first when this version's program is not there, and waits for its first heartbeat.
*
* It holds build.lock from its look at the program to that heartbeat: no other version launches a HUD, copies a page or
* takes a program away in between (issue 209), so the page a HUD starts with is the one made for it.
*
* @param why - `join` for a command that found no HUD: one that came up meanwhile is taken as it is. `own` for a start,
*   which has just quit the HUD before it: a HUD that came up meanwhile has another session's chat window, and goes.
*/
async function launchHud(dw, why) {
	const { home, plugin } = dw.paths;
	const state = (name) => path.join(home, name);
	mkdirSync(state("bin"), { recursive: true });
	const lock = await holdLock(dw, state("build.lock"), { wait: 120 });
	if (!lock) return { kind: "notBuilt" };
	try {
		if (hudAlive(dw)) {
			if (why === "join") return { kind: "up" };
			await quitHud(dw);
		}
		await prepareAssets(dw);
		const known = hudProgram(dw);
		const program = known && isBuiltFrom(known.file, known.digest) ? known : await buildHud(dw);
		if (!program) return { kind: "notBuilt" };
		works(() => utimesSync(path.dirname(program.file), /* @__PURE__ */ new Date(), /* @__PURE__ */ new Date()));
		const digest = firstLine$1(`${program.file}.sources`);
		works(() => copyFileSync(path.join(plugin, "packages/mirror/dist/index.html"), state("mirror/index.html")));
		works(() => remove(state("hud.alive"), state("place.json")));
		const inApp = await hudAppProgram(dw, program.file);
		let start = await startAndWait(dw, inApp, program.digest);
		if (inApp !== program.file && start.kind !== "up") {
			forgetHudApp(program.file);
			if (start.kind === "ended" && start.hasFailed) {
				start = await startAndWait(dw, program.file, program.digest);
				if (start.kind === "up") dw.err("dw: the HUD did not start in StatusHUD.app: it runs without its icon and buttons on notifications\n");
			}
		}
		if (start.kind !== "up") return start;
		nameHudSources(dw, start.pid, digest);
		timingMark(dw, "dw.hud");
		return { kind: "up" };
	} finally {
		lock.release();
	}
}
/** Starts a program of the HUD and waits for its first heartbeat, or for its end. */
async function startAndWait(dw, program, digest) {
	let hud;
	try {
		hud = startHud(dw, program, digest);
	} catch (error) {
		dw.err(`dw: the HUD could not be started: ${String(error)}\n`);
		return {
			kind: "ended",
			hasFailed: true
		};
	}
	if (await hasHeartbeat(dw, hud)) return {
		kind: "up",
		pid: hud.pid
	};
	if (hud.pid === void 0 || hud.exitCode !== null || hud.signalCode !== null) return {
		kind: "ended",
		hasFailed: hud.exitCode !== 0
	};
	hud.kill("SIGKILL");
	return {
		kind: "silent",
		pid: hud.pid
	};
}
/** Starts the program apart from this call: a process group of its own, which an end of a prepared step never reaches. */
function startHud(dw, program, digest) {
	const { home, plugin } = dw.paths;
	const log = openSync(path.join(home, "hud.log"), "w");
	const hud = spawn(program, [home], {
		detached: true,
		stdio: [
			"ignore",
			log,
			log
		],
		env: {
			...dw.env,
			AGENT_DESKTOP_BIN: dw.tools.AGENT_DESKTOP_BIN,
			DW_CLAUDE_WINDOW: readBody(path.join(home, "chat_window")),
			DW_HUD_VERSION: `${pluginVersion(plugin)} ${digest.slice(0, 12)}`,
			DW_OWNER_PID: readBody(path.join(home, "owner.pid"))
		}
	});
	closeSync(log);
	hud.on("error", () => {});
	hud.unref();
	return hud;
}
/** Waits for the first heartbeat of this very HUD, written after hud.pid and layout.json. A HUD that ended is not waited for. */
async function hasHeartbeat(dw, hud) {
	const { home } = dw.paths;
	const pid = String(hud.pid ?? "");
	const isUp = () => {
		const [, beatOf = ""] = /^.* (\S*)$/.exec(firstLine$1(path.join(home, "hud.alive"))) ?? [];
		return pid !== "" && beatOf === pid && readWord(path.join(home, "hud.pid")) === pid && isAlive(pid);
	};
	const end = dw.now() + HEARTBEAT_MS;
	while (true) {
		if (isUp()) return true;
		if (hud.pid === void 0 || hud.exitCode !== null || hud.signalCode !== null || dw.now() >= end) return false;
		await dw.sleep(50);
	}
}
/**
* Names the HUD that runs and the digest of its program in hud.sources, or takes the file away when there is no digest.
*
* Written once its first heartbeat is there: a second HUD that the first one turns away never writes over the line.
*/
function nameHudSources(dw, pid, digest) {
	const file = path.join(dw.paths.home, "hud.sources");
	if (digest !== "" && works(() => replaceFile(file, `${pid} ${digest}\n`))) return;
	works(() => remove(file));
}
/**
* Asks the HUD that runs to quit, and ends its process when it has not within the limit.
*
* Gone means that the process has ended: a HUD that quits takes hud.pid away first. So its pid is read before it is
* asked. Called by a launch of a start's own, by dw start for the HUD of an earlier walkthrough, and by dw end.
*
* @param limitMs - How long the HUD has.
*/
async function quitHud(dw, limitMs = 1500) {
	const { home } = dw.paths;
	const quit = path.join(home, "quit");
	const pid = readWord(path.join(home, "hud.pid"));
	works(() => touch(quit));
	if (!(pid === "" || !isAlive(pid) || await waitGone(dw, limitMs, Number(pid)))) works(() => process.kill(Number(pid)));
	works(() => remove(quit));
}
// src/session/stop.ts
/** What a command that Stop ends says. */
var STOPPED = "⏹ stopped by the user: do not continue, wait for their message";
/**
* The Stop check alone, for a command that only shows something: a line on the bar, a page, a Note.
*
* Such a command takes no keyboard and moves nothing, so a message the user types does not make it wait, and it never
* ends without showing what it was given (issue 96). Stop still ends it, with 130. Called by dw say, step, explain and
* by dw note without --code.
*/
function stopGate(dw) {
	preparedStepGate(dw);
	if (stopOn(dw)) throw new Exit(130, STOPPED);
}
// src/session/demonstration.ts
/** How every message tells the agent to start a demonstration. */
var ACT_FORM = "dw act \"<what to show>\" --left <w-ID> --right <w-ID>|explainer (one window: --full <w-ID>, nothing to arrange: --as-is \"<reason>\")";
/** The HUD renews its acknowledgment every quarter second. An older one is a HUD that hangs. */
var SHOWN_MS = 2e3;
/** How often, and how many times, dw act looks whether the HUD shows its demonstration: 5 s in all. */
var CONFIRM_LOOK_MS = 100;
var CONFIRM_LOOKS = 50;
/**
* What one demonstration belongs to: this HUD, walkthrough, turn and inbox. Undefined outside a walkthrough of this
* session with a HUD.
*
* `dw act` puts it into its request, and each later command compares: a Bridge can queue another turn without an idle
* moment in between.
*/
function demonstrationContext(dw) {
	const { bridge, home } = dw.paths;
	if (!hudAlive(dw) || !isFile(path.join(bridge, "owner")) || !isFile(path.join(bridge, "watch.gen"))) return void 0;
	const pid = firstLine$1(path.join(home, "hud.pid"));
	const generation = firstLine$1(path.join(bridge, "watch.gen"));
	if (firstLine$1(path.join(bridge, "owner")) !== dw.session || pid === "" || generation === "") return void 0;
	const turn = isThere(path.join(bridge, "state.json")) ? busyTurn(dw) : "none";
	return turn === void 0 ? void 0 : `${pid}/${generation}/${turn}/${inboxSize(dw)}`;
}
/** The id of the turn that this session is in, as bridge/state.json has it; undefined when it is in none. */
function busyTurn(dw) {
	const state = readJson(path.join(dw.paths.bridge, "state.json"));
	if (typeof state !== "object" || state === null) return void 0;
	const { busy, sessionId, turnId } = state;
	if (!busy || (sessionId ?? dw.session) !== dw.session) return void 0;
	return turnId === void 0 || turnId === null || turnId === false ? "busy" : String(turnId);
}
/**
* Whether the demonstration this call acts in is still on: the same request, renewed, and shown by the HUD just now.
*
* Called before every key, click and window that moves. A living HUD can still hang, so its acknowledgment has an age.
*/
function demonstrationShown(dw) {
	const { demonstration } = dw.call;
	const typing = path.join(dw.paths.home, "typing");
	if (demonstration === "" || isThere(typing) || stopOn(dw)) return false;
	if (demonstration.slice(0, demonstration.lastIndexOf("/")) !== demonstrationContext(dw)) return false;
	const request = path.join(dw.paths.bridge, "demonstration");
	const shown = path.join(dw.paths.bridge, "demonstration-shown");
	if (!isYoung(dw, request, 29999) || !isYoung(dw, shown, SHOWN_MS)) return false;
	return firstLine$1(shown) === demonstration && firstLine$1(request) === demonstration && !isThere(typing) && !stopOn(dw);
}
function isYoung(dw, file, limit) {
	const written = writtenAt(file);
	if (written === void 0) return false;
	const age = dw.now() - written;
	return age > -50 && age <= limit;
}
/** Ends the demonstration that is on, whichever it is. Called by dw act and by every command that hands the Mac back. */
function endDemonstration(dw) {
	const files = [
		"demonstration",
		"demonstration-ready",
		"caption.json",
		"caption-shown"
	];
	if (!works(() => remove(...files.map((name) => path.join(dw.paths.bridge, name))))) die("cannot end the demonstration");
}
/**
* The words that a demonstration of this call goes by, in its request and in the HUD's sign. Called by dw act.
*
* @param context - What it belongs to, as {@link demonstrationContext} gave it before the wait for the user.
* @returns The context, and an id that no other dw act has.
*
* @example
* demonstrationRequest(dw, '501/generation-1/turn-7/0') // => '501/generation-1/turn-7/0/act-1798371262-4711'
*/
var demonstrationRequest = (dw, context) => `${context}/act-${Math.floor(dw.now() / 1e3)}-${process.pid}`;
/**
* Asks the HUD for a demonstration, and waits until it shows it.
*
* It waits through the border's fade, so that a command chained to `dw act` finds the display there. Called by dw act, which
* takes away a request that did not become a demonstration.
*
* @param request - What {@link demonstrationRequest} gave.
* @throws Exit with 130 for Stop and 75 for typing or a message, as the HUD takes the request away for each of them and says
*   no reason; with 1 when the HUD shows nothing.
*/
async function beginDemonstration(dw, request) {
	if (!works(() => replaceFile(path.join(dw.paths.bridge, "demonstration"), `${request}\n`))) die("cannot ask the HUD for the demonstration");
	for (let look = 0; look < CONFIRM_LOOKS; look++) {
		yieldToUser(dw);
		if (bridgeWord(dw, "demonstration") !== request) break;
		if (bridgeWord(dw, "demonstration-shown") === request) {
			dw.call.demonstration = request;
			if (demonstrationShown(dw)) return;
			dw.call.demonstration = "";
		}
		await dw.sleep(CONFIRM_LOOK_MS);
	}
	await dw.sleep(CONFIRM_LOOK_MS);
	yieldToUser(dw);
	die("the HUD did not confirm the demonstration. Check the bar, the screen border setting and the Input box");
}
/** A failed close of the Debug browser leaves its records, and dw end takes the HUD away: how it is closed then. */
var DEBUG_CLOSE_RETRY = "The Debug browser may still be open. When the user requests a new walkthrough, run dw go, then dw act \"デバッグ用のブラウザを閉じます\" --as-is \"閉じるだけ\". Then retry the command.";
/** Whether no HUD is there to show a close: only a HUD that crashed comes back at `dw act`. */
function closeNeedsWalkthrough(dw) {
	return (!isFile(path.join(dw.paths.bridge, "owner")) || isFile(path.join(dw.paths.home, "hud-closed-by-user"))) && !hudAlive(dw);
}
/**
* Lets a command that acts through only inside a demonstration that the HUD shows, whose screen is arranged.
*
* Even a click by reference can focus an app. Called by the dispatcher with what the command says of its own arguments.
*/
async function checkDemonstration(dw, need) {
	const { bridge, home } = dw.paths;
	if (need === "none") return;
	if (need === "ends") return endDemonstration(dw);
	stopGate(dw);
	if (need === "closesBrowser" && closeNeedsWalkthrough(dw)) die(DEBUG_CLOSE_RETRY);
	if (isFile(path.join(home, "hud-closed-by-user")) && !hudAlive(dw)) die("outside a demonstration. The user quit the HUD. Continue in chat until the user requests a new walkthrough.");
	const owner = path.join(bridge, "owner");
	if (need !== "acts" && isFile(owner) && bridgeWord(dw, "owner") !== dw.session) die("Retry with dw act in the owning session. If it is gone, wait for the user to request a new walkthrough, run dw go, then dw act … --as-is \"<reason>\" and retry.");
	dw.call.demonstration = bridgeWord(dw, "demonstration");
	if (!demonstrationShown(dw)) die(`outside a demonstration. First run ${ACT_FORM}`);
	if (bridgeWord(dw, "demonstration-ready") !== dw.call.demonstration) die("dw act still arranges the screen: wait until it ends. If it has ended, run dw act again");
	touchExisting(path.join(bridge, "demonstration"));
}
// src/session/inputLock.ts
/** How long an act waits for a question to be written. As long as `gate` waits for both fields. */
var LONGEST_QUESTION_MS = 1e5;
/** An older mark of a held command is one that a session left as it ended: the Bridge writes the mark of a command that waits or
*  runs anew every 5 s. */
var OLDEST_MARK_MS = 15e4;
/** How often it is looked again whether the field is closed. */
var LOOK_MS$3 = 50;
/** Whether the user writes a question in the Question field. Only a live HUD says so. */
function userAsks(dw) {
	return isFile(path.join(dw.paths.home, "side-typing")) && hudAlive(dw);
}
/**
* Whether the Bridge held this command back while the user wrote a question, before `dw` began (`tool.call` in
* hooks/register.ts). The question is over by now: nothing else tells of it. Each held call has a mark, as long as it runs.
*/
function wasHeldForQuestion(dw) {
	let names = [];
	return (works(() => names = readdirSync(dw.paths.bridge)) ? names.filter((name) => name.startsWith("held-for-question.")).some((name) => dw.now() - (writtenAt(path.join(dw.paths.bridge, name)) ?? dw.now()) < OLDEST_MARK_MS) : isFolder(dw.paths.bridge)) && hudAlive(dw);
}
/**
* Waits while the user writes a Side question (issue 320). It ends no demonstration: the HUD keeps that alive meanwhile.
*
* Called by `gate` before a command, and by `withInput` before each act.
*
* @param end - The moment (`dw.now`) at which the wait is given up: `gate` waits for more than the question.
* @returns Whether it had to wait: what was looked at before may be another thing now.
*/
async function waitForQuestion(dw, end = dw.now() + LONGEST_QUESTION_MS) {
	if (!userAsks(dw)) return false;
	while (userAsks(dw)) {
		stopGate(dw);
		if (dw.now() >= end) throw new Exit(75, "✍️ the user is still writing a question: do nothing else; run 'dw gate' to wait for them, then run this command again");
		await dw.sleep(LOOK_MS$3);
	}
	return true;
}
/**
* Does one act that sends input or moves a window, while the Question field cannot take the keyboard.
*
* Why: the agent's keys go to whatever has the keyboard. The field takes the same lock before it becomes the key window, and
* holds it until the app has its keys again (`InputLock` in hud/QuestionField.swift). So every program that acts on another
* app runs in here, one act at a time; a test fails on one that does not.
*
* @param act - One act: one call of a program.
* @param look - What the act relies on, looked at again when it had to wait: the focus, a place, a name. It ends the command
*   when that is no longer so.
*/
async function withInput(dw, act, look = () => Promise.resolve()) {
	if (dw.call.hasInput) return act();
	let hasWaited = false;
	while (true) {
		if (await waitForQuestion(dw)) hasWaited = true;
		if (!isFolder(dw.paths.bridge)) return act();
		const lock = await holdLock(dw, path.join(dw.paths.bridge, "input.lock"), {
			fixed: true,
			wait: 0,
			quiet: true
		});
		if (!lock) {
			hasWaited = true;
			stopGate(dw);
			await dw.sleep(15);
			continue;
		}
		try {
			if (userAsks(dw)) continue;
			yieldToUser(dw);
			if (hasWaited) {
				await look();
				yieldToUser(dw);
			}
			dw.call.hasInput = true;
			return await act();
		} finally {
			dw.call.hasInput = false;
			lock.release();
		}
	}
}
// src/session/gate.ts
/**
* Honors the HUD before a command acts: Stop ends it (130), a message that is being typed is waited for.
*
* The wait has one limit for both fields, 100 s or `DW_GATE_WAIT`, so a tool call never hangs the session: 75 means "still
* typing". Claude Code moves a call of 120 s to the background, where it would go on and take the screen late. Called first
* by every command that takes the keyboard or moves a window, and by dw gate.
*/
async function gate(dw) {
	stopGate(dw);
	const base = dw.env["DW_INBOX_BASE"];
	dw.call.inboxAtGate = base ? Number(base) : inboxSize(dw);
	const asked = dw.env["DW_GATE_WAIT"] ?? "";
	const limit = /^[0-9]+$/.test(asked) ? Number(asked) : 100;
	const end = dw.now() + limit * 1e3;
	let hasTyped = false;
	while (true) {
		await waitForQuestion(dw, end);
		if (dw.call.demonstration !== "") return yieldToUser(dw);
		if (!userTypes(dw)) break;
		if (!hasTyped) dw.err("✍️ the user is typing a message in the HUD: waiting\n");
		hasTyped = true;
		await dw.sleep(200);
		if (stopOn(dw)) throw new Exit(130, STOPPED);
		if (dw.now() >= end) throw new Exit(75, `✍️ the user is still typing after ${limit}s: do nothing else; run 'dw gate' again to keep waiting`);
	}
	if (!hasTyped) return;
	dw.err("▶ resumed\n");
	await dw.sleep(500);
	yieldToUser(dw);
}
/**
* Gives way to the user in the middle of a command: typing in the HUD or a new message ends it (75), Stop too (130).
*
* Why: `gate` asks once, before the command starts. An acting command then calls programs that take up to seconds, and
* a user who starts to type meanwhile must not lose the focus. Called right before each such step.
*/
function yieldToUser(dw) {
	stopGate(dw);
	if (userTypes(dw)) throw new Exit(75, "✍️ the user has begun to type a message in the HUD, so this ends here: do nothing else; run 'dw gate' to wait for them, read their message (if they sent one), then run this command again");
	if (dw.call.inboxAtGate !== void 0 && inboxSize(dw) > dw.call.inboxAtGate) throw new Exit(75, "✍️ the user sent a message in the HUD, so this ends here: read their message before you go on");
	if (dw.call.demonstration === "") return;
	if (!demonstrationShown(dw)) {
		stopGate(dw);
		throw new Exit(75, `dw: the demonstration ended. For a new one run ${ACT_FORM}`);
	}
	touchExisting(path.join(dw.paths.bridge, "demonstration"));
}
// src/narration/status.ts
/**
* Writes the line of the Status bar. False, with the reason said, when it cannot.
*
* The HUD reads the text and its age from one open file, so the whole file is replaced. The one writer of status.txt.
*
* @param _template - Names the Navigation row that covers this line: scripts/check reads it out of each call.
*/
function writeStatus(dw, _template, text) {
	const file = path.join(dw.paths.home, "status.txt");
	if (plainOrAbsent(file) && (!isThere(file) || isWritable(file)) && works(() => replaceFile(file, `${text}\n`, 384))) return true;
	dw.err(`dw: the line was not shown (${file} could not be written)\n`);
	return false;
}
/**
* Sends the user to the question in the chat that comes next.
*
* bridge/after-question holds this line and the one that follows it: once the user has answered, the Bridge puts the
* second in the place of the first (endChatQuestion in hooks/register.ts), as the agent can take many seconds to its next
* command. dw step and dw say write over both. Called by dw go --ask and by dw focus-chat (issue 261).
*/
function showChatQuestion(dw) {
	const line = "💬 チャットで質問しています。ターミナルで答えてください";
	if (!writeStatus(dw, "chatQuestion", line)) return;
	works(() => writeFileSync(path.join(dw.paths.bridge, "after-question"), `${line}\n準備中…\n`));
}
/** Says that the agent is at work, for the age the bar shows. Only `dw act` gives it the Mac. */
function markAction(dw) {
	works(() => touch(path.join(dw.paths.home, "activity-action")));
}
/** Says that the agent has just told the user something. */
function markNarration(dw) {
	works(() => touch(path.join(dw.paths.home, "activity-narration")));
}
/**
* Has the HUD draw the keys that the walkthrough sends, large at the bottom-left of the screen.
*
* Why: a key leaves no trace there, so the user could not tell a shortcut from a click. One line a combination; the HUD
* only reads the file. `DW_KEYCAST=0` leaves it out. False, with the reason said, when the line could not be written.
* Called once a key went out.
*/
function keycast(dw, combo) {
	if (dw.env["DW_KEYCAST"] === "0") return true;
	const file = path.join(dw.paths.home, "keycast");
	return writes(file, dw.err, () => appendFileSync(file, `${Math.floor(dw.now() / 1e3)}\t${combo}\n`));
}
// src/narration/say.ts
var NEAR_USAGE = "usage: dw say --near X,Y,W,H \"<one short sentence>\" (screen points, positive width and height)";
/** What the bar shows of a line; a Caption has to fit whole. */
var LINE_CHARACTERS = 70;
/** How often `dw say --near` looks for its Caption, 50 ms apart: 1.5 s, and 1 s more while the HUD writes its text out. */
var CAPTION_LOOKS = 30;
var WRITING_LOOKS = 20;
/** Words that count something: a line that begins with one has lost its number. */
var COUNTERS = [
	"行目",
	"列目",
	"番目",
	"件目",
	"個目",
	"回目",
	"枚目",
	"段目",
	"つ目",
	"ページ目",
	"文字目"
];
/** A particle and then a word: a line that begins so has lost the word before it. */
var LOOSE_PARTICLE = /^[にへとでのがはも][\u{4E00}-\u{9FFF}\u{30A1}-\u{30FA}A-Za-z0-9\u{FF10}-\u{FF19}\u{FF21}-\u{FF3A}\u{FF41}-\u{FF5A}「『（("“]/u;
/**
* What is missing in a line that is no sentence the owner can read; undefined when the line may be shown (issue 127).
*
* Called by dw say and dw step on the words as they were given, before any file is written.
*/
function missingValue(line) {
	const bare = withoutBlanks(line);
	if (bare.includes("「」")) return "empty 「」";
	if (bare.includes("『』")) return "empty 『』";
	const start = line.replace(/^[ \t\n　]+/, "");
	const counter = COUNTERS.find((word) => start.startsWith(word));
	if (counter) return `starts with ${counter}`;
	if (start.startsWith("を")) return "starts with を";
	if (!start.startsWith("は行") && LOOSE_PARTICLE.test(start)) return "starts with a particle";
}
/** A text without its blanks, the full-width one included. */
function withoutBlanks(text) {
	return text.replace(/[ \t\n\v\f\r　]/g, "");
}
/** What dw say and dw step answer to a line with a value missing. */
function valueMissing(detail) {
	return `dw: the line was not shown: a value is missing (${detail}). Say it again with the value in it\n`;
}
/**
* `dw say [--near X,Y,W,H] "<what and why>"`: the line on the Status bar, and with `--near` a Caption beside its target.
*
* A line takes no keyboard: Stop ends it, a user who types does not. Called by the agent before each action, and by
* dw step for the section's line. Ends with 3 when the HUD could not be built.
*/
async function say$1(dw, args, options = {}) {
	stopGate(dw);
	let words = args;
	let anchor;
	if (args[0] === "--near" && !options.forSection) {
		anchor = {
			text: args[1] ?? "",
			rect: rectangle(args)
		};
		words = args.slice(2);
		const line = words.join(" ");
		if (withoutBlanks(line) === "" || /[\n\r]/.test(line)) die(NEAR_USAGE);
	}
	const sentence = words.join(" ");
	const detail = missingValue(sentence);
	if (detail) {
		dw.err(valueMissing(detail));
		return 1;
	}
	const length = [...sentence].length;
	if (length > LINE_CHARACTERS) {
		if (anchor) die("dw say --near: shorten the Caption to at most 70 characters");
		dw.err(`dw say: this line has ${length} characters and the bar shows about 70. The user can open the whole line.\n`);
	}
	if (!await ensureHud(dw)) return 3;
	markNarration(dw);
	const section = readBody(path.join(dw.paths.home, "step"));
	const text = `${section === "" ? "" : `【${section}】 `}${sentence}`;
	if (!writeStatus(dw, "narration", text)) return 1;
	const log = path.join(dw.paths.home, "narration.log");
	writes(log, dw.err, () => appendFileSync(log, `${clockTime(dw.now())} ${text}\n`));
	if (!options.forSection) journal(dw, `▶ ${sentence}`);
	if (anchor) await showCaption(dw, anchor, sentence);
	else works(() => remove(path.join(dw.paths.bridge, "caption.json")));
	return 0;
}
/** Whether the HUD writes a Caption out one character at a time. */
var writesTextOut = (dw) => settingOn(dw, "text.stream", false);
function rectangle(args) {
	const [, place = ""] = args;
	const number = String.raw`-?[0-9]+(?:\.[0-9]+)?`;
	const rect = place.split(",").map(Number);
	const [, , width = 0, height = 0] = rect;
	if (args.length < 3 || !new RegExp(`^${number}(?:,${number}){3}$`).test(place) || width <= 0 || height <= 0) die(NEAR_USAGE);
	return rect;
}
/**
* Hands one whole Caption to the HUD and waits until this very one is shown, before dw say lets the caller click.
*
* A stale acknowledgment, even for the same text, never lets it through. The HUD looks every quarter second, and with the
* setting 文を1文字ずつ表示 it takes up to a second more to write the sentence out.
*/
async function showCaption(dw, anchor, text) {
	const file = path.join(dw.paths.bridge, "caption.json");
	const id = `${process.pid}-${randomInt(32768)}-${dw.now()}`;
	const part = `${file}.${id}`;
	const request = {
		id,
		demonstration: dw.call.demonstration,
		anchor: anchor.rect,
		text
	};
	if (!works(() => {
		writeFileSync(part, `${JSON.stringify(request)}\n`);
		renameSync(part, file);
	})) {
		works(() => remove(part));
		die("could not write the Caption");
	}
	const looks = CAPTION_LOOKS + (writesTextOut(dw) ? WRITING_LOOKS : 0);
	for (let look = 0; look < looks; look++) {
		yieldToUser(dw);
		if (bridgeWord(dw, "caption-shown") === id) return;
		await dw.sleep(50);
	}
	const now = readJson(file);
	if (typeof now === "object" && now !== null && "id" in now && now.id === id) works(() => remove(file));
	die("the HUD could not show the Caption. Check X,Y,W,H in screen points and leave room beside the target");
}
// src/windows/desktop.ts
/**
* Runs agent-desktop in the session of the walkthrough, which is what draws the cursor overlay.
*
* Its standard output comes back; standard error reaches the agent unless OPTIONS say otherwise. Called for everything
* that reads or moves another app.
*/
function desktop(dw, args, options = {}) {
	const session = readBody(path.join(dw.paths.home, "ad_session"));
	const env = session === "" ? options.env : {
		...options.env,
		AGENT_DESKTOP_SESSION: session
	};
	return dw.run(dw.tools.AGENT_DESKTOP_BIN, args, env ? {
		...options,
		env
	} : options);
}
/**
* Runs agent-desktop for LIMIT ms at most, and no longer than until the user presses Stop or types.
*
* Prints nothing and says nothing of the end: whether it did what it should is the caller's to look at, who gives way to
* the user next. Called where agent-desktop goes on looking after its work is done (issue 244).
*/
async function desktopFor(dw, limitMs, args) {
	await desktop(dw, args, {
		stdout: "ignore",
		stderr: "ignore",
		limitMs,
		stopWhen: () => stopOn(dw) || isFile(path.join(dw.paths.home, "typing"))
	});
}
/** The value of agent-desktop's answer, undefined when it is no single JSON object. */
function answerOf(stdout) {
	try {
		const value = JSON.parse(stdout);
		return typeof value === "object" && value !== null && !Array.isArray(value) ? value : void 0;
	} catch {
		return;
	}
}
// src/windows/list.ts
/** A window this low is a panel or a strip, and none that `dw` can show. */
var LOWEST = 100;
/**
* The windows of the Mac; undefined when agent-desktop gave no whole list. A call that fails can still have written a part.
*
* @param options.short - Take low windows too, as an exact look at one window needs.
* @param options.evenFailed - Take what a call that failed did write: enough to learn the app of a window.
* @param options.of - The window the caller asks about: while `dw act` places windows, that one's app alone is asked.
*/
async function listWindows(dw, options = {}) {
	const app = options.of === void 0 ? void 0 : dw.call.appOfWindow.get(options.of);
	const { status, stdout } = await desktop(dw, ["list-windows", ...app ? ["--app", app] : []], { stderr: "ignore" });
	const answer = status === 0 || options.evenFailed ? answerOf(stdout) : void 0;
	if (!answer || answer["ok"] === false && !options.evenFailed || !Array.isArray(answer["data"])) return void 0;
	return answer["data"].filter((one) => typeof one === "object" && one !== null).filter((one) => options.short || heightOf(one) > LOWEST).map(windowOf$1);
}
/** The height alone: a window whose origin is missing is still one that can have the focus. */
function heightOf(value) {
	const bounds = "bounds" in value ? value.bounds : void 0;
	const height = typeof bounds === "object" && bounds !== null && "height" in bounds ? bounds.height : 0;
	return typeof height === "number" ? height : 0;
}
function windowOf$1(value) {
	const { id, app_name: app, pid, title, is_focused: focused, visible, bounds } = value;
	return {
		id: String(id ?? ""),
		app: String(app ?? ""),
		pid: typeof pid === "number" ? pid : void 0,
		title: typeof title === "string" ? title : "",
		focused: typeof focused === "boolean" ? focused : void 0,
		visible: typeof visible === "boolean" ? visible : void 0,
		frame: frameOf(bounds)
	};
}
var isNumber = (one) => typeof one === "number" && Number.isFinite(one);
/** A rectangle out of agent-desktop's JSON; undefined unless it has four finite numbers. */
function frameOf(value) {
	if (typeof value !== "object" || value === null) return void 0;
	const { x, y, width, height } = value;
	return isNumber(x) && isNumber(y) && isNumber(width) && isNumber(height) ? {
		x,
		y,
		width,
		height
	} : void 0;
}
/** Whether a text names a window (`w-12`), and no app. */
function isWindowId(target) {
	return /^w-[0-9]+$/.test(target);
}
// src/act/arguments.ts
var isOption = (word) => [
	"--left",
	"--right",
	"--full",
	"--as-is"
].includes(word);
/**
* Reads the arguments of dw act. Ends the command for a call that names no screen.
*
* Why the screen is asked for: the user watches a video or reads mail while the agent prepares, so whatever the agent saw
* before is gone, and a demonstration began over another app (issue 244). Called by `act` before anything is taken away.
*/
function actArguments(args) {
	let text = "";
	const named = /* @__PURE__ */ new Map();
	for (let at = 0; at < args.length; at++) {
		const word = args[at];
		if (isOption(word)) named.set(word, args[++at] || die(`dw act: ${word} needs a value. Usage: dw act "<what to show>" --left <w-ID> --right <w-ID>|explainer (one window: --full <w-ID>, nothing to arrange: --as-is "<reason>")`));
		else if (word.startsWith("--")) die(`dw act: no such option: ${word}. Usage: ${ACT_FORM}, or dw act --end`);
		else if (word === "" || text !== "") die(`dw act takes one text for the Status bar. Usage: ${ACT_FORM}, or dw act --end`);
		else text = word;
	}
	if (text === "") die(`usage: ${ACT_FORM}, or dw act --end`);
	const missing = missingValue(text);
	if (missing !== void 0) die(`dw act: a value is missing in the text (${missing}): nothing was changed. Say it again with the value in it`);
	const arrangement = arrangementOf(named);
	if (arrangement.kind === "halves" && arrangement.left === arrangement.right) die("dw act: --left and --right name the same window");
	for (const id of windowsOf(arrangement)) if (!isWindowId(id)) die(`dw act: ${id} is no window id (dw windows lists them). Usage: ${ACT_FORM}`);
	return {
		text,
		arrangement
	};
}
function arrangementOf(named) {
	const left = named.get("--left");
	const right = named.get("--right");
	const full = named.get("--full");
	const reason = named.get("--as-is");
	if (named.size === 0) die(`dw act: name the screen the demonstration starts from, nothing was changed. Usage: ${ACT_FORM}`);
	if (named.size === 1 && full !== void 0) return {
		kind: "full",
		window: full
	};
	if (named.size === 1 && reason !== void 0) return {
		kind: "asIs",
		reason
	};
	if (named.size !== 2 || left === void 0 || right === void 0) die(`dw act takes --left with --right, or --full, or --as-is. Usage: ${ACT_FORM}`);
	const explainer = /^explainer(?::([1-9][0-9]))?$/.exec(right);
	return explainer ? {
		kind: "explainer",
		left,
		percent: Number(explainer[1] ?? 50)
	} : {
		kind: "halves",
		left,
		right
	};
}
/** The windows that an arrangement names, the one that keeps the keyboard first. */
function windowsOf(arrangement) {
	return M(arrangement).with({ kind: "halves" }, ({ left, right }) => [left, right]).with({ kind: "explainer" }, ({ left }) => [left]).with({ kind: "full" }, ({ window }) => [window]).with({ kind: "asIs" }, () => []).exhaustive();
}
// src/compose.ts
/**
* Runs another command of `dw` as a part of this one and gives its status; what it prints goes where this one's goes.
*
* It runs in this process, as a function call: this call's demonstration, gate and locks hold for it. Called by the commands
* that are made of others: dw act shows the Explainer.
*
* @param options.quiet - Its standard output goes nowhere. What it complains about still reaches the agent.
*/
function runCommand(dw, name, args, options = {}) {
	const part = options.quiet ? {
		...dw,
		out: () => {}
	} : dw;
	return contained(() => COMMANDS[name].run(part, args), dw.err);
}
/**
* Starts a command of `dw` that goes on after this call has ended, in a process group of its own.
*
* It holds no stream of the caller: who reads this call's output, a hook of Claude Code for one, is not kept waiting.
* Called by dw build --background, and by dw go for its checks.
*
* @param log - The file that takes what it prints; left out, nothing is kept.
*/
function startBehind(dw, args, log) {
	const output = log === void 0 ? "ignore" : openSync(log, "w");
	const child = spawn(path.join(dw.paths.plugin, "scripts/dw"), args, {
		detached: true,
		stdio: [
			"ignore",
			output,
			output
		],
		env: dw.env
	});
	if (typeof output === "number") closeSync(output);
	child.on("error", () => {});
	child.unref();
}
// src/windows/focus.ts
/**
* The window that has the focus when it is the target, a window id or an app's name; undefined when it is not.
*
* On the desktop the user sees: an app keeps its focused window when the user goes to an empty desktop, and a key would
* then go where nobody looks. The list can miss a window while an app is busy, so it is asked twice. Called before every
* key and click.
*/
async function focusedWindow(dw, target) {
	for (let look = 0; look < 2; look++) {
		const found = (await listWindows(dw, { of: target }))?.find(({ id, app, focused, visible }) => focused && visible !== false && (id === target || app === target));
		if (found) return found;
		await dw.sleep(300);
	}
}
/** Whether the target has the focus (`focusedWindow`). */
async function isFocused(dw, target) {
	return await focusedWindow(dw, target) !== void 0;
}
/** What has the focus, in words for a message: `w-12 Safari`, `none ` when nothing has, '' without a list of windows. */
async function focusedBrief(dw) {
	const windows = await listWindows(dw);
	if (!windows) return "";
	const found = windows.find(({ focused }) => focused);
	return `${found?.id ?? "none"} ${found?.app ?? ""}`;
}
/** Whether a window is open but not where the user looks: on another desktop, or in the Dock. */
async function isOnAnotherDesktop(dw, id) {
	return (await listWindows(dw, { of: id }))?.some((one) => one.id === id && one.visible === false) ?? false;
}
/** Clicks an app's icon in the Dock, as a person goes to an app on another desktop. False without such an icon. */
async function clickDock(dw, app) {
	const { stdout } = await desktop(dw, [
		"snapshot",
		"--surface",
		"dock",
		"-i",
		"--compact"
	], { stderr: "ignore" });
	const ref = refNamed(answerOf(stdout), app);
	if (ref === void 0) return false;
	yieldToUser(dw);
	return (await withInput(dw, () => desktop(dw, [
		"click",
		ref,
		"--timeout-ms",
		"1000"
	], {
		stdout: "ignore",
		stderr: "ignore"
	}))).status === 0;
}
/** The reference of the first element of that name in a snapshot, wherever it lies in it. */
function refNamed(value, name) {
	if (typeof value !== "object" || value === null) return void 0;
	if ("name" in value && value.name === name && "ref_id" in value && typeof value.ref_id === "string") return value.ref_id;
	for (const part of Object.values(value)) {
		const found = refNamed(part, name);
		if (found !== void 0) return found;
	}
}
/**
* Brings the process of a window to the front with that window, chosen in the process's own Window menu, which goes to its
* desktop and takes it out of the Dock too. False when the menu does not name it: no entry has its title, or two have.
*
* Why first: it takes a tenth of a second, and the Dock knows an app by its name alone, while the user's Chrome beside the
* demonstration's is a second process of that name (issue 244).
*
* @param known - The window's entry of a list just read, which saves reading another.
*/
async function showWindow(dw, id, known) {
	const program = await hudProgramThere(dw);
	if (program === void 0 || !knowsMode(program, "--show-window")) return false;
	const window = known ?? (await listWindows(dw))?.find((one) => one.id === id);
	if (!window) return false;
	yieldToUser(dw);
	const args = [
		"--show-window",
		String(window.pid ?? "null"),
		window.title
	];
	return (await withInput(dw, () => dw.run(program, args, {
		stdout: "ignore",
		stderr: "ignore"
	}))).status === 0;
}
/**
* Has agent-desktop raise a window and give it the focus, for 1.5 s at most. Whether it came is `isFocused`'s to say.
*
* It raises the window at once and then looks for the focus: at a Chrome window it did so for its full 5 s though the
* window had it, and Stop had to wait (issue 244). `--headed`: it refuses to raise a window without it.
*/
async function focusById(dw, id) {
	yieldToUser(dw);
	await withInput(dw, () => desktopFor(dw, 1500, [
		"--headed",
		"focus-window",
		"--window-id",
		id
	]));
}
/**
* Gives a window or an app the focus, also from another desktop, from behind a full-screen app and out of the Dock. Ends
* the command when it does not come. The window keeps its frame.
*
* @param app - The app's name in the Dock; looked up when it is needed and left out.
* @param known - The window's entry of a list just read.
*/
async function bringToFront(dw, target, app = "", known) {
	const came = target.startsWith("w-") ? await windowToFront(dw, target, app, known) : await isFocused(dw, target) || await appToFront(dw, target);
	const focused = came ? "" : await focusedBrief(dw);
	yieldToUser(dw);
	if (!came) die(`could not bring ${target} to the front (focused: ${focused})`);
}
async function windowToFront(dw, id, name, known) {
	yieldToUser(dw);
	if (await showWindow(dw, id, known) && await isFocused(dw, id)) return true;
	yieldToUser(dw);
	await focusById(dw, id);
	if (await isFocused(dw, id)) return true;
	const windows = name === "" ? await listWindows(dw, {
		short: true,
		evenFailed: true
	}) : void 0;
	const app = name || (windows?.find((one) => one.id === id)?.app ?? "");
	if (app !== "") await clickDock(dw, app);
	for (let look = 1; look <= 8; look++) {
		await dw.sleep(400);
		yieldToUser(dw);
		await focusById(dw, id);
		if (await isFocused(dw, id)) return true;
		if (app !== "" && look % 2 === 0 && look < 8 && await isOnAnotherDesktop(dw, id)) await clickDock(dw, app);
	}
	return false;
}
async function appToFront(dw, app) {
	if (!await clickDock(dw, app)) {
		const quiet = {
			stdout: "ignore",
			stderr: "ignore"
		};
		yieldToUser(dw);
		await withInput(dw, () => desktop(dw, ["launch", app], quiet));
		yieldToUser(dw);
		await withInput(dw, () => desktop(dw, [
			"--headed",
			"launch",
			app,
			"--activate",
			"--timeout",
			"1000"
		], quiet));
	}
	for (let look = 0; look < 10; look++) {
		await dw.sleep(400);
		yieldToUser(dw);
		if (await isFocused(dw, app)) return true;
	}
	return false;
}
/**
* The window that has the focus, for a command that ends with `--in <w-ID|App>`; ends the command when the target has not
* got it. Keys and coordinates go to whatever is focused, so the target is always named.
*/
async function requireFocus(dw, args) {
	const [flag, target = ""] = args;
	if (flag !== "--in" || target === "") die("missing --in <w-ID|App>: keys and coordinates go to whatever is focused, so name the target");
	const window = await focusedWindow(dw, target);
	if (window) return window;
	const focused = await focusedBrief(dw);
	yieldToUser(dw);
	die(`refused: ${target} is not focused (focused: ${focused}). Run: dw front ${target}`);
}
// src/windows/place.ts
/** Where windows begin without a Status bar over them: under the menu bar. */
var UNDER_MENU_BAR = 33;
/**
* The layout of the HUD that runs; undefined when there is none, it is another HUD's or its numbers are odd.
*
* layout.json is never opened without a live HUD: the file of one that is gone says nothing.
*/
function layoutOf(dw) {
	const pid = firstLine$1(path.join(dw.paths.home, "hud.pid"));
	if (!/^[0-9]+$/.test(pid) || !isAlive(pid)) return void 0;
	const text = readText(path.join(dw.paths.home, "layout.json")) ?? "";
	const value = /"(?:top|bottom)"\s*:\s*-?[0-9]+[.eE]/.test(text) ? void 0 : answerOf(text);
	if (value === void 0) return void 0;
	const { top, bottom, primary, screen } = value;
	if (String(value["pid"]) !== pid || typeof primary !== "boolean" || !isPoints(top)) return void 0;
	if (!Array.isArray(screen)) return {
		primary,
		room: { top }
	};
	const [x, y, width, height] = screen;
	if (screen.length !== 4 || typeof height !== "number" || top >= height) return void 0;
	return {
		primary,
		room: x === 0 && y === 0 && isPoints(bottom) && bottom > top && bottom <= height && isSize(width) && isSize(height) ? {
			top,
			bottom,
			width,
			height
		} : { top }
	};
}
var isPoints = (value) => typeof value === "number" && Number.isInteger(value) && value >= 0 && value < 1e5;
var isSize = (value) => isPoints(value) && value > 0;
/**
* The room the HUD leaves on the primary display: under its Status bar while that is in Default Layout, else undefined.
*
* Why: in Default Layout the bar lies under the menu bar, where `dw` put the title bars of the windows (issue 14).
*
* @param displayHeight - The height of the display, when the caller has read it: a layout of another height does not count.
*/
function layoutRoom(dw, displayHeight) {
	const layout = layoutOf(dw);
	if (!layout?.primary) return void 0;
	const { room } = layout;
	if (displayHeight === void 0) return room;
	if (room.top >= displayHeight) return void 0;
	return room.height === void 0 || room.height === displayHeight ? room : { top: room.top };
}
/** Where a window begins that `dw` places: under the Status bar in Default Layout, else under the menu bar. */
function topOf(room) {
	return room?.top ?? UNDER_MENU_BAR;
}
/** Whether the bar is in Default Layout on another display than the primary one: dw stage then leaves it there. */
function layoutIsOnOtherDisplay(dw) {
	return layoutOf(dw)?.primary === false;
}
/** Whether the HUD has measured the room under its bar: windows are then placed exactly. */
function isMeasured(room) {
	return room?.bottom !== void 0 && room.width !== void 0 && room.height !== void 0;
}
/**
* An app did not take the frame that it was given.
*
* It ends the call like any Exit. dw debug layout catches it: its other windows are still placed.
*/
var NotPlaced = class extends Exit {};
/**
* Moves a window to a frame and looks that it got there. Ends the command (`NotPlaced`) when it did not after three tries.
*
* It is made smaller before it moves: AppKit can refuse to shrink a window once a move put its lower edge behind the Dock.
* The user can turn Default Layout off between any two calls, which ends the command. Called by `fitWindow`, dw layout,
* dw stage, dw act and dw debug layout.
*
* @param room - The room that the frame was computed from; read again at each step.
*/
async function placeWindow(dw, id, frame, room, options = {}) {
	const { match = "layout", command = "layout", fitBottom } = options;
	const measured = isMeasured(room);
	const fitHint = fitBottom === void 0 ? "" : ". Leave full screen or choose Layout > 解除（前の配置に戻す）, then retry.";
	const moveHint = fitBottom === void 0 ? ` (on another desktop? run: dw front ${id})` : fitHint;
	dw.call.placed.set(id, frame);
	const noRoom = `no room for ${id} between the Status bar and the Dock${fitHint}`;
	if (measured && frame.height <= 0) die(noRoom);
	const checkLayout = () => {
		if (measured && !sameRoom(layoutRoom(dw), room)) die(`Default Layout changed while placing ${id}`);
	};
	const size = [
		"resize-window",
		"--window-id",
		id,
		"--width",
		String(frame.width),
		"--height",
		String(frame.height)
	];
	const quiet = {
		stdout: "ignore",
		stderr: "ignore"
	};
	const resize = () => withInput(dw, () => desktop(dw, size, quiet));
	const limit = fitBottom ?? frame.y + frame.height;
	let { y } = frame;
	let grows = false;
	let seen;
	for (let attempt = 1; attempt <= 3; attempt++) {
		checkLayout();
		yieldToUser(dw);
		if (measured) {
			await resize();
			let read = y;
			if (fitBottom !== void 0 && frame.y > room.top) read = await upperEdge(dw, id, frame.y, fitBottom);
			checkLayout();
			yieldToUser(dw);
			if (read === void 0) die(`cannot read the frame of ${id}`);
			y = read;
			if (y < room.top) die(noRoom);
		}
		if (!grows) {
			const place = [
				"move-window",
				"--window-id",
				id,
				"--x",
				String(frame.x),
				"--y",
				String(y)
			];
			if ((await withInput(dw, () => desktop(dw, place, quiet))).status !== 0) die(`cannot move ${id}${moveHint}`);
		}
		if (!measured) {
			yieldToUser(dw);
			await resize();
			if (match === "layout") return;
		}
		const found = (await listWindows(dw, {
			short: true,
			of: id
		}))?.filter((one) => one.id === id && (!measured || one.visible === true)) ?? [];
		seen = found.length === 1 && found[0].frame && isShown(found[0].frame) ? found[0].frame : void 0;
		yieldToUser(dw);
		if (seen && isPlaced(seen, {
			...frame,
			y
		}, match, measured ? limit : void 0)) {
			checkLayout();
			return;
		}
		grows = attempt === 1 && fitBottom === void 0 && seen !== void 0 && Math.floor(seen.x) === frame.x && Math.floor(seen.y) === y;
		if (!grows && attempt < 3) await dw.sleep(300);
	}
	if (!seen) throw new NotPlaced(1, `dw: cannot read the frame of ${id}`);
	throw new NotPlaced(1, `${command}: ${id} is ${Math.floor(seen.width)}x${Math.floor(seen.height)} at ${Math.floor(seen.x)},${Math.floor(seen.y)}, not ${frame.width}x${frame.height} at ${frame.x},${y}: the app did not take that place and size${fitHint}`);
}
var isShown = (frame) => frame.width > 0 && frame.height > 0;
/** Whether the room is still the one a frame was computed from. The user can move the bar at any time. */
var sameRoom = (one, other) => one?.top === other.top && one.bottom === other.bottom && one.width === other.width && one.height === other.height;
var near = (one, other, by) => Math.abs(one - other) <= by;
function isPlaced(seen, want, match, limit) {
	if (!near(seen.x, want.x, 2) || !near(seen.y, want.y, 2)) return false;
	if (limit !== void 0 && (seen.y < want.y || seen.y + seen.height > limit)) return false;
	return match === "layout" ? near(seen.width, want.width, 12) && seen.height >= want.height - 24 : near(seen.width, want.width, 2) && near(seen.height, want.height, 2);
}
/** Where a window that was made smaller has to begin to stay over the Dock, no lower than it was asked for. */
async function upperEdge(dw, id, asked, bottom) {
	const windows = (await listWindows(dw, {
		short: true,
		of: id
	}))?.filter((one) => one.id === id) ?? [];
	const [window] = windows;
	if (windows.length !== 1 || window?.visible !== true || !window.frame || window.frame.height <= 0) return void 0;
	return Math.min(asked, Math.floor(bottom - window.frame.height));
}
/**
* Moves the one window that a demonstration shows out from under the Status bar and the Dock, and leaves any other alone.
*
* Without a measured layout, on another display, or in its room already, the window stays as it is. Called after a window
* came to the front, by dw front, dw term, dw code and dw debug attach.
*
* @param target - A window id, or with `focused` an app's name too: then only its focused window counts.
*/
async function fitWindow(dw, target, which = "named") {
	const room = layoutRoom(dw);
	if (!isMeasured(room)) return;
	const found = (await listWindows(dw, { short: true }))?.filter((one) => which === "focused" ? one.focused && (one.id === target || one.app === target) : one.id === target);
	yieldToUser(dw);
	const cannotRead = `cannot read the frame of ${target}`;
	if (!found) die(cannotRead);
	if (found.length !== 1) die(`cannot locate ${target} for Default Layout`);
	const [window] = found;
	if (window.visible === false) return;
	const { id, frame, visible } = window;
	if (visible !== true || !isWindowId(id) || !frame || frame.width < 1 || frame.height <= 0) die(cannotRead);
	const middle = frame.x + frame.width / 2;
	if (middle < 0 || middle >= room.width || frame.y < 0 || frame.y >= room.height || frame.y >= room.top && frame.y + frame.height <= room.bottom) return;
	const y = Math.ceil(Math.max(frame.y, room.top));
	const end = Math.floor(Math.min(frame.y + frame.height, room.bottom));
	await placeWindow(dw, id, {
		x: Math.floor(frame.x),
		y,
		width: Math.floor(frame.width),
		height: end - y
	}, room, { fitBottom: room.bottom });
}
/** The size of the primary display in points. Ends the command when agent-desktop does not say it. */
async function primaryDisplay(dw) {
	const { stdout } = await desktop(dw, ["list-displays"], { stderr: "ignore" });
	const displays = answerOf(stdout)?.["data"];
	const bounds = frameOf({
		x: 0,
		y: 0,
		...(Array.isArray(displays) ? displays.find((one) => typeof one === "object" && one !== null && one.is_primary) : void 0)?.bounds
	});
	if (!bounds) die("could not read the display size");
	return {
		width: Math.floor(bounds.width),
		height: Math.floor(bounds.height)
	};
}
/**
* Places windows side by side, each as wide as its share of the primary display. Gives that width in points.
*
* Called by dw layout and by dw act.
*/
async function tileWindows(dw, ids) {
	const display = await primaryDisplay(dw);
	const room = layoutRoom(dw, display.height);
	const y = topOf(room);
	yieldToUser(dw);
	markAction(dw);
	const width = Math.floor(display.width / ids.length);
	const height = (room?.bottom ?? display.height) - y;
	for (const [at, id] of ids.entries()) await placeWindow(dw, id, {
		x: at * width,
		y,
		width,
		height
	}, room);
	return width;
}
// src/windows/stage.ts
/** The strip under the app's window that a Status bar out of Default Layout takes. */
var BAR_STRIP = 68;
/**
* Arranges the screen for a walkthrough that explains as it goes: the app's window on the left, the Explainer on the
* right, and nothing over anything.
*
* Out of Default Layout the Status bar goes into a strip under the app. In Default Layout on the primary display the two
* start under it and reach down to the Dock, and it stays where it is (issue 14); in Default Layout on another display it
* stays there (issue 22). The HUD moves the Explainer at its next look at place.json. Called by dw stage, and by dw act
* with the Explainer on the right.
*
* @param percent - The Explainer's width in percent of the screen.
*/
async function placeStage(dw, window, percent) {
	const { width, height } = await primaryDisplay(dw);
	const room = layoutRoom(dw, height);
	const top = topOf(room);
	const elsewhere = room === void 0 && layoutIsOnOtherDisplay(dw);
	const keepsBar = room !== void 0 || elsewhere;
	const strip = keepsBar ? 0 : BAR_STRIP;
	const dock = room?.bottom === void 0 ? await dockRoom(dw) : height - room.bottom;
	const explainerWidth = Math.floor(width * percent / 100);
	const appWidth = width - explainerWidth;
	yieldToUser(dw);
	markAction(dw);
	const app = {
		x: 0,
		y: top,
		width: appWidth,
		height: height - top - strip - dock
	};
	await placeWindow(dw, window, app, room);
	yieldToUser(dw);
	const explainer = {
		x: appWidth,
		y: top,
		width: explainerWidth,
		height: height - top - dock
	};
	const request = {
		...keepsBar ? {} : { bar: [
			6,
			dock + 4,
			appWidth - 12
		] },
		explain: [
			explainer.x,
			dock,
			explainer.width,
			explainer.height
		]
	};
	const file = path.join(dw.paths.home, "place.json");
	const part = `${file}.part`;
	if (!works(() => writeFileSync(part, `${JSON.stringify(request, null, 2)}\n`))) die("cannot prepare the Explainer placement");
	if (isMeasured(room) && !sameRoom(layoutRoom(dw), room)) {
		works(() => remove(part));
		die(`Default Layout changed while placing ${window}`);
	}
	if (!works(() => renameSync(part, file))) die("cannot publish the Explainer placement");
	return {
		app,
		explainer,
		bar: elsewhere ? "status bar on another display" : `status bar under the ${room === void 0 ? "app" : "menu bar"}`
	};
}
/**
* The room, in points, that a Dock which stays on screen at the bottom takes: its tiles and 20 points. 0 for a Dock that
* hides itself or stands at a side.
*
* Called where the HUD has not measured the Dock: by `placeStage` and by dw debug layout.
*/
async function dockRoom(dw) {
	const setting = async (name) => {
		const { status, stdout } = await dw.run("defaults", [
			"read",
			"com.apple.dock",
			name
		], { stderr: "ignore" });
		return status === 0 ? stdout.trim() : void 0;
	};
	if (await setting("autohide") === "1") return 0;
	if ((await setting("orientation") ?? "bottom") !== "bottom") return 0;
	const tiles = await setting("tilesize") ?? "";
	return (/^(?:[0-9]+\.?[0-9]*|\.[0-9]+)$/.test(tiles) ? Math.round(Number(tiles)) : 64) + 20;
}
// src/act/seen.ts
/**
* Looks at the windows that dw act placed: whether each stands in its place, in sight, with nothing of another app over it.
*
* What floats of the HUD (its bar, the Mirror, a Note) is the user's and counts for nothing. A dialog of the window's own
* app, or a window that floats above every other one (a video in a small window), is a note. Undefined when the HUD's
* program gives no answer. Called by `arrangeScreen`.
*/
async function screenSeen(dw, program, placed) {
	const hud = readWord(path.join(dw.paths.home, "hud.pid"));
	const targets = placed.map(({ id, frame: { x, y, width, height } }) => id === "explainer" ? `${hud}:${x},${y},${width},${height}` : id);
	const { status, stdout } = await dw.run(program, ["--windows-over", ...targets]);
	if (status !== 0) return void 0;
	const answers = stdout.split("\n").filter((line) => line.trim() !== "").map(answerOf);
	const seen = {
		wrong: [],
		misplaced: false,
		covered: false,
		notes: []
	};
	for (const [at, asked] of placed.entries()) {
		const answer = answers[at];
		if (!answer) return void 0;
		judge(asked, onScreen$1(answer), Number(hud), seen);
	}
	return seen;
}
var ordinary = ({ layer }) => layer === 0;
/** Adds to SEEN what is wrong with one window, and the notes about it. */
function judge({ id, frame }, window, hud, seen) {
	const name = id === "explainer" ? "the Explainer" : id;
	if (!window) {
		seen.wrong.push(`${name} did not come to its place on this desktop`);
		seen.covered = true;
		return;
	}
	const ofItsApp = ({ pid }) => pid === window.pid;
	let dialogs = 0;
	for (const one of window.over) if (ofItsApp(one) && ordinary(one)) dialogs += one.share;
	const isDialog = (one) => ofItsApp(one) && dialogs < 50;
	const nameOf = (one) => one.pid === hud ? "the Explainer" : `${one.app} ${one.id}`;
	const over = window.over.filter((one) => one.pid !== hud || ordinary(one));
	const inTheWay = over.filter((one) => ordinary(one) && !isDialog(one)).map(nameOf);
	if (over.some(ordinary)) seen.covered = true;
	if (!stands(window.frame, frame)) {
		seen.misplaced = true;
		seen.wrong.push(`${name} is ${inWords$1(floored(window.frame))}, not ${inWords$1(frame)}: the app did not take that place and size`);
	} else if (inTheWay.length > 0) seen.wrong.push(`${inTheWay.join(", ")} lies over ${name}`);
	for (const one of over) if (isDialog(one) && one.share >= 5 || one.layer > 0) seen.notes.push(`note: ${nameOf(one)} lies over ${one.share}% of ${name} and stays there`);
}
var stands = (seen, asked) => Math.abs(seen.x - asked.x) <= 2 && Math.abs(seen.y - asked.y) <= 2 && Math.abs(seen.width - asked.width) <= 12 && Math.abs(seen.height - asked.height) <= 24;
var inWords$1 = ({ x, y, width, height }) => `${width}x${height} at ${x},${y}`;
var floored = ({ x, y, width, height }) => ({
	x: Math.floor(x),
	y: Math.floor(y),
	width: Math.floor(width),
	height: Math.floor(height)
});
function onScreen$1(answer) {
	const { onScreen: isShown, pid, over } = answer;
	const frame = frameOf(answer);
	if (isShown !== true || !frame) return void 0;
	return {
		pid: Number(pid),
		frame,
		over: Array.isArray(over) ? over.map(coverOf).filter((one) => one !== void 0) : []
	};
}
function coverOf(value) {
	if (typeof value !== "object" || value === null) return void 0;
	const { id, app, pid, layer, share } = value;
	return {
		id: String(id),
		app: String(app),
		pid: Number(pid),
		layer: Number(layer),
		share: Number(share)
	};
}
// src/act/windows.ts
/**
* The windows with these ids as they are now, in their order. Ends the command when one is closed, or without a list.
*
* Asked twice: while an app is busy the list can fail or leave its windows out. Called by `screenBefore`, before anything is
* taken away, and by `arrangeScreen` once the HUD shows the demonstration.
*
* @param consequence - What does not happen for it, for the message: `nothing was changed`.
*/
async function openWindows(dw, ids, consequence) {
	let found = await lookFor(dw, ids);
	if (!found || found.gone.length > 0) {
		await dw.sleep(300);
		found = await lookFor(dw, ids);
	}
	if (!found) die(`dw act: agent-desktop gave no list of the windows: ${consequence}`);
	if (found.gone.length > 0) die(`dw act: ${found.gone.join(", ")} is not open (dw windows lists the windows): ${consequence}`);
	return found.windows;
}
async function lookFor(dw, ids) {
	const all = await listWindows(dw);
	if (!all) return void 0;
	const windows = [];
	const gone = [];
	for (const id of ids) {
		const [window, ...others] = all.filter((one) => one.id === id);
		if (window && others.length === 0) windows.push(window);
		else gone.push(id);
	}
	return {
		windows,
		gone
	};
}
/**
* The HUD's program for the windowless modes of dw act. Ends the command when it has none.
*
* One built before them would take the flag for no state folder and start a second HUD: /reload-plugins brings a new `dw`
* and leaves the program until dw go. Called before anything is taken away and before the first window moves.
*/
async function actProgram(dw, consequence) {
	const program = await hudProgramThere(dw);
	if (program === void 0 || !knowsMode(program, "--windows-over")) die(`dw act: the HUD's program is older than this dw: ${consequence}. Run dw go`);
	return program;
}
// src/act/arrange.ts
/** How often the screen is looked over before dw act gives up. */
var LOOKS$2 = 8;
var END_LATER = "Run dw act --end after the last action";
/**
* Arranges the screen that dw act named, once the HUD shows the demonstration, then writes demonstration-ready: only then
* does another command act.
*
* A screen that does not come ends the call, and what refused it has said why. Stop (130), typing or a message (75) and a
* refusal (1) end it alike and are the status of the command. Called by `act` after `beginDemonstration`.
*/
async function readyDemonstration(dw, arrangement) {
	const status = await contained(async () => {
		const started = arrangement.kind === "asIs" ? [`demonstration started, the screen as it is (${arrangement.reason}). ${END_LATER}`] : await arrangeScreen(dw, arrangement);
		yieldToUser(dw);
		const file = path.join(dw.paths.bridge, "demonstration-ready");
		if (!works(() => writeFileSync(file, `${dw.call.demonstration}\n`))) die(`cannot write ${file}`);
		for (const line of started) dw.out(`${line}\n`);
		return 0;
	}, dw.err);
	if (status === 0) return;
	if (status === 1) dw.err(`The demonstration ended before the first action. Correct what the line above names, then start it again: ${ACT_FORM}\n`);
	throw new Exit(status);
}
/**
* Brings the windows to the front, places them, and looks that the user sees them: the whole of each, and nothing of
* another app over it. Gives the lines that the agent needs for its first action; ends the command when the screen does
* not come.
*
* The windows come first and are placed then, as a window of another desktop takes no frame.
*/
async function arrangeScreen(dw, arrangement) {
	const ids = windowsOf(arrangement);
	const nothingMoved = "nothing was moved";
	yieldToUser(dw);
	const windows = await openWindows(dw, ids, nothingMoved);
	const program = await actProgram(dw, nothingMoved);
	markAction(dw);
	dw.call.appOfWindow = new Map(windows.map(({ id, app }) => [id, app]));
	try {
		const [left, right] = windows;
		if (!left) return [];
		await bringWindows(dw, program, left, right);
		const { seen, now } = await untilSeen(dw, program, arrangement, left, right);
		return [`demonstration started: ${inWords(arrangement, now)} in front, nothing of another app over it. ${END_LATER}`, ...seen.notes];
	} finally {
		dw.call.appOfWindow = /* @__PURE__ */ new Map();
	}
}
var NOT_WITHOUT_IT = "the demonstration does not start without it";
/**
* The screen in one line, each window with the title it has now: the user may have gone to another tab or file in it while
* the agent prepared, and the first action would go there (issue 244).
*/
function inWords(arrangement, windows) {
	const named = (id) => {
		const title = windows.find((window) => window.id === id)?.title.replace(/\s+/g, " ").trim();
		return title ? `${id} 「${title}」` : `${id} (no title)`;
	};
	return M(arrangement).with({ kind: "halves" }, ({ left, right }) => `${named(left)} on the left, ${named(right)} on the right,`).with({ kind: "explainer" }, ({ left }) => `${named(left)} on the left, the Explainer on the right,`).with({ kind: "full" }, ({ window }) => `${named(window)} alone,`).exhaustive();
}
/** Brings the windows onto this desktop, out of full screen, the left one last: it keeps the keyboard. */
async function bringWindows(dw, program, left, right) {
	for (const window of right ? [right, left] : [left]) {
		await bringToFront(dw, window.id, "", window);
		const args = [
			"--leave-full-screen",
			window.id,
			String(window.pid ?? "null")
		];
		if ((await withInput(dw, () => dw.run(program, args, { stdout: "ignore" }))).status !== 0) die(`${window.id} stays in full screen`);
	}
	if (!right) return;
	await raiseRight(dw, program, right, left);
	if (await isOnAnotherDesktop(dw, right.id)) die(`${right.id} is on another desktop than ${left.id}: the two cannot stand side by side. Open both on one desktop, or show one with --full`);
}
/**
* Puts the right window over every other one but the left one, which keeps the keyboard.
*
* Bringing the left one's app to the front brought all of its windows, and one of them may lie over the right one.
* Whether it helped is `screenSeen`'s to say.
*/
async function raiseRight(dw, program, right, left) {
	yieldToUser(dw);
	const args = [
		"--raise-window",
		right.id,
		String(right.pid ?? "null"),
		right.title
	];
	await withInput(dw, () => dw.run(program, args, {
		stdout: "ignore",
		stderr: "ignore"
	}));
	if (right.pid === left.pid) await focusLeft(dw, left);
}
async function focusLeft(dw, left) {
	if (!await showWindow(dw, left.id, left)) await focusById(dw, left.id);
}
/** Places the windows and looks the screen over until it is as asked. Ends the command, with what is wrong, when not. */
async function untilSeen(dw, program, arrangement, left, right) {
	let placed = [];
	let seen;
	let lost = [];
	for (let look = 0; look < LOOKS$2; look++) {
		if (look === 0 || look <= 2 && seen?.misplaced) placed = await place(dw, arrangement);
		yieldToUser(dw);
		lost = [];
		seen = await screenSeen(dw, program, placed);
		if (!seen) die("the HUD's program could not say what lies over the windows");
		if (seen.wrong.length === 0 && !(look === 0 && seen.covered)) {
			const now = await openWindows(dw, windowsOf(arrangement), NOT_WITHOUT_IT);
			lost = lostSince(now);
			if (lost.length === 0) {
				yieldToUser(dw);
				return {
					seen,
					now
				};
			}
		}
		if (lost.length > 0 || seen.covered) {
			yieldToUser(dw);
			await focusLeft(dw, left);
			if (right) await raiseRight(dw, program, right, left);
			if (arrangement.kind === "explainer") await runCommand(dw, "explain", ["--show"], { quiet: true });
		}
		await dw.sleep(250);
	}
	yieldToUser(dw);
	die((seen && seen.wrong.length > 0 ? seen.wrong : lost).join("; "));
}
/** What went wrong after the windows stood: one that went out of view, or the left one without the keyboard. */
function lostSince(now) {
	const lost = now.filter(({ visible }) => !visible).map(({ id }) => `${id} went out of view`);
	const [left] = now;
	return left && !left.focused ? [...lost, `${left.id} did not keep the keyboard`] : lost;
}
/** Gives the windows their places. Gives back the frames they were asked to take. */
async function place(dw, arrangement) {
	if (arrangement.kind === "explainer") {
		const { left, percent } = arrangement;
		yieldToUser(dw);
		const { app, explainer } = await placeStage(dw, left, percent);
		if (await runCommand(dw, "explain", ["--show"], { quiet: true }) !== 0) die("the Explainer could not be asked to the front");
		return [{
			id: left,
			frame: app
		}, {
			id: "explainer",
			frame: explainer
		}];
	}
	const ids = windowsOf(arrangement);
	await tileWindows(dw, ids);
	return ids.map((id) => ({
		id,
		frame: dw.call.placed.get(id)
	}));
}
// src/act/command.ts
var UNCHANGED = "nothing was changed";
/**
* `dw act "<what to show>" …`: takes the Mac for a demonstration, and arranges the screen for its first action. `dw act
* --end` gives the Mac back.
*
* Nobody is asked: the user watches, and the Stop button ends it. It waits only while they write in the HUD. What can never
* come is said before anything is taken away: the demonstration that runs, the open Dialog, the Annotations (issue
* 244). The words go on the Status bar.
*/
async function act(dw, args) {
	if (args.length === 1 && args[0] === "--end") return actEnd(dw);
	const { text, arrangement } = actArguments(args);
	stopGate(dw);
	const isMine = isFile(path.join(dw.paths.bridge, "owner")) && ownerOfAnother(dw) === void 0;
	if (!hudAlive(dw) && isMine) {
		if (!await ensureHud(dw)) return 3;
		stopGate(dw);
	}
	const context = demonstrationContext(dw);
	if (context === void 0) die("dw act needs a running HUD in the current walkthrough. Run dw go first, then check the current turn");
	await gate(dw);
	dw.call.inboxAtGate = Number(context.slice(context.lastIndexOf("/") + 1));
	await screenBefore(dw, arrangement);
	yieldToUser(dw);
	if (demonstrationContext(dw) !== context) die(`the walkthrough or its turn is another one since dw act began: ${UNCHANGED}`);
	clearAnnotations(dw);
	endDemonstration(dw);
	await withdrawDialog(dw);
	const said = await say$1(dw, [text]);
	if (said !== 0) return said;
	const request = demonstrationRequest(dw, context);
	const forget = dw.onExit(() => {
		if (bridgeWord(dw, "demonstration") === request) endDemonstration(dw);
	});
	await beginDemonstration(dw, request);
	await readyDemonstration(dw, arrangement);
	forget();
	return 0;
}
/**
* Looks, before anything is taken away, that the screen can come: a HUD in sight, the program's modes, the windows, a page
* to show.
*/
async function screenBefore(dw, arrangement) {
	const hidden = hiddenHud(dw);
	if (hidden !== void 0) die(`dw act: ${hidden}, and a demonstration needs its border and Stop button on the screen: ${UNCHANGED}. Leave it hidden, and say in the chat what you want to show`);
	if (arrangement.kind === "asIs") return;
	if (arrangement.kind === "explainer") refuseWhenOff(dw, "dw act --right explainer", "explainer");
	await actProgram(dw, UNCHANGED);
	await openWindows(dw, windowsOf(arrangement), UNCHANGED);
	if (arrangement.kind === "explainer" && !hasPage$1(dw)) die(`dw act: the Explainer has no page to show on the right: ${UNCHANGED}. Run dw explain <file.md> first`);
}
function hasPage$1(dw) {
	const index = readJson(path.join(dw.paths.explain, "index.json"));
	if (typeof index !== "object" || index === null || !("current" in index)) return false;
	return typeof index.current === "number" && index.current > 0;
}
/** Ends the demonstration, and waits up to 3 s until the HUD has taken its sign off the screen. */
async function actEnd(dw) {
	endDemonstration(dw);
	for (let look = 0; look < 30; look++) {
		if (!isThere(path.join(dw.paths.bridge, "demonstration-shown")) || !hudAlive(dw)) {
			dw.out("demonstration ended\n");
			return 0;
		}
		await dw.sleep(100);
	}
	die("the demonstration ended but the HUD has not confirmed it");
}
// src/windows/shot.ts
/** The longer side of a picture, in pixels: more is lost on the agent. */
var LONGEST_SIDE = 1300;
/**
* The window as it is on screen now; undefined when it is not, or when agent-desktop leaves out anything about it.
*
* The capture and the click compare what this gives. A missing origin is no zero: a click would go elsewhere.
*
* @param which - `focused` takes an app's name too, and only its window that has the focus.
*/
async function shownWindow(dw, target, which = "named") {
	for (const { id, app, pid, visible, focused, frame } of await listWindows(dw) ?? []) {
		if (!(which === "focused" ? focused === true && (id === target || app === target) : id === target) || visible !== true || focused === void 0 || !isWindowId(id)) continue;
		if (pid === void 0 || !Number.isInteger(pid) || pid <= 0) continue;
		if (frame && frame.width > 0 && frame.height > 0) return {
			id,
			pid,
			bounds: frame,
			focused
		};
	}
}
/** Whether nothing about a window changed between two looks. */
function isSameWindow(one, other) {
	return other !== void 0 && one.id === other.id && one.pid === other.pid && one.focused === other.focused && one.bounds.x === other.bounds.x && one.bounds.y === other.bounds.y && isSameSize(one.bounds, other.bounds);
}
var isSameSize = (one, other) => one.width === other.width && one.height === other.height;
/**
* `dw shot <w-ID>`: prints the path of a picture of the window without its shadow, at most 1300 pixels long.
*
* What the window was is kept beside it in a .json, which dw click-xy --shot measures on. The pictures are the user's
* alone, stay while the walkthrough runs and go with it (`clearShots`), so none is taken outside one (issue 262).
*/
async function shot(dw, args) {
	const [id = ""] = args;
	if (!isWindowId(id) || args.length !== 1) die("usage: dw shot <w-ID>");
	stopGate(dw);
	const window = await shownWindow(dw, id);
	if (!window) die(`${id} is not on screen`);
	const generation = bridgeWord(dw, "watch.gen");
	if (generation === "") die(`no walkthrough runs: nobody would take the picture of ${id} away again`);
	const shots = path.join(dw.paths.home, "shots");
	let folder = "";
	if (!works(() => {
		mkdirSync(shots, {
			recursive: true,
			mode: 448
		});
		folder = mkdtempSync(`${shots}/`);
	})) die("cannot make the shot folder");
	const png = path.join(folder, "window.png");
	const keep = dw.onExit(() => {
		works(() => remove(png, `${png}.json`));
		works(() => rmdirSync(folder));
		works(() => rmdirSync(shots));
	});
	if ((await dw.run("screencapture", [
		"-x",
		"-o",
		"-l",
		id.slice(2),
		png
	], { stdout: "inherit" })).status !== 0 || fileSize(png) === 0) die(`could not capture ${id}`);
	works(() => chmodSync(png, 384));
	if (!isSameWindow(window, await shownWindow(dw, id))) die(`${id} changed during capture: take another shot`);
	let size = pictureSize(png);
	if (!size) die(`cannot read ${png}`);
	if (Math.max(size.width, size.height) > LONGEST_SIDE) {
		const { status } = await dw.run("sips", [
			"-Z",
			String(LONGEST_SIDE),
			png
		], { stdout: "ignore" });
		if (status !== 0) die(`cannot scale ${png}`);
		size = pictureSize(png);
		if (!size) die("cannot read the resized shot");
	}
	const { x, y, width, height } = window.bounds;
	const kept = {
		bounds: {
			height,
			width,
			x,
			y
		},
		id: window.id,
		is_focused: window.focused,
		pid: window.pid,
		pixels: [size.width, size.height]
	};
	if (!works(() => writeFileSync(`${png}.json`, `${JSON.stringify(kept)}\n`, { mode: 384 }))) die("cannot save the shot dimensions");
	if (bridgeWord(dw, "watch.gen") !== generation) die("the walkthrough ended meanwhile: no picture is kept");
	keep();
	dw.out(`${png}\n`);
	return 0;
}
/**
* Takes the pictures of dw shot away. False, and said, when one stays: it shows a window of the user's (issue 262).
*
* Called at the end of the walkthrough, after its generation is gone, and at the next start when it did not come to its
* end.
*/
function clearShots(dw) {
	const shots = path.join(dw.paths.home, "shots");
	works(() => rmSync(shots, {
		recursive: true,
		force: true
	}));
	if (!isThere(shots)) return true;
	dw.err(`dw: cannot remove ${shots}, which holds pictures of windows. Unlock the files or restore permission to remove them, then run dw end again\n`);
	return false;
}
/** The pixels of a PNG, out of its header; undefined when the file is none. */
function pictureSize(file) {
	const found = readPlain(file);
	if (found.kind !== "read") return void 0;
	const { bytes } = found;
	if (bytes.length < 24 || bytes.toString("latin1", 1, 4) !== "PNG" || bytes.toString("latin1", 12, 16) !== "IHDR") return void 0;
	const size = {
		width: bytes.readUInt32BE(16),
		height: bytes.readUInt32BE(20)
	};
	return size.width > 0 && size.height > 0 ? size : void 0;
}
/**
* Finds the point of the screen that a pixel of a shot shows now, wherever the window has moved since.
*
* Only while the window has the focus, its process and its size are the same, and the picture is as dw shot left it.
* Ends the command otherwise. Called by dw click-xy --shot, before and after the look at the element there.
*/
async function shotPoint(dw, png, target, pixel) {
	if (!isFile(png) || !isFile(`${png}.json`)) die("use the PNG from dw shot (keep its .json beside it)");
	const size = pictureSize(png);
	if (!size) die(`cannot read ${png}`);
	const window = await shownWindow(dw, target);
	if (!window) {
		yieldToUser(dw);
		die(`${target} is not on screen`);
	}
	const taken = keptShot(readJson(`${png}.json`));
	if (!(taken !== void 0 && taken.id === window.id && taken.pid === window.pid && window.focused && isSameSize(taken.bounds, window.bounds) && isSameSize(taken.pixels, size) && pixel.x >= 0 && pixel.x < size.width && pixel.y >= 0 && pixel.y < size.height)) {
		yieldToUser(dw);
		die(`refused: point outside the shot, or image, focus or window changed. Run dw shot ${target} again`);
	}
	const { bounds } = window;
	return {
		window,
		x: Math.floor(bounds.x + pixel.x * bounds.width / size.width),
		y: Math.floor(bounds.y + pixel.y * bounds.height / size.height)
	};
}
/**
* The window of a picture and where its pixels are on the screen now, whether or not the window has the focus.
*
* Only while the window has the same process and size, and the picture is as dw shot left it. Called by dw annotate --shot,
* which only shows something: a click asks for more ({@link shotPoint}).
*/
async function shotFrame(dw, png) {
	if (!isFile(png) || !isFile(`${png}.json`)) die("use the PNG from dw shot (keep its .json beside it)");
	const size = pictureSize(png);
	const taken = keptShot(readJson(`${png}.json`));
	if (!size || !taken) die(`cannot read ${png} or its .json: take another shot`);
	const window = await shownWindow(dw, taken.id);
	if (!window) die(`${taken.id} is not on screen`);
	if (window.pid !== taken.pid || !isSameSize(taken.bounds, window.bounds) || !isSameSize(taken.pixels, size)) die(`the window or the picture changed. Run dw shot ${taken.id} again`);
	const { x, y, width, height } = window.bounds;
	return {
		window: taken.id,
		picture: {
			...size,
			frame: [
				x,
				y,
				width,
				height
			]
		}
	};
}
/** What dw shot kept beside a picture; undefined when anything of it is missing. */
function keptShot(value) {
	if (typeof value !== "object" || value === null) return void 0;
	const { id, pid, bounds, pixels } = value;
	const frame = frameOf(bounds);
	const [width, height] = Array.isArray(pixels) ? pixels : [];
	if (typeof id !== "string" || typeof pid !== "number" || !frame) return void 0;
	if (typeof width !== "number" || typeof height !== "number") return void 0;
	return {
		id,
		pid,
		bounds: frame,
		pixels: {
			width,
			height
		}
	};
}
var NUMBER = String.raw`-?[0-9]+(?:\.[0-9]+)?`;
var TARGETS = {
	block: /^@p[1-9][0-9]{0,3}\.b[1-9][0-9]{0,3}$/,
	name: /^@".+"(?:\[[1-9][0-9]*\])?$/,
	rectangle: new RegExp(`^@${NUMBER}(?:, ?${NUMBER}){3}$`),
	pixel: /^@x[0-9]+(?:\.[0-9]+)?, ?[0-9]+(?:\.[0-9]+)?$/
};
/**
* Reads a script of Annotations: lines that begin with `@` name a target, the lines under one are its words.
*
* The HUD reads the same text again (`AnnotationScript` in hud/AnnotationRules.swift). Called by dw annotate for its checks
* and for the time the words take.
*
* @example
* ```ts
* scriptParts('@300,400,84,26\nこの列で\n並べ替えます') // [{ target: '@300,400,84,26', lines: ['この列で', '並べ替えます'] }]
* ```
*/
function scriptParts(text) {
	const parts = [];
	for (const line of text.split(/\r?\n/).map((one) => one.trim())) {
		if (line === "") continue;
		if (line.startsWith("@")) parts.push({
			target: line,
			lines: []
		});
		else if (parts.length === 0) parts.push({
			target: "",
			lines: [line]
		});
		else parts.at(-1).lines.push(line);
	}
	return parts;
}
/** The width of a line in full-width characters. */
function columnsOf(line) {
	return [...line].reduce((width, letter) => width + (isNarrow(letter) ? .5 : 1), 0);
}
/** ASCII, and the half-width kana. */
function isNarrow(letter) {
	const code = letter.codePointAt(0) ?? 0;
	return code < 128 || code >= 65377 && code <= 65439;
}
/**
* What of a script cannot be shown, one sentence each; empty when all of it can.
*
* Every mistake is named at once, so that a correction takes one round.
*
* @param hasShot - Whether `--shot` gave a picture that `@x…,…` counts in.
*/
function scriptProblems(parts, hasShot) {
	if (parts.length === 0) return ["there are no words to show"];
	const problems = [];
	if (parts.length > 12) problems.push(`${parts.length} Annotations: 12 at most`);
	for (const [index, { target, lines }] of parts.entries()) {
		const where = `Annotation ${index + 1}${target === "" ? "" : ` (${target})`}`;
		if (target !== "") problems.push(...targetProblems(target, hasShot).map((said) => `${where}: ${said}`));
		if (lines.length === 0) problems.push(`${where}: it has no words`);
		if (lines.length > 4) problems.push(`${where}: ${lines.length} lines, 4 at most`);
		for (const line of lines) {
			if (line.startsWith(">")) problems.push(`${where}: a line cannot begin with >: ${line}`);
			const width = columnsOf(line);
			if (width > 28) problems.push(`${where}: a line is ${width} full-width characters wide, 28 at most: ${line}`);
		}
		for (const [at, line] of lines.entries()) {
			const missing = missingValue(line);
			if (missing && (at === 0 || missing.startsWith("empty"))) problems.push(`${where}: a value is missing (${missing})`);
		}
	}
	return problems;
}
function targetProblems(target, hasShot) {
	if (/^@[em][0-9]+$/.test(target)) return ["e and m numbers are for a Side question; name the element: @\"<name>\""];
	if (TARGETS.pixel.test(target)) return hasShot ? [] : ["a pixel needs --shot <png>"];
	if (TARGETS.block.test(target) || TARGETS.name.test(target)) return [];
	if (TARGETS.rectangle.test(target)) {
		const [, , width = 0, height = 0] = target.slice(1).split(",").map(Number);
		return width > 0 && height > 0 ? [] : ["its width and height have to be positive"];
	}
	return ["a target is @\"<name>\", @X,Y,W,H, @p<page>.b<block> or, with --shot, @xX,Y"];
}
/** Milliseconds from the first character of a part to that of the next one, as the HUD counts them. */
function readingTime({ lines }) {
	const { length } = [...lines.join("")];
	return Math.max(800 + length * 100, length / 73 * 1e3 + 550);
}
// src/annotate/command.ts
var USAGE$11 = `usage: dw annotate [--in <w-ID> | --shot <png>] [--no-wait] <file.md>|-
       dw annotate [--no-wait] --near X,Y,W,H "<words>"
       dw annotate --clear`;
/** A target line that gives a place on the display: nobody scrolls that into view. */
var RECTANGLE = /^@-?[0-9]/;
/** A target line that names a block of an Explainer page. */
var PAGE_BLOCK = /^@p[0-9]/;
/** How often the receipt is looked at. */
var LOOK_MS$2 = 50;
/** The HUD says nothing new for this long beyond the time the words take: it hangs. */
var SILENCE_MS = 15e3;
/** The switch went off: the HUD says within this time how far it came. */
var LAST_WORD_MS = 1e3;
/** A demonstration that no command renews ends after 30 s. */
var RENEW_MS = 5e3;
/**
* `dw annotate`: a few words beside each of several places on the screen, one after the other, with the Guide pointer on it.
*
* It takes no focus and clicks nothing, so it needs no demonstration; without one the HUD scrolls no other app. Called by the
* agent to say where something is, and in an explanation that goes over the screen.
*
* @returns 0 when all were shown, 1 when at least one was not, 2 for a wrong use, 3 when the HUD is closed, 76 for a message
*   of the user, 77 when a newer call took its place, 78 when the user has switched the Annotations off, 130 for Stop.
*/
async function annotate(dw, args) {
	if (args.length === 1 && args[0] === "--clear") return clearAll(dw);
	stopGate(dw);
	refuseWhenOff(dw, "dw annotate", "annotation");
	const asked = await askOf(dw, args);
	if (!asked) {
		dw.err(`${USAGE$11}\n`);
		return 2;
	}
	const parts = scriptParts(asked.text);
	const problems = scriptProblems(parts, asked.shot !== "");
	if (problems.length > 0) {
		dw.err(`dw annotate: nothing was shown:\n${problems.map((one) => `  ${one}\n`).join("")}`);
		return 2;
	}
	stopGate(dw);
	const inbox = inboxSize(dw);
	const shot = asked.shot === "" ? void 0 : await shotFrame(dw, asked.shot);
	if (!await ensureHud(dw)) return 3;
	markNarration(dw);
	const id = askHud(dw, {
		text: asked.text,
		...placeOf$3(asked, shot),
		demonstration: demonstrationOn(dw)
	});
	if (id === void 0) die("could not write the request of dw annotate");
	const forget = dw.onExit(() => cancelRequest(dw, id));
	journal(dw, `✎ ${parts.length} 個の Annotation：${parts[0].lines[0]}`);
	hiddenNote(dw, "an Annotation");
	const status = await waitForReceipt(dw, id, parts, asked.waits, inbox);
	forget();
	return status;
}
var demonstrationOn = (dw) => dw.call.demonstration || void 0;
function placeOf$3({ window }, shot) {
	const id = shot?.window ?? window;
	return {
		...id === "" ? {} : { window: Number(id.slice(2)) },
		...shot ? { shot: shot.picture } : {}
	};
}
/** What the arguments ask for; undefined for a wrong use. */
async function askOf(dw, args) {
	const asked = {
		text: "",
		window: "",
		shot: "",
		waits: true
	};
	const words = [];
	let near = "";
	for (let at = 0; at < args.length; at++) {
		const word = args[at];
		if (word === "--no-wait") asked.waits = false;
		else if (word === "--in") asked.window = args[++at] ?? "";
		else if (word === "--shot") asked.shot = args[++at] ?? "";
		else if (word === "--near") near = args[++at] ?? "";
		else if (word.startsWith("--")) return void 0;
		else words.push(word);
	}
	const isPlaced = args.includes("--in") || args.includes("--shot");
	if (args.includes("--near")) {
		if (isPlaced || near === "" || words.length === 0) return void 0;
		return {
			...asked,
			text: `@${near}\n${words.join(" ")}`
		};
	}
	if (words.length !== 1 || args.includes("--in") && args.includes("--shot")) return void 0;
	if (args.includes("--in") && !isWindowId(asked.window)) return void 0;
	if (args.includes("--shot") && asked.shot === "") return void 0;
	return {
		...asked,
		text: await readScript(words[0])
	};
}
async function readScript(source) {
	if (source === "-") {
		const bytes = await readStandardInput();
		return bytes === void 0 ? die("dw annotate: the standard input could not be read") : bytes.toString("utf8");
	}
	if (!isFile(source)) die(`no such file: ${source}`);
	let text;
	works(() => text = readFileSync(source, "utf8"));
	return text ?? die(`${source} could not be read`);
}
/** `dw annotate --clear`: takes them away. With no HUD there are none. */
async function clearAll(dw) {
	if (!hudAlive(dw)) return 0;
	const id = askHud(dw, { text: "" });
	if (id === void 0) die("could not write the request of dw annotate");
	for (let look = 0; look < 40; look++) {
		if (readReceipt(dw, id)) {
			dropReceipt(dw, id);
			return 0;
		}
		await dw.sleep(LOOK_MS$2);
	}
	dw.err("dw annotate: the HUD did not answer\n");
	return 3;
}
/** Waits until the last words were read, or with `--no-wait` until the first ones began. */
async function waitForReceipt(dw, id, parts, waits, inbox) {
	const patience = SILENCE_MS + Math.max(...parts.map(readingTime));
	let heard = "";
	let heardAt = dw.now();
	let renewedAt = dw.now();
	let isTimed = false;
	let offSince;
	while (true) {
		const hasMessage = inboxSize(dw) > inbox;
		const receipt = readReceipt(dw, id);
		if (receipt && receipt.drawn > 0 && !isTimed) {
			isTimed = true;
			timingMark(dw, "dw.annotate");
		}
		const said = JSON.stringify(receipt);
		if (said !== heard || receipt?.state === "waiting") [heard, heardAt] = [said, dw.now()];
		const status = receipt && statusOf(dw, receipt, waits, parts.length);
		if (status !== void 0) {
			if (receipt?.state !== "writing") dropReceipt(dw, id);
			return status;
		}
		if (surfaceOn(dw, "annotation")) offSince = void 0;
		else if (dw.now() - (offSince ??= dw.now()) >= LAST_WORD_MS) {
			cancelRequest(dw, id);
			return switchedOff(dw, receipt?.drawn ?? 0, parts.length);
		}
		stopGate(dw);
		if (hasMessage) {
			cancelRequest(dw, id);
			dw.err(`✍️ the user sent a message in the HUD after ${receipt?.drawn ?? 0} of ${parts.length} Annotations: read it before you go on\n`);
			return 76;
		}
		if (!hudAlive(dw) || dw.now() - heardAt > patience) {
			cancelRequest(dw, id);
			dw.err("dw annotate: the HUD is closed or does not answer\n");
			return 3;
		}
		if (dw.now() - renewedAt >= RENEW_MS) {
			renewedAt = dw.now();
			renewDemonstration(dw);
		}
		await dw.sleep(LOOK_MS$2);
	}
}
/** Keeps the demonstration this call belongs to alive. One that ended, or another one, is left as it is. */
function renewDemonstration(dw) {
	const request = path.join(dw.paths.bridge, "demonstration");
	if (dw.call.demonstration !== "" && firstLine$1(request) === dw.call.demonstration) touchExisting(request);
}
/** Says that the user switched the Annotations off while they were shown, and how many had begun. */
function switchedOff(dw, drawn, all) {
	const shown = `${drawn} of ${all} Annotations were shown`;
	dw.err(`${offLine(dw, "dw annotate", ["annotation"], shown)}\n`);
	return 78;
}
/**
* The status a receipt ends the command with; undefined while there is more to wait for.
*
* @param all - How many Annotations the script has.
*/
function statusOf(dw, receipt, waits, all) {
	const { state, why, missing, drawn } = receipt;
	if (state === "ended") return M(why).with("stop", () => {
		stopGate(dw);
		return 130;
	}).with("replaced", () => {
		dw.err("⏭ superseded: a newer dw annotate took the place of this one\n");
		return 77;
	}).with("off", () => !waits && drawn > 0 ? 0 : switchedOff(dw, drawn, all)).with("hidden", () => {
		dw.err("dw annotate: the user has hidden the HUD: nothing is shown until they bring it back\n");
		return 1;
	}).otherwise(() => {
		dw.err("dw annotate: the Annotations were taken away before the last one was read\n");
		return 1;
	});
	if (state !== "done" && (waits || drawn + missing.length === 0)) return void 0;
	if (missing.length === 0) return 0;
	dw.err(`dw annotate: ${missing.length} not shown:\n${missing.map((one) => `  ${missingLine(dw, one)}\n`).join("")}`);
	return 1;
}
function missingLine(dw, { line, why, near }) {
	const reason = M(why).when(() => PAGE_BLOCK.test(line) && !surfaceOn(dw, "explainer"), () => "the Explainer is OFF in the user's settings: name a place in an app, or none").with("notFound", () => "not found").with("asleep", () => "its app does not say yet what is on its page: try again in a few seconds").when((one) => one === "outOfView" && RECTANGLE.test(line), () => "it lies outside the display, or under the menu bar, the Status bar or the Dock").with("outOfView", () => dw.call.demonstration === "" ? "out of view, and outside a demonstration no other app is scrolled" : "out of view, and it could not be scrolled there").with("noPlace", () => "no free place for its words beside it").with("covered", () => "another window or a surface of the HUD lies over it").with("gone", () => "it left the screen before its words were written").otherwise(() => why);
	const names = near.length === 0 ? "" : `. Names like it: ${near.map((name) => `@"${name}"`).join(", ")}`;
	return `${line === "" ? "words without a target" : line}: ${reason}${names}`;
}
// src/ask/arguments.ts
/** What is said for an option without its value. */
var VALUED = {
	"--ok": "--ok needs a label",
	"--no": "--no needs a label",
	"--button": "--button needs a label",
	"--anchor": "--anchor needs X,Y,W,H"
};
/** Said to an agent that still has the manual from before issue 354. */
var readIsGone = (dw) => `dw wait-user: --read is gone: a Dialog holds no text to read. Fix: ${writeWhere(dw, "the text")}, then dw wait-user --next [--step] [--until-answered] [--then …] where the user has to press 次へ.`;
/** Said to an agent that still has the manual from before issue 382. */
var BANNER_IS_GONE = "dw ask: --banner is gone: the surface has one name, Note. Fix: dw ask --note";
var isValued = (word) => Object.hasOwn(VALUED, word);
/**
* Reads the arguments of dw ask and dw wait-user. Ends the command for an option without its value, and for one that is gone.
*
* Everything behind --then belongs to the step. A word that is no option is a word of the Dialog.
*/
function dialogArguments(dw, args) {
	const flags = /* @__PURE__ */ new Set();
	const values = {};
	const buttons = [];
	let text = "";
	let stepWords;
	for (let at = 0; at < args.length; at++) {
		const word = args[at];
		if (word === "--then") {
			stepWords = args.slice(at + 1);
			break;
		}
		if (isValued(word)) {
			const value = args[++at] || die(VALUED[word]);
			if (word === "--button") buttons.push(...value.split("\n"));
			else values[word] = value;
		} else if (word === "--read") throw new Exit(2, readIsGone(dw));
		else if (word === "--banner") throw new Exit(2, BANNER_IS_GONE);
		else if ([
			"--no-anchor",
			"--next",
			"--until-answered",
			"--step",
			"--note"
		].includes(word)) flags.add(word);
		else text = text === "" ? word : `${text} ${word}`;
	}
	return {
		text,
		again: text === "--wait",
		ok: values["--ok"],
		no: values["--no"],
		buttons,
		anchor: values["--anchor"] ?? "",
		noAnchor: flags.has("--no-anchor"),
		next: flags.has("--next"),
		ofStep: flags.has("--step"),
		note: flags.has("--note"),
		untilAnswered: flags.has("--until-answered"),
		stepWords
	};
}
// src/note/files.ts
/** The files of the Note without --keep. */
function plainNote(dw) {
	const at = (name) => path.join(dw.paths.explain, name);
	return {
		json: at("note.json"),
		page: at("note.html"),
		shown: at("note-shown.json")
	};
}
var keptFolder = (dw) => path.join(dw.paths.explain, "kept");
/** The files of the kept Note ID. */
function keptNote(dw, id) {
	const at = (end) => path.join(keptFolder(dw), `${id}${end}`);
	return {
		json: at(".json"),
		page: at(".html"),
		shown: at("-shown.json")
	};
}
/** What a Note's .json says; undefined when there is none. One that cannot be read counts as the oldest. */
function noteEntry(file) {
	if (!isFile(file)) return void 0;
	const note = readObject(file) ?? {};
	return {
		file,
		id: textOf(note["id"]),
		title: textOf(note["title"]),
		seq: typeof note["seq"] === "number" ? note["seq"] : 0,
		namesPlace: (note["anchor"] ?? null) !== null || note["noAnchor"] === true
	};
}
/** The kept Notes, oldest first. */
function keptNotes(dw) {
	let names = [];
	works(() => names = readdirSync(keptFolder(dw)));
	return names.filter((name) => /^[^.].*\.json$/.test(name) && !name.endsWith("-shown.json")).toSorted().flatMap((name) => noteEntry(path.join(keptFolder(dw), name)) ?? []).toSorted((one, other) => one.seq - other.seq);
}
/** Every Note there is, kept or not. */
function everyNote(dw) {
	const plain = noteEntry(plainNote(dw).json);
	return [...plain ? [plain] : [], ...keptNotes(dw)];
}
/** Whether the text is an id dw note made (<epoch>-<pid>-<random>). It becomes a part of a path: `../../settings` is none. */
function isNoteId(id) {
	return /^[0-9]+(?:-[0-9]+)+$/.test(id);
}
/** Removes the kept Note ID: its file, its page and the frame the HUD reported. False when there is no such Note. */
function removeKept(dw, id) {
	if (!isNoteId(id) || !isFile(keptNote(dw, id).json)) return false;
	const { json, page, shown } = keptNote(dw, id);
	remove(json, page, shown);
	return true;
}
// src/note/shown.ts
/**
* What the agent showed last, which is what a Next dialog that opens now is about: the file of the newest Note on screen
* (.json), or the Markdown of the newest page (.md); undefined for neither.
*
* It goes by what was shown last also when the user has gone back to an earlier page. Called for the light around a Dialog, and
* by dw note.
*/
function shownLast(dw) {
	const plain = plainNote(dw).json;
	const note = (surfaceOn(dw, "note") ? everyNote(dw) : []).filter(({ file, id }) => id !== "" && isOnScreen(file, id)).toSorted((one, other) => one.seq - other.seq).at(-1)?.file;
	const page = surfaceOn(dw, "explainer") ? newestPage(dw) : void 0;
	if (note === void 0 || note === plain || page === void 0) return note ?? page;
	return (writtenAt(note) ?? 0) > (writtenAt(page) ?? 0) ? note : page;
}
/** The HUD writes the frame of a Note on screen, and takes that file away when the user closes the Note. */
function isOnScreen(file, id) {
	return readObject(file.replace(/\.json$/, "-shown.json"))?.["id"] === id;
}
/** The Markdown of the Explainer's newest page. */
function newestPage(dw) {
	const folder = path.join(dw.paths.explain, "pages");
	let names = [];
	works(() => names = readdirSync(folder));
	const newest = names.filter((name) => /^[0-9]+\.md$/.test(name)).toSorted((one, other) => Number.parseInt(one, 10) - Number.parseInt(other, 10)).at(-1);
	return newest === void 0 ? void 0 : path.join(folder, newest);
}
/**
* Whether a Next dialog opened now is for the Explainer's page: the page is what the agent showed last, and the agent has
* not turned to an app since (issue 243).
*
* explain/aside says that it has: there from dw explain --back or --hide, from the start of a demonstration and from a Note
* with a place, also once the user has closed it; gone with a new page and dw explain --show. `Explainer.isAside` in the
* HUD reads it too. Called by the Next dialog and by dw note.
*/
function dialogIsForPage(dw, shown = shownLast(dw)) {
	if (!shown?.endsWith(".md")) return false;
	const asked = readWord(path.join(dw.paths.explain, "visibility-request"));
	if (asked === "back" || asked.startsWith("hide")) return false;
	return asked === "show" || !isThere(path.join(dw.paths.explain, "aside"));
}
/**
* Says that the screen stays bright around WHAT (`this Note`), and HOW to give the place.
*
* No refusal: a place the agent forgot went unseen in 13 of 156 Dialogs. Silent with the user's switch off, when a place would
* change nothing. Called by a Dialog and by dw note.
*/
function noPlaceNote(dw, what, how) {
	if (!settingOn(dw, "explain.dimming", true)) return;
	dw.err(`note: nothing is dark around ${what}: it names no place on the screen. Give the place with ${how}. --no-anchor: the text is about nothing on the screen.\n`);
}
/**
* Removes the Note shown without --keep, and leaves the kept ones.
*
* Called by a new Explainer page and by dw debug resume: both are about what that Note explained, and an answer the reader
* keeps outlives them.
*/
function clearUnkeptNote(dw) {
	const { json, shown } = plainNote(dw);
	remove(json, shown);
}
/**
* Whether a Note that is there has a code link, those of the earlier steps in its page too.
*
* Only the Note's data counts: the script it shares with the pages names GitHub itself. Called by dw explain --clear, which
* leaves the code cache for such a link.
*/
function notesHaveCodeLinks(dw) {
	return everyNote(dw).some(({ file }) => {
		const page = readText(file.replace(/\.json$/, ".html")) ?? "";
		return codeLinks(/<script id="dw-data"[^\n]*\n([^\n]*)/.exec(page)?.[1] ?? "").length > 0;
	});
}
// src/note/steps.ts
var MOST_STEPS = 40;
/** The bytes that the text of one step may have, and those of a run's steps together. */
var MOST_TEXT = 32768;
var MOST_TEXTS = 409600;
var stepsFolder = (dw) => path.join(dw.paths.explain, "steps");
var runFile = (dw) => path.join(stepsFolder(dw), "run.json");
var textFile = (dw, n) => path.join(stepsFolder(dw), `${n}.md`);
/** Reads the run of the current section. Called by dw note, and by the Next dialog that names its step. */
function runOnFile(dw) {
	const file = runFile(dw);
	if (!isFile(file)) return { kind: "none" };
	const run = runOf(readObject(file));
	if (!run) return {
		kind: "unreadable",
		reason: `dw: the run of steps on file cannot be read (${file}): nothing was changed. Start the run over with --first, or remove the folder ${stepsFolder(dw)}`
	};
	return run.section === sectionNow(dw) ? {
		kind: "run",
		run
	} : { kind: "none" };
}
var sectionNow = (dw) => readBody(path.join(dw.paths.home, "step"));
function runOf(value) {
	if (!value) return void 0;
	const { section, planned = [], steps, current } = value;
	if (typeof section !== "string" || typeof current !== "number") return void 0;
	if (!Array.isArray(planned) || !planned.every((one) => typeof one === "string")) return void 0;
	if (!Array.isArray(steps)) return void 0;
	const read = steps.map(stepOf$2);
	return read.every((one) => one !== void 0) ? {
		section,
		planned,
		steps: read,
		current
	} : void 0;
}
function stepOf$2(value) {
	const { n, name, place, checked, key } = objectOf(value) ?? {};
	if (typeof n !== "number" || typeof name !== "string") return void 0;
	return {
		n,
		name,
		...typeof place === "string" ? { place } : {},
		...typeof checked === "boolean" ? { checked } : {},
		...typeof key === "string" ? { key } : {}
	};
}
/**
* The run as it would be with the step that was asked for. Writes nothing.
*
* Called by dw note, which writes it with `commitStep`, and by dw debug show for the page of a Pause, before the Note.
*/
function runWith(dw, ask) {
	const found = ask.first ? { kind: "none" } : runOnFile(dw);
	if (found.kind === "unreadable") return { refused: found.reason };
	const run = found.kind === "run" ? found.run : {
		section: "",
		planned: [],
		steps: [],
		current: 0
	};
	const plan = ask.planned === "" ? { value: run.planned } : plannedNames(ask.planned, run);
	if ("refused" in plan) return plan;
	const base = {
		...run,
		section: sectionNow(dw),
		planned: plan.value
	};
	const { steps } = run;
	const step = {
		name: ask.name,
		...ask.place === "" ? {} : {
			place: ask.place,
			checked: ask.marked !== "unread"
		},
		...ask.key === "" ? {} : { key: ask.key }
	};
	const wrote = (n, all, current) => ({ value: {
		...base,
		steps: all,
		current,
		written: n,
		selection: ask.marked === void 0 ? null : n
	} });
	if (ask.replace !== "") {
		const n = Number(ask.replace);
		const old = steps.find((one) => one.n === n);
		if (!old) return { refused: `dw: there is no step ${n} in this run (it has ${steps.length})` };
		const { name: _name, ...kept } = old;
		return wrote(n, steps.map((one) => one === old ? {
			...kept,
			...step,
			n
		} : one), run.current);
	}
	const same = ask.key === "" ? void 0 : steps.find(({ key }) => key === ask.key);
	if (same) return wrote(same.n, steps.map((one) => one === same ? {
		...step,
		n: same.n
	} : one), same.n);
	if (steps.length >= MOST_STEPS) return { refused: `dw: a run holds ${MOST_STEPS} steps at most: start a new section (dw step), or a new run with --first` };
	const n = steps.length + 1;
	return wrote(n, [...steps, {
		...step,
		n
	}], n);
}
/** The names of a plan, one a line. It goes with the first step of a run. */
function plannedNames(file, run) {
	if (!isFile(file)) return { refused: `dw: no such file: ${file} (--planned takes a file with the run's step names, one a line)` };
	if (run.steps.length > 0) return { refused: "dw: --planned goes with the first step of a run (this run has steps already): start a new one with --first, or leave it out" };
	const text = readText(file);
	if (text === void 0) return { refused: `dw: ${file} could not be read: the run got no plan, and no step was added` };
	const names = text.split("\n").map((line) => line.trim()).filter((line) => line !== "");
	return names.length > 0 ? { value: names } : { refused: `dw: ${file} names no step (one name a line, every step of the run in order)` };
}
/**
* Why the run cannot hold the Markdown file as the text of the step it was written for; undefined when it can.
*
* Only the texts that the run keeps count: those of a run that is over go when this one is written. Called by dw note
* before it marks anything in the IDE, and by dw debug show before it shows a page that lists the step.
*/
function tooMuchText(dw, run, markdownFile) {
	const size = fileSize(markdownFile);
	if (size > MOST_TEXT) return `dw: the text of a step is ${size} bytes: ${MOST_TEXT} at most (a Note is a few sentences; the long version goes on a page)`;
	let all = size;
	for (const { n } of run.steps) if (n !== run.written) all += fileSize(textFile(dw, n));
	return all <= MOST_TEXTS ? void 0 : `dw: the steps of this run hold ${all} bytes of text: ${MOST_TEXTS} at most; start a new section (dw step), or a new run with --first`;
}
/**
* What a Note's page draws of the run: a row for each step that was explained, with its text, and the planned ones after.
*
* @param markdownFile - The text of the step that is written: it is not in the run's folder yet.
*/
function stepperData(dw, run, markdownFile) {
	const rows = [];
	for (const { n, name, place = "", checked = true } of run.steps) {
		const file = n === run.written ? markdownFile : textFile(dw, n);
		const markdown = readText(file);
		if (markdown === void 0) return { refused: `dw: the text of step ${n} is missing (${file}): start the run over with --first` };
		rows.push({
			n,
			name,
			place,
			checked,
			state: n === run.current ? "current" : "explained",
			markdown
		});
	}
	const done = rows.length;
	for (const [at, name] of run.planned.slice(done).entries()) rows.push({
		n: done + at + 1,
		name,
		place: "",
		checked: true,
		state: "planned"
	});
	return { value: {
		current: run.current,
		view: run.written,
		selection: run.selection,
		total: run.planned.length >= done && run.planned.length > 0 ? run.planned.length : null,
		rows
	} };
}
/**
* Writes the run and the step's text. Undefined, with nothing changed, when they cannot be written.
*
* What was there stays beside them under another name until the Note is in place. Called by dw note under the Notes' lock.
*/
function commitStep(dw, run, text) {
	const folder = stepsFolder(dw);
	const swaps = [];
	const undo = () => {
		for (const swap of swaps.toReversed()) works(swap.undo);
		works(() => rmdirSync(folder));
	};
	if (!works(() => {
		mkdirSync(folder, {
			recursive: true,
			mode: 448
		});
		chmodSync(folder, 448);
		for (const name of readdirSync(folder)) if (name.startsWith(".")) remove(path.join(folder, name));
		swaps.push(swapIn(textFile(dw, run.written), text));
		swaps.push(swapIn(runFile(dw), `${JSON.stringify(run, null, 2)}\n`));
	})) {
		undo();
		return;
	}
	const settle = () => {
		for (const swap of swaps) works(swap.settle);
		const kept = new Set(run.steps.map(({ n }) => `${n}.md`));
		works(() => {
			for (const name of readdirSync(folder)) if (/^[0-9].*\.md$/.test(name) && !kept.has(name)) remove(path.join(folder, name));
		});
	};
	return {
		undo,
		settle
	};
}
/** Puts TEXT in the place of a file, for the owner alone. What was there keeps a second name. Throws with nothing changed. */
function swapIn(file, text) {
	const old = `${partOf(file)}.old`;
	const part = partOf(file);
	const had = isFile(file);
	try {
		if (had) linkSync(file, old);
		writeFileSync(part, text, {
			flag: "wx",
			mode: 384
		});
		renameSync(part, file);
	} catch (error) {
		remove(old, part);
		throw error;
	}
	return {
		undo: () => had ? renameSync(old, file) : remove(file),
		settle: () => remove(old)
	};
}
// src/ask/newDialog.ts
/** What a Dialog has when its caller says nothing else. */
var DEFAULTS = {
	ask: {
		ok: "続ける",
		no: "キャンセル",
		icon: "❓"
	},
	"wait-user": {
		ok: "完了しました",
		no: "できない・中断",
		icon: "🙋"
	}
};
/** The question of dw ask --note. */
var NOTE_QUESTION = {
	kind: "ask",
	next: false,
	forPage: false,
	text: "コードの横に Note も出しますか",
	ok: "出す",
	no: "出さない",
	icon: "❓",
	buttons: [],
	anchor: void 0,
	grantsNote: true
};
/** The feedback button of a Next dialog beside a page or a Note. */
var READING = "読んでいます";
var ANCHOR = /^-?[0-9]+(?:\.[0-9]+)?(?:,-?[0-9]+(?:\.[0-9]+)?){3}$/;
/** The place of --anchor; undefined without one. Ends the command for a text that is no place. */
function placeOf$2(kind, anchor) {
	if (anchor === "") return void 0;
	const place = anchor.split(",").map(Number);
	const [, , width = 0, height = 0] = place;
	if (!ANCHOR.test(anchor) || width <= 0 || height <= 0) die(`dw ${kind}: --anchor takes X,Y,W,H: screen points from the top-left corner, with a width and a height above 0`);
	return place;
}
/** Refuses options about the place of what the Dialog is about that cannot go together. The open Dialog keeps its own place. */
function checkPlace(kind, { anchor, noAnchor, next, again }) {
	if (anchor !== "" && again) die(`dw ${kind}: --anchor goes with a new Dialog, not with --wait`);
	placeOf$2(kind, anchor);
	if (!noAnchor) return;
	if (!next || again) die(`dw ${kind}: --no-anchor goes with --next, on a new Dialog`);
	if (anchor !== "") die(`dw ${kind}: --no-anchor says that 次へ is about nothing on the screen: leave out --anchor, or leave out --no-anchor`);
}
/** Refuses options that only a Next dialog takes, and those that it does not take. */
function checkNext(dw, kind, asked) {
	const { next, no, ofStep, text, again } = asked;
	if (next) {
		if (kind !== "wait-user") die(`dw ${kind} takes no --next`);
		if (no !== void 0) die("--no does not go with --next: a Next dialog has one answer, 次へ. The user asks in the Mirror");
		if (text !== "" && !again) throw new Exit(2, `dw wait-user --next takes no text: its words are dw's own. Fix: leave the text out, and ${writeWhere(dw)}.`);
	}
	if (ofStep && !next) die("--step goes with --next: dw wait-user --next --step");
}
/** Refuses anything beside --note: the question and its answers are dw's own, as they move a switch of the user's. */
function checkNoteQuestion(kind, asked) {
	const { text, ok, no, buttons, anchor, stepWords } = asked;
	if (kind !== "ask") die(`dw ${kind} takes no --note`);
	if (text === "" && ok === void 0 && no === void 0 && buttons.length === 0 && !anchor && !stepWords) return;
	throw new Exit(2, "dw ask --note takes nothing beside it: its words are dw's own. Fix: dw ask --note [--until-answered]");
}
/** Every sign that breaks a line, and every other control character. */
var BREAKS = String.raw`[\p{Cc}\p{Zl}\p{Zp}]`;
/** Most of a question, in full-width characters (a Latin letter or a digit is half of one): what two lines hold. */
var TEXT_COLUMNS = 60;
/**
* Keeps text to read out of a Dialog: it asks one short thing (issue 354). Ends the command with 2 before it opens.
*
* What it explains goes where the user can switch it off, and what they agree to stands in the Dialog whole.
*/
function checkText(dw, kind, text) {
	const columns = columnsOf(text);
	const why = new RegExp(BREAKS, "u").test(text) ? "a question has one line" : columns > TEXT_COLUMNS ? `this text is ${columns} full-width characters wide, and a Dialog takes ${TEXT_COLUMNS}` : void 0;
	if (why === void 0) return;
	throw new Exit(2, `dw ${kind}: ${why}. Fix: ask one short thing here, and ${writeWhere(dw, "what it is about", "it")} first.`);
}
/**
* Describes the Dialog that the arguments ask for.
*
* A Next dialog has one answer, 次へ, and words of dw's own. Without --anchor it is for the page when the page is what the
* agent showed last, and else it goes by the place of the Note on screen: the HUD keeps that lit and the rest dark (issues
* 236 and 243). Called by dw ask and dw wait-user once the options were checked.
*/
function describeDialog(dw, kind, asked) {
	if (asked.note) return NOTE_QUESTION;
	const { next, noAnchor } = asked;
	const { DW_ASK_OK, DW_ASK_NO, DW_ASK_ICON } = dw.env;
	const usual = DEFAULTS[kind];
	const place = placeOf$2(kind, asked.anchor);
	const shown = next ? shownLast(dw) : void 0;
	const forPage = next && !place && !noAnchor && dialogIsForPage(dw, shown);
	return {
		kind,
		next,
		forPage,
		text: next ? nextText(dw, asked.ofStep, forPage ? shown : void 0) : asked.text,
		ok: asked.ok ?? (next ? "次へ" : DW_ASK_OK || usual.ok),
		no: asked.no ?? (next ? "" : DW_ASK_NO || usual.no),
		icon: DW_ASK_ICON || usual.icon,
		buttons: [...forPage || shown?.endsWith(".json") ? [READING] : [], ...asked.buttons],
		anchor: place
	};
}
/**
* The words of a Next dialog: what the user has before them, never what they should read about it.
*
* @param page - The Markdown of the Explainer's page that it is for.
* @returns `Stepper 3/5「RuleC」` with --step, `Explainer のページ 3 を読み終えたら` for a page, else `続けますか`.
*/
function nextText(dw, ofStep, page) {
	if (ofStep) return stepText(dw);
	return page === void 0 ? "続けますか" : `Explainer のページ ${Number.parseInt(path.basename(page), 10)} を読み終えたら`;
}
/**
* The step on screen, as the Stepper counts it: `Stepper 3/5「RuleC」`.
*
* From the run that dw note --step wrote, so the agent never types a count (issue 81); the total only for a planned run that
* still fits its plan. Ends the command when the Note on screen is no step of this section's run: an aside took its place,
* or the user closed it, and the HUD then takes note-shown.json away.
*/
function stepText(dw) {
	refuseWhenOff(dw, "dw wait-user --next --step", "note");
	const { json, shown } = plainNote(dw);
	const note = readObject(json);
	const found = runOnFile(dw);
	const run = found.kind === "run" ? found.run : void 0;
	const step = run?.steps.find(({ n }) => n === note?.["step"]);
	const isShown = (note?.["id"] ?? null) !== null && readObject(shown)?.["id"] === note?.["id"];
	if (!run || !step || step.name === "" || !isShown) die("the Note on screen is no step of this section's run (an aside took its place, the user closed it, or the section is new): show the step first (dw note <file.md> --step \"<name>\"), or wait with dw wait-user --next");
	const { planned, steps } = run;
	const total = planned.length > 0 && planned.length >= steps.length ? `/${planned.length}` : "";
	const count = `Stepper ${step.n}${total}`;
	return `${count}「${cutTo(step.name.replace(new RegExp(BREAKS, "gu"), " "), TEXT_COLUMNS - columnsOf(`${count}「」`))}」`;
}
/** A step's name as far as COLUMNS full-width characters go, with … for the rest: its Stepper has it whole. */
function cutTo(name, columns) {
	if (columnsOf(name) <= columns) return name;
	let kept = "";
	for (const sign of name) {
		if (columnsOf(`${kept}${sign}…`) > columns) break;
		kept += sign;
	}
	return `${kept}…`;
}
// src/explain/cleared.ts
/**
* A folder of explain/cleared/ that is not there yet, for pages kept aside. dw deletes nothing in explain/cleared/.
*
* Two in one second and one `dw` (a page whose Record is gone, then the panel's own pages at a clear) get two. Called by
* dw explain --clear and by the save of a page that an ended dw explain left.
*/
function clearedFolder(dw) {
	const base = path.join(dw.paths.explain, "cleared", `pages-${folderTime(dw.now())}-${process.pid}`);
	let folder = base;
	for (let tries = 1; isThere(folder); tries++) folder = `${base}-${tries}`;
	return folder;
}
// src/explain/numberedTitle.ts
/**
* The title of a page that has no heading the HUD shows and got none with --title: its number.
*
* Called by dw explain, and by what gives the pages of a Record their titles back.
*/
var numberedTitle = (number) => `ページ ${number}`;
/**
* Whether a title is the one `dw` gave the page itself. Records from before issue 382 hold it as `解説 3`, and their files as
* `03-解説-3.md`.
*
* @example
* isNumberedTitle('ページ 3', 3) // => true
* isNumberedTitle('解説 3', 3)   // => true
* isNumberedTitle('合計', 3)     // => false
*/
var isNumberedTitle = (title, number) => title === numberedTitle(number) || title === `解説 ${number}`;
// src/explain/panel.ts
/** The index of the Explainer's pages. The HUD reads it. */
var indexFile = (dw) => path.join(dw.paths.explain, "index.json");
/** The name of a page's file without its ending, as the index and the HUD spell it: `pages/007`. */
var pageName = (number) => `pages/${String(number).padStart(3, "0")}`;
/** The Markdown of page N, kept beside its HTML. */
var pageSource = (dw, number) => path.join(dw.paths.explain, `${pageName(number)}.md`);
/** The page N that the HUD loads. */
var pageHtml = (dw, number) => path.join(dw.paths.explain, `${pageName(number)}.html`);
/** The index of the Explainer; undefined when it is not there or cannot be read as one. */
function readPanel(dw) {
	const { current, pages } = fieldsOf(readJson(indexFile(dw)));
	if (!Array.isArray(pages)) return void 0;
	return {
		current: typeof current === "number" ? current : 0,
		entries: pages
	};
}
/** An index without a page, as dw explain --clear and a first page write it. */
var EMPTY_INDEX = "{\"current\":0,\"pages\":[]}\n";
/** The page that an entry of the index names, or undefined for an entry without a page number. */
function panelPage(entry) {
	const { n, title, step, over, asked, selection } = fieldsOf(entry);
	if (typeof n !== "number" || !isPageNumber(n)) return void 0;
	return {
		number: n,
		title: textOf(title),
		section: textOf(step),
		...typeof over === "number" && { over },
		...typeof asked === "string" && { asked },
		...typeof selection === "string" && { selection }
	};
}
/** Page N as the index lists it. */
function listedPage(panel, number) {
	return panel?.entries.map(panelPage).find((page) => page?.number === number);
}
/** The number an entry of the index is sorted by. */
var order$1 = (entry) => Number(fieldsOf(entry)["n"] ?? 0);
/**
* Lists a page in the index, in place of the entry of its number, and makes CURRENT the page the panel shows.
*
* What else the file holds stays. Throws when the index cannot be read or written: the caller says which page it was.
*/
function listPage(dw, page, current) {
	const index = fieldsOf(readJson(indexFile(dw)));
	if (!Array.isArray(index["pages"])) throw new Error(`${indexFile(dw)} is no index of pages`);
	const entries = index["pages"].filter((entry) => fieldsOf(entry)["n"] !== page.number);
	const { number: n, title, section: step, over, asked, selection } = page;
	const sorted = [...entries, {
		n,
		title,
		step,
		file: `${pageName(n)}.html`,
		over,
		asked,
		selection
	}].toSorted((one, other) => order$1(one) - order$1(other));
	replaceFile(indexFile(dw), `${JSON.stringify({
		...index,
		pages: sorted,
		current
	}, null, 2)}\n`);
}
/**
* The data that dw wrote into the HTML of page N: its number, title, text and build. No fields when it cannot be read.
*
* It says what the HUD draws, also while the index still lists the page as it was before.
*/
function pageData(dw, number) {
	return fieldsOf(parsed(dataLine(pageHtml(dw, number))));
}
/** The line of JSON in the `dw-data` element of a page of the Explainer or a Note, '' when there is none. */
function dataLine(html) {
	const lines = (readText(html) ?? "").split("\n");
	const at = lines.findIndex((line) => line.includes("<script id=\"dw-data\""));
	return at === -1 ? "" : lines[at + 1] ?? "";
}
function parsed(line) {
	try {
		return JSON.parse(line);
	} catch {
		return;
	}
}
/**
* Whether page N still holds the build of that id. A later dw explain can use the number again.
*
* Called under the explainer's lock before a Pause is corrected, and before the page of a mark is saved.
*/
function pageHoldsBuild(dw, number, build) {
	const { n, buildId } = pageData(dw, number);
	return n === number && buildId === build;
}
// src/os/shell.ts
/** A text as one word of a shell, in single quotes: for a command that a message tells the agent to run. */
function shellWord(text) {
	return `'${text.replaceAll("'", String.raw`'\''`)}'`;
}
// src/record/entries.ts
/** The names in a Record's pages/, in order; none when the folder cannot be listed. */
function pageNames(record) {
	let names = [];
	works(() => names = readdirSync(path.join(record, "pages")));
	return names.toSorted();
}
/**
* The first entry of a Record's pages/ that `recordPages` leaves out: a link whose file is gone, a folder, something
* else that is no plain file, a name with a line break, or one that ends in .MD (this disk takes it for the .md file of
* that name, issue 207).
*
* Its name is never said: it comes from the page's title, which no scan for secrets has read. Called by dw handout, a
* clear, a resume and a start, which would else go on a page short without a word, and with a number by the save of that
* page, which could go through such a file.
*
* @param only - The page number to look at; any when left out.
*/
function oddEntry(record, only) {
	for (const name of pageNames(record)) {
		const number = pageNumber(name);
		if (number === void 0 || !/^[0-9][^]*-[^]*\.md$/i.test(name)) continue;
		if (only !== void 0 && number !== only) continue;
		const what = oddKind(path.join(record, "pages", name), name);
		if (what !== void 0) return {
			number,
			what
		};
	}
}
function oddKind(file, name) {
	if (name.includes("\n")) return "a file with a line break in its name";
	if (!name.endsWith(".md")) return "a page whose name does not end in .md (rename it to end in .md)";
	if (isFile(file)) return void 0;
	if (isFolder(file)) return "a folder";
	return isLink(file) ? "a link whose file is gone" : "not a plain file";
}
/**
* Whether anything in a Record's pages/ has page N's number, however it is spelt (1-, 01-, 001-) and whatever it is: a
* save of that page would replace it. Called by dw record, which never puts the panel's copy over a page of the Record.
*/
function hasPage(record, number) {
	return pageNames(record).some((name) => /^[0-9][^]*-[^]*\.md$/.test(name) && pageNumber(name) === number);
}
/**
* Whether page N is in place as `dw` writes a page: a plain file that is no link and can be read, under a name every list
* reads. `hasPage` counts more. Called by the sweep, which removes a page set aside only then (issue 206).
*/
function holdsPage(dw, record, number) {
	return recordPages(dw, record, { quiet: true }).some((page) => page.number === number && !isLink(page.file) && isReadable(page.file));
}
/**
* Whether a Record's pages may be written: a pages/ that is a link would change another folder's pages.
*
* Called by the save and the clear before they list, lock or write anything, and before a resume.
*/
function pagesWritable(dw, record) {
	if (!isLink(path.join(record, "pages"))) return true;
	dw.err(`dw: ${record}/pages is a symbolic link: put the record's own pages folder in its place; nothing was changed\n`);
	return false;
}
/** A page that a save moves out of the way: its number, the pid of that `dw` and a count. */
var ASIDE = /^\.[0-9][^]*\.aside\.[^]*\.[^]*$/;
/**
* The name of the first page a `dw` set aside that is still in pages/: after a sweep, one it could not put back under its
* number (issue 206). Called after each sweep, and before a resume.
*/
function asideLeft(record) {
	return pageNames(record).find((name) => ASIDE.test(name));
}
/** Whether a name in pages/ is a page that a save set aside. */
var isAside = (name) => ASIDE.test(name);
// src/record/permissions.ts
/** The permission bits a file has for its owner, its group and others. */
var bitsOf = (file) => statSync(file).mode & 511;
/** The bits a plain write gives a new file. */
var usualBits = () => 438 & ~process.umask();
/**
* The permission bits that the new file STAGED may take from FILE, whose place it takes.
*
* Bits name no group and hold no access control list: they mean for STAGED what they meant for FILE only when both have
* the same group and the same list. Where they do not, or where FILE is a link, others could get through STAGED what
* FILE kept from them: only the owner's part is given. Undefined when FILE's bits cannot be read. Called by the save.
*/
async function earlierBits(dw, file, staged) {
	let had;
	let now;
	try {
		had = statSync(file);
		now = statSync(staged);
	} catch {
		return;
	}
	const bits = had.mode & 511;
	const [hadList, nowList] = await Promise.all([listOf$2(dw, file), listOf$2(dw, staged)]);
	const link = isLink(file);
	if (!link && had.gid === now.gid && hadList !== void 0 && hadList === nowList) return {
		bits,
		ownerOnly: false,
		leftBehind: false
	};
	return {
		bits: bits & 448,
		ownerOnly: true,
		leftBehind: link || (bits & 63) !== 0 || hadList !== ""
	};
}
/**
* The access control list of a file as `ls` prints it, its own entries and those its folder handed down; '' for none,
* undefined when it cannot be listed. For a link it is the link's own.
*/
async function listOf$2(dw, file) {
	const { status, stdout } = await dw.run("/bin/ls", ["-leb", file], { stderr: "ignore" });
	return status === 0 ? stdout.trimEnd().split("\n").slice(1).join("\n") : void 0;
}
/**
* Gives a staged page its permission bits before it takes its name; false when it cannot have them.
*
* @param ownerOnly - Its folder's list goes too: an entry there could let in who the earlier file kept out.
*/
async function givePermissions(dw, staged, bits, ownerOnly) {
	if (ownerOnly) {
		const { status } = await dw.run("/bin/chmod", ["-N", staged], { stderr: "ignore" });
		if (status !== 0) return false;
	}
	try {
		chmodSync(staged, bits);
		return true;
	} catch {
		return false;
	}
}
/**
* Writes a file that its owner alone can read, for what `dw` stages beside a Record's index: its rows may be those of an
* index made private. What was under the name goes first; a link there is never written through. Throws when it cannot.
*/
function writePrivate(file, text) {
	rmSync(file, { force: true });
	writeFileSync(file, text, {
		flag: "wx",
		mode: 384
	});
}
/**
* Puts a staged file in place of a Record's sections.tsv by a rename: a reader sees the old index or the new one, never
* half of one.
*
* It gets the bits of the file it replaces, so a private index stays private whichever command rewrote it, else those of
* a plain write. A link is replaced itself, never followed. Throws, with the index as it was, when the bits cannot be
* given or the index cannot be replaced. Called by the save and the clear under the Record's lock.
*/
function installEntry(staged, file) {
	chmodSync(staged, isFile(file) && !isLink(file) ? bitsOf(file) : usualBits());
	if (isLink(file)) rmSync(file);
	if (isFolder(file)) throw new Error(`${file} is a folder`);
	renameSync(staged, file);
}
// src/record/sections.ts
/**
* Reads the text of a sections.tsv: `N<TAB>section[<TAB>title[<TAB>page it lies over<TAB>selected text]]`.
*
* The first row of a number counts. A blank section, as Records from before the first dw step had it, is no section.
* Called with the copy that dw handout and a resume read once, and by `readSections`.
*/
function parseSections(text) {
	const rows = /* @__PURE__ */ new Map();
	for (const line of text.split("\n")) {
		const [number = "", section = "", given = "", over = "", asked = ""] = line.split("	");
		if (!/^[0-9]+$/.test(number) || rows.has(Number(number))) continue;
		const under = /^[1-9][0-9]*$/.test(over) ? Number(over) : void 0;
		rows.set(Number(number), {
			section: section.trim() === "" ? "" : section,
			given,
			...under !== void 0 && under !== Number(number) && { over: under },
			asked
		});
	}
	return rows;
}
/** The rows of a Record's own sections.tsv; none when it is not there, no plain file or not readable. */
function readSections$1(record) {
	const found = readPlain(path.join(record, "pages/sections.tsv"));
	return parseSections(found.kind === "read" ? found.bytes.toString("utf8") : "");
}
/**
* The page that page N was stacked over and what was selected there; undefined for a page of its own, and for one whose
* source the Record does not hold any more. Called by the handbook, a resume and dw handout.
*/
function stackedOver(record, sections, number) {
	const row = sections.get(number);
	if (row?.over === void 0 || !hasPage(record, row.over)) return void 0;
	return {
		page: row.over,
		asked: row.asked
	};
}
/**
* The title of a page of a Record as an audience reads it: the one given with --title, else its first heading for that
* audience, else its file name. Called by a resume and dw handout.
*/
function recordedTitle(page, sections, audience) {
	const title = sections.get(page.number)?.given || firstHeading(page.text, audience);
	if (title !== "") return title;
	const numbered = numberedTitle(page.number);
	if (audience === "handout" && firstHeading(page.text, "hud") !== "") return numbered;
	const name = path.basename(page.file, ".md").replace(/^[^-]*-/, "");
	return isNumberedTitle(name.replace("-", " "), page.number) ? numbered : name;
}
// src/record/handbook.ts
/**
* Writes handbook.md of a Record anew: every page in reading order, as it was written, both audiences' blocks included.
*
* One that cannot be written is said, and the pages stand. Called by the save and the clear under the Record's lock.
*/
function rebuildHandbook(dw, record) {
	const file = path.join(record, "handbook.md");
	const staged = path.join(record, `.handbook.md.${process.pid}`);
	if (!works(() => replaceHandbook(staged, file, handbookText(dw, record)))) dw.err(`dw: ${file} could not be rebuilt (check its permissions): it does not show the pages as they are now; the pages themselves are saved\n`);
	works(() => remove(staged));
}
function handbookText(dw, record) {
	const sections = readSections$1(record);
	const parts = [Buffer.from(`# ${path.basename(record)}\n\nExplainer に表示したページを、読む順にまとめたものです（desktop-walkthrough の記録）。\n`)];
	for (const { number, file } of recordPages(dw, record)) {
		parts.push(Buffer.from("\n\n---\n\n"));
		const over = stackedOver(record, sections, number);
		if (over) {
			const what = over.asked === "" ? `${over.page} に重ねた説明` : `${over.page} で選んだ「${over.asked}」の説明`;
			parts.push(Buffer.from(`（ページ ${what}）\n\n`));
		}
		parts.push(readFileSync(file));
	}
	return Buffer.concat(parts);
}
/**
* Puts TEXT into handbook.md. A plain file with one name is written in place: it keeps its owner, its permissions and its
* access control list, which a new file renamed over it would not. The whole text is on the disk beside it first: a full
* disk leaves the handbook as it was. A write cut short is repaired by the next save.
*
* What is open is judged itself, so a link put there after a look is never written through. A link, a pipe or a second
* name of another file is replaced by a new file; for a second name with that file's bits, so a private handbook stays
* private. Throws when it is a folder or cannot be written.
*/
function replaceHandbook(staged, file, text) {
	writePrivate(staged, text);
	const bits = writeInPlace(file, text);
	if (bits === "written") return;
	chmodSync(staged, bits);
	if (isLink(file)) rmSync(file);
	if (isFolder(file)) throw new Error(`${file} is a folder`);
	renameSync(staged, file);
}
/** Writes a plain file that has one name; else gives the bits for the file that takes its place. */
function writeInPlace(file, text) {
	let opened;
	try {
		opened = openSync(file, constants$1.O_WRONLY | constants$1.O_NONBLOCK | constants$1.O_NOFOLLOW);
	} catch (error) {
		if ([
			"ENOENT",
			"ELOOP",
			"ENXIO",
			"EISDIR"
		].includes(errorCode(error) ?? "")) return usualBits();
		throw error;
	}
	try {
		const stat = fstatSync(opened);
		if (!stat.isFile()) return usualBits();
		if (stat.nlink !== 1) return stat.mode & 511;
		ftruncateSync(opened, 0);
		for (let at = 0; at < text.length;) at += writeSync(opened, text, at);
		return "written";
	} finally {
		closeSync(opened);
	}
}
// src/record/slug.ts
/** The most bytes a title gives to a file name. APFS takes 255 characters, most other disks 255 bytes. */
var SLUG_BYTES = 200;
/**
* The part of a file name that comes from a title: no path separators, backticks or control characters, blanks as
* hyphens, never two in a row, and 200 bytes at most, cut at a character's end.
*
* Why the cut: a page with a name past the disk's limit can never be written, so it would be missing from the Record and
* from every Handout for good. The whole title stays in sections.tsv and in the page's heading. Called by the save of a
* page and by dw note.
*/
function titleSlug(title) {
	const slug = title.replaceAll("`", "").replace(/[/:\t]/g, "-").replace(/\p{Cc}/gu, "").replace(/[ -]+/g, "-");
	let bytes = 0;
	let cut = "";
	for (const character of slug) {
		bytes += Buffer.byteLength(character);
		if (bytes > SLUG_BYTES) break;
		cut += character;
	}
	return cut;
}
// src/record/sweep.ts
/** What a save stages in pages/ under a name of its process. */
var STAGED = [
	/^\.sections\.rows\./,
	/^sections\.tsv\.part\./,
	/^\.[0-9].*\.md\.part\./
];
/**
* Clears what a `dw` that was ended inside a save left in a Record. False when a page it had set aside stays where it is.
*
* Staged files go. A page set aside goes only when the page of its number is in place, and else comes back under its
* number, titled by its own heading: an entry under the number that is no such page (a link, a folder, a page that cannot
* be read) is no reason to remove what could be the page's only copy (issue 206). One that cannot come back stays, and
* each caller says so: the save goes on, the clear removes nothing, and a resume refuses the Record. Called by them under
* the Record's lock, before they stage anything.
*/
function sweepRecord(dw, record) {
	const pages = path.join(record, "pages");
	for (const name of pageNames(record)) if (STAGED.some((staged) => staged.test(name)) && isFile(path.join(pages, name))) works(() => remove(path.join(pages, name)));
	works(() => {
		for (const name of readdirSync(record)) if (name.startsWith(".handbook.md.")) remove(path.join(record, name));
	});
	let whole = true;
	for (const name of pageNames(record).filter(isAside)) {
		const file = path.join(pages, name);
		const [, digits] = /^\.([0-9]+)\./.exec(name) ?? [];
		if (digits === void 0 || !isFile(file)) continue;
		if (digits.length > 9 || holdsPage(dw, record, Number(digits))) works(() => remove(file));
		else if (!putBack(pages, name, digits)) whole = false;
	}
	return whole;
}
/** Gives a page set aside its name again. Never over anything that has the name. */
function putBack(pages, name, digits) {
	const file = path.join(pages, name);
	const heading = firstHeading(readText(file) ?? "", "hud") || numberedTitle(Number(digits));
	const place = path.join(pages, `${digits}-${titleSlug(heading)}.md`);
	return !isThere(place) && works(() => renameSync(file, place));
}
// src/record/page.ts
/**
* Keeps a page of the Explainer in a Record as pages/NN-title.md, with its row in sections.tsv and its line in the
* journal, and writes the handbook anew.
*
* A save that cannot go on leaves the Record as it was and says why. The page that had the number is set aside until the
* new one and its row are both in place. False when the page is not saved, or when the journal could not take its line:
* the caller then says how to save it again. Called by dw explain under the explainer's lock, by dw record, and by the
* save of a page that an ended dw explain left.
*/
async function savePage(dw, page) {
	const { number, record } = page;
	if (!isPageNumber(number)) {
		dw.err("dw: a page whose number is not between 1 and 999999999 cannot be kept in the record: the record was left as it was\n");
		return false;
	}
	if (!pagesWritable(dw, record)) return false;
	const pages = path.join(record, "pages");
	works(() => mkdirSync(pages, { recursive: true }));
	const lock = await holdLock(dw, path.join(pages, ".dw-lock"), { wait: page.wait ?? 10 });
	if (!lock) return false;
	try {
		if (!sweepRecord(dw, record)) dw.err(`dw: ${pages} holds a page a dw set aside (${asideLeft(record) ?? ""}) that could not be put back under its number: rename it to NN-<title>.md, or dw go cannot take up the Record\n`);
		const staged = await stagePage(dw, page);
		if (!staged) return false;
		const saved = installPage(dw, page, staged);
		if (saved === "failed") return false;
		if (staged.leftBehind) dw.err(`dw: page ${number}: the file it took the place of was a link, or its group or its access control list was not the one a new file gets here: the new file is its owner's alone; set its group, its list or its permissions again if others should read it\n`);
		rebuildHandbook(dw, record);
		return saved === "saved";
	} finally {
		lock.release();
	}
}
/**
* Makes everything a save needs, and changes nothing that a reader sees. Undefined, with the reason said, when one part
* cannot be made: what was staged goes.
*
* All that takes time stands here: a signal still ends the command, with the Record as it was.
*/
async function stagePage(dw, page) {
	const { number, record } = page;
	const pages = path.join(record, "pages");
	const file = path.join(pages, `${padded(number)}-${titleSlug(page.title)}.md`);
	const part = path.join(pages, `.${padded(number)}.md.part.${process.pid}`);
	const sections = path.join(pages, "sections.tsv");
	const index = `${sections}.part.${process.pid}`;
	const refuse = (why) => {
		works(() => remove(part));
		works(() => remove(index));
		dw.err(`dw: page ${number}${why}\n`);
	};
	if (!plainOrAbsent(file)) return refuse(`: ${file} is not a plain file: move it away, then save the page again; the record was left as it was`);
	const odd = oddEntry(record, number);
	if (odd) return refuse(`: ${pages} holds that number as ${odd.what}: rename or remove it, then save the page again; the record was left as it was`);
	const rows = M(readPlain(sections)).with({ kind: "read" }, ({ bytes }) => bytes.toString("latin1")).with({ kind: "absent" }, () => "").with({ kind: "notPlain" }, () => refuse(`: ${sections} is not a plain file (a link, a pipe or a folder): put the file dw wrote back, or remove it; the record was left as it was`)).with({ kind: "unreadable" }, () => refuse(`: ${sections} cannot be read: the record was left as it was`)).exhaustive();
	if (rows === void 0) return void 0;
	const listed = listedPage(readPanel(dw), number);
	const row = [String(number), oneField(listed?.section ?? "")];
	if (listed?.over !== void 0) row.push(oneField(page.given), String(listed.over), oneField(listed.asked ?? ""));
	else if (page.given !== "") row.push(oneField(page.given));
	const newRow = Buffer.from(row.join("	")).toString("latin1");
	if (!works(() => writePrivate(index, Buffer.from(withRow(rows, number, newRow), "latin1")))) return refuse(": the record's sections.tsv could not be written: the record was left as it was");
	if (!works(() => {
		remove(part);
		copyFileSync(page.source, part);
		chmodSync(part, 384);
	})) return refuse(` could not be kept in the record (${pages}): its earlier version stays`);
	const earlier = pageNames(record).filter((name) => pageNumber(name) === number && /^[0-9][^]*-[^]*\.md$/.test(name)).map((name) => path.join(pages, name)).filter(isFile);
	let bits = 511;
	let ownerOnly = false;
	let leftBehind = false;
	for (const old of earlier) {
		const had = await earlierBits(dw, old, part);
		if (!had) return refuse(`: the permissions of its earlier file ${path.basename(old)} could not be read: the record was left as it was`);
		bits &= had.bits;
		ownerOnly ||= had.ownerOnly;
		leftBehind ||= had.leftBehind;
	}
	if (!await givePermissions(dw, part, earlier.length > 0 ? bits : usualBits(), ownerOnly)) return refuse(` could not be given its permissions in the record (${pages}): its earlier version stays`);
	return {
		file,
		part,
		index,
		earlier,
		over: listed?.over,
		leftBehind
	};
}
/**
* Puts a staged page and its row in place, and its line into the journal, in one go: no `await` stands in here, so no
* signal ends the command between two of the renames, which would leave the Record without the page. Nothing slow
* belongs here: Stop's KILL follows its TERM by 100 ms.
*
* The files that had its number are set aside first, under hidden names that no list reads, and come back when any step
* fails. The line is written with the page, so a Stop right after it loses no line.
*/
function installPage(dw, page, { file, part, index, earlier, over }) {
	const { number, title, record } = page;
	const pages = path.join(record, "pages");
	const aside = (at) => path.join(pages, `.${padded(number)}.aside.${process.pid}.${at}`);
	let moved = 0;
	const undo = (why) => {
		earlier.slice(0, moved).forEach((old, at) => {
			if (works(() => renameSync(aside(at), old))) return;
			dw.err(`dw: ${path.basename(old)} could not be put back: it is at ${aside(at)}\n`);
		});
		works(() => remove(part));
		works(() => remove(index));
		dw.err(`dw: page ${number}${why}\n`);
		return "failed";
	};
	for (const old of earlier) {
		if (!works(() => renameSync(old, aside(moved)))) return undo(`: its earlier file ${path.basename(old)} could not be replaced (check its permissions): the record was left as it was`);
		moved++;
	}
	if (!works(() => renameSync(part, file))) return undo(` could not be kept in the record (${pages}): its earlier version stays`);
	if (!works(() => installEntry(index, path.join(pages, "sections.tsv")))) {
		works(() => remove(file));
		return undo(": its row in the record's sections.tsv could not be saved (check the file's permissions): the record was left as it was");
	}
	for (let at = 0; at < moved; at++) works(() => remove(aside(at)));
	if (page.quiet) return "saved";
	return journalTo(dw, record, `📖 Explainer のページ ${number}「${title}」${over === void 0 ? "" : `（ページ ${over} に重ねた）`} → pages/${path.basename(file)}`) ? "saved" : "journalFailed";
}
var padded = (number) => String(number).padStart(2, "0");
/** A text as one field of sections.tsv: a tab or a line break in it would break the row. */
var oneField = (text) => text.replace(/[\t\r\n]/g, " ");
/** The number a row begins with. */
var order = (row) => Number(/^[0-9]+/.exec(row)?.[0] ?? 0);
/** The rows of an index with the row of one page in place of its earlier one, in the order of their numbers. */
function withRow(rows, number, row) {
	const others = rows.replace(/\n$/, "").split("\n");
	return [...rows === "" ? [] : others.filter((line) => !line.startsWith(`${number}\t`)), row].toSorted((one, other) => order(one) - order(other) || (one < other ? -1 : 1)).map((line) => `${line}\n`).join("");
}
// src/record/pending.ts
/**
* The file that holds the mark, its parts one a line. dw explain writes it under the explainer's lock before the page is
* built and removes it once the Record took the page, or once it said that the Record could not.
*/
var pendingFile = (dw) => path.join(dw.paths.explain, ".recording");
/** Whether a dw explain that was ended left its mark, or a save after dw end kept it. */
var isPending = (dw) => isFile(pendingFile(dw));
/** Writes the mark of a page. One that cannot be written is said, and the page goes on. */
function markPending(dw, { number, build, record }) {
	const file = pendingFile(dw);
	writes(file, dw.err, () => writeFileSync(file, `${number}\n${build}\n${record}\n`));
}
/** Takes the mark away. */
var unmarkPending = (dw) => void works(() => remove(pendingFile(dw)));
/** The mark; undefined for one that is not whole, as its writer was ended inside it: it names no page. */
function readPending(dw) {
	const lines = (readText(pendingFile(dw)) ?? "").split("\n");
	const [number = "", build = "", record = ""] = lines;
	if (lines.length < 4 || !/^[0-9]{1,9}$/.test(number)) return void 0;
	return {
		number: Number(number),
		build,
		record
	};
}
/**
* Saves the page of the mark that a dw explain left when it was ended between the panel and the Record (Stop on a prepared
* page, Ctrl-C). That page alone, and only while the panel lists it and shows the build that the mark names.
*
* - The Record lacks the page, or holds an earlier text of it: it is saved with its journal line.
* - The Record holds the same text, written after the mark: saved again without a second line, for its row and the
*   handbook. The same text from before the mark is an earlier showing, and the page gets its line. So does one that the
*   journal does not name.
* - The Record's page was changed after the mark and is not the panel's text: someone's edit, which stays.
*
* One attempt: the mark goes when it ends, and a page the Record could not take is named with the command that records it.
* After dw end that command would be refused, so the mark stays then and dw record is named; while it stays, the commands
* that change the panel stop. A copy goes into explain/cleared/, where dw deletes nothing, for a start, when the Record's
* folder is gone and when the panel's own files cannot be read; a page that cannot be copied keeps its mark.
*
* Called with the explainer's lock held, by every command that takes it, before it changes the panel or the Record: dw
* explain, dw record, a start, dw end, and a wait whose prepared step it ended.
*/
async function savePending(dw, options = {}) {
	if (!isPending(dw)) return "none";
	const mark = readPending(dw);
	if (!mark) {
		unmarkPending(dw);
		return "none";
	}
	const { number, record } = mark;
	const source = pageSource(dw, number);
	const shown = judgeShown(dw, mark);
	if (shown === "no") {
		unmarkPending(dw);
		return "none";
	}
	const held = heldByRecord(dw, mark);
	if (held === "edited") {
		unmarkPending(dw);
		return "none";
	}
	const { title, given } = panelTitle(pageData(dw, number)["title"], number, source);
	if (shown === "unknown") dw.err(`dw: the panel's own files of page ${number} cannot be read (check their permissions in ${dw.paths.explain})\n`);
	else if (!isFolder(record)) dw.err(`dw: page ${number} belongs to the Record ${record}, which is gone\n`);
	else {
		if (await savePage(dw, {
			number,
			title,
			source,
			given,
			record,
			quiet: held === "saved",
			wait: options.wait
		})) {
			unmarkPending(dw);
			return "saved";
		}
		if (!options.keep) return nameRetry(dw, mark, source, given);
	}
	return keepCopy(dw, mark, source, given);
}
/** Whether the panel shows the build that the mark names; `unknown` when the panel's own files cannot say so. */
function judgeShown(dw, { number, build }) {
	if (build === "" || !isFile(pageSource(dw, number))) return "no";
	const html = pageHtml(dw, number);
	const panel = readPanel(dw);
	if (isThere(html) && (!isReadable(html) || !panel)) return "unknown";
	return pageHoldsBuild(dw, number, build) && listedPage(panel, number) ? "yes" : "no";
}
/** What the Record holds under the number of the mark's page. */
function heldByRecord(dw, { number, record }) {
	const kept = recordPages(dw, record, { quiet: true }).find((page) => page.number === number)?.file;
	if (kept === void 0) return "other";
	let keptAt = 0;
	works(() => keptAt = statSync(kept).mtimeMs);
	const markedAt = writtenAt(pendingFile(dw)) ?? 0;
	if (!sameBytes(pageSource(dw, number), kept)) return keptAt > markedAt ? "edited" : "other";
	if (keptAt < markedAt) return "other";
	const journal = readPlain(path.join(record, "journal.md"));
	return journal.kind === "read" && journal.bytes.toString("utf8").includes(`→ pages/${path.basename(kept)}`) ? "saved" : "other";
}
/**
* The title of page N of the panel, and the one given with --title ('' for a page titled by its heading), as dw explain
* titled it. Called for the page of a mark and by dw record.
*
* @param listed - The title in the index or in the page's data, whatever stands there.
*/
function panelTitle(listed, number, source) {
	const heading = firstHeading(readText(source) ?? "", "hud");
	const title = (typeof listed === "number" || typeof listed === "boolean" ? String(listed) : textOf(listed)) || heading || numberedTitle(number);
	return {
		title,
		given: title !== heading && (heading !== "" || !isNumberedTitle(title, number)) ? title : ""
	};
}
/** Copies the page into a folder of explain/cleared/ made for it alone, and says how it comes back. */
function keepCopy(dw, { number, record }, source, given) {
	const cleared = path.join(dw.paths.explain, "cleared");
	const folder = clearedFolder(dw);
	const copy = path.join(folder, path.basename(source));
	const made = works(() => {
		mkdirSync(cleared, { recursive: true });
		mkdirSync(folder);
	});
	const text = readPlain(source);
	if (made && text.kind === "read" && works(() => writeFileSync(copy, text.bytes, {
		flag: "wx",
		mode: 384
	})) && sameBytes(source, copy)) {
		works(() => writeFileSync(`${copy}.record`, `${record}\n`));
		dw.err(`explainer: page ${number} is shown, but the record could not keep it (see above): it is kept in ${copy}. ${keptPageBack(copy, record, given)}\n`);
		unmarkPending(dw);
		return "kept";
	}
	if (made) works(() => rmSync(folder, {
		recursive: true,
		force: true
	}));
	dw.err(`explainer: page ${number} is shown, but the record could not keep it (see above), and no copy of it could be kept in ${cleared} (check that folder's permissions)\n`);
	return "unsaved";
}
/**
* How a page kept in explain/cleared/ comes back into its Record: shown again.
*
* Never as a copy by hand under the old number, which the Record's next walkthrough gives to another page: dw explain
* gives it a free one, and no page of the Record goes (issue 172).
*
* @param given - The title given with --title, '' for none.
*/
function keptPageBack(copy, record, given = "") {
	const title = given === "" ? "" : ` --title ${shellWord(given)}`;
	return `dw explain ${shellWord(copy)}${title} shows it again as a new page and records it, while ${record} is being recorded (dw go ${shellWord(path.basename(record))} takes it up)`;
}
/** Names the command that saves the page: the mark stays when that is dw record. */
function nameRetry(dw, { number, record }, source, given) {
	const name = shellWord(path.basename(record));
	const failed = `explainer: page ${number} is shown, but the record could not keep it (see above)`;
	if (recordDir(dw) === void 0) dw.err(`${failed}: run dw record ${name} to save it\n`);
	else {
		dw.err(`${failed}: record it with: ${recordAgain(source, number, record, given)}\n`);
		unmarkPending(dw);
	}
	return "unsaved";
}
/**
* The command that records a page of the panel again, in place, and only while its Record is still the one being recorded.
*/
function recordAgain(source, number, record, given) {
	const title = given === "" ? "" : ` --title ${shellWord(given)}`;
	return `dw explain ${shellWord(source)} --page ${number} --record ${shellWord(path.basename(record))}${title}`;
}
/**
* Saves the page of a mark at dw end, which has just taken the pointer to the Record away: the next dw go would drop the
* panel and the page with it (issue 214). False, with the line that names dw record, when it is neither in the Record nor
* kept.
*
* The explainer's lock and the Record's are waited for 2 s: an end does not hang on another `dw`. Called by dw end.
*/
async function savePendingAtEnd(dw) {
	if (!isPending(dw)) return true;
	const lock = await holdLock(dw, path.join(dw.paths.explain, ".dw-lock"), {
		wait: 2,
		quiet: true
	});
	if (lock) try {
		return await savePending(dw, { wait: 2 }) !== "unsaved";
	} finally {
		lock.release();
	}
	const [number = "", , record = ""] = (readText(pendingFile(dw)) ?? "").split("\n");
	const name = path.basename(record);
	dw.err(`explainer: page ${number} is shown, but the Record ${name} does not hold it yet (another dw holds the explainer): run dw record ${shellWord(name)} to save it\n`);
	return false;
}
// src/ask/stepGroup.ts
/**
* Starts the step in a process group of its own, and tells the HUD so in bridge/acting: Stop stays on the bar until the
* step has ended (`preparedStepIsActing` in hud/Pending.swift).
*
* Why not `dw.run`: Stop has to end what the step started too, also a wait for an IDE that has many seconds left, and the
* step has to go with this process however it goes. `watchStep` leads the group. Called at 次へ alone.
*/
function startStep(dw, wait, step) {
	const bundle = path.join(dw.paths.plugin, "packages/dw/dist/dw.mjs");
	const program = path.join(dw.paths.plugin, "scripts/dw");
	const env = {
		...dw.env,
		DW_WAIT_OWNER: wait.owner,
		DW_WAIT_GENERATION: wait.generation,
		DW_INBOX_BASE: String(wait.inbox)
	};
	const { input } = step;
	const node = isProgram(process.execPath) ? process.execPath : dw.tools.NODE_BIN;
	const watcher = spawn(node, [
		bundle,
		WATCHER,
		String(process.pid),
		program,
		step.kind,
		...step.args
	], {
		env,
		detached: true,
		stdio: [
			Buffer.isBuffer(input) ? "pipe" : input === "given" ? "inherit" : "ignore",
			"inherit",
			"inherit",
			"pipe"
		]
	});
	watcher.stdin?.on("error", () => {});
	if (Buffer.isBuffer(input)) watcher.stdin?.end(input);
	watcher.stdio[3]?.on("error", () => {});
	let over = false;
	const ended = new Promise((resolve) => {
		const finish = (status) => {
			over = true;
			resolve(status);
		};
		watcher.on("error", (error) => {
			dw.err(`dw: the --then step did not start (${error.message}).\nFix: 次へ closed its Dialog: run the step yourself (dw ${step.kind} …).\n`);
			finish(126);
		});
		watcher.on("exit", (code, signal) => finish(statusOf$1(code, signal)));
	});
	const { pid } = watcher;
	const acting = path.join(dw.paths.bridge, "acting");
	if (pid !== void 0) works(() => replaceFile(acting, `${pid}\n`));
	ended.then(() => {
		if (firstLine$1(acting) === String(pid)) works(() => remove(acting));
	});
	const end = async () => {
		if (over) return;
		signalGroup(pid, "SIGTERM");
		const limit = performance.now() + 100;
		while (existsInGroup(pid) && performance.now() < limit) await dw.sleep(5);
		signalGroup(pid, "SIGKILL");
		await ended;
	};
	return {
		ended,
		hasEnded: () => over,
		end
	};
}
// src/ask/runStep.ts
/** How often the wait looks whether its step has to give way. */
var LOOK_MS$1 = 50;
/**
* Says why a prepared step gives way, and gives the status of the wait.
*
* @param what - `did not run`, or `was interrupted` for one that ran: it may have acted already.
*/
function givesWay(dw, status, what = "did not run") {
	const reason = M(status).with(77, () => "⏭ superseded (newer dialog, another walkthrough or dw end)").with(130, () => "⏹ stopped by the user").with(75, () => "✍️ the user is typing in the HUD").with(76, () => "✍️ a new HUD message arrived").exhaustive();
	dw.err(`${reason}: the --then step ${what}.\n`);
	return status;
}
var isGivesWay = (status) => [
	75,
	76,
	77,
	130
].includes(status);
/**
* Runs the step that 次へ was asked to run, and gives its status.
*
* It gives way to Stop, typing, a message, a newer Dialog and another walkthrough, right before it starts and while it runs.
* 次へ has answered the Dialog by then: the agent is told to run the step itself, as one armed again would wait for a Dialog that
* is gone (issue 182).
*
* @param atPress - What the look saw that found the press: typing can end before the look here, and the step must not run
*   then either.
*/
async function runStep(dw, armed, atPress) {
	const { step, wait } = armed;
	const before = preparedStepStatus(dw, wait) || atPress;
	if (before) return keptFromRunning(dw, step, before);
	if (await stepSource(dw, step, {
		words: "",
		source: ""
	}) === void 0) {
		dw.err(`✗ it cannot run as given (above): the --then step did not run, and 次へ closed its Dialog.
Fix: correct the step, then run it yourself now (dw ${step.kind} …).\n`);
		return 2;
	}
	const running = startStep(dw, wait, step);
	armed.running = running;
	const status = await gaveWay(dw, armed, running) ?? await running.ended;
	await running.end();
	if (status === 0) return 0;
	if (isGivesWay(status)) givesWay(dw, status, "was interrupted");
	else dw.err(`✗ the --then step ended with ${status} after 次へ: read its lines above, then check what the HUD shows.\n`);
	if (step.kind !== "note") await savePageLeft(dw);
	return status;
}
function keptFromRunning(dw, { kind }, status) {
	givesWay(dw, status);
	if (status === 76) dw.err(`Fix: 次へ closed its Dialog: answer the message first, then run the step yourself (dw ${kind} …).\n`);
	else if (status === 75) dw.err(`Fix: 次へ closed its Dialog: wait for the user (dw gate) and read their message, then run the step yourself (dw ${kind} …).\n`);
	return status;
}
/** Waits until the step has ended by itself (undefined), or has to give way. */
async function gaveWay(dw, { wait }, running) {
	while (!running.hasEnded()) {
		const status = preparedStepStatus(dw, wait);
		if (status !== 0) return status;
		await Promise.race([running.ended, dw.sleep(LOOK_MS$1)]);
	}
	return dw.call.ending ? new Promise(() => {}) : void 0;
}
/**
* Saves the page that a step left between the panel and the Record when it was ended.
*
* Neither lock is waited for as long as usual: 10 s would read as a Stop that did nothing. While another dw holds the
* explainer's lock the mark stays, and that command saves the page.
*/
async function savePageLeft(dw) {
	const lock = await holdLock(dw, path.join(dw.paths.explain, ".dw-lock"), {
		wait: 2,
		quiet: true
	});
	if (!lock) return;
	try {
		await savePending(dw, { wait: 2 });
	} finally {
		lock.release();
	}
}
// src/explain/reading.ts
/**
* The page the reader has before them (`top`), or the one under every stacked page (`base`), as the HUD wrote it into
* explain/on-screen (`7 4`); undefined when no HUD said it.
*
* Called by dw explain, which waits for a page only where the reader sees it, and by the two briefs below.
*/
function pageOnScreen(dw, which) {
	const [top = "", ...rest] = firstLine$1(path.join(dw.paths.explain, "on-screen")).trim().split(/ +/);
	const page = which === "top" ? top : rest.join(" ");
	return /^[1-9][0-9]{0,8}$/.test(page) ? Number(page) : void 0;
}
/** What the HUD keeps in progress.json: the blocks the reader marked as read, the Notes and the achievements. */
function readProgress(dw) {
	return fieldsOf(readJson(path.join(dw.paths.explain, "progress.json")));
}
/** How much of one page is marked as read. */
function marksOf(entry) {
	const { read, total, cleared } = fieldsOf(entry);
	return {
		read: Array.isArray(read) ? read.length : 0,
		total: typeof total === "number" ? total : 0,
		cleared: Boolean(cleared)
	};
}
/** `dw explain --progress`: one line for each page the reader marked, then the Notes understood and the achievements. */
function printProgress(dw) {
	if (!isFile(path.join(dw.paths.explain, "progress.json"))) {
		dw.out("reading: nothing marked yet\n");
		return;
	}
	const panel = readPanel(dw);
	const titles = new Map((panel?.entries ?? []).map(panelPage).map((page) => [page?.number, page?.title]));
	const current = pageOnScreen(dw, "top") ?? panel?.current ?? 0;
	const { pages, notes, achievements, points } = readProgress(dw);
	for (const [key, entry] of Object.entries(fieldsOf(pages)).toSorted(([a], [b]) => Number(a) - Number(b))) {
		const { read, total, cleared } = marksOf(entry);
		const here = Number(key) === current ? " (on screen)" : "";
		dw.out(`page ${key}${here} [${titles.get(Number(key)) ?? ""}]: ${read}/${total} blocks marked as read${cleared ? ", cleared" : ""}\n`);
	}
	dw.out(`notes understood: ${Number(notes ?? 0)}\n`);
	const count = Array.isArray(achievements) ? achievements.length : 0;
	dw.out(`achievements: ${count} (${Number(points ?? 0)} G)\n`);
}
/**
* One line for the agent when the user has finished a hand-over: how much of the page on screen they marked as read; ''
* when there is nothing to say.
*
* The page under every stacked one counts: a Stacked page answers a question on the way, and the Dialog was about the page
* under it. Called after 次へ on a Next dialog.
*/
function readingBrief(dw) {
	if (!isFile(path.join(dw.paths.explain, "progress.json")) || !isFile(indexFile(dw))) return "";
	const current = pageOnScreen(dw, "base") ?? readPanel(dw)?.current ?? 0;
	const { read, total } = marksOf(fieldsOf(readProgress(dw)["pages"])[String(current)]);
	if (total <= 0) return "";
	return `📖 page ${current}: ${read}/${total} blocks marked as read (dw explain --progress shows every page)`;
}
// src/ask/answer.ts
/** The file that the HUD leaves the answer to a Dialog in: `<id> ok` or `<id> no`. */
var answerFile = (dw, dialog) => path.join(dw.paths.home, `ask-answer.${dialog}`);
/** The same answer from the press until the HUD hands it over, which takes it no time while it lives. */
var pressedFile = (dw, dialog) => `${answerFile(dw, dialog)}.pressed`;
/**
* The file that holds the answer to a Dialog for this `dw` to take; undefined while there is none.
*
* A HUD that crashed at the press has not handed the answer over (issue 366). While no HUD runs the waiting `dw` takes it
* itself: the wait would else end without an answer that the user gave. A HUD that runs sends it.
*/
function answerThere(dw, dialog) {
	const file = answerFile(dw, dialog);
	if (isFile(file)) return file;
	const pressed = pressedFile(dw, dialog);
	return isFile(pressed) && !hudAlive(dw) ? pressed : void 0;
}
/**
* Takes the answer to a Dialog; undefined while there is none.
*
* By rename, as the HUD takes one back whose waiter looks gone: exactly one of the two has it, and an answer is never
* delivered twice (issue 71). Called at every look of a wait, and once more after `releaseWaiter`.
*/
function takeAnswer(dw, dialog) {
	const file = answerThere(dw, dialog.id);
	if (file === void 0) return void 0;
	if (file === pressedFile(dw, dialog.id)) dropQuestion(dw, dialog.id);
	const taken = path.join(dw.paths.home, `.ask-answer.${dialog.id}.${process.pid}`);
	if (!works(() => renameSync(file, taken))) return void 0;
	const words = firstLine$1(taken).split(" ");
	const isYes = words.at(-1) === "ok";
	if (words[0] === dialog.id) writeReceipt(dw, dialog, isYes, taken);
	works(() => remove(taken));
	if (words[0] !== dialog.id) return void 0;
	return isYes ? "ok" : "no";
}
/** Takes an answered question away: from ask.json, or from where the HUD held it for the press (`dialogHeldPath`). */
function dropQuestion(dw, dialog) {
	for (const name of ["ask.json", ".ask-pressed.json"]) {
		const file = path.join(dw.paths.home, name);
		if (readObject(file)?.["id"] === dialog) works(() => remove(file));
	}
}
/**
* Has the bar say which answer was given, while it still shows this Dialog: bridge/answered.json, dated as the press, so that
* newer narration wins (`navigationReceipt` in hud/Pending.swift).
*/
function writeReceipt(dw, { id, ok, no, next }, isYes, taken) {
	if (readWord(path.join(dw.paths.bridge, "status-card")) !== id) return;
	const receipt = {
		id,
		label: isYes ? ok : no,
		paused: !isYes && next
	};
	const file = path.join(dw.paths.bridge, "answered.json");
	const part = partOf(file);
	if (!works(() => {
		writeFileSync(part, `${JSON.stringify(receipt, null, 2)}\n`);
		const { atime, mtime } = statSync(taken);
		utimesSync(part, atime, mtime);
		renameSync(part, file);
	})) works(() => remove(part));
}
/**
* Prints a line about an answer. One that standard output does not take is said on standard error, and the command goes on:
* the answer is used up by then, and an error's status 1 would read as the user's no.
*/
var say = (dw, text) => void writes("standard output", dw.err, () => dw.out(text));
/** Tells the agent that the user said yes, or has finished. */
function sayYes(dw, { kind, ok, grantsNote = false }) {
	journal(dw, `  → 「${ok}」`);
	if (grantsNote) return sayNoteIsOn(dw, ok);
	say(dw, `✅ ${ok}: the user answered yes / finished\n`);
	const brief = kind === "wait-user" ? readingBrief(dw) : "";
	if (brief !== "") say(dw, `${brief}\n`);
}
/** Tells the agent that the user said no, and what that asks of it. */
function sayNo(dw, { kind, no, next }) {
	journal(dw, `  → 「${no}」`);
	if (next && no !== "") say(dw, `⏸ ${no}: the user paused the reading: ask nothing. Say it on the bar and wait for their message\n`);
	else if (kind === "ask") say(dw, `▶ ${no}: the user's second answer (1). Go on by it; ask nothing more about it\n`);
	else say(dw, `❌ ${no}: the user declined / could not do it: ask on the HUD what happened\n`);
}
/** Tells the agent what 出す changed. The HUD moved its switch before it wrote the answer. */
function sayNoteIsOn(dw, ok) {
	tellSurfaces(dw);
	say(dw, surfaceOn(dw, "note") ? `✅ ${ok}: Note is ON until this walkthrough ends. Put a Note beside the lines you explain (dw note … --code)${surfaceOn(dw, "annotation") ? ", and keep writing with dw annotate" : ""}\n` : `✅ ${ok}: the user wants Notes, but the HUD did not switch it on: ask them to switch Note on in the Settings card (説明)\n`);
}
// src/ask/wait.ts
/** How often a wait looks for its answer. */
var LOOK_MS = 50;
/** A HUD that a new build replaces is back within seconds, with the Dialog still open. One that stays away this long is gone. */
var HUD_GONE_MS = 15e3;
/** How long a message has to reach the session. The wait then ends without that word. */
var DELIVERY_MS = 2e3;
/** Looks for the Dialog, one a second, that miss it before it counts as gone: a press takes it away for one call. */
var LOST_LOOKS = 3;
function looksOf(dw) {
	let last = dw.now();
	const looks = {
		passed: 0,
		next: async () => {
			await dw.sleep(LOOK_MS);
			const now = dw.now();
			looks.passed += Math.min(Math.max(now - last, 0), 1e3);
			last = now;
		}
	};
	return looks;
}
/**
* Waits for the answer to a Dialog, does what follows it, and gives the status of the command: 0 for yes, 1 for no, 75 for no
* answer yet, 76 for a message, 77 for a Dialog that is gone, 3 for a HUD that is gone, 130 for Stop.
*
* However the call ends, its line of ask-waiter goes and its prepared step ends. Called by dw ask and dw wait-user.
*/
async function waitForAnswer(dw, wait) {
	dw.onExit(async () => {
		await wait.step?.running?.end();
		await releaseWaiter(dw, wait.waiter);
	});
	tellBridge(dw, wait);
	timingUserAway(dw);
	return untilOver({
		...wait,
		dw,
		looks: looksOf(dw)
	});
}
/**
* Does what follows an answer that is there already, and gives the status of the command; undefined while there is none.
*
* Called by `--wait`, before this process says that it waits: the Bridge then sees no wait begin.
*/
function answeredAlready(dw, dialog) {
	return afterAnswer({
		dialog,
		waiter: void 0,
		limit: void 0,
		inbox: 0,
		dw,
		looks: looksOf(dw)
	});
}
/**
* Shows the Bridge that a wait began, in bridge/ask-started: a command that was refused must not end an Answer. Written also
* for a reply that comes before the Bridge's next look.
*/
function tellBridge(dw, { waiter, limit }) {
	if (dw.session === "" || waiter === void 0) return;
	const file = path.join(dw.paths.bridge, "ask-started");
	works(() => replaceFile(file, `${dw.session} ${waiter} ${limit === void 0 ? 1 : 0}`));
}
async function untilOver(waiting) {
	const { dw, dialog, limit, step, looks } = waiting;
	let { inbox } = waiting;
	let hudSeen = 0;
	let missed = 0;
	let nextSecond = 1e3;
	while (true) {
		const look = step ? preparedStepStatus(dw, step.wait, true) : 0;
		const atPress = (look === 75 || look === 76) && answerThere(dw, dialog.id) !== void 0 ? look : void 0;
		if (look === 130) return stopped(waiting);
		if (look !== 0 && !atPress) return over(waiting, () => givesWay(dw, look));
		const answered = await afterAnswer(waiting, atPress);
		if (answered !== void 0) return answered;
		if (stopOn(dw)) return stopped(waiting);
		const size = inboxSize(dw);
		if (size < inbox) inbox = size;
		if (size > inbox && !step) return messageCame(waiting, inbox, size);
		if (hudAlive(dw)) hudSeen = looks.passed;
		else if (looks.passed - hudSeen >= HUD_GONE_MS) return lastLook(waiting, () => {
			dw.err("❓ the HUD closed before an answer: ask in the chat instead\n");
			return 3;
		});
		if (looks.passed >= nextSecond) {
			nextSecond += 1e3;
			await noteOwner(dw);
			missed = askNames(dw, dialog.id) ? 0 : missed + 1;
			if (limit === void 0 && missed >= LOST_LOOKS) return lastLook(waiting, () => dialogIsGone(dw));
		}
		if (limit !== void 0 && looks.passed >= limit * 1e3) return noAnswer(waiting, limit);
		await looks.next();
	}
}
/** Does what follows the answer, and gives the status of the command; undefined while there is none. */
async function afterAnswer(waiting, atPress) {
	const { dw, dialog, step } = waiting;
	const answer = takeAnswer(dw, dialog);
	if (answer === void 0) return void 0;
	if (answer === "no") {
		sayNo(dw, dialog);
		return over(waiting, () => 1);
	}
	sayYes(dw, dialog);
	timingUserBack(dw);
	if (!step) return 0;
	return runStep(dw, step, atPress);
}
/** Ends the wait: the time from here on is dw's. */
function over({ dw }, say) {
	timingUserBack(dw);
	return say();
}
/**
* Ends the wait without an answer. The line of ask-waiter goes first and the answer is looked for once more: a press that
* came while the line was there is never lost.
*/
async function lastLook(waiting, say) {
	await releaseWaiter(waiting.dw, waiting.waiter);
	return await afterAnswer(waiting) ?? over(waiting, say);
}
/** Stop wins over the Dialog, which goes. */
function stopped(waiting) {
	const { dw, dialog, step } = waiting;
	if (!step || askNames(dw, dialog.id)) works(() => remove(path.join(dw.paths.home, "ask.json")));
	return over(waiting, () => {
		if (step) return givesWay(dw, 130);
		dw.err(`${STOPPED}\n`);
		return 130;
	});
}
/** Whether ask.json is there and names the Dialog. A press takes the file away by rename for the length of one call. */
function askNames(dw, dialog) {
	const ask = readJson(path.join(dw.paths.home, "ask.json"));
	return typeof ask === "object" && ask !== null && "id" in ask && ask.id === dialog;
}
function dialogIsGone(dw) {
	dw.err("⏭ the Dialog of this wait is gone (another dw go, dw end, dw act or a newer Dialog took its place): do not wait for it again\n");
	return 77;
}
/**
* A message of the user ends the wait, so that the agent answers it right away; the Dialog stays open.
*
* It waits until the Bridge has handed the message to the session, 2 s at most: the agent is told to read it.
*/
async function messageCame(waiting, before, size) {
	const { dw, looks } = waiting;
	const end = looks.passed + DELIVERY_MS;
	let isDelivered = isMessageDelivered(dw, before, size);
	while (!isDelivered && looks.passed < end) {
		const answered = await afterAnswer(waiting);
		if (answered !== void 0) return answered;
		if (stopOn(dw)) return stopped(waiting);
		await looks.next();
		isDelivered = isMessageDelivered(dw, before, size);
	}
	return lastLook(waiting, () => {
		sayMessage(waiting, isDelivered);
		return 76;
	});
}
/** Whether bridge/ack speaks of the message that made the inbox grow from BEFORE to SIZE, not of a later one alone. */
function isMessageDelivered(dw, before, size) {
	const { kind, offset, startOffset } = fieldsOf(readJson(path.join(dw.paths.bridge, "ack")));
	if (kind !== "inbox" || typeof offset !== "number" || offset < size) return false;
	return typeof startOffset !== "number" || startOffset <= before;
}
function sayMessage({ dw, dialog }, isDelivered) {
	const said = isDelivered ? "✉️ the user sent a message from the HUD while the question was open: read it and answer it first." : "✉️ a HUD message was queued while the question was open, but delivery was not confirmed within 2 s: check whether it arrived in the session (or inspect bridge/errors.txt).";
	dw.err(`${said} The question stays on the HUD: run 'dw ${dialog.kind} --wait' afterwards to wait for it again\n`);
}
function noAnswer(waiting, limit) {
	const { dw, dialog } = waiting;
	return lastLook(waiting, () => {
		dw.err(`⏳ no answer after ${limit}s (the question stays on the HUD; a later click arrives as a chat message): run 'dw ${dialog.kind} --wait' to keep waiting, or end the turn\n`);
		return 75;
	});
}
// src/ask/command.ts
/** Seconds a wait lasts without --until-answered. */
var LIMIT = {
	ask: 90,
	"wait-user": 100
};
function limitOf$2(dw, kind) {
	const asked = dw.env["DW_ASK_WAIT"] ?? "";
	return /^[0-9]+$/.test(asked) ? Number(asked) : LIMIT[kind];
}
/**
* `dw ask "<question>"`: an approval that the user gives with one click on the HUD, 続ける or キャンセル.
*
* After a timeout (75) or a message (76) the Dialog stays on the HUD, and `dw ask --wait` waits for it again.
*
* `dw ask --note` is the one question about the Note, for a walkthrough about code: 出す switches it on until the
* walkthrough ends. The press is the user's, so the agent cannot switch it on by itself (issue 354).
*/
var ask = (dw, args) => askUser(dw, "ask", args);
/**
* `dw wait-user "<what to do>"`: the user does a step themselves, or presses 次へ when they are ready (--next).
*
* With --then, 次へ runs the next Note, page or Pause without a new turn of the agent. With --until-answered the wait has no
* limit of its own: for a background task, which wakes the agent only when it ends.
*/
var waitUser = (dw, args) => askUser(dw, "wait-user", args);
async function askUser(dw, kind, args) {
	const asked = dialogArguments(dw, args);
	const step = asked.stepWords && await preparedStep(dw, kind, asked.stepWords);
	checkPlace(kind, asked);
	if (step) {
		if (!asked.next && !asked.again) throw new Exit(2, "dw wait-user: --then needs a Next dialog. Fix: use --next before --then, or --wait for the Dialog that is open.");
		refuseStepOfAnother(dw);
	}
	checkNext(dw, kind, asked);
	if (asked.note) {
		checkNoteQuestion(kind, asked);
		if (surfaceOn(dw, "note")) {
			dw.out("Note is ON already: nobody was asked. Put a Note beside the lines you explain (dw note … --code)\n");
			return 0;
		}
	}
	if (!asked.again && !asked.next && !asked.note) checkText(dw, kind, asked.text);
	const described = asked.again ? void 0 : describeDialog(dw, kind, asked);
	if (step && stopOn(dw)) return givesWay(dw, 130);
	if (described?.text === "") die(`usage: dw ${kind} "<text>" | dw ${kind} --wait`);
	const now = stateBefore(dw);
	const limit = asked.untilAnswered ? void 0 : limitOf$2(dw, kind);
	if (described) {
		const waited = await openDialog(dw, described, step);
		hiddenNote(dw, "the question");
		return waitForAnswer(dw, {
			...waited,
			limit,
			inbox: now.inbox,
			step: armed(waited, now, step)
		});
	}
	const dialog = await dialogOnHud(dw, kind);
	if (step && !dialog.next) throw new Exit(2, "dw wait-user: --then needs a Next dialog, and the Dialog that is open is none. Fix: run the step after the answer yourself.");
	const answered = step ? void 0 : await answeredAlready(dw, dialog);
	if (answered !== void 0) return answered;
	hiddenNote(dw, "the question");
	const waited = await takeUpDialog(dw, dialog, () => idOnHud(dw) === dialog.id, step);
	return waitForAnswer(dw, {
		...waited,
		limit,
		inbox: now.inbox,
		step: armed(waited, now, step)
	});
}
/** Looks at the walkthrough right before a Dialog goes out. Ends the command after Stop, and without a HUD. */
function stateBefore(dw) {
	if (stopOn(dw)) throw new Exit(130, STOPPED);
	if (!hudAlive(dw)) throw new Exit(3, "❓ the HUD is not running: ask in the chat instead");
	return {
		inbox: inboxSize(dw),
		generation: readBody(path.join(dw.paths.bridge, "watch.gen"))
	};
}
function armed({ waiter = "" }, { inbox, generation }, step) {
	return step && {
		step,
		wait: {
			owner: waiter,
			generation,
			inbox
		},
		running: void 0
	};
}
var idOnHud = (dw) => textOf(readObject(path.join(dw.paths.home, "ask.json"))?.["id"]);
/**
* The Dialog that is open. Ends the command when there is none.
*
* The words on its answers, and whether it is a Next dialog, belong to it and not to this call. A press takes ask.json by
* rename for the length of one call and puts back a Dialog it did not answer: one that is not there now may be 50 ms later
* (issue 71).
*/
async function dialogOnHud(dw, kind) {
	if (idOnHud(dw) === "") await dw.sleep(50);
	const dialog = readObject(path.join(dw.paths.home, "ask.json")) ?? {};
	const id = textOf(dialog["id"]);
	if (id === "") throw new Exit(77, "dw: no pending question to wait for. A press while nobody waited comes as a message of the HUD: read it, or go on from what the HUD shows now");
	const { ok, no, read, grants } = dialog;
	return {
		id,
		kind,
		ok: labelOf(ok, "続ける"),
		no: labelOf(no, "キャンセル"),
		next: read === true,
		...grants === "note.on" && { grantsNote: true }
	};
}
/** The label of an answer. A Next dialog has '' for the second one. */
var labelOf = (value, usual) => typeof value === "string" ? value : usual;
// src/usage.ts
/**
* What `dw` prints for no word and for a word that is no command: every command with its arguments.
*
* The agent reads it (SKILL.md: `$DW` alone lists the commands). A new command or option gets its line here.
*/
var USAGE$10 = `dw — helper for desktop walkthroughs (HUD lifecycle, narration, focus checks, non-blocking Terminal).

Why it exists: every command here encodes a failure seen in real runs (keys typed into the wrong
window, a session blocked on a slow command, a HUD nobody could dismiss). Called by the agent
following SKILL.md. The programs it runs are the fixed paths of scripts/tools; window ids, shells and owners
are read at run time.

Exit 78: the user has switched the surface off in the settings (Explainer, Note, Annotation): the line says what is on
and where to write instead.

Usage: dw <command> [args]
  doctor                         check agent-desktop install, permissions (the microphone's too, for Spoken question), tools
  rules [NAME]                   the rule files of a walkthrough (scripts/rules), which the plugin hands to the agent
                                 by itself: the list and the last hand-over, or with NAME the text of one file
  build [--background]           prepare the HUD and the Explainer libraries before the first request
  go NAME [--ask]                start a record or restore it and check the environment in the background
                                 --ask: a question in the chat comes next, and the bar says so until its answer
  start [--name NAME]            build + launch the HUD, start an agent-desktop session, report the environment;
                                 the walkthrough is recorded under ~/.config/desktop-walkthrough/walkthroughs/NAME
  resume NAME                    take up a paused walkthrough: start, keep recording into NAME, and put its pages
                                 back in the explainer under their numbers (new pages continue the count)
  record [NAME]                  name the record of the running walkthrough (no NAME: print its folder)
  records                        list the recorded walkthroughs
  handout [<record>] [--out <path>]
                                 write a record's explainer pages as one self-contained, checked HTML file to
                                 share (default record: the running walkthrough's, else the last one; default
                                 file: <record>/handout.html). A file that is not a Handout is never replaced
  end [--keep-debug]             quit the HUD, end the agent-desktop session, clear flags
                                 --keep-debug leaves the IDE sessions and Debug browser as they are, even if paused
  effort [low|medium|high|session]
                                 how hard the agent thinks during a walkthrough (default medium): the bridge sends
                                 each model step of the walkthrough's session at that level, never harder than the
                                 session's own; session leaves every step as the session sends it. No word: print it
  clear                          end and close idle walkthrough terminals in a demonstration. After end or a HUD quit,
                                 remaining windows stay open for the user to close in Terminal
  step "<name>" [--flow "<flow>"]  set the section name and optional flow on the Status bar
  say "<what and why>"           show the current action on the Status bar (honors Stop, even while the user types)
  say --near X,Y,W,H "<line>"    in a demonstration, also show a Caption beside the target (screen points from
                                 top left). Wait for it before acting. Plain say or the end clears the Caption.
  annotate [--in <w-ID> | --shot <png>] [--no-wait] <file.md|->
                                 a few words beside each of several places, one after the other, with the Guide pointer
                                 on it: 1 to 12 Annotations of 1 to 4 lines, 28 full-width characters a line. Each is a
                                 line with its target and its words under it: @"<name>" (an element's accessibility
                                 name; [2] after it takes the second), @X,Y,W,H (screen points), @p2.b3 (block 3 of
                                 Explainer page 2), @xX,Y (a pixel of --shot's picture). No demonstration needed; only inside a
                                 demonstration it scrolls another app. Ends when the last words were read: 0, or 1 with
                                 the targets it could not show, 76 user message, 77 a newer one, 78 Annotation is OFF,
                                 130 Stop.
                                 --no-wait: ends once the first one is written
  annotate --near X,Y,W,H "<words>" | annotate --clear
                                 one, beside a rectangle | takes them away (dw step and dw act do too)
  explain <file.md|-> [--title "<title>"] [--replace]
                                 show a long explanation (Markdown, \`\`\`mermaid diagrams, code) as a page in the
                                 HUD's Explainer; pages are kept, --replace rewrites the newest one. Its last lines
                                 say what the text misses: code links with no preview or past the end of their file,
                                 and names of the repository left as plain inline code, each as the link to write
  explain <file.md> --page N     rewrite page N in place (a correction), without moving the reader
  explain <file.md|-> --over <page>[.<selection>]
                                 add the page stacked over the one on screen: it explains one thing of page <page>. The
                                 message of the Explain button names the selection (4.2), which then stands over the
                                 text. No Note goes; closing it brings the reader back to where they were. The Record
                                 keeps it, a Handout leaves it out
  explain <file.md> --back       add the page behind the app's window (the app stays the thing to look at)
  explain --back | --show        put the panel behind the app's window (the app is the thing to watch) / in front again
  explain --hide                 close the panel (the Explainer button on the bar, a new page or --show reopens it)
  explain --clear                remove every explainer page (the record keeps them in pages/cleared-<time>/)
  explain --clear-code           remove only the Code preview cache (explain/code/), keeping every page
  explain --progress             what the reader marked as read: blocks of each page, notes understood, achievements
  explain --rebuild              build every page again from its Markdown (after the page template changed)
  diff open <pull request URL> --map <file.json> [--exclude "<glob>"]... [--pace <seconds>]
                                 a Diff Walkthrough: read the pull request's files and check them against the actions of
                                 the map: {"steps": [{"title", "spec", "files": [{"path", "role", "at"}]}]} (at: a text
                                 of the line to show first, may be left out). Every file that no --exclude matches has to
                                 be in an action; one file may be in several. Files that do not fit are all named, and
                                 nothing changes. Kept in the record's diff.json. Shows nothing yet
  diff show <n> [--pace <seconds>]
                                 add the Diff page of action n to the explainer: its files come out one by one (2 s each,
                                 or --pace), each with its diff. Ends when the last one is out. A file counts once
  diff progress                  how many files were shown, and which are left in which action
  note "<markdown>"|<file.md>|- [--title "<title>"] [--anchor X,Y,W,H | --no-anchor] [--width N] [--keep]
                                 show a short explanation beside what it explains: the anchor is that
                                 thing's screen rectangle (points from the top-left corner, as element bounds and
                                 screenshots give them); the Note takes the side with room. --no-anchor: the text is
                                 about nothing on the screen (else dw says that nothing is dark). The next note without
                                 --keep replaces it. --keep: an answer to a question, which stays until the user closes
                                 it (five at most: a sixth closes the oldest and says which). Prints the note's id,
                                 and then what the text misses, as explain does
  note --clear [<id>]            remove every note, or the one with that id (a new explainer page and dw debug resume
                                 remove only the note without --keep; dw go and dw end remove all)
  note … --local <GitHub-blob-URL> <file>   open this copy of a dependency from a Code preview
                                 (also on explain, repeat per file). A relative path starts here.
  note … --code <file>[:<from>[-<to>]] --in <w-ID> [--match <text file>]
                                 mark the lines first (dw code) and anchor the note to them; the note's row shows
                                 the lines, with 未確認 when the IDE did not read them back
  note … --step "<name>" [--place "<File:line>"] [--planned <file>] [--first] [--replace <n>]
                                 the note is one step of a run: code explained in the order it runs (a Call Stack, a
                                 request's way through the layers). The note shows the steps so far above its text,
                                 the current one highlighted; the user presses an earlier step to read it again. A run
                                 is the steps of one section: dw step starts a new one, --first starts over within a
                                 section. The step's place is the lines of --code, else --place. --planned (first step
                                 only): a file with every step's name, one a line, so the count has a total and the
                                 steps to come show. --replace <n>: rewrite step n. Never type a count into a title
  act "<what to show>" --left <w-ID> --right <w-ID>|explainer[:PERCENT]
  act "<what to show>" --full <w-ID>
  act "<what to show>" --as-is "<reason>"
                                 take the Mac at once: put the text on the bar, wait for the HUD to show who has the
                                 Mac, then bring the named windows to the front by themselves, place them (halves, or one
                                 window wide) and check that nothing covers them. No other command acts before that. Ends
                                 with 1 and the reason when they do not come. Waits only while the user writes in the HUD:
                                 75 after 100 s or for a message. An open Dialog goes. PERCENT: the Explainer's
                                 width (50). --as-is: move nothing (the demonstration opens the app, only closes a window)
  act --end                      give the Mac back (also at a wait, Stop or turn end)
  code <file>:<line> --in <w-ID> open the file at that line without selecting text
  code <file>:<from>-<to> --in <w-ID> | code <file> --match <text file> --in <w-ID>
                                 open the file in that JetBrains IDE window with those lines selected (--match: the
                                 lines that hold the pasted text), move the keyboard out of the editor, and print
                                 "marked: <file> L<from>-<to> at X,Y,W,H" for dw note --anchor. Fails when another
                                 file opened, the selection reads back otherwise, the keyboard stays in the editor,
                                 the rectangle moved, or the file changed
  gate                           only the stop / typing check
  pause SESSION --at FILE:LINE --title TEXT --meaning FILE [--first] [--no-page]
                                 resume unless --first, wait for a watched Pause there, show it without taking focus;
                                 FILE relative to its project, in full when two watched projects hold it
  wait-user --next --until-answered --then pause|note|explain ARGS
                                 run one prepared command on 次へ while this Dialog still owns the wait
  wait-user --wait --until-answered --then pause|note|explain ARGS
                                 the same on the Next dialog that is still open, after a message ended its wait (76)
  ask … --until-answered | wait-user … --until-answered   the same wait without its time limit, for a background task
                                 (it ends with 77 when its Dialog is gone: another dw go, dw end, dw act or a newer one;
                                 --wait does too when none is open)
  ask "<question>" | ask --wait  a Dialog with one short question: 続ける (exit 0) / キャンセル (1) / no answer yet (75) / user message (76)
  wait-user "<what to do>" | wait-user --wait   the user does a step themselves (login, approval):
                                 HUD shows 完了しました (exit 0) / できない・中断 (1) / no answer yet (75) / user message (76)
  ask --note                     the one question about the Note, for a walkthrough about code: コードの横に Note も
                                 出しますか. 出す (0) switches it ON until the walkthrough ends, 出さない is 1. Nobody is
                                 asked while it is ON (0)
    both take one line of 60 full-width characters at most: what it is about stands beside the thing (dw annotate),
    not in the Dialog. 1 is the second answer and nothing else: a longer text or any other mistake ends with 2
  wait-user --next               次へ alone (exit 0), in dw's own words: Explainer のページ 3 を読み終えたら when the page is
                                 what you showed last, else 続けますか. A question comes from the Mirror (76)
  wait-user --next --step        the same for the step on screen: Stepper 3/5「<name>」 from the run (dw note --step)
    all take:  --ok "<label>" --no "<label>"   rename the answers. No --no with --next
               --anchor X,Y,W,H                what the Dialog is about on the screen (points from the top-left corner):
                                               the HUD keeps it and the Dialog lit and the rest dark. Without it the
                                               place of the open note counts. --next needs none when the page is what you
                                               showed last: the HUD brings the explainer in front and lights it (after
                                               --back or a demonstration: explain --show first)
               --no-anchor (with --next)       about nothing on the screen: nothing is dark, no page comes
               --button "<label>" (repeatable)  feedback buttons: a press reaches the agent as a message and
                                                the question stays open (e.g. --button "読んでいます")
  focus-chat                     bring Claude Code's Terminal tab to the front for a longer question
  ad <agent-desktop args>        agent-desktop bound to the walkthrough session, after the gate
  windows [App]                  list windows: id, app, focused, visible, title
  front <w-ID|App> [App]         bring a window/app to the front, also from another desktop, and verify
  press <combo> --in <w-ID|App>  press keys only if that window/app is focused; the HUD shows the keys large at the
                                 bottom-left of the screen (DW_KEYCAST=0 dw press … sends them unshown). Ends with 1
                                 and the reason when the key did not go out or may not have arrived
  keycast "<combo>"              show a combination on that key display without pressing anything (for keys sent
                                 by another route)
  shot <w-ID>                    print the path of a shadowless window PNG, at most 1300 px on its longer side
  click-xy X,Y --in <w-ID|App> [--expect <name>]  click a screen point after checking focus and any given AX name
  click-xy --shot <png> X,Y --in <w-ID> [--expect <name>]
                                 use the pixel in the PNG from shot, keeping its .json alongside it
  layout <left w-ID> <right w-ID>  tile two windows side by side
  stage <w-ID> [PERCENT]         app window left, explainer right (PERCENT of the screen, default 42)
                                 Default Layout keeps the Status bar in place. Otherwise it goes under the app.
  debug cookie <name>[=<value>] --url <url> [--session <name>]
                                 set one cookie in the Debug browser of the page it is for (Xdebug's trigger cookie):
                                 the Chrome of the session whose page has the origin of --url, or of --session.
                                 Without =<value> the value comes from standard input (the way for a credential)
  debug layout <browser w-ID> <ide w-ID> [<ide w-ID>...] [--browser PERCENT] [--note PERCENT]
                                 Debug browser left, IDE right, a free strip under the browser for the Note
  debug attach <name> --ide phpstorm|webstorm --project <dir> --config <name>|@chrome [--url <url>] [--break <file>:<line>]... [--hold-limit SECONDS]
                                 start a Debug session of the IDE's own debugger. @chrome debugs a page: the IDE
                                 opens a Chrome of its own on --url (the Debug browser).
                                 --break sets a breakpoint before the session starts (name a page's breakpoints here)
  debug break <name> <file>:<line> [<file>:<line>...]
                                 set breakpoints; one that is there already stays the user's
  debug break <name> --clear
                                 remove the breakpoints dw set
  debug wait [<name>...] [--timeout SECONDS]   (60 s unless given, 90 s at most)
                                 wait for a Pause: paused (exit 0) / still running (75) / the session ended (1)
  debug show <name> --title "<title>" --meaning <file.md> [--values a,b.c,expr] [--shot <w-ID>|--no-shot] [--no-page] [--no-note] [--no-step]
                                 show the Pause on what the user has ON: a Note under the browser, with an explainer
                                 page (the line's meaning, the code with its run-time values, a picture of the browser)
                                 behind the Explainer button. With Note OFF the page is in front; with nothing left to
                                 show it on the Pause is printed (78). --no-note, --no-page: without the one
  debug resume <name> [--wait SECONDS] [--keep-note]
                                 let the session run on (--wait: then wait for the next Pause of any session)
  debug status
                                 the Debug browser and every Debug session
  debug end [<name>] [--forget]
                                 end one session, or all of them (dw end does that too; the IDE closes its Chrome);
                                 --forget drops the record of a session the IDE could not be told to end
  term open [-n NAME] [DIR]      dedicated Terminal window with an exit-status hook
  term run  [-n NAME] "<cmd>"    start a command and return at once
  term check [-n NAME] [SECONDS] [LINES]   RUNNING (exit 2) / OK (0) / FAILED (1) + output tail
  term text [-n NAME] [LINES]    tail of the terminal scrollback
  term close [-n NAME]           close that terminal window (refused while a command runs)
`;
// src/debug/browser.ts
/** The flag of a Chrome that names its profile folder. */
var PROFILE_FLAG = "--user-data-dir=";
/** Where an IDE keeps the profiles of the Chromes it opens for its debugger, in its folder of caches. */
var IDE_PROFILES = "/JavaScriptDebugger/chrome-profiles/";
/** The browser that a JSON object names; undefined when a part of it is missing. */
function browserIn(value) {
	const { pid, port, profile } = objectOf(value) ?? {};
	if (typeof pid !== "number" || typeof port !== "number" || typeof profile !== "string") return void 0;
	return {
		pid: String(pid),
		port: String(port),
		profile
	};
}
/** The Debug browser that browser.json records. Whether it still runs is `browserRuns`'s to say. */
function recordedBrowser(dw) {
	return browserIn(readObject(debugFile(dw, "browser.json")));
}
/**
* Whether a browser still is what dw knew: that process listens on that debugging port, and is a Chrome on that profile.
*
* Another program can listen on the same port number of another address (a container that publishes it), and lsof lists it
* too: it is never taken for the browser. Called before a cookie is sent, before a picture, and by dw debug status.
*/
async function browserRuns(dw, { pid, port, profile }) {
	const args = [
		"-nP",
		`-iTCP:${port}`,
		"-sTCP:LISTEN",
		"-t"
	];
	const { stdout } = await dw.run("lsof", args, { stderr: "ignore" });
	for (const listener of stdout.split("\n").filter((line) => line !== "")) if (await isOnProfile(dw, listener, profile)) return listener === pid;
	return false;
}
/** Whether a process is a Chrome on the profile folder. Only that one flag of it is read, and nothing of it is printed. */
async function isOnProfile(dw, pid, profile) {
	if (profile === "") return false;
	const flag = `${PROFILE_FLAG}${profile}`;
	const { stdout } = await dw.run("ps", [
		"-ww",
		"-o",
		"command=",
		"-p",
		pid
	], { stderr: "ignore" });
	const command = stdout.replace(/\n+$/, "");
	const at = command.indexOf(flag);
	return at !== -1 && ["", " "].includes(command.charAt(at + flag.length));
}
/**
* The Chrome that an IDE opened for a page session: its process, not one of its helpers, on the session's profile, once it
* has written its debugging port there. Undefined while there is none.
*
* The JetBrains products give one address the same folder name, and another product's Chrome may be one the user debugs in.
* Taken for this session's, it would be sent the session's cookies and closed at its end. So a profile in the caches of
* another product is passed over. Caches under a folder that is no product's (an IDE whose caches were moved) may be this
* IDE's: they are taken. packages/debug has the same rule (profileDirs). Called by dw debug attach and for a picture.
*/
async function chromeOfIde(dw, { browserProfile, ide }) {
	const { stdout } = await dw.run("ps", [
		"-axww",
		"-o",
		"pid=,command="
	], { stderr: "ignore" });
	for (const line of stdout.split("\n")) {
		const profile = line.includes(" --type=") ? void 0 : profileOf(line, browserProfile);
		if (profile === void 0 || !isOfIde(profile, ide)) continue;
		if (fileSize(path.join(profile, "DevToolsActivePort")) === 0) continue;
		return {
			pid: line.trim().split(/\s+/, 1)[0],
			profile
		};
	}
}
/** The profile folder that a command line names, when its last part is NAME. */
function profileOf(line, name) {
	const at = line.indexOf(PROFILE_FLAG);
	if (at === -1) return void 0;
	const folder = line.slice(at + 16);
	const end = folder.indexOf(`/${name}`);
	if (end === -1) return void 0;
	const length = end + 1 + name.length;
	return ["", " "].includes(folder.charAt(length)) ? folder.slice(0, length) : void 0;
}
function isOfIde(profile, ide) {
	if (ide === "") return true;
	const caches = profile.indexOf(IDE_PROFILES);
	if (caches === -1) return false;
	const product = path.basename(profile.slice(0, caches)).toLowerCase();
	return !/^[a-z]+[0-9]{4}\.[0-9]+/.test(product) || product.startsWith(ide);
}
var area = (frame) => frame ? frame.width * frame.height : 0;
/**
* The window of a process that is meant, undefined when it has none yet: the largest that is on screen.
*
* An app also lists windows that are not on screen (one of 500 x 500 points came first in the list, for Chrome and for
* PhpStorm).
*
* @param which - `visible` passes over a hidden window, for one that is moved. For a look, the largest hidden one will do.
*/
async function windowOfProcess(dw, pid, which = "any") {
	const windows = (await listWindows(dw) ?? []).filter((one) => String(one.pid) === pid && isWindowId(one.id)).filter(({ frame }) => frame !== void 0 && frame.width > 0 && frame.height > 0).filter(({ visible }) => which === "any" || visible === true).toSorted((one, other) => area(other.frame) - area(one.frame));
	return (windows.find(({ visible }) => visible !== false) ?? windows[0])?.id;
}
// src/debug/program.ts
/** The Node that dw debug needs at least. */
var OLDEST_NODE = 22;
/** The Node of scripts/tools when it runs and is 22 or newer; undefined otherwise. */
async function debugNode(dw) {
	const node = dw.tools.NODE_BIN;
	if (node === "") return void 0;
	const { status, stdout } = await dw.run(node, ["-p", "process.versions.node.split(\".\")[0]"], { stderr: "ignore" });
	const major = stdout.trim();
	return status === 0 && /^[0-9]+$/.test(major) && Number(major) >= OLDEST_NODE ? node : void 0;
}
/**
* Runs one subcommand of packages/debug, the side of dw debug that talks to the IDE, with the state folder it keeps.
*
* Its lines, or its JSON, are on standard output, a failure as `dw: DEBUG_<CODE> …` on standard error, and the status is
* its own. It asks for the demonstration of this call again after each wait for the IDE or for Chrome. Called by every
* dw debug command, and by dw code to move the keyboard out of the editor.
*/
async function runDebug(dw, args, options = {}) {
	const program = path.join(dw.paths.plugin, "packages/debug/dist/debug.mjs");
	const refused = (reason) => {
		const stderr = `dw: DEBUG_NODE ${reason}\n`;
		if ((options.stderr ?? "inherit") === "inherit") dw.err(stderr);
		return {
			status: 1,
			stdout: "",
			stderr,
			ended: void 0
		};
	};
	const node = await debugNode(dw);
	if (node === void 0) return refused(`dw debug needs Node 22 or newer at ${dw.tools.NODE_BIN} (check scripts/tools)`);
	if (!isFile(program)) return refused(`${program} is missing: run pnpm build in the checkout`);
	const env = {
		...options.env,
		DW_DEBUG_DEMONSTRATION: dw.call.demonstration,
		DW_DEBUG_STATE_DIR: path.join(dw.paths.home, "debug"),
		DW_HOME: dw.paths.home
	};
	return dw.run(node, [program, ...args], {
		...options,
		env
	});
}
// src/debug/attach.ts
/** How often the Chrome of the IDE is looked for, 500 ms apart. */
var LOOKS$1 = 20;
/**
* `dw debug attach <name> …`: starts a Debug session of the IDE's own debugger.
*
* PhpStorm debugs a page in a Chrome that it opens itself. packages/debug leaves the last folder of that Chrome's profile
* in the session's record: the Chrome is then found among the processes and recorded as the Debug browser, for dw debug
* layout, show and cookie. It belongs to the IDE, so dw debug end never quits it by itself.
*/
async function attach(dw, args) {
	await gate(dw);
	yieldToUser(dw);
	const attached = await runDebug(dw, ["attach", ...args]);
	if (attached.status !== 0) return attached.status;
	dw.out(`${attached.stdout.replace(/\n+$/, "")}\n`);
	const [, name = ""] = /^debug attach: ([^ ]*) /m.exec(attached.stdout) ?? [];
	const session = sessionRecords(dw).get(name);
	if (!session?.browserProfile) return 0;
	const chrome = await waitForChrome(dw, session);
	if (!chrome) return withoutChrome(dw, name);
	const port = firstLine$1(path.join(chrome.profile, "DevToolsActivePort"));
	if ((await runDebug(dw, [
		"browser-record",
		...[
			"--pid",
			chrome.pid,
			"--port",
			port,
			"--url",
			session.pageUrl || "about:blank"
		],
		"--profile",
		chrome.profile,
		"--session",
		name
	], { stdout: "inherit" })).status !== 0) return 1;
	const window = isMeasured(layoutRoom(dw)) ? await visibleWindow(dw, chrome.pid) : await windowOfProcess(dw, chrome.pid);
	dw.out(`debug browser: ${window ?? "w-?"} pid ${chrome.pid} port ${port} (opened by the IDE)\n`);
	if (window !== void 0) await fitWindow(dw, window);
	return 0;
}
/** The IDE's Chrome takes a moment to start and to write its debugging port into its profile. */
async function waitForChrome(dw, session) {
	for (let look = 0; look < LOOKS$1; look++) {
		const chrome = await chromeOfIde(dw, session);
		if (chrome) return chrome;
		await dw.sleep(500);
	}
}
/** The session is attached and its Chrome was not found. In a measured Default Layout that is a failure: nothing is placed. */
function withoutChrome(dw, name) {
	yieldToUser(dw);
	dw.err("debug attach: the Chrome the IDE opened for this session was not found: dw debug show takes no picture of it and dw debug cookie cannot reach it\n");
	if (isMeasured(layoutRoom(dw))) die(`cannot place the Debug browser in Default Layout. The session is attached. No browser was recorded. Check the IDE's Chrome window, run dw debug end ${name} and retry the attach.`);
	return 0;
}
/** The Debug browser's window once it is on screen: Chrome can write its port before the window appears (issue 104). */
async function visibleWindow(dw, pid) {
	for (let look = 1; look <= 3; look++) {
		const window = await windowOfProcess(dw, pid, "visible");
		yieldToUser(dw);
		if (window !== void 0) return window;
		if (look < 3) await dw.sleep(300);
	}
	return die(`cannot locate the Debug browser for Default Layout (pid ${pid}). The session is attached. Keep it attached. Once the window appears, use dw windows and dw debug layout <browser w-ID> <ide w-ID>.`);
}
// src/debug/cookie.ts
var USAGE$9 = "usage: dw debug cookie <name>[=<value>] --url <url> [--session <name>] (without =<value>, the value comes from standard input)";
/**
* `dw debug cookie <name>[=<value>] --url <url> [--session <name>]`: sets one cookie in the browser of the page it is for,
* such as Xdebug's trigger cookie.
*
* That is the Chrome of the session whose page has the origin of --url (or of --session), else the one Debug browser there
* is. The value may be a credential: it goes to that one browser, and no message and no journal names it.
*/
async function cookie(dw, args) {
	const { name, value: given, url, session } = cookieAsk(args);
	const value = given ?? await valueFromInput(name);
	await gate(dw);
	const target = await runDebug(dw, [
		"cookie-target",
		"--url",
		url,
		...session === "" ? [] : ["--session", session]
	]);
	if (target.status !== 0) return 1;
	const browser = browserIn(JSON.parse(target.stdout));
	if (!browser || !await browserRuns(dw, browser)) {
		dw.err(`dw: DEBUG_BROWSER the Debug browser no longer runs on port ${browser?.port ?? "?"}: attach the page session again (dw debug attach), then set the cookie\n`);
		return 1;
	}
	const place = [
		"--url",
		url,
		"--port",
		browser.port,
		"--pid",
		browser.pid
	];
	if ((given === void 0 ? await runDebug(dw, [
		"cookie",
		name,
		...place
	], {
		input: value,
		stdout: "inherit"
	}) : await runDebug(dw, [
		"cookie",
		`${name}=${given}`,
		...place
	], { stdout: "inherit" })).status !== 0) return 1;
	journal(dw, `🍪 Debug browser に cookie「${name}」を設定`);
	return 0;
}
function cookieAsk(args) {
	let pair = "";
	let url = "";
	let session = "";
	for (let at = 0; at < args.length; at++) {
		const word = args[at];
		if (word === "--url") url = args[++at] || die("--url needs an address");
		else if (word.startsWith("--url=")) url = word.slice(6);
		else if (word === "--session") session = args[++at] || die("--session needs a session name");
		else if (word.startsWith("--session=")) session = word.slice(10) || die("dw debug cookie: --session needs a session name");
		else if (word.startsWith("-")) die(`dw debug cookie: no such option: ${word.split("=", 1)[0]}`);
		else if (pair !== "") die(USAGE$9);
		else pair = word;
	}
	const equals = pair.indexOf("=");
	const name = equals === -1 ? pair : pair.slice(0, equals);
	if (name === "" || url === "") die(USAGE$9);
	return {
		name,
		value: equals === -1 ? void 0 : pair.slice(equals + 1),
		url,
		session
	};
}
/**
* The first line of standard input, read before anything else can: a credential then is no argument of dw or of Node.
*
* A terminal would wait for typing, before the gate, and show what is typed: it is refused.
*/
async function valueFromInput(name) {
	if (isatty(0)) die(`dw debug cookie: the value of ${name} comes from standard input, and that is a terminal: pipe it in (printf '%s' "$value" | dw debug cookie ${name} --url …), give a file (< file), or give ${name}=<value>`);
	return await readInputLine() || die(`dw debug cookie: no value on standard input for the cookie ${name} (pipe it in, or give ${name}=<value>)`);
}
// src/debug/end.ts
/** `dw debug end [<name>] [--forget]`. */
function end$1(dw, args) {
	let name = "";
	let forget = false;
	for (const word of args) if (word === "--forget") forget = true;
	else if (word.startsWith("-")) die(`dw debug end: no such option: ${word}`);
	else if (word === "") die("dw debug end: an empty session name (with no name at all, every session is ended)");
	else if (name !== "") die("dw debug end: one session name at a time, or none for all of them");
	else name = word;
	return endDebugSessions(dw, {
		name,
		forget
	});
}
/**
* Ends one Debug session: its own breakpoints go, the session is stopped, and the run configuration that dw wrote is
* deleted. With no name it ends every session, and the state files go. Gives the status.
*
* A session that the IDE could not be told to end keeps its record, so the command can be run again. The Debug browser is
* the Chrome that an IDE opened: it closes with the IDE's session, and packages/debug closes one that the IDE left open. It
* waits for no typing, as nothing here needs the keyboard; a browser that may close needs the user's yes
* (`debugBrowserRuns`). Called by dw debug end, and by dw end and dw clear for every session.
*
* @param options.forget - Drops the record as it is.
*/
async function endDebugSessions(dw, { name = "", forget = false } = {}) {
	if (dw.call.demonstration !== "") yieldToUser(dw);
	const { status } = await runDebug(dw, [
		"end",
		...name === "" ? [] : [name],
		...forget ? ["--forget"] : []
	], { stdout: "inherit" });
	if (status === 75 || status === 130 || name !== "") return status;
	if (status !== 0 && isFile(debugFile(dw, "sessions.json"))) return status;
	works(() => remove(debugFile(dw, "browser-window"), debugFile(dw, "note-pause")));
	return status;
}
/**
* Whether the end of a session, or of all of them without a name, can close a Debug browser, which needs a demonstration.
*
* browser.json can belong to another session than the one named. An owner that is not known, or a file that cannot be read,
* counts as a browser. Called by the dispatcher for dw debug end, dw end and dw clear.
*/
function debugBrowserRuns(dw, name = "") {
	const isRecorded = isFile(debugFile(dw, "browser.json"));
	const file = debugFile(dw, "sessions.json");
	if (!isFile(file)) return isRecorded;
	const sessions = readObject(file);
	if (!sessions) return true;
	const named = name === "" ? void 0 : objectOf(sessions[name]);
	if (named) return hasBrowser(named);
	return isRecorded || Object.values(sessions).some((one) => hasBrowser(objectOf(one)));
}
var hasBrowser = (session) => !session || (session["ideBrowser"] ?? null) !== null || (session["ideBrowserProfile"] ?? null) !== null;
// src/debug/layout.ts
var USAGE$8 = "usage: dw debug layout <browser w-ID> <ide w-ID> [<ide w-ID>...] [--browser PERCENT] [--note PERCENT]";
/**
* `dw debug layout <browser w-ID> <ide w-ID>…`: the Debug browser on the left, the IDE's windows on the right, and under the
* browser a free strip where dw debug show puts the Note.
*
* Like dw stage: under the Status bar in Default Layout, above the Dock. The Note's place (layout.json) is kept only for
* windows that took their frames: after one that kept a size of its own, or a user who took the Mac back in the middle, the
* place of the layout before stays.
*/
async function layout$1(dw, args) {
	const { browser, ides, percents } = layoutAsk(args);
	await gate(dw);
	const { width, height } = await primaryDisplay(dw);
	const room = layoutRoom(dw, height);
	const dock = room?.bottom === void 0 ? await dockRoom(dw) : height - room.bottom;
	const numbers = {
		"--width": width,
		"--height": height,
		"--top": topOf(room),
		"--dock": dock
	};
	const screen = ["layout", ...Object.entries(numbers).flatMap(([name, value]) => [name, String(value)])];
	const planned = await runDebug(dw, [...screen, ...percents]);
	if (planned.status !== 0) return 1;
	const frames = framesOf(planned.stdout);
	yieldToUser(dw);
	markAction(dw);
	rememberWindow(dw, browser);
	let isPlaced = await takesFrame(dw, browser, frames.browser, room);
	for (const ide of ides) isPlaced = await takesFrame(dw, ide, frames.ide, room) && isPlaced;
	if (isPlaced) {
		if ((await runDebug(dw, [
			...screen,
			...percents,
			"--record"
		], { stdout: "inherit" })).status !== 0) return 1;
	}
	dw.out(`${frames.line}\n`);
	return isPlaced ? 0 : 1;
}
function layoutAsk(args) {
	const windows = [];
	const percents = [];
	for (let at = 0; at < args.length; at++) {
		const word = args[at];
		if (word === "--browser" || word === "--note") percents.push(word, args[++at] || die(`${word} needs a percent`));
		else windows.push(word);
	}
	const [browser, ...ides] = windows;
	if (!browser || ides.length === 0) die(USAGE$8);
	return {
		browser,
		ides,
		percents
	};
}
/** Keeps the window that the page is debugged in: dw debug show takes its picture. */
function rememberWindow(dw, window) {
	const file = debugFile(dw, "browser-window");
	writes(file, dw.err, () => {
		mkdirSync(path.dirname(file), {
			recursive: true,
			mode: 448
		});
		writeFileSync(file, `${window}\n`, { mode: 384 });
	});
}
/** Places one window. False, with the reason said, when its app did not take the frame: the next window still gets its. */
async function takesFrame(dw, id, frame, room) {
	try {
		await placeWindow(dw, id, frame, room, {
			match: "exact",
			command: "debug layout"
		});
		return true;
	} catch (error) {
		if (!(error instanceof NotPlaced)) throw error;
		dw.err(`${error.message}\n`);
		return false;
	}
}
function framesOf(json) {
	const { browser, ide, line } = objectOf(JSON.parse(json)) ?? {};
	const frames = {
		browser: frameIn(browser),
		ide: frameIn(ide)
	};
	if (!frames.browser || !frames.ide) return die("dw debug layout: packages/debug gave no frames");
	return {
		browser: frames.browser,
		ide: frames.ide,
		line: textOf(line)
	};
}
/** A frame as packages/debug writes one: `[x, y, width, height]`. */
function frameIn(value) {
	if (!Array.isArray(value) || !value.every((one) => typeof one === "number")) return void 0;
	const [x, y, width, height] = value;
	return x === void 0 || y === void 0 || width === void 0 || height === void 0 ? void 0 : {
		x,
		y,
		width,
		height
	};
}
var WAIT_TIMES = {
	usual: 60,
	slice: 10
};
/**
* Waits for a Pause: `[<name>…] [--timeout SECONDS]`.
*
* In slices, and gives way to the user between them: a Stop, or a message that was sent, ends the command within one
* slice, as the IDE's own wait cannot be interrupted. Only the last slice's lines count. Called by dw debug wait, dw debug
* resume --wait and dw pause.
*/
async function waitForPause(dw, args, times = WAIT_TIMES) {
	const { names, total } = waitAsk(dw, args, times);
	const now = () => Math.floor(dw.now() / 1e3);
	const deadline = now() + total;
	while (true) {
		const slice = Math.min(Math.max(deadline - now(), 0), times.slice);
		const { status, stdout, stderr } = await runDebug(dw, [
			"wait",
			...names,
			"--timeout",
			String(slice)
		], { stderr: "pipe" });
		yieldToUser(dw);
		if (status === 75 && now() < deadline) continue;
		if (stderr !== "") dw.err(stderr);
		return {
			status,
			lines: stdout.replace(/\n+$/, "")
		};
	}
}
function waitAsk(dw, args, times) {
	const names = [];
	let timeout = "";
	for (let at = 0; at < args.length; at++) if (args[at] === "--timeout") timeout = args[++at] || die("--timeout needs a number of seconds");
	else names.push(args[at]);
	if (!/^[0-9]*$/.test(timeout)) die(`dw debug wait: --timeout takes whole seconds, not "${timeout}"`);
	const total = timeout === "" ? times.usual : Number(timeout);
	if (total <= 90) return {
		names,
		total
	};
	dw.err(`debug wait: --timeout is 90 s at most: waiting 90 s\n`);
	return {
		names,
		total: 90
	};
}
/** Waits as `waitForPause` does and prints what came. Called by dw debug wait and dw debug resume --wait. */
async function wait(dw, args) {
	const { status, lines } = await waitForPause(dw, args);
	if (lines !== "") dw.out(`${lines}\n`);
	return status;
}
// src/debug/resume.ts
/**
* `dw debug resume <name> [--wait SECONDS] [--keep-note]`: lets a paused session run on, and with --wait then waits for the
* next Pause of any session, whose status it ends with.
*/
async function resume$1(dw, args) {
	const { name, seconds, keepsNote } = resumeAsk(args);
	const resumed = await resumeSession(dw, name, keepsNote);
	if (resumed !== 0 || seconds === "") return resumed;
	yieldToUser(dw);
	endDemonstration(dw);
	return wait(dw, ["--timeout", seconds]);
}
function resumeAsk(args) {
	let name = "";
	let seconds = "";
	let keepsNote = false;
	for (let at = 0; at < args.length; at++) {
		const word = args[at];
		if (word === "--wait") seconds = args[++at] || die("--wait needs a number of seconds");
		else if (word === "--keep-note") keepsNote = true;
		else if (name !== "") die(`dw debug resume: one session at a time (got ${name} and ${word})`);
		else name = word;
	}
	if (name === "") die("usage: dw debug resume <name> [--wait SECONDS] [--keep-note]");
	if (!/^[0-9]*$/.test(seconds)) die(`dw debug resume: --wait takes whole seconds, not "${seconds}"`);
	if (seconds.length > 5) die(`dw debug resume: --wait is 90 s at most`);
	return {
		name,
		seconds,
		keepsNote
	};
}
/**
* Lets one paused session run on. The Note of its Pause goes unless KEEPSNOTE; one that shows another session's Pause stays
* while that session sits there. An answer that the reader keeps (dw note --keep) is not about the Pause and stays.
*
* Called by dw debug resume and by dw pause.
*/
async function resumeSession(dw, name, keepsNote = false) {
	await gate(dw);
	const { status } = await runDebug(dw, ["resume", name], { stdout: "inherit" });
	if (status !== 0) return 1;
	if (!keepsNote && !await isNoteOfAnother(dw, name)) clearUnkeptNote(dw);
	return 0;
}
/**
* The text of note-pause: the session and the Note's id on the first line, the place alone on the second, as a file's name
* keeps every byte and can begin with a space.
*/
var notedPauseText = ({ session, note, place }) => `${session} ${note}\n${place}\n`;
function notedPause(dw) {
	const [first = "", second = ""] = (readText(debugFile(dw, "note-pause")) ?? "").split("\n");
	const [session = "", note = "", ...place] = first.trim().split(/\s+/);
	return session === "" || note === "" ? void 0 : {
		session,
		note,
		place: second || place.join(" ")
	};
}
/**
* Whether the Note on screen shows the Pause that another session than NAME still sits at.
*
* That session may run on by now, or sit at another line, once the user resumed it in the IDE: its Note then shows a Pause
* that is over. So the IDE is asked, as dw debug status asks it. A Note that nobody recorded, or one written since, is not
* another session's.
*/
async function isNoteOfAnother(dw, name) {
	const noted = notedPause(dw);
	if (!noted || noted.session === name) return false;
	if (readObject(path.join(dw.paths.explain, "note.json"))?.["id"] !== noted.note) return false;
	const { stdout } = await runDebug(dw, ["status"], { stderr: "ignore" });
	return stdout.split("\n").some((line) => sitsThere(line, noted));
}
/** Whether a line of dw debug status says that the session sits at its Note's place, or that this cannot be known now. */
function sitsThere(line, { session, place }) {
	if (line.startsWith(`${session} unreachable `)) return true;
	if (!line.startsWith(`${session} paused `)) return false;
	const rest = line.slice(`${session} paused `.length);
	return /^(?:phpstorm|webstorm) "/.test(rest) && !/:[0-9]+ (?:phpstorm|webstorm) "/.test(rest) || place === "" || rest.startsWith(`${place} `);
}
// src/explain/vendor.ts
/**
* The libraries, fetched once into the state folder. Each digest is the file of that exact npm release, checked against
* the registry's tarball when it was pinned.
*/
var LIBRARIES = [
	{
		name: "marked.js",
		url: "https://cdn.jsdelivr.net/npm/marked@18.1.3/lib/marked.umd.js",
		sha256: "c34a221dc89e91833a88822e7717b8a0cf27118f8c9a8779dffb48a6be31f97a"
	},
	{
		name: "mermaid.js",
		url: "https://cdn.jsdelivr.net/npm/mermaid@12.2.0/dist/mermaid.min.js",
		sha256: "a8a6a6f805b074a8261a2825c86f99c8054acb3b35f50bb7e24a4f9f2c3c3b9f"
	},
	{
		name: "highlight.js",
		url: "https://cdn.jsdelivr.net/npm/@highlightjs/cdn-assets@11.12.0/highlight.min.js",
		sha256: "8ab71eb09c51f501e5e25157d9cff100e46cc29bcbfc744d0b746d451fca7f53"
	},
	{
		name: "highlight-http.js",
		url: "https://cdn.jsdelivr.net/npm/@highlightjs/cdn-assets@11.12.0/languages/http.min.js",
		sha256: "b09b4afc1ce71f37f4434baccae5800e0812c6eb1db2cb8978fe9e4d668f45a6"
	},
	{
		name: "highlight.css",
		url: "https://cdn.jsdelivr.net/npm/@highlightjs/cdn-assets@11.12.0/styles/github-dark.min.css",
		sha256: "9f208d022102b1d0c7aebfecd8e42ca7997d5de636649d2b31ea63093d809019"
	}
];
var libraryFile = (dw, name) => path.join(dw.paths.explain, "vendor", name);
/**
* Whether each library has a file: the fast look of a session start and of dw go. `ensureLibraries` checks every digest.
*/
function librariesPresent(dw) {
	return LIBRARIES.every(({ name }) => fileSize(libraryFile(dw, name)) > 0);
}
/**
* Fetches each library that is missing or does not match its digest, and says which could not be had: the pages then show
* their source as plain text.
*
* Every digest is computed at each call, so a file that changed under its old time is repaired. Two callers that find the
* same file missing: one repairs it. Called before a page, a Note, a Handout and a resume, and by dw build.
*
* @param options.ahead - The build that a session start left in the background: a HUD that came up meanwhile keeps the
*   libraries of its own version (issue 223).
* @param libraries - Those of a test.
*/
async function ensureLibraries(dw, options = {}, libraries = LIBRARIES) {
	const lacks = ({ name, sha256 }) => digestOf$2(libraryFile(dw, name)) !== sha256;
	if (!libraries.some(lacks)) return;
	if (!works(() => mkdirSync(path.join(dw.paths.explain, "vendor"), { recursive: true }))) return;
	const lock = await holdLock(dw, path.join(dw.paths.explain, ".vendor-lock"), { wait: 120 });
	if (!lock) return;
	try {
		for (const library of libraries.filter(lacks)) {
			const file = libraryFile(dw, library.name);
			const part = `${file}.part.${process.pid}`;
			await dw.run("curl", [
				"-sfL",
				"--max-time",
				"60",
				library.url,
				"-o",
				part
			], { stderr: "ignore" });
			if (options.ahead && hudAlive(dw)) {
				works(() => remove(part));
				return;
			}
			if (digestOf$2(part) === library.sha256 && works(() => replaceLibrary(part, file))) continue;
			works(() => remove(part, file));
			dw.err(`dw: note: could not fetch ${library.name} (or its digest changed): pages fall back to plain text or diagram sources\n`);
		}
	} finally {
		lock.release();
	}
}
function replaceLibrary(part, file) {
	if (isLink(file)) remove(file);
	renameSync(part, file);
}
/** The SHA-256 of a plain file, undefined for anything else. Called here, and for the copies that dw handout renders with. */
function digestOf$2(file) {
	const found = readPlain(file);
	return found.kind === "read" ? createHash("sha256").update(found.bytes).digest("hex") : void 0;
}
// src/mark/ide.ts
/** How long the launcher has to hand a file over. */
var LAUNCH_MS = 15e3;
/** The JetBrains IDE whose process this is; undefined for another app. */
async function ideOf(dw, pid) {
	const [, app] = /^(.*?\.app)\/Contents\/MacOS\//.exec(await processField(dw, "comm", String(pid))) ?? [];
	if (app === void 0) return void 0;
	const info = async (key) => {
		const read = [
			"read",
			path.join(app, "Contents/Info"),
			key
		];
		return (await dw.run("/usr/bin/defaults", read, { stderr: "ignore" })).stdout.trim();
	};
	const bundle = await info("CFBundleIdentifier");
	if (!bundle.startsWith("com.jetbrains.")) return void 0;
	const name = await info("CFBundleExecutable");
	const launcher = path.join(app, "Contents/MacOS", name);
	return name !== "" && isProgram(launcher) ? {
		launcher,
		bundle
	} : void 0;
}
/**
* Opens a file at a line in the IDE that runs, and waits for the launcher to hand it over. False when it did not.
*
* The caret is at the start of that line once the window's title shows the file.
*/
async function openInIde(dw, ide, file, line) {
	const { status } = await dw.run("open", [
		"-W",
		"-g",
		"-n",
		"-a",
		ide.launcher,
		"--args",
		"--line",
		String(line),
		"--column",
		"0",
		file
	], {
		stdout: "ignore",
		stderr: "ignore",
		limitMs: LAUNCH_MS
	});
	return status === 0;
}
/**
* Whether a window's title shows the file: its absolute path, its path from the home folder (~/…), or, in a title that
* shows no path at all, its name.
*
* The path or the name has to begin and end there: Rule.php.bak and NotRule.php are other files. A name alone counts only
* in a title without a path, as another folder may hold a file of that name. Called before any key is sent.
*/
function titleShows(dw, title, file) {
	const home = dw.env["HOME"] ?? "";
	return [
		file,
		...home !== "" && file.startsWith(home) ? [`~${file.slice(home.length)}`] : [],
		...title.includes("/") ? [] : [path.basename(file)]
	].some((name) => standsAlone(` ${title} `, name));
}
function standsAlone(title, name) {
	for (let at = title.indexOf(name); at !== -1; at = title.indexOf(name, at + 1)) if (/[\s[(]/.test(title[at - 1] ?? "") && /[\s\])]/.test(title[at + name.length] ?? "")) return true;
	return false;
}
/** The folder of the file's project: the nearest one above it that holds .idea; undefined when there is none. */
function projectOf(file) {
	for (let folder = path.dirname(file); folder !== "/"; folder = path.dirname(folder)) if (isFolder(path.join(folder, ".idea"))) return folder;
}
// src/mark/text.ts
/** Fewer characters than this in one pasted line match too much. */
var SHORTEST = 8;
/** The lines of a file as an editor holds them: line ends made the same, without a byte order mark. */
function linesOf$2(text) {
	const lines = text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").split("\n");
	if (lines.at(-1) === "") lines.pop();
	return lines;
}
/**
* The lines of a file that a pasted text is, one range for each place it is found at (issue 76).
*
* Both ends of every line are trimmed, and blank lines at the ends of the paste are dropped. The first pasted line may be
* the end of a line and the last one the start of one. One pasted line is found in any part of a line. Called by
* dw code --match, as line numbers counted from a printed copy were off by one.
*/
function findPasted(file, pasted) {
	const lines = linesOf$2(file).map((line) => line.trim());
	const paste = linesOf$2(pasted).map((line) => line.trim());
	while (paste[0] === "") paste.shift();
	while (paste.at(-1) === "") paste.pop();
	const [head] = paste;
	const tail = paste.at(-1);
	if (head === void 0 || tail === void 0) return { kind: "empty" };
	const isAt = (at) => {
		if (paste.length === 1) return lines[at].includes(head);
		return lines[at].endsWith(head) && lines[at + paste.length - 1].startsWith(tail) && paste.slice(1, -1).every((line, index) => lines[at + 1 + index] === line);
	};
	if (paste.length === 1 && [...head].length < SHORTEST) return { kind: "tooShort" };
	const places = [];
	for (let at = 0; at + paste.length <= lines.length; at++) if (isAt(at)) places.push({
		from: at + 1,
		to: at + paste.length
	});
	return {
		kind: "places",
		places
	};
}
/** `3-5`, or `4` for one line. */
function rangeText({ from, to }) {
	return from === to ? String(from) : `${from}-${to}`;
}
// src/mark/prepare.ts
var USAGE$7 = "usage: dw code <file>:<from>[-<to>] --in <w-ID> | dw code <file> --match <text file> --in <w-ID>";
/** The SHA-256 of a file's bytes, '' when it cannot be read. */
function digestOf$1(file) {
	let digest = "";
	works(() => digest = createHash("sha256").update(readFileSync(file)).digest("hex"));
	return digest;
}
/**
* Checks what dw code was asked for before anything is done: the file, the lines inside it, and a window of a JetBrains IDE.
*
* Ends the command with what is wrong. Called by dw code and dw note --code.
*/
async function linesToMark(dw, { target, window: id, match: paste }) {
	if (target === "") die(USAGE$7);
	if (!id.startsWith("w-")) die("dw code needs --in <w-ID>: the window of the JetBrains IDE to mark the lines in (dw windows lists them)");
	const [, before = "", range = ""] = /^([^]*):([^:]*)$/.exec(target) ?? [];
	const [, first, last = first] = /^([0-9]{1,7})(?:-([0-9]{1,7}))?$/.exec(range) ?? [];
	const given = paste === "" ? before : target;
	if (paste === "" && first === void 0) die(`dw code takes <file>:<from>[-<to>] (like app/Foo.php:53-59), or <file> --match <text file>: not "${target}"`);
	if (!isFile(given)) die(`no such file: ${given} (a path from the current folder, or an absolute one)`);
	const file = path.join(realpathSync(path.dirname(given)), path.basename(given));
	const text = readText(file);
	const lines = text === void 0 ? [] : linesOf$2(text);
	const { from, to } = paste === "" ? {
		from: Number(first),
		to: Number(last)
	} : pastedLines(file, text, paste);
	if (from < 1 || from > to || to > lines.length) die(`lines ${from}-${to} are not in ${file}, which has ${lines.length} line(s)`);
	const window = (await listWindows(dw, {
		short: true,
		of: id
	}))?.find((one) => one.id === id);
	if (!window) die(`there is no window ${id} (dw windows lists them; ids change when an app starts again)`);
	const ide = window.pid === void 0 ? void 0 : await ideOf(dw, window.pid);
	if (window.pid === void 0 || !ide) die(`${id} is a window of ${window.app || "another app"}, not of a JetBrains IDE: dw code marks lines in a JetBrains IDE (PhpStorm, WebStorm)`);
	const wanted = lines.slice(from - 1, to).join("\n");
	return {
		file,
		from,
		to,
		window: id,
		pid: window.pid,
		ide,
		text: wanted,
		digest: digestOf$1(file)
	};
}
/** The one place of a file that a pasted text is. */
function pastedLines(file, text, paste) {
	if (!isFile(paste)) die(`no such file: ${paste} (--match takes a file that holds the pasted lines)`);
	const pasted = readText(paste);
	if (text === void 0 || pasted === void 0) die(`${file} or ${paste} could not be read`);
	return M(findPasted(text, pasted)).with({ kind: "empty" }, () => die(`the text in ${paste} is empty: nothing to find in ${file}`)).with({ kind: "tooShort" }, () => die(`one pasted line of fewer than 8 characters matches too much: paste more of ${file}, or give the lines as <file>:<from>-<to>`)).with({ kind: "places" }, ({ places }) => {
		const [place] = places;
		if (!place) die(`the text in ${paste} is not in ${file}: nothing was marked`);
		if (places.length > 1) die(`the text in ${paste} is in ${file} more than once (${places.map(({ from, to }) => `L${from}-${to}`).join(", ")}): give the lines as <file>:<from>-<to>`);
		return place;
	}).exhaustive();
}
// src/note/links.ts
/** Whether there is something to read for the text: a pair, a link, or inline code that may name something plain. */
var hasLinks = (ask, text) => ask.locals.length > 0 || /https:\/\/github\.com\/|`/.test(text.toString("utf8"));
/**
* Keeps the text for the read of its links, which goes on once the Notes' lock is let go: another Note can then replace
* note.md. '' with the reason said when it cannot. It goes at the end of the call at the latest.
*/
function keepForLinks(dw, text) {
	let folder = "";
	const kept = works(() => {
		folder = mkdtempSync(path.join(tmpdir(), "dw-note."));
		writeFileSync(path.join(folder, "note.md"), text);
	});
	if (folder !== "") dw.onExit(() => rmSync(folder, {
		recursive: true,
		force: true
	}));
	if (kept) return path.join(folder, "note.md");
	dw.err("dw: note: no scratch file for the code links\n");
	return "";
}
/** Reads the code that the Note's links point at, and prints what the text misses. */
async function reportLinks(dw, ask, { id, links, step, marked }, { byDw = false } = {}) {
	if (!links || links.file === "") return;
	let again = "text again";
	if (step !== void 0) again = `step again (--replace ${step})`;
	else if (ask.keep) again = `text again (after dw note --clear ${id})`;
	const report = await readCode(dw, {
		text: "note",
		file: links.file,
		origin: `note-${id}`,
		mode: "names",
		again,
		...marked === void 0 ? {} : { markedFile: marked },
		locals: ask.locals,
		generation: links.generation,
		byDw
	});
	if (report !== "") dw.out(report.endsWith("\n") ? report : `${report}\n`);
}
// src/mark/editor.ts
var TEXT_AREA = "AXTextArea";
/** Asks the IDE about its editors. Undefined when the program gave no answer that can be read. */
async function editorState(dw, { hud, pid, title }) {
	const { stdout } = await dw.run(hud, [
		"--editor-state",
		String(pid),
		title
	], { stderr: "ignore" });
	let value;
	try {
		value = JSON.parse(stdout);
	} catch {
		return;
	}
	const state = objectOf(value);
	if (!state) return void 0;
	const { windows, areas } = state;
	return {
		answered: state["answered"] === true,
		focusedRole: textOf(state["focusedRole"]),
		windowGone: typeof windows === "number" && windows > 0 && !("window" in state),
		areas: Array.isArray(areas) ? areas.flatMap((area) => areaOf(area) ?? []) : []
	};
}
function areaOf(value) {
	const area = objectOf(value);
	if (!area) return void 0;
	const { text, line, bounds, focused } = area;
	return {
		text: textOf(text),
		line: typeof line === "number" ? line : void 0,
		bounds: Array.isArray(bounds) ? bounds.filter((one) => typeof one === "number") : [],
		focused: focused === true
	};
}
/** Whether a key may go out: an editor has the keyboard, or the IDE does not say who has it. */
function editorMayHaveKeyboard(state) {
	return state.focusedRole === TEXT_AREA || state.focusedRole === "";
}
/** Whether the IDE says that the keyboard is out of every editor. A state that names no focused element proves nothing. */
function keyboardIsOut(state) {
	if (!state || state.focusedRole === "" || state.focusedRole === TEXT_AREA) return false;
	return !state.areas.some(({ focused }) => focused);
}
/** How many lines the editor with the keyboard has selected (its line ends); undefined when the IDE does not answer. */
function selectedLines(state) {
	if (!state?.answered) return void 0;
	return (state.areas.find(({ focused }) => focused)?.text ?? "").split("\n").length - 1;
}
var withoutLastBreaks = (text) => text.replace(/\n+$/, "");
/** The editors that have these lines selected, beginning at the line. */
function areasWith(state, lines, from) {
	const want = withoutLastBreaks(lines);
	return state?.areas.filter(({ text, line }) => withoutLastBreaks(text) === want && line === from) ?? [];
}
/**
* What the IDE's editors have selected, for a message: the line, how many characters, and whether it has the keyboard.
* Never the text: another pane may have a secret selected.
*/
function selectionsBrief(state) {
	return JSON.stringify(state.areas.map(({ text, line, focused }) => ({
		line: line ?? null,
		characters: [...text].length,
		focused
	})));
}
// src/mark/keyboard.ts
/**
* Moves the keyboard out of the editor: with the IDE's own ActivateProjectToolWindow over its MCP server (PhpStorm and
* WebStorm), else by giving the focus to the Project tool window through accessibility.
*
* Both are addressed to the IDE. A click could land on a surface of the HUD that lies over the tool window, an answer of a
* Dialog among them.
*/
async function moveKeyboardOut(dw, lines, editor) {
	try {
		return await moveOut(dw, lines, editor);
	} catch (error) {
		if (error instanceof Exit && (error.status === 75 || error.status === 130)) return {
			kind: "interrupted",
			status: error.status
		};
		throw error;
	}
}
async function moveOut(dw, lines, editor) {
	const taken = () => dw.call.demonstration !== "" && !demonstrationShown(dw) ? {
		kind: "interrupted",
		status: stopOn(dw) ? 130 : 75
	} : void 0;
	const before = taken();
	if (before) return before;
	const ide = {
		"com.jetbrains.PhpStorm": "phpstorm",
		"com.jetbrains.WebStorm": "webstorm"
	}[lines.ide.bundle];
	const project = projectOf(lines.file);
	if (ide !== void 0 && project !== void 0) {
		const action = [
			"ide-action",
			"--ide",
			ide,
			"--project",
			project,
			"ActivateProjectToolWindow"
		];
		const { status } = await withInput(dw, () => runDebug(dw, action, {
			stdout: "ignore",
			stderr: "ignore"
		}));
		if (status === 0) return { kind: "out" };
		if (status === 75 || status === 130) return {
			kind: "interrupted",
			status
		};
		const meanwhile = taken();
		if (meanwhile) return meanwhile;
	}
	const args = [
		"--focus-project",
		String(editor.pid),
		editor.title
	];
	const { status } = await withInput(dw, () => dw.run(editor.hud, args, {
		stderr: "ignore",
		stdout: "ignore"
	}));
	return { kind: status === 0 ? "out" : "failed" };
}
/**
* What a dw code that ends early leaves behind: lines selected in an editor that may still have the keyboard.
*
* It moves the keyboard out, unless the user stopped, began to type or has another window in front: their keyboard is not
* taken from them. It says what the agent has to tell the user.
*
* @param status - What the command ends with.
*/
async function leftSelected(dw, lines, editor, status) {
	const out = !(status === 75 || status === 130 || stopOn(dw) || isFile(path.join(dw.paths.home, "typing"))) && await isFocused(dw, lines.window) && M(await moveKeyboardOut(dw, lines, editor)).with({ kind: "out" }, () => true).with({ kind: "failed" }, { kind: "interrupted" }, () => false).exhaustive();
	dw.err(out ? `dw: dw code ended before it was done: lines may still be selected in ${lines.window}; the keyboard was moved out of the editor\n` : `dw: dw code ended before it was done, with lines selected in ${lines.window} and the keyboard maybe in its editor: a key typed there replaces them. Say so on the bar (dw say), and run dw code again once the user is ready\n`);
}
/**
* Looks twice that the keyboard is out of every editor: the IDE may give it back a moment later. Gives what the IDE said.
*
* An IDE that answers nothing cannot say where its keyboard is, and is not asked: that it was moved is all there is.
*/
async function keyboardOut(dw, lines, editor) {
	const first = await editorState(dw, editor);
	await dw.sleep(600);
	const second = await editorState(dw, editor);
	if (!keyboardIsOut(first) || !keyboardIsOut(second)) die(`the keyboard is still in an editor of ${lines.window}, or the IDE does not say where it is: a key the user types would replace the selected lines of ${lines.file}; nothing more was done`);
	return [first, second];
}
// src/mark/open.ts
/** The window of the IDE as agent-desktop lists it now. */
var windowOf = async (dw, id) => (await listWindows(dw, {
	short: true,
	of: id
}))?.find((one) => one.id === id);
/**
* Opens the file at its first line and looks that the window shows it. Gives the window's title.
*
* dw code with a single line stops here: only a range, a pasted text or a Note needs the selection. From here on the IDE is
* asked about this window by its title.
*/
async function openLines(dw, lines) {
	const { file, window, ide } = lines;
	yieldToUser(dw);
	await requireFocus(dw, ["--in", window]);
	yieldToUser(dw);
	if (!await openInIde(dw, ide, file, lines.from)) die(`the IDE's launcher (${ide.launcher}) did not open ${file} within 15 s: nothing was selected`);
	let title = "";
	for (let look = 0; look < 40; look++) {
		title = (await windowOf(dw, window))?.title ?? "";
		if (titleShows(dw, title, file)) break;
		yieldToUser(dw);
		await dw.sleep(200);
	}
	yieldToUser(dw);
	if (!titleShows(dw, title, file)) die(`the IDE opened another file: its window's title is "${title}", not ${file}: nothing was selected`);
	await fitWindow(dw, window);
	return title;
}
/**
* Waits until the editor has the keyboard, 8 s at most. An IDE that has it elsewhere (a search field, a dialog) gets no key.
*
* An IDE that has just opened its first editor answers slowly, and a key sent meanwhile timed out (CI, 2026-12-15). One
* that answers nothing is not waited for.
*/
async function waitForEditor(dw, lines, editor) {
	await dw.sleep(400);
	let state = await editorState(dw, editor);
	for (let look = 1; look < 20 && !(state && editorMayHaveKeyboard(state)); look++) {
		yieldToUser(dw);
		await dw.sleep(400);
		state = await editorState(dw, editor);
	}
	if (state && !editorMayHaveKeyboard(state)) die(`the editor of ${lines.file} did not take the keyboard within 8 s (it is in a ${state.focusedRole}): no key was sent; close what is open over the editor, then run the command again`);
}
// src/mark/rectangle.ts
/** Points the rectangle may move between its two readings. More means that a tool window which opened moved the editor. */
var MOVED = 2;
/**
* The rectangle of the selected lines, from two readings 0.6 s apart. Ends the command when it moved or cannot be read.
*
* @param read - What the IDE said twice; undefined for an IDE that answers nothing.
*/
async function stillRectangle(dw, lines, editor, read) {
	let first;
	let second;
	if (read) {
		if (areasWith(read[1], lines.text, lines.from).length !== 1) die(`the same lines are selected in more than one editor of ${lines.window} (a split?): which one the Note belongs beside is not known; close the other editor, then run the command again`);
		[first, second] = read.map((state) => selectedRectangle(state, lines));
	} else {
		first = await bandRectangle(dw, lines, editor);
		await dw.sleep(600);
		second = await bandRectangle(dw, lines, editor);
	}
	if (!first || !second) die(`the selection's rectangle could not be read in ${lines.window} (the IDE did not answer, and no selection's blue was found in a capture of the window)`);
	const { length } = first.filter((value, at) => Math.abs(value - second[at]) > MOVED);
	if (length > 0) die(`the selection's rectangle moved between two readings (${first.join(",")}, then ${second.join(",")}): a tool window that opened shifted the editor; run the command again`);
	return second;
}
function selectedRectangle(state, lines) {
	const area = areasWith(state, lines.text, lines.from).find(({ bounds }) => bounds.length === 4);
	return area && rectangleOf(area.bounds);
}
function rectangleOf(values) {
	const [x, y, width, height] = values.map(Math.round);
	return values.length === 4 ? [
		x,
		y,
		width,
		height
	] : void 0;
}
/** From the selection's blue band in a capture of the window, for an IDE that answers nothing. */
async function bandRectangle(dw, { window: id }, { hud }) {
	const frame = (await windowOf(dw, id))?.frame;
	const folder = mkdtempSync(path.join(tmpdir(), "dw-code."));
	const drop = () => rmSync(folder, {
		recursive: true,
		force: true
	});
	const forget = dw.onExit(drop);
	try {
		const png = path.join(folder, "window.png");
		if ((await dw.run("screencapture", [
			"-x",
			"-o",
			"-l",
			id.slice(2),
			png
		], {
			stdout: "ignore",
			stderr: "ignore"
		})).status !== 0 || !frame) return void 0;
		const place = [
			frame.x,
			frame.y,
			frame.width
		].map(String);
		const band = await dw.run(hud, [
			"--selection-band",
			png,
			...place
		], { stderr: "ignore" });
		const values = band.stdout.trim().split(",").map(Number);
		return band.status === 0 && values.every(Number.isFinite) ? rectangleOf(values) : void 0;
	} finally {
		drop();
		forget();
	}
}
// src/mark/select.ts
/** Selects the lines key by key and moves the keyboard out. Gives whether the IDE read the selection back. */
async function selectLines(dw, lines, editor) {
	const { from, to, window, file } = lines;
	const count = to - from + 1;
	for (let key = 1; key <= count; key++) await selectNextLine(dw, window, editor, key, count);
	await dw.sleep(1500);
	const state = await editorState(dw, editor);
	if (state?.windowGone) die(`the window "${editor.title}" of ${window} is gone or shows another file now: look at the editor, then run the command again`);
	const answered = state?.answered === true;
	const area = areasWith(state, lines.text, from).find(({ focused, bounds }) => focused && bounds.length === 4);
	if (answered && !area) die(`the selection in ${window} reads back as ${selectionsBrief(state)}, not lines ${from}-${to} of ${file}: look at the editor, then run the command again`);
	yieldToUser(dw);
	const moved = await moveKeyboardOut(dw, lines, editor);
	if (moved.kind === "interrupted") throw new Exit(moved.status);
	if (moved.kind === "failed") die(`the keyboard could not be moved out of the editor (no MCP server answered ActivateProjectToolWindow, and the Project tool window did not take the keyboard): a key the user types would replace the selected lines of ${file}; open the Project tool window, then run the command again`);
	return answered;
}
/**
* Sends one shift+down. A key counts only when agent-desktop says that it was sent.
*
* One that was not sent is sent again, twice at most, and only when the IDE shows that the selection still holds the lines
* before it: a key that may have gone out is never sent twice.
*/
async function selectNextLine(dw, window, editor, key, count) {
	for (let tries = 0;; tries++) {
		yieldToUser(dw);
		await requireFocus(dw, ["--in", window]);
		yieldToUser(dw);
		keycast(dw, "shift+down");
		const args = [
			"press",
			"shift+down",
			"--window-id",
			window
		];
		const { stdout } = await withInput(dw, () => desktop(dw, args, {
			stderr: "ignore",
			finishes: true
		}), () => requireFocus(dw, ["--in", window]));
		const answer = answerOf(stdout);
		if (answer?.["ok"] === true) return;
		await dw.sleep(500);
		if (tries < 2 && selectedLines(await editorState(dw, editor)) === key - 1) continue;
		die(`the IDE did not take key ${key} of ${count} (shift+down: ${reasonOf(answer?.["error"])}): the lines are not all selected; run the command again`);
	}
}
function reasonOf(error) {
	const code = objectOf(error)?.["code"] ?? error;
	if (code === void 0 || code === null || code === false) return "no answer";
	return typeof code === "string" ? code : JSON.stringify(code);
}
// src/mark/mark.ts
/** Points the IDE's floating toolbar (Ask AI, Extract, Surround) takes under a selection: the anchor covers it. */
var TOOLBAR = 46;
/**
* Opens the file, selects its lines, reads them back and moves the keyboard out of the editor.
*
* From the first key until the keyboard is known to be out of the editor, a way out leaves lines selected that the user's
* next key would replace: `leftSelected` then moves the keyboard out and says so. Called by dw code and dw note --code
* under the Notes' lock.
*/
async function markLines(dw, lines) {
	const program = await buildHud(dw);
	if (!program) die("the HUD's program could not be built: dw code reads the selection back with it");
	const title = await openLines(dw, lines);
	const editor = {
		hud: program.file,
		pid: lines.pid,
		title
	};
	await waitForEditor(dw, lines, editor);
	const leave = (status) => leftSelected(dw, lines, editor, status);
	const forget = dw.onExit(leave);
	let read;
	try {
		const checked = await selectLines(dw, lines, editor);
		await dw.sleep(300);
		if (checked) read = await keyboardOut(dw, lines, editor);
	} catch (error) {
		if (error instanceof Exit && error.message !== "") dw.err(`${error.message}\n`);
		await leave(error instanceof Exit ? error.status : 1);
		throw error instanceof Exit ? new Exit(error.status) : error;
	} finally {
		forget();
	}
	const [x, y, width, height] = await stillRectangle(dw, lines, editor, read);
	if (digestOf$1(lines.file) !== lines.digest) die(`${lines.file} changed while dw code ran: look at it in the IDE (Edit → Undo) before you go on`);
	return {
		rect: [
			x,
			y,
			width,
			height + TOOLBAR
		].join(","),
		checked: read !== void 0
	};
}
// src/note/page.ts
/** The scripts a Note shares with the pages: where each stands in the Note's template, and its two marks in the page's. */
var SHARED = [{
	place: "<!--DW_CODE_LINKS-->",
	begin: "<!-- hud: code links begin -->",
	end: "<!-- hud: code links end -->"
}, {
	place: "<!--DW_WRITING-->",
	begin: "<!-- hud: writing begin -->",
	end: "<!-- hud: writing end -->"
}];
/**
* The HTML of a Note: explainer/note.html with the Note's data, and with the scripts for code links and for text written
* out that the pages carry between two marks each in explainer/page.html (@dw/codepreview holds the marks to their
* places). Undefined without them.
*
* The data is JSON inside a <script>: `<` is escaped, so no text can end that element.
*
* @param kept - The page lies one folder down, in explain/kept: a <base> points its libraries at explain/vendor (issue 78).
*/
function notePage(dw, note, kept) {
	const template = readText(path.join(dw.paths.plugin, "explainer/note.html"));
	const lines = (readText(path.join(dw.paths.plugin, "explainer/page.html")) ?? "").split("\n");
	const scripts = SHARED.map(({ place, begin, end }) => {
		const [first, last] = [lines.indexOf(begin), lines.indexOf(end)];
		return {
			place,
			text: first === -1 || last < first ? void 0 : lines.slice(first + 1, last)
		};
	});
	if (template === void 0 || scripts.some(({ text }) => text === void 0)) return void 0;
	const data = JSON.stringify(note).replaceAll("<", String.raw`\u003c`);
	return template.split("\n").flatMap((line) => {
		const script = scripts.find(({ place }) => line.includes(place));
		if (script?.text) return script.text;
		if (line.includes("<!--DW_DATA-->")) return [data];
		return kept && line.includes("<meta charset=\"utf-8\">") ? [line, "<base href=\"../\">"] : [line];
	}).join("\n");
}
// src/note/place.ts
/** The kept Notes there are at most: a sixth one closes the oldest. */
var MOST_KEPT = 5;
/** The width of a Note in points, when none is asked for. */
var WIDTH = 460;
/** Writes the Note's page and its .json beside their places. Ends the command, with nothing left, when it cannot. */
function stageNote(dw, ask, content) {
	const { step, anchor, lines } = content;
	const id = `${Math.floor(dw.now() / 1e3)}-${process.pid}-${randomInt(32768)}`;
	const kept = keptNotes(dw);
	const oldest = ask.keep && kept.length >= MOST_KEPT ? kept[0] : void 0;
	const files = ask.keep ? keptNote(dw, id) : plainNote(dw);
	const html = notePage(dw, {
		id,
		markdown: content.text.toString("utf8"),
		...step ? { steps: step.stepper } : {}
	}, ask.keep);
	const page = partOf(files.page);
	if (!(html !== void 0 && works(() => {
		mkdirSync(path.dirname(files.page), { recursive: true });
		writeFileSync(page, html, { flag: "wx" });
	}))) {
		works(() => remove(page));
		die(`the Note's page could not be written (${files.page}): no Note is shown, and no step was added`);
	}
	const entry = {
		id,
		title: titleOf(ask),
		width: ask.width === "" ? WIDTH : Number(ask.width),
		seq: Math.max(0, ...everyNote(dw).map(({ seq }) => seq)) + 1,
		anchor: anchor === "" ? null : anchor.split(",").map(Number),
		...oldest ? { closed: closedTitle(oldest) } : {},
		...lines,
		...ask.noAnchor ? { noAnchor: true } : {},
		...step ? { step: step.run.written } : {}
	};
	const json = partOf(files.json);
	if (!works(() => writeFileSync(json, `${JSON.stringify(entry, null, 2)}\n`, { flag: "wx" }))) {
		works(() => remove(page, json));
		die(`the Note's file could not be written (${files.json}): no Note is shown, and no step was added`);
	}
	return {
		id,
		files,
		page,
		json,
		text: content.text,
		oldest,
		run: step?.run
	};
}
var closedTitle = ({ title }) => title || "Note";
/**
* Puts the run and then the Note in place. False, with the reason said, when the run could not take the step; ends the
* command when the Note could not be put there.
*
* It waits for nothing in between, so a signal is heard only after it: TERM comes from the watcher of a prepared Note whose
* wait is gone, and from Stop, and a Note ended in the middle would leave a run that counts a step no Note shows (issue
* 172). The HUD loads the page when the Note's .json changes, so that file goes last.
*
* @param hasPlace - The Note names a place in an app.
*/
function placeNote(dw, ask, staged, hasPlace) {
	const { files, run, oldest } = staged;
	const step = run && commitStep(dw, run, staged.text);
	if (run && !step) {
		dw.err(`dw: the run of steps could not be written (${path.join(dw.paths.explain, "steps")}): the step was not added\n`);
		return false;
	}
	if (!works(() => {
		renameSync(staged.page, files.page);
		remove(files.shown);
		renameSync(staged.json, files.json);
	})) {
		step?.undo();
		die(`the Note could not be put in place (${files.page}): look at the folder's permissions${step ? ". The step was not added" : ""}`);
	}
	if (hasPlace) works(() => writeFileSync(path.join(dw.paths.explain, "aside"), ""));
	if (oldest) {
		works(() => removeKept(dw, oldest.id));
		dw.out(`note: closed the oldest kept Note (${closedTitle(oldest)}, id=${oldest.id}): five are kept at most\n`);
	}
	step?.settle();
	if (run && ask.stepExpect !== "" && ask.stepExpect !== String(run.written)) dw.err(`dw: this Pause is step ${run.written} of the run, and its page says step ${ask.stepExpect} (another step was added meanwhile): show the Pause again and the page is put right\n`);
	return true;
}
/** Notes the Note in the narration log and keeps its text in the Record, in the order shown, so a repeat can show it. */
function keepNote(dw, ask, text) {
	const title = titleOf(ask) || text.toString("utf8").split("\n", 1)[0];
	const log = path.join(dw.paths.home, "narration.log");
	writes(log, dw.err, () => appendFileSync(log, `${clockTime(dw.now())} note: ${title}\n`));
	const record = recordDir(dw);
	if (record === void 0) return;
	const folder = path.join(record, "notes");
	let name = "";
	if (works(() => {
		mkdirSync(folder, { recursive: true });
		const { length } = readdirSync(folder, { recursive: true }).filter((one) => String(one).endsWith(".md"));
		name = `${String(length + 1).padStart(3, "0")}-${titleSlug(titleOf(ask) || "note")}.md`;
		writeFileSync(path.join(folder, name), text);
	})) journal(dw, `💡 Note「${title}」 → notes/${name}`);
	else dw.err(`dw: the note is shown, but the record could not keep it (${folder}): check that folder's permissions\n`);
}
// src/note/show.ts
/** How long the HUD has to say that the Note is on screen: 80 looks, 50 ms apart. */
var LOOKS = 80;
/**
* Puts the Note on screen and waits for the HUD's report of it. Gives the status when it is not shown.
*
* Called by `note` under the Notes' lock.
*/
async function showNote(dw, ask, wasFile, lines) {
	const markdown = path.join(dw.paths.explain, "note.md");
	const text = await noteText(ask.source, wasFile);
	const unread = () => die(`the Note is not shown: its text could not be read or is empty (${ask.source})`);
	if (!text || !/\S/.test(text.toString("utf8"))) return unread();
	if (!isUtf8(text)) die(`the Note is not shown: its text is not UTF-8 (${ask.source})`);
	if (!works(() => replaceFile(markdown, text))) return unread();
	if (ask.step !== "" && !stepOf$1(dw, ask, void 0, void 0, markdown)) return 1;
	let marked;
	if (lines) {
		markAction(dw);
		marked = await markLines(dw, lines);
		dw.out(`marked: ${lines.file} L${rangeText(lines)} at ${marked.rect}${marked.checked ? "" : " (not read back)"}\n`);
	}
	const step = ask.step === "" ? void 0 : stepOf$1(dw, ask, lines, marked, markdown);
	if (ask.step !== "" && !step) return 1;
	const staged = stageNote(dw, ask, {
		text,
		step,
		anchor: marked?.rect ?? ask.anchor,
		lines: lines && marked && {
			lines: `L${rangeText(lines)}`,
			linesChecked: marked.checked
		}
	});
	const { id, files } = staged;
	const drop = () => void works(() => remove(staged.page, staged.json));
	const forget = dw.onExit(drop);
	try {
		const generation = hasLinks(ask, text) && codePreviewsOn(dw) ? codeGeneration(dw) : "";
		preparedStepGate(dw);
		const pairs = {
			text: "note",
			file: markdown,
			origin: `note-${id}`,
			locals: ask.locals,
			generation
		};
		const hasPairs = ask.locals.length > 0 && generation !== "";
		if (hasPairs) await readCode(dw, {
			...pairs,
			mode: "pairs"
		});
		if (!placeNote(dw, ask, staged, marked !== void 0 || ask.anchor !== "")) return 1;
		keepNote(dw, ask, text);
		const frame = await frameOnScreen(dw, files, id);
		if (frame === void 0) {
			if (!surfaceOn(dw, "note")) {
				dw.err(`${offLine(dw, "dw note", ["note"], "the text is kept and is not on the screen")}\n`);
				return 78;
			}
			dw.out("note: written, but the HUD did not confirm it is on screen (HUD closed?)\n");
			return 3;
		}
		if (hasPairs) await readCode(dw, {
			...pairs,
			mode: "shown"
		});
		const links = generation === "" ? void 0 : {
			file: keepForLinks(dw, text),
			generation
		};
		return {
			id,
			frame,
			step: step?.run.written,
			links,
			marked: lines?.file
		};
	} finally {
		drop();
		forget();
	}
}
/** The bytes of the Note's text: standard input, a file, or the words themselves. Undefined when a file cannot be read. */
async function noteText(source, wasFile) {
	if (source === "-") return readStandardInput();
	if (!wasFile && !isFile(source)) return Buffer.from(`${source}\n`);
	let text;
	works(() => text = readFileSync(source));
	return text;
}
/** The run with this Note's step; undefined, with the reason said, when the run cannot take it. */
function stepOf$1(dw, ask, lines, marked, markdown) {
	const say = (given) => {
		if ("value" in given) return given.value;
		dw.err(`${given.refused}\n`);
	};
	const run = say(runWith(dw, {
		name: ask.step,
		place: placeOf$1(ask, lines),
		marked: marked && (marked.checked ? "read" : "unread"),
		key: ask.stepKey,
		first: ask.first,
		replace: ask.replace,
		planned: ask.planned
	}));
	const tooMuch = run && tooMuchText(dw, run, markdown);
	if (tooMuch !== void 0) dw.err(`${tooMuch}\n`);
	if (!run || tooMuch !== void 0) return void 0;
	const stepper = say(stepperData(dw, run, markdown));
	if (stepper) return {
		run,
		stepper
	};
	dw.err("dw: what the Stepper shows could not be put together: the step was not added, and no Note is shown\n");
}
var placeOf$1 = (ask, lines) => lines ? `${path.basename(lines.file)}:${rangeText(lines)}` : ask.place;
/** The frame that the HUD reports once the Note is on screen, in words; undefined when no report came. */
async function frameOnScreen(dw, { shown }, id) {
	for (let look = 0; look <= LOOKS; look++) {
		const report = readObject(shown);
		if (!surfaceOn(dw, "note")) return void 0;
		if (report?.["id"] === id) return frameText(report["frame"]);
		if (look < LOOKS) await dw.sleep(50);
	}
}
function frameText(frame) {
	const numbers = Array.isArray(frame) ? frame.map((one) => Math.floor(Number(one))) : [];
	const [x, y, width, height] = numbers;
	return numbers.length < 4 ? "" : `x=${x} y=${y} ${width}x${height}`;
}
// src/note/command.ts
var USAGE$6 = "usage: dw note \"<markdown>\"|<file.md>|- [--title \"<title>\"] [--local <GitHub-blob-URL> <file>] [--anchor X,Y,W,H | --code <file>[:<from>[-<to>]] --in <w-ID> [--match <text file>] | --no-anchor] [--width N] [--keep | --step \"<name>\" [--place \"<File:line>\"] [--planned <file>] [--first] [--replace <n>]] | dw note --clear [<id>]";
/**
* `dw note "<markdown>"|<file.md>|- …`: a short explanation beside the thing it explains (selected code, a
* button, a row).
*
* Why it exists: the bar holds a line, and the Explainer's page lies behind the app while the app is read. A Note puts a few
* sentences where the reader is already looking. One without --keep gives way to the next one; one with --keep (an answer to
* a question) stays until the reader closes it, five at most. With --step it is one step of the section's run, and with
* --code the lines are marked in the IDE first.
*
* It takes no keyboard and is shown also while the user types. With --code keys go to the IDE, which waits for the user as
* every action on another app does. Called by the agent, by dw debug show for a Pause, and by a Dialog's prepared step.
*/
async function note(dw, args, context = {}) {
	const ask = noteAsk(dw, args);
	if (ask.clear !== void 0) return clearNotes(dw, ask.clear);
	if (ask.source === "") die(USAGE$6);
	stopGate(dw);
	refuseWhenOff(dw, "dw note", "note");
	const wasFile = ask.source !== "-" && isFile(ask.source);
	const template = path.join(dw.paths.plugin, "explainer/note.html");
	if (!isFile(template)) die(`note template missing: ${template}`);
	const refusal = noteOptionsRefusal(ask);
	if (refusal !== void 0) die(refusal);
	const lines = await linesOf$1(dw, ask);
	if (lines) await gate(dw);
	else stopGate(dw);
	if (!await ensureHud(dw)) return 3;
	markNarration(dw);
	await ensureLibraries(dw);
	mkdirSync(dw.paths.explain, { recursive: true });
	const isPlaceless = ask.anchor === "" && !lines && !ask.noAnchor && !dialogIsForPage(dw) && !dialogShowsPage(dw);
	const lock = await holdLock(dw, noteLock(dw));
	if (!lock) return 1;
	let shown;
	try {
		shown = await showNote(dw, ask, wasFile, lines);
	} finally {
		lock.release();
	}
	if (typeof shown === "number") return shown;
	hiddenNote(dw, "the note");
	if (isPlaceless) noPlaceNote(dw, "this Note", "--anchor X,Y,W,H or --code");
	timingMark(dw, "dw.note", ask.keep ? "keep" : ask.step === "" ? "plain" : "step");
	dw.out(`note: shown (${titleOf(ask) || "untitled"}) at ${shown.frame} (bottom-left origin) id=${shown.id}\n`);
	await reportLinks(dw, ask, shown, context);
	return 0;
}
var noteLock = (dw) => path.join(dw.paths.explain, ".note-lock");
/** Whether the Dialog that is open is one for the Explainer's page. */
var dialogShowsPage = (dw) => readObject(path.join(dw.paths.home, "ask.json"))?.["page"] === true;
/** The lines that --code names, looked at before anything is done; undefined without --code. */
async function linesOf$1(dw, ask) {
	if (ask.code === "") {
		if (ask.in !== "" || ask.match !== "") die("--in and --match go with --code <file>[:<from>[-<to>]]");
		return;
	}
	if (ask.anchor !== "") die("--code gives the Note its anchor (the marked lines' rectangle): leave out --anchor");
	return linesToMark(dw, {
		target: ask.code,
		window: ask.in,
		match: ask.match
	});
}
/**
* `dw note --clear [<id>]`: removes every Note, or the one with that id, kept or not.
*
* An id that is no Note fails and removes nothing: the agent named another Note than the one it meant. Under the Notes'
* lock, so that a dw note which waits for its frame is not left waiting for a Note that was removed meanwhile.
*/
async function clearNotes(dw, id) {
	mkdirSync(dw.paths.explain, { recursive: true });
	const lock = await holdLock(dw, noteLock(dw));
	if (!lock) return 1;
	try {
		if (id === "") {
			clearUnkeptNote(dw);
			rmSync(path.join(dw.paths.explain, "kept"), {
				recursive: true,
				force: true,
				maxRetries: 20,
				retryDelay: 5
			});
			dw.out("note: cleared\n");
			return 0;
		}
		if (!removeKept(dw, id)) {
			if (everyNote(dw).find(({ file }) => file === plainNote(dw).json)?.id !== id) {
				dw.err(`dw: there is no Note with id ${id} (dw note prints the id of each Note it shows): nothing was removed\n`);
				return 1;
			}
			clearUnkeptNote(dw);
		}
		dw.out(`note: cleared ${id}\n`);
		return 0;
	} finally {
		lock.release();
	}
}
// src/debug/pauseNote.ts
/**
* Shows the Note of a Pause, in the strip under the browser when dw debug layout left one. Gives the status of dw note, and
* the Note when this call wrote it.
*
* Whose Pause it shows is kept for dw debug resume, which leaves the Note of another session. Only a Note of this call is
* named (a Note's id holds the process that wrote it): another dw debug show that replaced it meanwhile names its own.
*/
async function showPauseNote(dw, pause) {
	const { file, session, title, place, step } = pause;
	const strip = noteStrip(dw);
	const args = [
		file,
		"--title",
		title,
		...strip ? ["--anchor", strip.anchor] : ["--no-anchor"],
		...strip?.width ? ["--width", strip.width] : [],
		...step ? [
			"--step",
			title,
			"--step-key",
			step.key,
			"--place",
			step.place
		] : [],
		...step ? ["--step-expect", String(step.run.written)] : []
	];
	const before = idOnScreen(dw);
	const status = await contained(() => note(dw, args, { byDw: true }), dw.err);
	const id = idOnScreen(dw);
	if (id === before || !id.includes(`-${process.pid}-`)) return { status };
	const noted = debugFile(dw, "note-pause");
	const text = notedPauseText({
		session,
		note: id,
		place
	});
	writes(noted, dw.err, () => writeFileSync(noted, text, { mode: 384 }));
	return {
		status,
		note: id
	};
}
var idOnScreen = (dw) => textOf(readObject(path.join(dw.paths.explain, "note.json"))?.["id"]);
/** The place that dw debug layout left for the Note, in the words of dw note's options. */
function noteStrip(dw) {
	const { anchor, width } = objectOf(readObject(debugFile(dw, "layout.json"))?.["note"]) ?? {};
	if (!Array.isArray(anchor)) return void 0;
	return {
		anchor: anchor.map(String).join(","),
		width: typeof width === "number" ? String(width) : ""
	};
}
// src/session/panel.ts
/**
* Whose panel the Explainer is, as one word to compare.
*
* A start writes `<id> starting` into explain/.walkthrough with the panel, and the id alone once its Record is named; dw
* end takes the file away. A start from before that file wrote bridge/watch.gen alone. Called by the dispatcher before a
* command waits for anything, and by the commands that change pages, once they hold the panel's lock.
*/
function panelOf(dw) {
	return [path.join(dw.paths.explain, ".walkthrough"), path.join(dw.paths.bridge, "watch.gen")].map((file) => `${firstLine$1(file)}|`).join("");
}
/** Whose panel this command began on: what the dispatcher read before any wait, else what is there now. */
function panelAtBegin(dw) {
	return dw.call.panelAtBegin || panelOf(dw);
}
/**
* Why a command that began on the panel BEGAN must not change the panel that is there; undefined when it may.
*
* It is another walkthrough's by then, or one whose Record is not named yet: a page of it would take a number of the
* other Record, or go into none, and a name would go to the other Record (issue 172). Called by dw explain, for a page
* and for --clear, and by dw record, under the explainer's lock.
*/
function panelRefusal(dw, began) {
	const now = panelOf(dw);
	if (now !== began) return "the panel's walkthrough ended, or another one started, while this command waited";
	if (!now.includes(" starting|")) return void 0;
	return "a walkthrough is starting (or its dw go was ended on the way: then run dw go again)";
}
// src/explain/page.ts
/** The template of a page, which `dw` fills with the page's data. */
var templateFile = (dw) => path.join(dw.paths.plugin, "explainer/page.html");
/**
* Builds the HTML of a page from its Markdown for one audience and lists the page in the index.
*
* The order counts: the page is listed once its HTML is in place, each by one rename, so the panel never lists a page it
* cannot load. Called by dw explain, its --rebuild and a resume, each under the explainer's lock, and by dw handout in a
* folder of its own.
*/
function buildPage(dw, page) {
	const { number, title, section, source, current, audience = "hud", buildId = "" } = page;
	const { text, problems, failed } = filterMarkdown(readText(source) ?? "", audience);
	if (failed) return {
		kind: "markers",
		problems
	};
	const listed = listedPage(readPanel(dw), number);
	const stack = page.over ? {
		over: page.over.page,
		asked: page.over.asked || void 0,
		selection: page.over.selection || void 0
	} : {
		over: listed?.over,
		asked: listed?.asked,
		selection: listed?.selection
	};
	const data = {
		n: number,
		title,
		step: section,
		markdown: text,
		asked: stack.asked,
		mode: audience === "handout" ? "handout" : void 0,
		buildId: buildId === "" ? void 0 : buildId
	};
	if (!works(() => {
		mkdirSync(path.join(dw.paths.explain, "pages"), { recursive: true });
		replaceFile(pageHtml(dw, number), htmlOf(readFileSync(templateFile(dw), "utf8"), data, audience));
	})) return {
		kind: "htmlNotWritten",
		problems
	};
	const entry = {
		number,
		title,
		section,
		...definedOf(stack)
	};
	if (!works(() => listPage(dw, entry, current))) return {
		kind: "indexNotWritten",
		problems
	};
	return {
		kind: "built",
		problems
	};
}
/**
* The template with the page's data as JSON in its script element: `<` is escaped, so no text can end that element.
*
* A page of the HUD without a diagram leaves Mermaid out, which takes the longest to load (issue 80): kept for the word
* itself, and for `<` and `&`, as raw HTML can name a language class too. A Handout checks every library.
*/
function htmlOf(template, data, audience) {
	const json = JSON.stringify(data).replaceAll("<", String.raw`\u003c`);
	const diagram = /mermaid|\\u003c|&/.test(json);
	const lines = [];
	for (const line of template.replace(/\n$/, "").split("\n")) if (line.includes("<!--DW_DATA-->")) lines.push(json);
	else if (audience === "hud" && !diagram && line.includes("<script src=\"../vendor/mermaid.js\">")) continue;
	else lines.push(line);
	return `${lines.join("\n")}\n`;
}
/** The fields that have a value: an index entry of a page of its own names no page under it. */
function definedOf(stack) {
	const { over, asked, selection } = stack;
	return {
		...over !== void 0 && { over },
		...asked !== void 0 && { asked },
		...selection !== void 0 && { selection }
	};
}
// src/explain/show.ts
/**
* Shows a long explanation as a page in the HUD's Explainer, keeps it in the Record, and waits until the panel says that
* it rendered: a broken diagram is caught here, not by the reader.
*
* Pages are numbered and kept, so the reader can go back. Dies, with nothing changed, for a source that cannot be read,
* audience markers that do not pair, a Record that is not the one being recorded, and a panel that another walkthrough
* has taken. Called by dw explain, and by the commands whose result is a page: a Pause and dw diff show.
*/
async function showPage(dw, request) {
	const began = panelAtBegin(dw);
	const source = await readSource(dw, request.source);
	stopGate(dw);
	if (!await ensureHud(dw)) throw new Exit(3);
	await ensureLibraries(dw);
	mkdirSync(path.join(dw.paths.explain, "pages"), { recursive: true });
	const build = randomUUID().toUpperCase();
	const dropReport = () => void works(() => remove(reportFile(dw, build)));
	const forget = dw.onExit(dropReport);
	try {
		const lock = await holdLock(dw, path.join(dw.paths.explain, ".dw-lock"));
		if (!lock) throw new Exit(1);
		let page;
		try {
			page = await publishPage(dw, request, {
				text: source,
				build,
				began
			});
		} finally {
			lock.release();
		}
		const { number } = page;
		const report = await readCode(dw, {
			text: number,
			file: pageSource(dw, number),
			mode: "names",
			again: `page again (--page ${number})`,
			...request.byDw && { byDw: true }
		});
		const status = page.recorded ? await confirmPage(dw, page) : sayNotRecorded(dw, page, request);
		dw.out(report);
		return {
			status,
			number,
			build
		};
	} finally {
		dropReport();
		forget();
	}
}
/**
* The bytes of the page's source, read once, its audience markers checked: a marker without its partner, or written
* another way, leaves the page, its build and the Record as they were.
*/
async function readSource(dw, source) {
	const standardInput = source === "-" || source === "/dev/stdin";
	if (!standardInput && !isFile(source)) die(`no such file: ${source}`);
	if (!isFile(templateFile(dw))) die(`page template missing: ${templateFile(dw)}`);
	const label = standardInput ? "(standard input)" : source;
	let bytes;
	if (standardInput) bytes = await readStandardInput();
	else works(() => bytes = readFileSync(source));
	if (bytes === void 0) return die(`${label} could not be read: nothing changed`);
	if (!isUtf8(bytes)) die(`${label} is not UTF-8: nothing changed`);
	const { problems, failed } = filterMarkdown(bytes.toString("utf8"), "hud");
	if (failed) {
		dw.err(problemLines(label, problems));
		die("an audience marker without its partner or written another way (HANDOUT_MARKER): nothing changed; fix the markers and run the command again");
	}
	return bytes;
}
/** Dies when the page belongs to a Record that is not the one being recorded (--record). */
function checkBoundRecord(record, running) {
	if (record === void 0 || running !== void 0 && path.basename(running) === record) return;
	die(`--record: this page belongs to the record ${shellWord(record)}, which is not the one being recorded now: nothing changed`);
}
/**
* Gives the page its number and puts it into the panel and then into the Record, all under the explainer's lock.
*
* The steps, in this order (the model of the explain protocol describes them): whose panel it is; the page an ended dw
* explain left; the number; the Markdown; the mark; the build, which lists the page; the save in the Record; the mark goes.
* Dies with nothing changed until the Markdown is written. Called by `showPage`, which holds the lock.
*/
async function publishPage(dw, request, { text, build, began }) {
	const { explain, home } = dw.paths;
	const record = recordDir(dw);
	const refusal = panelRefusal(dw, began);
	if (refusal !== void 0) die(`${refusal}: nothing changed`);
	if (await savePending(dw) === "unsaved" && isPending(dw)) die("nothing changed: record the page above with dw record first, then run this command again");
	checkBoundRecord(request.record, record);
	const pointer = path.join(home, "record_dir");
	if (record === void 0 && fileSize(pointer) > 0) die(`the Record being recorded, ${readBody(pointer)}, is gone: nothing changed. Put its folder back, or run dw record <new name> (it saves every page of the panel), then run this command again`);
	if (!isFile(indexFile(dw))) replaceFile(indexFile(dw), EMPTY_INDEX);
	const place = placePage(dw, request);
	const { number, shown, under } = place;
	if (request.expectedBuild !== void 0 && request.page !== void 0) {
		if (!pageHoldsBuild(dw, number, request.expectedBuild)) die(`page ${number} no longer holds this Pause: leaving the page as it is`);
	}
	preparedStepGate(dw);
	const markdown = pageSource(dw, number);
	if (!works(() => {
		mkdirSync(path.dirname(markdown), { recursive: true });
		replaceFile(markdown, text, 384);
	})) die(`the page could not be written to ${markdown}: page ${number} stays as it was`);
	const title = request.title ?? (firstHeading(text.toString("utf8"), "hud") || numberedTitle(number));
	markNarration(dw);
	if (request.page === void 0 && under === void 0) works(() => clearUnkeptNote(dw));
	if (request.back) works(() => writeFileSync(path.join(explain, "visibility-request"), "back"));
	await readCode(dw, {
		text: number,
		file: markdown,
		origin: `page-${number}`,
		mode: "pairs",
		locals: request.locals ?? []
	});
	if (record !== void 0) markPending(dw, {
		number,
		build,
		record
	});
	M(buildPage(dw, {
		number,
		title,
		section: place.section,
		source: markdown,
		current: request.page !== void 0 && shown !== 0 ? shown : number,
		buildId: build,
		...place.over && { over: place.over }
	})).with({ kind: "built" }, () => {}).with({ kind: "indexNotWritten" }, () => {
		unmarkPending(dw);
		die(`page ${number} was built, but the explainer's index (${indexFile(dw)}) could not be updated: run the command again`);
	}).with({ kind: "htmlNotWritten" }, { kind: "markers" }, () => {
		unmarkPending(dw);
		die(`page ${number} could not be built (its HTML could not be written in ${explain}/pages): the panel does not list it; run the command again`);
	}).exhaustive();
	const line = `${clockTime(dw.now())} explain: page ${number} ${title}\n`;
	works(() => appendFileSync(path.join(home, "narration.log"), line));
	const given = request.title ?? "";
	const recorded = record === void 0 || await savePage(dw, {
		number,
		title,
		source: markdown,
		given,
		record
	});
	unmarkPending(dw);
	return {
		...place,
		title,
		build,
		record,
		recorded
	};
}
/**
* The number that the page takes, and what the index says about it. Dies, with nothing changed, when it is to stand in
* the place of a page that is not there, or over one.
*
* Under the explainer's lock: the pages, and what was selected on them, could be cleared until then.
*/
function placePage(dw, request) {
	const panel = readPanel(dw);
	if (!panel) return die(`nothing changed: the explainer's index (${indexFile(dw)}) cannot be read. Fix: check its permissions, or run dw explain --clear (the pages' sources stay in ${dw.paths.explain}/cleared), then run this command again`);
	const { current: shown } = panel;
	const replacesNewest = Boolean(request.replace) && shown !== 0;
	const newest = Math.max(0, ...panel.entries.map((entry) => panelPage(entry)?.number ?? 0));
	const number = request.page ?? (replacesNewest ? shown : newest + 1);
	if (request.page !== void 0 && !listedPage(panel, number)) die(`there is no page ${number}`);
	const over = request.over && stackPlace(dw, panel, request.over);
	const listed = listedPage(panel, number);
	const under = over?.page ?? listed?.over;
	return {
		number,
		shown,
		rewrites: request.page !== void 0 || replacesNewest,
		...under !== void 0 && { under },
		...over && { over },
		section: sectionOf$1(dw, panel, request, number, under)
	};
}
/**
* The section a page belongs to: a corrected page stays in its own, a Stacked page belongs to that of the page it
* explains, any other to the one that is on (dw step).
*/
function sectionOf$1(dw, panel, request, number, under) {
	if (request.page !== void 0) return listedPage(panel, number)?.section ?? "";
	if (under !== void 0) return listedPage(panel, under)?.section ?? "";
	return readBody(path.join(dw.paths.home, "step"));
}
/** The page to stack over, and the words of the selection as the HUD wrote them at the press of Explain. */
function stackPlace(dw, panel, over) {
	if (!listedPage(panel, over.page)) die(`nothing changed: there is no page ${over.page} to stack a page over`);
	if (over.selection === void 0) return over;
	const { page, asked } = fieldsOf(readJson(path.join(dw.paths.explain, "selections", `${over.selection}.json`)));
	const words = page === over.page ? textOf(asked).replace(/\p{Cc}+/gu, " ") : "";
	if (words === "") die(`nothing changed: there is no selection ${over.selection} (its pages were cleared, or the number is another one). Use --over ${over.page} for the page alone`);
	return {
		...over,
		asked: [...words].slice(0, 200).join("")
	};
}
/**
* The page is in the panel, and its Record could not keep it: names the command that records it. Running the same command
* again would add another page.
*/
function sayNotRecorded(dw, { number, record }, request) {
	const retry = recordAgain(pageSource(dw, number), number, record ?? "", request.title ?? "");
	dw.out(`explainer: page ${number} is shown, but the record could not keep it (see above): record it with: ${retry}\n`);
	return 1;
}
var reportFile = (dw, build) => path.join(dw.paths.explain, "rendered", `${build}.json`);
/**
* Waits until the panel reports the page's own build, 10 s at most, and says what came of it.
*
* A page rewritten where the reader does not have it before them, as the HUD says, is not waited for: nobody draws it.
*/
async function confirmPage(dw, page) {
	const { number, title, build, under, shown, rewrites, record } = page;
	if (rewrites && number !== (pageOnScreen(dw, "top") ?? shown)) {
		dw.out(`explainer: page ${number} rewritten (${title}); the reader sees it when they open it again\n`);
		return 0;
	}
	const report = await waitForReport(dw, number, build);
	if (!report && !surfaceOn(dw, "explainer")) {
		const where = record === void 0 ? "kept in the panel" : "saved in the Record";
		dw.err(`${offLine(dw, "dw explain", ["explainer"], `page ${number} is ${where} and is not on the screen`)}\n`);
		return 78;
	}
	if (!report) {
		dw.out(`explainer: page ${number} written, but the panel did not confirm it rendered (HUD closed?): ${pageHtml(dw, number)}\n`);
		return 3;
	}
	const { diagrams, errors } = report;
	const problems = Array.isArray(errors) ? errors : [];
	hiddenNote(dw, "the page");
	if (problems.length > 0) {
		dw.out(`explainer: page ${number} shown with ${problems.length} problem(s): fix the source, then dw explain <file> --page ${number}\n`);
		for (const problem of problems) dw.out(`  - ${String(problem).replace(/\p{Cc}/gu, "")}\n`);
		return 1;
	}
	const over = under === void 0 ? "" : ` over page ${under}`;
	dw.out(`explainer: page ${number} shown${over} (${title}; diagrams: ${Number(diagrams ?? 0)})\n`);
	return 0;
}
/**
* The panel's report of one build of a page; undefined when none came. Both the page and the build have to match, in the
* build's own file, or in rendered.json, which is all that an older HUD writes.
*/
async function waitForReport(dw, number, build) {
	const files = [reportFile(dw, build), path.join(dw.paths.explain, "rendered.json")];
	for (let look = 0; look <= 200; look++) {
		if (look > 0) await dw.sleep(50);
		const report = files.map((file) => fieldsOf(readJson(file))).find((one) => one["page"] === number && one["buildId"] === build);
		if (!surfaceOn(dw, "explainer")) return void 0;
		if (report) return report;
	}
}
// src/debug/pausePage.ts
/**
* Shows page.md of FOLDER as a page.
*
* @param place - `behind` the app's window, in `front` of it, or the page to put it in the place of while that still holds
*   its build.
*/
function explainPause(dw, folder, title, place) {
	const where = typeof place === "string" ? { back: place === "behind" } : {
		page: place.number,
		expectedBuild: place.build
	};
	return showPage(dw, {
		source: path.join(folder, "page.md"),
		title,
		byDw: true,
		...where
	});
}
/**
* Makes page.md of FOLDER one that both readers may see. False when it cannot be shown.
*
* The page of a Pause holds a form for each reader when a mask changes it: as it is for the user at the HUD, masked for a
* Handout (packages/debug, forTwoReaders; issue 113). It is shown only when dw's own filter gives each reader exactly their
* form back. A code fence or a marker line in the meaning or in the paused file can change what the markers mean, and then
* the page is the Handout's form alone. FOLDER holds page.md and, when the forms differ, page.hud.md and page.handout.md.
*/
function dividePage(dw, folder) {
	const at = (name) => path.join(folder, name);
	if (!isFile(at("page.handout.md")) && !isFile(at("page.hud.md"))) return true;
	const readers = ["hud", "handout"];
	const forms = readers.map((reader) => [reader, readText(at(`page.${reader}.md`))]);
	const page = readText(at("page.md")) ?? "";
	if (forms.every(([reader, form]) => formOf(page, reader) === form)) return true;
	if (!works(() => copyFileSync(at("page.handout.md"), at("page.md")))) return false;
	const shown = readText(at("page.md")) ?? "";
	if (readers.every((reader) => !filterMarkdown(shown, reader).failed)) dw.err("debug show: the page shows the values masked, as a Handout reads them: its text does not divide for the two readers (a code fence or an audience marker in the meaning or in the paused file)\n");
	return true;
}
/** What one reader gets of the page, without the empty lines that the other's block and the markers leave around it. */
function formOf(page, reader) {
	const { text, failed } = filterMarkdown(page, reader);
	if (failed) return void 0;
	const body = text.replace(/^\n+/, "").replace(/\n+$/, "");
	return body === "" ? "" : `${body}\n`;
}
/**
* Asks the HUD to close the Explainer, but only while it shows this build of this Pause. False, with the reason said, when
* it could not be asked.
*
* Why: the IDE and the browser are what the user looks at, and the page is one press away. The lock keeps the index as it
* is meanwhile, and the HUD also looks at what the reader has chosen since (issues 116, 159). Called once the HUD has
* acknowledged the page.
*/
async function hidePause(dw, { number, build }) {
	const { explain } = dw.paths;
	const asked = await underLock(dw, path.join(explain, ".dw-lock"), {}, () => {
		if (readPanel(dw)?.current !== number || !pageHoldsBuild(dw, number, build)) return true;
		const request = `hide-pause ${number} ${build}\n`;
		if (works(() => replaceFile(path.join(explain, "visibility-request"), request))) return true;
		dw.err("debug show: skipped hiding the Explainer because the request could not be written\n");
		return false;
	});
	if (asked !== void 0) return asked;
	dw.err("debug show: skipped hiding the Explainer because the page lock was unavailable\n");
	return false;
}
/**
* Asks the HUD to put the page of this Pause in front again. False while another page is the panel's, or when it could not
* be asked: the Pause is not what the user would see.
*
* Called when the user switched the Note off after the page went behind the Explainer button (issue 354).
*/
async function raisePause(dw, number) {
	const { explain } = dw.paths;
	return await underLock(dw, path.join(explain, ".dw-lock"), {}, () => surfaceOn(dw, "explainer") && readPanel(dw)?.current === number && works(() => replaceFile(path.join(explain, "visibility-request"), "show"))) ?? false;
}
/** Whether a page of the Explainer holds the picture. */
function pagesHold(dw, picture) {
	const folder = path.join(dw.paths.explain, "pages");
	let names = [];
	works(() => names = readdirSync(folder));
	return names.some((name) => readText(path.join(folder, name))?.includes(picture) ?? false);
}
// src/debug/picture.ts
/**
* Takes the picture of the browser as it looks at a Pause, for the page. Gives its file name; undefined, with the reason
* said, when there is no picture.
*
* It is kept in the Record's images/, and copied to where the HUD reads pictures. The window itself is pictured, by its id:
* a rectangle of the screen would hold whatever lies over the browser just then, such as a password manager, and that
* would go into the Record.
*
* @param asked - The window that --shot names, '' for the Debug browser's.
*/
async function takePicture(dw, pause, session, asked) {
	const none = (why) => dw.err(`debug show: no picture (${why})\n`);
	const window = asked || await browserWindow(dw, session);
	if (window === void 0) return none("no Debug browser window: name a window with --shot <w-ID>");
	if (!isWindowId(window)) return none(`${window} is no window id`);
	const listed = await windowNow(dw, window);
	if (!listed) return none(`there is no window ${window}`);
	if (listed.visible === false) return none(`window ${window} is not on screen`);
	const name = `pause-${folderTime(dw.now())}-${pause}.png`;
	const [shown, kept] = imageFiles(dw, name);
	works(() => mkdirSync(path.dirname(shown), { recursive: true }));
	const file = kept !== void 0 && works(() => mkdirSync(path.dirname(kept), { recursive: true })) ? kept : shown;
	const { status } = await dw.run("screencapture", [
		"-x",
		"-o",
		"-l",
		window.slice(2),
		file
	], {
		stdout: "ignore",
		stderr: "ignore"
	});
	const isTaken = status === 0 && fileSize(file) > 0;
	if (isTaken && (file === shown || works(() => copyFileSync(file, shown)))) return name;
	dropPicture(dw, name);
	return isTaken ? void 0 : none("screencapture failed: allow Screen Recording for the terminal");
}
/** Where a picture lies for the HUD, and in the Record of the walkthrough when it is kept in one. */
function imageFiles(dw, name) {
	const record = recordDir(dw);
	const kept = record === void 0 ? void 0 : path.join(record, "images", name);
	return [path.join(dw.paths.explain, "images", name), kept];
}
/** Removes a picture whose page was never made: it would stay in the Record unseen. */
function dropPicture(dw, name) {
	if (name === void 0) return;
	for (const file of imageFiles(dw, name)) if (file !== void 0) works(() => remove(file));
}
var windowNow = async (dw, id) => (await listWindows(dw, { short: true }))?.find((one) => one.id === id);
/**
* The window of the session's own browser: the Chrome that its IDE opened for it, as another session's may be the one on
* record by now, else the Debug browser on record while it runs.
*
* The window that dw debug layout was given is the debugged one while it is still that browser's: the browser may have a
* larger one by now (DevTools on its own, a popup).
*/
async function browserWindow(dw, session) {
	const record = sessionRecords(dw).get(session);
	const recorded = recordedBrowser(dw);
	let pid;
	if (record?.browserProfile) pid = (await chromeOfIde(dw, record))?.pid;
	else if (recorded && await browserRuns(dw, recorded)) pid = recorded.pid;
	if (pid === void 0) return void 0;
	const laid = readBody(debugFile(dw, "browser-window"));
	const window = laid === "" ? void 0 : await windowNow(dw, laid);
	return window && String(window.pid) === pid ? laid : windowOfProcess(dw, pid);
}
// src/debug/show.ts
var USAGE$5 = "usage: dw debug show <name> --title \"<title>\" --meaning <file.md> [--values a,b.c,expr] [--shot <w-ID>|--no-shot] [--no-page] [--no-note] [--no-step]";
/** The statuses of a command that gave way: to a message or typing, to a Dialog that is over, to Stop. */
var GAVE_WAY = [
	75,
	76,
	77,
	130
];
/** `dw debug show <name> --title "<title>" --meaning <file.md> …`. */
async function show(dw, args) {
	return (await showPause(dw, showDialog$1(args))).status;
}
function showDialog$1(args) {
	const values = {
		"--title": "",
		"--meaning": "",
		"--values": "",
		"--shot": ""
	};
	const missing = {
		"--title": "a value",
		"--meaning": "a file",
		"--values": "a list",
		"--shot": "a w-ID"
	};
	const leftOut = /* @__PURE__ */ new Set();
	let session = "";
	for (let at = 0; at < args.length; at++) {
		const word = args[at];
		if (word === "--title" || word === "--meaning" || word === "--values" || word === "--shot") values[word] = args[++at] || die(`${word} needs ${missing[word]}`);
		else if ([
			"--no-shot",
			"--no-page",
			"--no-note",
			"--no-step"
		].includes(word)) leftOut.add(word);
		else session = word;
	}
	const { "--title": title, "--meaning": meaning, "--values": listed, "--shot": window } = values;
	if (session === "" || title === "" || meaning === "") die(USAGE$5);
	return {
		session,
		title,
		meaning,
		values: listed,
		window,
		picture: !leftOut.has("--no-shot"),
		page: !leftOut.has("--no-page"),
		note: !leftOut.has("--no-note"),
		step: !leftOut.has("--no-step")
	};
}
/**
* Shows the Pause that a session is at: a page of the Explainer (the meaning, the code around the line with its run-time
* values, a picture of the browser) with the panel closed, then a Note with the meaning and the values.
*
* The page comes first, because a new page removes a Note. A session that is not paused is refused, and nothing is written.
* Called by dw debug show and by dw pause.
*
* @param expected - The place that the explanation was written for: at another one nothing is shown, with status 4.
*/
async function showPause(dw, asked, expected) {
	if (!isFile(asked.meaning)) die(`no such file: ${asked.meaning}`);
	await gate(dw);
	if (!await ensureHud(dw)) throw new Exit(3);
	let folder = "";
	if (!works(() => folder = mkdtempSync(path.join(tmpdir(), "dw-debug.")))) die("no scratch folder could be made (mktemp failed: is the disk full?): nothing changed");
	const drop = () => rmSync(folder, {
		recursive: true,
		force: true
	});
	const forget = dw.onExit(drop);
	try {
		const whole = await withMeaningOnFile(asked, folder);
		const values = whole.values === "" ? [] : [`--values=${whole.values}`];
		const read = await runDebug(dw, [
			"show",
			whole.session,
			"--scratch",
			folder,
			...values
		]);
		if (read.status !== 0) return { status: 1 };
		const pause = pauseIn(read.stdout);
		const place = `${pause.shownFile}:${pause.line}`;
		const full = `${pause.file}:${pause.line}`;
		if (expected && !isAtPlace(dw, whole.session, {
			place,
			full
		}, expected)) return { status: 4 };
		yieldToUser(dw);
		const page = asked.page && surfaceOn(dw, "explainer");
		const note = asked.note && surfaceOn(dw, "note");
		if (!page && !note && (asked.page || asked.note)) return await tellPause(dw, whole, place, folder);
		const ask = {
			...whole,
			page,
			note,
			pageInFront: page && whole.note && !note
		};
		const shown = await surfaces(dw, ask, pause, folder);
		if (shown.status === 78) return await tellPause(dw, whole, place, folder);
		journal(dw, `⏸ Pause ${pause.n}「${ask.title}」 ${place}（${ask.session}）`);
		dw.out(`debug show: pause ${pause.n} ${place}\n${holdLine(dw, ask.session, pause)}`);
		return shown;
	} finally {
		drop();
		forget();
	}
}
/**
* Gives the agent the Pause to write on the screen itself, when the user has switched off every surface it would go to: the
* place, the meaning and the values on standard output, and status 78.
*/
async function tellPause(dw, asked, place, folder) {
	if (!await writeMarkdown(dw, asked, folder)) return { status: 1 };
	dw.out(`paused: ${place}\n${readText(path.join(folder, "note.md")) ?? ""}\n`);
	const off = [...asked.page ? ["explainer"] : [], ...asked.note ? ["note"] : []].filter((surface) => !surfaceOn(dw, surface));
	dw.err(`${offLine(dw, "dw debug show", off, "the Pause is printed above and is not on the screen")}\n`);
	return { status: 78 };
}
/** The same with a meaning that comes on standard input kept in FOLDER: the page and the Note each read it, once or twice. */
async function withMeaningOnFile(ask, folder) {
	if (ask.meaning !== "/dev/stdin" && ask.meaning !== "/dev/fd/0") return ask;
	const text = await readStandardInput();
	if (text === void 0) return die(`${ask.meaning} could not be read: nothing changed`);
	const meaning = path.join(folder, "meaning.md");
	writeFileSync(meaning, text);
	return {
		...ask,
		meaning
	};
}
function pauseIn(json) {
	const { n, file, shownFile, line, since, holdUntil } = objectOf(JSON.parse(json)) ?? {};
	if (typeof n !== "number" || typeof line !== "number") return die("dw debug show: packages/debug gave no Pause");
	return {
		n,
		line,
		file: textOf(file),
		shownFile: textOf(shownFile),
		since: typeof since === "number" ? since : 0,
		holdUntil: typeof holdUntil === "number" ? holdUntil : void 0
	};
}
/** What is left of the Hold limit now, after the picture and the page took their time; '' without a limit. */
function holdLine(dw, session, { holdUntil }) {
	if (holdUntil === void 0) return "";
	const left = holdUntil - Math.floor(dw.now() / 1e3);
	return left > 0 ? `hold: resume ${session} within ${left} s\n` : `hold: the Hold limit of ${session} is over: resume it now (what it held may have timed out)\n`;
}
/** The step that the Pause becomes; undefined, with the reason said, when the run cannot take another one. */
function stepOf(dw, { session, title }, pause) {
	const key = `pause:${session}:${pause.n}:${pause.since}`;
	const place = `${path.basename(pause.shownFile)}:${pause.line}`;
	const run = runWith(dw, {
		name: title,
		place,
		key,
		first: false,
		replace: "",
		planned: "",
		marked: void 0
	});
	if ("value" in run) return {
		key,
		place,
		run: run.value
	};
	dw.err(`${run.refused}\n`);
}
/**
* Puts the Pause on its surfaces: the page, then the Note.
*
* Ends the command, with the reason said, when it gave way to the user or the texts could not be made: nothing more is shown,
* and no Pause comes into the journal.
*/
async function surfaces(dw, ask, pause, folder) {
	const { status, text, step, page, picture } = await pageOfPause(dw, ask, pause, folder);
	const hidden = page === void 0 || ask.pageInFront || await hidePause(dw, page);
	const ofPage = status === 78 && ask.note ? 0 : status;
	const sofar = hidden ? ofPage : 1;
	if (!ask.note) return {
		status: sofar,
		...ask.pageInFront && { isPageAlone: true }
	};
	if (text.isLong) dw.err(`debug show: the Note is long (${text.bytes} bytes): a Note is a few sentences\n`);
	yieldToUser(dw);
	const shown = await showPauseNote(dw, {
		file: path.join(folder, "note.md"),
		session: ask.session,
		title: ask.title,
		place: `${pause.shownFile}:${pause.line}`,
		step
	});
	if (GAVE_WAY.includes(shown.status)) throw new Exit(shown.status);
	if (shown.status !== 0 && step && page && !holdsStep(dw, step)) {
		if (await writeMarkdown(dw, ask, folder, { picture })) await correctPage(dw, ask.title, folder, page);
	}
	if (shown.status === 78 && page && await raisePause(dw, page.number)) return {
		status: sofar,
		isPageAlone: true
	};
	return {
		...shown,
		status: sofar || shown.status
	};
}
/** Writes the page's and the Note's Markdown, with a picture of the browser, and shows the page. */
async function pageOfPause(dw, ask, pause, folder) {
	const picture = ask.picture && ask.page ? await takePicture(dw, pause.n, ask.session, ask.window) : void 0;
	let isShown = false;
	const dropUnheld = () => {
		if (picture !== void 0 && !isShown && !pagesHold(dw, picture)) dropPicture(dw, picture);
	};
	const forget = dw.onExit(dropUnheld);
	try {
		const markdown = (of) => writeMarkdown(dw, ask, folder, {
			picture,
			step: of
		});
		let step = ask.step && ask.note ? stepOf(dw, ask, pause) : void 0;
		let text = await markdown(step);
		if (text && step && !canTake(dw, step.run, path.join(folder, "note.md"))) {
			dw.err("debug show: this Pause is shown without a step (see the line above)\n");
			step = void 0;
			text = await markdown();
		}
		if (!text) throw new Exit(1);
		const made = {
			text,
			...step && { step }
		};
		if (!ask.page) return {
			status: 0,
			...made
		};
		yieldToUser(dw);
		if (!dividePage(dw, folder)) throw new Exit(1);
		let page;
		const status = await contained(async () => {
			page = await explainPause(dw, folder, ask.title, ask.pageInFront ? "front" : "behind");
			return page.status;
		}, dw.err);
		isShown = status === 0;
		if (GAVE_WAY.includes(status)) throw new Exit(status);
		return {
			status,
			...made,
			...picture !== void 0 && { picture },
			...status === 0 && page && { page }
		};
	} finally {
		forget();
		dropUnheld();
	}
}
/** Has packages/debug write page.md and note.md into FOLDER. Undefined when it could not. */
async function writeMarkdown(dw, { title, meaning }, folder, { picture, step } = {}) {
	const steps = path.join(folder, "steps.json");
	if (step) writeFileSync(steps, `${JSON.stringify(step.run)}\n`);
	const made = await runDebug(dw, [
		"show-markdown",
		"--scratch",
		folder,
		`--title=${title}`,
		`--meaning=${meaning}`,
		...picture === void 0 ? [] : [`--picture=${picture}`],
		...step ? [`--steps=${steps}`] : []
	]);
	if (made.status !== 0) return void 0;
	const { noteIsLong, meaningBytes } = objectOf(JSON.parse(made.stdout)) ?? {};
	return {
		isLong: noteIsLong === true,
		bytes: Number(meaningBytes ?? 0)
	};
}
/** Whether the run can hold the text of the step, and the Note's page can be made with it. Says why not. */
function canTake(dw, run, text) {
	let refusal = tooMuchText(dw, run, text);
	if (refusal === void 0) {
		const stepper = stepperData(dw, run, text);
		if ("refused" in stepper) refusal = stepper.refused;
	}
	if (refusal !== void 0) dw.err(`${refusal}\n`);
	return refusal === void 0;
}
function holdsStep(dw, { key }) {
	const found = runOnFile(dw);
	return found.kind === "run" && found.run.steps.some((one) => one.key === key);
}
/**
* Shows the page of the Pause again as FOLDER has it now, without its list of steps.
*
* Only while the page still holds this Pause (issue 116). The correction leaves the panel as it is: another page may be in
* front by now.
*/
async function correctPage(dw, title, folder, page) {
	if (!dividePage(dw, folder)) return;
	const quiet = {
		...dw,
		out: () => {}
	};
	const correct = async () => (await explainPause(quiet, folder, title, page)).status;
	if (await contained(correct, dw.err) !== 0) return;
	dw.err("debug show: the Pause's step could not be added (see above): its page is shown again without the step list\n");
}
// src/debug/command.ts
/** The subcommands of dw debug, by the word the agent types. */
var SUBCOMMANDS = {
	attach,
	break: setBreakpoints,
	cookie,
	end: end$1,
	layout: layout$1,
	resume: resume$1,
	show,
	status,
	wait: async (dw, args) => {
		await gate(dw);
		return wait(dw, args);
	}
};
/**
* `dw debug <subcommand> …`: a program under the debugger of the user's IDE, explained at each of its Pauses.
*
* packages/debug talks to the IDE and keeps the sessions; dw has the gate, the windows, the Explainer and the Notes.
*/
async function debug(dw, [name = "", ...args]) {
	const subcommand = Object.hasOwn(SUBCOMMANDS, name) ? SUBCOMMANDS[name] : void 0;
	if (subcommand) return subcommand(dw, args);
	const lines = USAGE$10.split("\n").filter((line) => line.startsWith("  debug "));
	dw.out(lines.map((line) => `dw ${line.trimStart()}\n`).join(""));
	return 2;
}
/** `dw debug break <name> <file>:<line>… | --clear`: the IDE's side does all of it. */
async function setBreakpoints(dw, args) {
	await gate(dw);
	return (await runDebug(dw, ["break", ...args], { stdout: "inherit" })).status;
}
var notRunning = (port) => `debug browser: not running (the IDE opened it on port ${port}; dw debug attach opens one again)\n`;
/** `dw debug status`: a line about the Debug browser, then one for each session. */
async function status(dw) {
	const browser = recordedBrowser(dw);
	const file = debugFile(dw, "browser.json");
	if (!browser && isFile(file)) {
		const { port } = readObject(file) ?? {};
		dw.out(notRunning(typeof port === "number" ? String(port) : "?"));
	} else if (browser) {
		const { pid, port } = browser;
		dw.out(await browserRuns(dw, browser) ? `debug browser: ${await windowOfProcess(dw, pid) ?? "w-?"} pid ${pid} port ${port}\n` : notRunning(port));
	}
	return (await runDebug(dw, ["status"], { stdout: "inherit" })).status;
}
/** Any session may look at the status, and one that ends sessions is taken once the owner has let the walkthrough go. */
function debugAccess(args) {
	if (args.length === 1 && args[0] === "status") return "reads";
	return args[0] === "end" ? "ends" : "changes";
}
/**
* What dw debug does with the demonstration: attach and layout move windows, a wait hands the Mac back, and an end closes
* the Debug browser when there is one.
*/
function debugDemonstration(dw, [name = "", ...args]) {
	if (name === "attach" || name === "layout") return "acts";
	if (name === "wait") return "ends";
	if (name !== "end") return "none";
	return debugBrowserRuns(dw, args.filter((word) => word !== "--forget").at(-1)) ? "closesBrowser" : "none";
}
// src/debug/pause.ts
/**
* `dw pause <session> --at <file>:<line> --title "<name>" --meaning <file> [--first] [--no-page]`: lets the session run on,
* waits for the next Pause, and shows it with the explanation that was prepared for that line. With --first nothing is
* resumed.
*
* Why: the agent prepares it while the user reads, and 次へ starts it without a new turn (dw wait-user --then pause …). A
* step of a frontend may stop in another watched session, so the session that has paused is shown, whichever it is. 2:
* arguments. 3: no Pause came. 4: another place, or a Note that the HUD did not show whole; the horizontal scroll of the
* code and folded rows do not count.
*/
async function pause(dw, args, times = WAIT_TIMES) {
	const { session, title, meaning, first, noPage, at, atFull } = pauseArguments(dw, args);
	await gate(dw);
	if (!first) {
		const resumed = await resumeSession(dw, session);
		if (resumed !== 0) return resumed;
	}
	const { status, lines } = await waitForPause(dw, ["--json"], times);
	if (status === 75 && lines.startsWith("running ")) {
		dw.err(`dw pause ${session}: no Pause of ${session} within ${WAIT_TIMES.usual} s (the IDE reports it running).\nFix: check the request was sent, then dw pause ${session} --first.\n`);
		return 3;
	}
	if (status !== 0) {
		if (lines !== "") dw.err(`${lines}\n`);
		return status;
	}
	const { name, place, project } = objectOf(JSON.parse(lines)) ?? {};
	const paused = textOf(name);
	const reported = textOf(place);
	const full = reported.startsWith("/") ? reported : `${textOf(project)}/${reported}`;
	const expected = {
		at,
		atFull
	};
	if (!isAtPlace(dw, paused, {
		place: reported,
		full
	}, expected)) return 4;
	yieldToUser(dw);
	const shown = await showPause(dw, {
		session: paused,
		title,
		meaning,
		values: "",
		window: "",
		picture: true,
		note: true,
		step: true,
		page: !noPage
	}, expected);
	if (shown.status !== 0 || shown.isPageAlone) return shown.status;
	return isShownWhole(dw, paused, shown.note) ? 0 : 4;
}
/** Whether the HUD shows this very Note, and all of it. Says it when not. */
function isShownWhole(dw, session, note) {
	const { id, whole } = readObject(path.join(dw.paths.explain, "note-shown.json")) ?? {};
	if (note === void 0 || id !== note || typeof whole !== "boolean") {
		dw.err(`dw pause ${session}: no matching Note receipt. Fix: check the HUD and run dw debug show ${session}.\n`);
		return false;
	}
	if (!whole) dw.err(`dw pause ${session}: the Note is cut ("whole": false in note-shown.json).\nFix: shorten the meaning file, then dw debug show ${session} --title … --meaning ….\n`);
	return whole;
}
// src/diff/store.ts
/** The path of the running walkthrough's diff.json. Ends the command when none is being recorded. */
function diffFile(dw) {
	const record = recordDir(dw);
	if (record === void 0) throw new Exit(1, "dw diff: no walkthrough is being recorded: start one with dw go <name>");
	return path.join(record, "diff.json");
}
/** The lock that guards the count of files shown. */
var diffLock = (dw) => path.join(dw.paths.home, ".diff-lock");
/** Reads a diff.json; undefined when it is none that dw wrote. */
function readDiff(file) {
	const value = readObject(file);
	const pr = objectOf(value?.["pr"]);
	if (!value || !pr) return void 0;
	const { files, excluded, steps, shown, pace } = value;
	const { url, owner, repo, number, title, head } = pr;
	if (typeof url !== "string" || typeof owner !== "string" || typeof repo !== "string") return void 0;
	if (typeof number !== "number" || typeof head !== "string" || typeof pace !== "number") return void 0;
	const read = {
		files: listOf$1(files, diffFileOf),
		excluded: listOf$1(excluded, stringOf),
		steps: listOf$1(steps, actionOf),
		shown: listOf$1(shown, stringOf)
	};
	if (!read.files || !read.excluded || !read.steps || !read.shown) return void 0;
	return {
		version: 1,
		pr: {
			url,
			owner,
			repo,
			number,
			title: typeof title === "string" ? title : null,
			head
		},
		pace,
		files: read.files,
		excluded: read.excluded,
		steps: read.steps,
		shown: read.shown
	};
}
/** A list whose every entry READ knows; undefined otherwise. Called for diff.json and for GitHub's answers. */
function listOf$1(value, read) {
	if (!Array.isArray(value)) return void 0;
	const entries = value.map(read);
	return entries.every((entry) => entry !== void 0) ? entries : void 0;
}
var stringOf = (value) => typeof value === "string" ? value : void 0;
function diffFileOf(value) {
	const { path: name, status, previous, additions, deletions, patch } = objectOf(value) ?? {};
	if (typeof name !== "string" || typeof status !== "string") return void 0;
	return {
		path: name,
		status,
		previous: stringOf(previous) ?? null,
		additions: typeof additions === "number" ? additions : 0,
		deletions: typeof deletions === "number" ? deletions : 0,
		patch: stringOf(patch) ?? null
	};
}
function actionOf(value) {
	const { title, spec, files } = objectOf(value) ?? {};
	const read = listOf$1(files, actionFileOf);
	return typeof title === "string" && typeof spec === "string" && read ? {
		title,
		spec,
		files: read
	} : void 0;
}
function actionFileOf(value) {
	const { path: name, role, at } = objectOf(value) ?? {};
	if (typeof name !== "string" || typeof role !== "string") return void 0;
	return {
		path: name,
		role,
		...typeof at === "string" ? { at } : {}
	};
}
/** `20/54 files`: how many of the pull request's files were shown. */
function shownCount({ shown, files }) {
	return `${shown.length}/${files.length} files`;
}
/** Whether a text is a pace a page can take: 0.5 to 30 seconds. */
function isPace(text) {
	return /^[0-9]+(?:\.[0-9]+)?$/.test(text) && Number(text) >= .5 && Number(text) <= 30;
}
// src/diff/github.ts
/** The seconds one read of GitHub may take: a page of 100 files with their diffs is up to a megabyte. */
var READ_S = 60;
var NOTHING$2 = "nothing changed";
/**
* Reads a pull request and every file of its Diff, as the account that gh uses. Ends the command, with nothing changed, when
* a part of it cannot be read whole.
*/
async function readPullRequest(dw, pr) {
	const at = `repos/${pr.owner}/${pr.repo}/pulls/${pr.number}`;
	const before = await readApi(dw, at);
	const pages = await readApi(dw, "--paginate", "--slurp", `${at}/files?per_page=100`);
	const head = commitOf(before, "head");
	const count = objectOf(before)?.["changed_files"];
	const files = listOf$1(Array.isArray(pages) ? pages.flat() : void 0, fileOf);
	if (head === void 0 || typeof count !== "number" || !files) die(`dw diff open: GitHub's answer is not a pull request's: ${NOTHING$2}`);
	const after = await readApi(dw, at);
	if (head !== commitOf(after, "head") || commitOf(before, "base") !== commitOf(after, "base")) die(`dw diff open: the pull request changed while it was read: run the command again: ${NOTHING$2}`);
	if (files.length !== count) die(`dw diff open: GitHub listed ${files.length} of the ${count} changed files: run the command again (a pull request of more than 3,000 files cannot be shown): ${NOTHING$2}`);
	const title = objectOf(before)?.["title"];
	return {
		title: typeof title === "string" ? title : null,
		head,
		files
	};
}
var commitOf = (pr, side) => {
	const sha = objectOf(objectOf(pr)?.[side])?.["sha"];
	return typeof sha === "string" ? sha : void 0;
};
function fileOf(value) {
	const { filename, status, previous_filename: previous, additions, deletions, patch } = objectOf(value) ?? {};
	if (typeof filename !== "string" || typeof status !== "string") return void 0;
	if (typeof additions !== "number" || typeof deletions !== "number") return void 0;
	return {
		path: filename,
		status,
		previous: typeof previous === "string" ? previous : null,
		additions,
		deletions,
		patch: typeof patch === "string" ? patch : null
	};
}
var refuse = (why) => {
	throw new Exit(1, `dw diff open: ${why}: ${NOTHING$2}`);
};
/** One GET of GitHub's API. Undefined for an answer that is no JSON; ends the command when gh fails. */
async function readApi(dw, ...args) {
	const gh = dw.tools.GH_BIN;
	const { status, stdout, stderr, ended } = await dw.run(gh, ["api", ...args], {
		env: {
			GH_PROMPT_DISABLED: "1",
			GH_NO_UPDATE_NOTIFIER: "1",
			GH_HOST: "github.com"
		},
		stderr: "pipe",
		limitMs: READ_S * 1e3
	});
	if (ended) refuse(`GitHub did not answer within ${READ_S} s`);
	if (status === 126 || status === 127) refuse(`${gh} is missing or cannot run (GH_BIN in scripts/tools)`);
	if (status !== 0) refuse(stderr.includes("HTTP 404") ? "GitHub answered 404: there is no such pull request, or the account gh uses cannot read the repository (gh auth status)" : "gh could not read the pull request: check gh auth status and the network");
	try {
		return JSON.parse(stdout);
	} catch {
		return;
	}
}
// src/diff/glob.ts
/**
* Whether a path matches a glob of --exclude, as a shell matches one: `*` stands for any text, `/` too, `?` for one
* character, `[a-z]` and `[!a-z]` for one of a set, and a backslash takes the next character as it is.
*
* Two stars and a slash at the start also stand for no folder at all. Called by dw diff open for each file of the pull
* request.
*/
function matchesGlob(file, glob) {
	if (globPattern(glob).test(file)) return true;
	return glob.startsWith("**/") && globPattern(glob.slice(3)).test(file);
}
var literal = (text) => text.replace(/[\\^$.*+?()[\]{}|/-]/g, String.raw`\$&`);
function globPattern(glob) {
	const pattern = glob.replace(/\\([^])|\*+|\?|\[([!^]?)(\]?[^\]]*)\]|([^])/g, (part, escaped, not, set) => {
		if (escaped !== void 0) return literal(escaped);
		if (part.startsWith("*")) return "[^]*";
		if (part === "?") return "[^]";
		if (set !== void 0) return `[${not ? "^" : ""}${set.replace(/[\\\][^]/g, String.raw`\$&`)}]`;
		return literal(part);
	});
	try {
		return new RegExp(`^${pattern}$`);
	} catch {
		return /(?!)/;
	}
}
// src/diff/map.ts
var isText = (value) => typeof value === "string" && /\S/.test(value);
/** A path and a title stand in lists of lines. The other texts may hold a tab or a line break. */
var isLine = (value) => isText(value) && !/\p{Cc}/u.test(value);
/** Reads the file of actions that the agent wrote. Every mistake is named with its place, so that one round corrects all. */
function readActions(text) {
	const values = jsonValues(text);
	if (!values) return { problems: ["not JSON"] };
	if (values.length !== 1) return { problems: [`one JSON object, not ${values.length}`] };
	const steps = objectOf(values[0])?.["steps"];
	if (!Array.isArray(steps) || steps.length === 0) return { problems: ["steps: a list with at least one action"] };
	const problems = [];
	const actions = steps.map((step, at) => readAction(step, `steps[${at}]`, problems));
	return problems.length > 0 ? { problems } : { actions };
}
function readAction(value, at, problems) {
	const action = {
		title: "",
		spec: "",
		files: []
	};
	const step = objectOf(value);
	if (!step) {
		problems.push(`${at}: an object`);
		return action;
	}
	const { title, spec, files } = step;
	if (isLine(title)) action.title = title;
	else problems.push(`${at}.title: a text on one line`);
	if (isText(spec)) action.spec = spec;
	else problems.push(`${at}.spec: a text`);
	if (!Array.isArray(files) || files.length === 0) {
		problems.push(`${at}.files: a list with at least one file`);
		return action;
	}
	action.files = files.map((file, index) => readFile(file, `${at}.files[${index}]`, problems));
	const paths = files.map((file) => objectOf(file)?.["path"]).filter((one) => typeof one === "string");
	for (const twice of new Set(paths.filter((one, index) => paths.indexOf(one) !== index))) problems.push(`${at}.files: ${twice} is there twice`);
	return action;
}
function readFile(value, at, problems) {
	const file = {
		path: "",
		role: ""
	};
	const given = objectOf(value);
	if (!given) {
		problems.push(`${at}: an object`);
		return file;
	}
	if (isLine(given["path"])) file.path = given["path"];
	else problems.push(`${at}.path: a text on one line`);
	if (isText(given["role"])) file.role = given["role"];
	else problems.push(`${at}.role: a text`);
	if (isText(given["at"])) file.at = given["at"];
	else if ("at" in given) problems.push(`${at}.at: a text, or left out`);
	return file;
}
/** The JSON values that stand one after another in a text; undefined when something in it is no JSON. */
function jsonValues(text) {
	const values = [];
	for (const part of topLevelParts(text)) try {
		values.push(JSON.parse(part));
	} catch {
		return;
	}
	return values;
}
/** Cuts a text behind each object or list that closes at its outermost level. */
function topLevelParts(text) {
	const parts = [];
	let depth = 0;
	let start = 0;
	for (const { 0: token, index } of text.matchAll(/"(?:[^"\\]|\\[^])*"|[[\]{}]/g)) {
		if (token === "{" || token === "[") depth++;
		else if (token === "}" || token === "]") depth--;
		else continue;
		if (depth !== 0 || token === "{" || token === "[") continue;
		parts.push(text.slice(start, index + 1));
		start = index + 1;
	}
	return [...parts, text.slice(start)].filter((part) => part.trim() !== "");
}
// src/diff/open.ts
var USAGE$4 = "usage: dw diff open <pull request URL> --map <file.json> [--exclude \"<glob>\"]... [--pace <seconds>]";
var NOTHING$1 = "nothing changed";
/** How many excluded files are named. */
var MOST_NAMED = 20;
/**
* `dw diff open <pull request URL> --map <file.json> [--exclude "<glob>"]... [--pace <seconds>]`: reads the pull request,
* checks the actions against its files and keeps both in the Record's diff.json. Shows no page.
*
* Nothing changes unless everything fits. The files already shown stay counted when the same pull request is opened again:
* its actions corrected, or new commits.
*/
async function openDiff(dw, args) {
	const ask = openAsk(args);
	const pr = pullRequestOf(ask.url);
	if (!isPace(ask.pace)) die(`dw diff open: --pace takes 0.5 to 30 seconds: ${NOTHING$1}`);
	if (!isFile(ask.map)) die(`no such file: ${ask.map}`);
	const target = diffFile(dw);
	if (!plainOrAbsent(target)) die(`dw diff open: ${target} is not a plain file: ${NOTHING$1}`);
	const map = readActions(readText(ask.map) ?? "");
	if ("problems" in map) die(`dw diff open: ${ask.map} cannot be used: ${NOTHING$1}\n${map.problems.join("\n")}`);
	const { actions } = map;
	stopGate(dw);
	const read = await readPullRequest(dw, pr);
	const paths = read.files.map((file) => file.path);
	const excluded = paths.filter((file) => ask.globs.some((glob) => matchesGlob(file, glob)));
	if (!fits(dw, actions, paths, excluded)) return 1;
	const url = `https://github.com/${pr.owner}/${pr.repo}/pull/${pr.number}`;
	const diff = await underLock(dw, diffLock(dw), {}, () => {
		const before = readDiff(target);
		const isSame = before?.pr.url.toLowerCase() === url.toLowerCase();
		const files = read.files.filter((file) => !excluded.includes(file.path));
		const kept = {
			version: 1,
			pr: {
				url,
				...pr,
				title: read.title,
				head: read.head
			},
			pace: Number(ask.pace),
			files,
			excluded,
			steps: actions,
			shown: isSame ? before.shown.filter((one) => files.some((file) => file.path === one)) : []
		};
		if (!works(() => replaceFile(target, `${JSON.stringify(kept, null, 2)}\n`))) die(`dw diff open: ${target} could not be written: ${NOTHING$1}`);
		return kept;
	});
	if (!diff) return 1;
	journal(dw, `dw diff open: ${url} (${diff.files.length} files, ${actions.length} actions)`);
	dw.out(openedLines(diff));
	return 0;
}
function openAsk(args) {
	const ask = {
		url: "",
		map: "",
		globs: [],
		pace: "2"
	};
	for (let at = 0; at < args.length; at++) {
		const [word = "", next = ""] = args.slice(at, at + 2);
		if (word === "--map") ask.map = next || die("--map needs a file");
		else if (word === "--exclude") ask.globs.push(next || die("--exclude needs a glob"));
		else if (word === "--pace") ask.pace = next || die("--pace needs seconds");
		else if (word.startsWith("-")) die(`dw diff open: unknown option ${word}`);
		else {
			if (ask.url !== "") die("dw diff open: one pull request at a time");
			ask.url = word;
			continue;
		}
		at++;
	}
	if (ask.url === "" || ask.map === "") die(USAGE$4);
	return ask;
}
/** The pull request that an address names. A tab of it (…/files) names the same one. */
function pullRequestOf(address) {
	const [, owner, repo, number] = /^https:\/\/github\.com\/([A-Za-z0-9-]+)\/([A-Za-z0-9._-]+)\/pull\/([1-9][0-9]*)(?:[/?#][^]*)?$/.exec(address) ?? [];
	if (owner === void 0 || repo === void 0) die(`dw diff open: not the address of a pull request (https://github.com/<owner>/<repo>/pull/<number>): ${NOTHING$1}`);
	return {
		owner,
		repo,
		number: Number(number)
	};
}
/**
* Whether every file of the Diff that is not excluded is in an action, and the actions name no other one.
*
* Each of the three ways a file can be in the wrong place is said in full: the agent corrects them in one go.
*/
function fits(dw, actions, paths, excluded) {
	const mapped = [...new Set(actions.flatMap(({ files }) => files.map((file) => file.path)))].toSorted();
	const said = [
		["in the Diff, in no action", paths.filter((file) => !mapped.includes(file) && !excluded.includes(file))],
		["in an action, not in the Diff", mapped.filter((file) => !paths.includes(file))],
		["in an action, but excluded", mapped.filter((file) => excluded.includes(file))]
	].filter(([, files]) => files.length > 0);
	if (said.length === 0) return true;
	dw.err(`dw diff open: the actions and the Diff do not fit: ${NOTHING$1}\n`);
	for (const [where, files] of said) dw.err(`${where}:\n${files.map((file) => `  ${file}\n`).join("")}`);
	return false;
}
/** What dw diff open prints of what it kept. */
function openedLines({ pr, files, steps, excluded, shown }) {
	const lines = [`diff: ${pr.url} at ${pr.head.slice(0, 9)}: ${files.length} files in ${steps.length} actions, ${excluded.length} excluded, ${shown.length} shown so far`, ...excluded.slice(0, MOST_NAMED).map((file) => `  excluded: ${file}`)];
	if (excluded.length > MOST_NAMED) lines.push(`  … and ${excluded.length - MOST_NAMED} more`);
	const lost = steps.flatMap((step, at) => step.files.flatMap((file) => {
		const patch = files.find((one) => one.path === file.path)?.patch ?? "";
		return file.at === void 0 || patch.split("\n").some((line) => line.includes(file.at)) ? [] : [`  action ${at + 1}, ${file.path}: ${file.at}`];
	}));
	if (lost.length > 0) lines.push("not in the diff (at), so the page begins at the first change:", ...lost);
	return `${lines.join("\n")}\n`;
}
// src/diff/page.ts
/** The lines of a file's diff that a page holds at most. */
var MOST_LINES = 400;
/** The Diff page of action N, from 1. Undefined when the action uses a file that diff.json does not hold. */
function diffPage(diff, n, startedAt, pace = diff.pace) {
	const step = diff.steps[n - 1];
	if (!step) return void 0;
	const files = step.files.map(({ path, role, at }) => {
		const file = diff.files.find((one) => one.path === path);
		return file && pageFile(diff, file, role, at);
	});
	if (!files.every((file) => file !== void 0)) return void 0;
	return {
		title: step.title,
		spec: step.spec,
		total: diff.files.length,
		before: diff.shown.length,
		excluded: diff.excluded.length,
		startedAt,
		pace,
		files
	};
}
function pageFile({ pr, shown }, file, role, at) {
	const all = file.patch?.split("\n");
	const focus = all ? firstLine(all, at) : 0;
	const from = all ? Math.max(0, Math.min(focus - Math.floor(MOST_LINES / 2), all.length - MOST_LINES)) : 0;
	const isEmpty = file.patch === null && file.previous === null && file.additions + file.deletions === 0;
	return {
		path: file.path,
		previous: file.previous,
		additions: file.additions,
		deletions: file.deletions,
		role,
		again: shown.includes(file.path),
		link: file.status === "removed" || isEmpty ? null : `https://github.com/${pr.owner}/${pr.repo}/blob/${pr.head}/${file.path.split("/").map(inUrl).join("/")}`,
		url: `${pr.url}/files#diff-${createHash("sha256").update(file.path).digest("hex")}`,
		lines: all?.slice(from, from + MOST_LINES) ?? null,
		above: from,
		below: all ? Math.max(0, all.length - from - MOST_LINES) : 0,
		focus: focus - from
	};
}
/** The line named by AT, best one that the new side has; else the first change. */
function firstLine(lines, at = "") {
	const named = at === "" ? [] : [...lines.keys()].filter((index) => lines[index].includes(at));
	const [found] = [...named.filter((index) => !lines[index].startsWith("-")), ...named];
	return found ?? Math.max(0, lines.findIndex((line) => /^[-+]/.test(line)));
}
var inUrl = (segment) => encodeURIComponent(segment).replace(/[!'()*]/g, (one) => `%${one.charCodeAt(0).toString(16).toUpperCase()}`);
/**
* The Markdown of a Diff page: one fenced block with the page's data on one line.
*
* Every `/` of a text is written `\/`, but in the files' own Code links: dw then reads the code of no link that a diff
* happens to hold.
*/
function diffMarkdown(page) {
	return `\`\`\`diff-page\n${JSON.stringify(page).replaceAll("/", String.raw`\/`).replace(/("link":")((?:[^"\\]|\\.)*)"/g, (_all, name, link) => `${name}${link.replaceAll(String.raw`\/`, "/")}"`)}\n\`\`\`\n`;
}
// src/diff/show.ts
/**
* `dw diff show <n> [--pace <seconds>]`: adds the Diff page of action N to the Explainer, and waits until its last file is
* out.
*
* The page goes by its own clock, so the action's files count from the moment it is on screen, also when Stop or a message
* ends the wait.
*/
async function showDiff(dw, args) {
	const { n, pace } = showDialog(args);
	refuseWhenOff(dw, "dw diff show", "explainer");
	const file = diffFile(dw);
	if (!isFile(file)) die("dw diff show: this walkthrough has no pull request yet: run dw diff open first");
	const diff = readDiff(file);
	if (!diff) die(`dw diff show: ${file} cannot be read: run dw diff open again`);
	const { length } = diff.steps;
	if (n > length) die(`dw diff show: there are ${length} actions, no ${n}`);
	await gate(dw);
	if (!await ensureHud(dw)) return 3;
	const page = diffPage(diff, n, dw.now(), pace);
	if (!page) die(`dw diff show: the page of action ${n} could not be made from ${file}: run dw diff open again`);
	const explained = await explainPage(dw, page);
	if (explained !== 0 && explained !== 3) return explained;
	const counted = await underLock(dw, diffLock(dw), {}, () => countShown(file, n));
	if (!counted) return 1;
	journal(dw, `dw diff show: action ${n}/${length} ${page.title}`);
	dw.out(`diff: action ${n}/${length}, ${shownCount(counted)}\n`);
	return explained === 0 ? waitForFiles(dw, n, page) : explained;
}
function showDialog(args) {
	let n = "";
	let pace = "";
	for (let at = 0; at < args.length; at++) {
		const word = args[at];
		if (word === "--pace") pace = args[++at] || die("--pace needs seconds");
		else if (word.startsWith("-")) die(`dw diff show: unknown option ${word}`);
		else if (n !== "") die("dw diff show: one action at a time");
		else n = word;
	}
	if (!/^[1-9][0-9]{0,3}$/.test(n)) die("usage: dw diff show <number of the action, from 1> [--pace <seconds>]");
	if (pace !== "" && !isPace(pace)) die("dw diff show: --pace takes 0.5 to 30 seconds");
	return {
		n: Number(n),
		pace: pace === "" ? void 0 : Number(pace)
	};
}
/**
* Shows the page as dw explain does, which gives it its number, its place in the Record and its confirmation. Gives the
* status of dw explain.
*/
async function explainPage(dw, page) {
	const folder = mkdtempSync(path.join(tmpdir(), "dw-diff."));
	const drop = () => rmSync(folder, {
		recursive: true,
		force: true
	});
	const forget = dw.onExit(drop);
	try {
		const file = path.join(folder, "page.md");
		writeFileSync(file, diffMarkdown(page));
		const budget = {
			...dw,
			env: {
				...dw.env,
				DW_CODE_BUDGET: dw.env["DW_CODE_BUDGET"] || "10"
			}
		};
		const request = {
			source: file,
			title: page.title,
			byDw: true
		};
		return await contained(async () => (await showPage(budget, request)).status, dw.err);
	} finally {
		drop();
		forget();
	}
}
/** Counts the action's files as shown. Read again under the lock: another call may have counted since. */
function countShown(file, n) {
	const diff = readDiff(file);
	const files = diff?.steps[n - 1]?.files.map((one) => one.path) ?? [];
	const counted = diff && {
		...diff,
		shown: [.../* @__PURE__ */ new Set([...diff.shown, ...files])]
	};
	if (!counted || !works(() => replaceFile(file, `${JSON.stringify(counted, null, 2)}\n`))) die(`dw diff show: the page is shown, but ${file} could not be written: its files are not counted`);
	return counted;
}
/**
* Waits until the page's last file is out. Stop, typing and a message end the wait, with their status, and so does the
* Explainer's switch.
*
* It looks once also when the files are out already: Stop or a message may have come while the page was made.
*/
async function waitForFiles(dw, n, page) {
	const until = Math.ceil(page.startedAt + page.files.length * page.pace * 1e3);
	while (true) {
		const status = await contained(() => {
			yieldToUser(dw);
			return 0;
		}, (said) => dw.err(said.replaceAll("run this command again", "go on with the next action")));
		if (status !== 0) {
			dw.err(`dw diff show: action ${n} is on screen and its files are counted: do not show it again\n`);
			return status;
		}
		if (!surfaceOn(dw, "explainer")) {
			const kept = `the page of action ${n} is kept and its files are counted`;
			dw.err(`${offLine(dw, "dw diff show", ["explainer"], kept)}\n`);
			return 78;
		}
		if (dw.now() >= until) return 0;
		await dw.sleep(200);
	}
}
// src/diff/command.ts
var USAGE$3 = "usage: dw diff open <pull request URL> --map <file.json> [--exclude \"<glob>\"]... [--pace <seconds>] | dw diff show <n> [--pace <seconds>] | dw diff progress";
/**
* `dw diff open | show | progress`: a pull request's Diff beside the app that uses it (issue 228).
*
* Why it exists: a list of a pull request's files does not say which screen, which button and which callback uses each of
* them. In a Diff Walkthrough the agent uses the app, and after each action dw diff show adds a Diff page to the Explainer:
* the files that action uses, one after another, and how many of the pull request's files the user has seen. The agent
* writes which file belongs to which action; dw checks that none is missing. Everything is kept in the Record's diff.json
* and in the pages' Markdown, so a resume needs nothing more.
*/
async function diff(dw, args) {
	const [verb, ...rest] = args;
	if (verb === "open") return openDiff(dw, rest);
	if (verb === "show") return showDiff(dw, rest);
	if (verb === "progress") return diffProgress(dw);
	die(USAGE$3);
}
/** `dw diff progress`: how many files were shown, which are left in which action, and the commit they come from. */
function diffProgress(dw) {
	const file = diffFile(dw);
	if (!isFile(file)) die("dw diff progress: this walkthrough has no pull request yet: run dw diff open first");
	const kept = readDiff(file);
	if (!kept) die(`dw diff progress: ${file} cannot be read: run dw diff open again`);
	const { pr, excluded, steps, shown } = kept;
	dw.out(`diff: ${shownCount(kept)}, ${excluded.length} excluded, ${pr.url} at ${pr.head.slice(0, 9)}\n`);
	for (const [at, step] of steps.entries()) {
		const left = step.files.map((one) => one.path).filter((one) => !shown.includes(one));
		if (left.length > 0) dw.out(`  action ${at + 1} ${step.title}: ${left.join(", ")}\n`);
	}
	return 0;
}
// src/debug/doctor.ts
/**
* The lines of dw doctor about dw debug: its Node, its committed build, and the IDEs whose debugger answers. False when the
* build is missing, which fails the doctor: a Node that is not there and an IDE that does not run do not.
*
* Called by dw doctor.
*/
async function debugDoctor(dw) {
	const node = await debugNode(dw);
	const hasBuild = isFile(path.join(dw.paths.plugin, "packages/debug/dist/debug.mjs"));
	if (node === void 0) dw.out("• node 22 or newer missing: dw debug is unavailable\n");
	else {
		const { stdout } = await dw.run(node, ["--version"], { stderr: "ignore" });
		dw.out(`✓ node ${stdout.trim().replace(/^v/, "")} (dw debug)\n`);
	}
	dw.out(hasBuild ? "✓ debug build (packages/debug/dist)\n" : "✗ debug build missing: run pnpm build in the checkout\n");
	if (node === void 0 || !hasBuild) {
		dw.out("• PhpStorm debugger: not checked (it takes node and the debug build)\n");
		return hasBuild;
	}
	const { stdout } = await runDebug(dw, ["doctor"]);
	dw.out(stdout);
	return true;
}
// src/doctor/cleared.ts
/**
* What dw explain --clear has kept aside and nothing removes: the panel's pages in explain/cleared, where a start also keeps
* a page its Record could not take, and the Records' archives. No line when there is none.
*
* Why: `dw` deletes none of them itself, as a page the Record could not keep comes back from there, and each can hold drafts.
* So they are said instead of growing unseen.
*/
function clearedLines(dw) {
	const lines = [];
	const cleared = path.join(dw.paths.explain, "cleared");
	const panel = foldersIn(cleared, "pages-").length;
	if (panel > 0) {
		const size = Math.ceil(blocksOf(cleared) / 2);
		lines.push(`• ${panel} folder(s) of cleared panel pages (${size} KB) in ${cleared}: kept for recovery by dw explain --clear (and by dw go for a page its Record could not take); delete them once no page is needed`);
	}
	const { records } = dw.paths;
	const archives = foldersIn(records, "").flatMap((record) => foldersIn(path.join(record, "pages"), "cleared-")).length;
	if (archives > 0) lines.push(`• ${archives} archive(s) of cleared pages in the records under ${records} (pages/cleared-<time>/): kept by dw explain --clear; delete the ones no longer needed`);
	return lines;
}
/** The names in a folder; none when it cannot be listed. */
function namesIn$1(folder) {
	let names = [];
	works(() => names = readdirSync(folder));
	return names;
}
/** The folders in FOLDER whose name begins with BEGIN, links left out. */
function foldersIn(folder, begin) {
	return namesIn$1(folder).filter((name) => name.startsWith(begin)).map((name) => path.join(folder, name)).filter((place) => isFolder(place) && !isLink(place));
}
/** The blocks of 512 bytes that a folder and everything in it take on the disk. */
function blocksOf(place) {
	const stat = lstatSync(place, { throwIfNoEntry: false });
	if (stat === void 0) return 0;
	return (stat.isDirectory() ? namesIn$1(place).map((name) => blocksOf(path.join(place, name))) : []).reduce((sum, blocks) => sum + blocks, stat.blocks);
}
// src/doctor/installs.ts
/** The plugin as Claude Code names it: `<plugin>@<marketplace>`. */
var INSTALLED_AS = "desktop-walkthrough@desktop-walkthrough";
/** How long `claude plugin list` may take: one that hangs must not hold up the other lines (issue 120). */
var LIST_MS = 5e3;
/**
* Which version and folder this `dw` is, and which one a new session loads when that is another (issue 223).
*
* After an update an open session goes on with the older folder: the line shows whether the update arrived. The folders are
* compared, not the versions, as a branch tried with --plugin-dir can have the installed version's number. It fails nothing.
*/
async function installLine(dw) {
	const { plugin } = dw.paths;
	const here = `desktop-walkthrough ${pluginVersion(plugin)} (${plugin})`;
	const { status, stdout, ended } = await dw.run(dw.tools.CLAUDE_BIN, [
		"plugin",
		"list",
		"--json"
	], {
		stderr: "ignore",
		limitMs: LIST_MS
	});
	if (status !== 0 || ended !== void 0) return `• ${here}: claude plugin list did not answer, so what a new session loads is not known`;
	const installed = installedFolder(stdout);
	if (installed === "") return `• ${here}: Claude Code has no enabled ${INSTALLED_AS} (README.md, Install)`;
	if (isSamePlace(installed, plugin)) return `✓ ${here}`;
	return `• ${here}: a new session loads ${pluginVersion(installed)} (${installed})`;
}
/** The folder of the enabled plugin, '' for none. A marketplace added from a folder is read in place, whatever its copy holds. */
function installedFolder(list) {
	let plugins;
	try {
		plugins = JSON.parse(list);
	} catch {
		return "";
	}
	for (const one of Array.isArray(plugins) ? plugins.map(fieldsOf) : []) {
		if (one["enabled"] !== true || one["id"] !== INSTALLED_AS) continue;
		const folder = textOf(one["readFromFolder"] ?? one["installPath"]);
		if (folder !== "") return folder;
	}
	return "";
}
// src/rules/list.ts
/** The file that lists the rule files. */
function rulesFile(dw) {
	return path.join(dw.paths.plugin, "scripts/rules");
}
/** The rule files in the order hooks/rules.ts hands them to the agent. */
function rulesList(dw) {
	const files = [];
	for (const line of (readText(rulesFile(dw)) ?? "").split("\n")) {
		const [name, file] = line.split("#", 1)[0].trim().split(/[ \t]+/);
		if (!name || !file) continue;
		files.push({
			name,
			file: placeOf(dw, file)
		});
	}
	return files;
}
function placeOf(dw, file) {
	if (file.startsWith("~/")) return path.join(dw.env["HOME"] ?? "", file.slice(2));
	return path.isAbsolute(file) ? file : path.join(dw.paths.plugin, file);
}
/** The last hand-over, undefined when no Bridge has recorded one. */
function lastHandOver(dw) {
	const value = readJson(path.join(dw.paths.bridge, "rules.json"));
	if (typeof value !== "object" || value === null) return void 0;
	const { session, state, at, why, files, missing, root } = value;
	if (typeof session !== "string" || session === "") return void 0;
	return {
		session,
		state: typeof state === "string" ? state : "?",
		at: typeof at === "number" ? at : 0,
		why: typeof why === "string" ? why : "?",
		files: Array.isArray(files) ? files.length : 0,
		missing: Array.isArray(missing) ? missing.map(String) : [],
		root
	};
}
/**
* The line of dw start about the rules: who gives them to the agent, and when.
*
* Rules that the folder of another version than the Bridge's handed over do not count: the Bridge hands its own over
* (issue 223). This `dw`'s folder says nothing, as the agent can still call an older version's after /reload-plugins.
*
* @param connected - A Bridge of this session answers.
*/
function rulesLine(dw, connected, session) {
	if (!isFile(rulesFile(dw))) return `rules:    the list of rule files is missing (${rulesFile(dw)}): dw doctor`;
	const list = rulesList(dw);
	const names = list.map((rule) => rule.name).join(", ");
	if (!connected) return `rules:    no bridge in this session, so nothing hands you the rules: before you act, run 'dw rules <name>' for each of: ${names}`;
	const state = readJson(path.join(dw.paths.bridge, "state.json"));
	if (state?.rules !== true) return `rules:    this session's bridge was loaded before the plugin handed the rules over, so nothing hands them to you: ask the user to run /reload-plugins and run dw go again, or run 'dw rules <name>' for each of: ${names}`;
	const last = lastHandOver(dw);
	if (last !== void 0 && session !== "" && last.session === session && last.state === "in force" && (last.root ?? null) === (state.root ?? null)) return `rules:    in your conversation since ${hourMinute(last.at)} (${list.length} files): the plugin handed them to you`;
	return `rules:    the plugin hands them to you with its next message (${list.length} files): start nothing that acts in this call`;
}
// src/doctor/rules.ts
/** The most characters of the private notes: each walkthrough adds to them, and every start hands them over whole (issue 267). */
var LONGEST_NOTES = 2e4;
/**
* The doctor's lines about the rule files.
*
* One of the plugin's own that is gone gets a ✗. One outside it, the private notes or the agent-desktop skill, is only
* said: the agent is told when the rules are handed over. So are private notes that grew too long.
*/
function ruleLines(dw) {
	if (!isFile(rulesFile(dw))) return [`✗ the list of rule files is missing: ${rulesFile(dw)}`];
	const rules = rulesList(dw);
	const lines = [];
	let missing = 0;
	for (const { name, file } of rules) {
		const length = name === "notes" ? [...readText(file) ?? ""].length : 0;
		if (length > LONGEST_NOTES) lines.push(`• ${file} has ${length} characters, more than ${LONGEST_NOTES}, and every start hands it to the agent whole: ask the user which entries can go`);
		if (isFile(file)) continue;
		missing++;
		lines.push(file.startsWith(`${dw.paths.plugin}/`) ? `✗ rule file '${name}' is missing: ${file}` : `• rule file '${name}' is missing: ${file} (the agent is told so when the rules are handed over)`);
	}
	if (missing === 0) lines.push(`✓ rule files (${rules.length} of scripts/rules: the plugin hands them to the agent)`);
	return lines;
}
// src/os/tools.ts
/**
* Reads the paths of the programs out of scripts/tools, and out of the file `DW_TOOLS` names over them.
*
* Why: one file holds the paths of this Mac for `dw`, its doctor and the checks. A check names stand-ins in a file of its
* own. Called once a call, by `createDw`.
*
* @param pluginFolder - The folder that holds scripts/tools.
*/
function readTools(pluginFolder, env) {
	const tools = {};
	for (const file of [path.join(pluginFolder, "scripts/tools"), env["DW_TOOLS"] ?? ""]) {
		if (file === "") continue;
		for (const [name, value] of entriesOf(file)) tools[name] = pathOf(value, env);
	}
	return new Proxy(tools, { get: (all, name) => all[name] ?? "" });
}
/** The names and values of a file such as scripts/tools, in its order. */
function entriesOf(file) {
	return (readText(file) ?? "").split("\n").flatMap((line) => {
		const [, name, value] = /^([A-Z]+(?:_[A-Z]+)*_BIN)=(.*)$/.exec(line) ?? [];
		return name && value !== void 0 ? [[name, value]] : [];
	});
}
/** The names of the programs that a file such as scripts/tools has, in its order: what dw doctor looks for. */
function toolNames(file) {
	return entriesOf(file).map(([name]) => name);
}
/** One value as the two files write it: a path, one under `$HOME`, or a name to look up on `PATH`. */
function pathOf(value, env) {
	const lookUp = /^\$\(.* ([\w.-]+) \|\| true\)$/.exec(value);
	if (lookUp) return onPath(lookUp[1], env);
	return value.replace(/^"(.*)"$/, "$1").replace(/^\$HOME(?=\/)/, env["HOME"] || homedir());
}
/** The first program of that name in the folders of `PATH`, or ''. */
function onPath(name, env) {
	for (const folder of (env["PATH"] ?? "").split(":")) {
		const program = path.join(folder || ".", name);
		if (isProgram(program)) return program;
	}
	return "";
}
// src/doctor/tools.ts
/**
* Whether every program that scripts/tools names is there; false with the first missing one said.
*
* The names are read from that file, so the list stays in one place. The checks name their stand-ins in a file of their own,
* scripts/test-tools: with that one, only its names count. Called by dw go and dw doctor before they start any of them.
*/
function toolsAreThere(dw) {
	const { plugin } = dw.paths;
	const ofTheChecks = path.join(plugin, "scripts/test-tools");
	const missing = toolNames(dw.env["DW_TOOLS"] === ofTheChecks ? ofTheChecks : path.join(plugin, "scripts/tools")).find((name) => !isProgram(dw.tools[name]));
	if (missing === void 0) return true;
	dw.err(`dw: missing ${dw.tools[missing]} (${missing} in scripts/tools).\nFix: restore that executable, or change scripts/tools in a pull request.\n`);
	return false;
}
// src/doctor/command.ts
/**
* `dw doctor`: looks at what a walkthrough needs on this Mac, a line for each: ✓ it is there, • worth knowing, ✗ to repair.
*
* Ends with 3 when a program of scripts/tools is missing, 1 when a line has a ✗.
*/
function doctor(dw) {
	return examine(dw, "with the IDE");
}
/** Everything the doctor looks at. Behind dw go the IDE is a check of its own, as it can take long to answer. */
async function examine(dw, which) {
	if (!toolsAreThere(dw)) return 3;
	let failed = false;
	const say = (line) => {
		if (line.startsWith("✗")) failed = true;
		dw.out(`${line}\n`);
	};
	for (const line of await desktopLines(dw)) say(line);
	say("✓ swiftc (the HUD and the Handout renderer can be built)");
	for (const line of await microphoneLines(dw)) say(line);
	const builder = path.join(dw.paths.plugin, "packages/handout/dist");
	say(["builder.html", "purify.js"].every((name) => isFile(path.join(builder, name))) ? "✓ handout builder (packages/handout/dist)" : "✗ handout builder missing: run pnpm build in the checkout");
	say("✓ python3 (sound effects can be rendered)");
	if (which === "with the IDE" && !await debugDoctor(dw)) failed = true;
	for (const line of ruleLines(dw)) say(line);
	say(await installLine(dw));
	for (const line of clearedLines(dw)) say(line);
	return failed ? 1 : 0;
}
/** agent-desktop: that it is the native program, what macOS allows it, and its clipboard. */
async function desktopLines(dw) {
	const program = dw.tools.AGENT_DESKTOP_BIN;
	const ask = async (...args) => {
		const { status, stdout } = await dw.run(program, args, { stderr: "ignore" });
		return {
			status,
			data: fieldsOf(answerOf(stdout)?.["data"])
		};
	};
	const lines = [];
	const real = realOf(program);
	if (beginsWithScriptMark(real)) lines.push("✗ agent-desktop is the Node launcher: its postinstall did not run", `  fix: (cd "${path.dirname(real)}/.." && node scripts/postinstall.js)`);
	else {
		const { data } = await ask("version");
		lines.push(`✓ agent-desktop native binary (${String(data["version"] ?? "")})`);
	}
	for (const [name, permission] of Object.entries((await ask("permissions")).data)) {
		const state = String(fieldsOf(permission)["state"] ?? null);
		lines.push(`${state === "granted" ? "✓" : "•"} permission ${name}: ${state}`);
	}
	const { status } = await ask("clipboard-get");
	lines.push(status === 0 ? "✓ clipboard helper" : "✗ clipboard helper unavailable (same postinstall fix)");
	return lines;
}
/**
* Whether the HUD may open the microphone (`voice.mode`, issue 323), and the app that macOS counts it to: the terminal that
* started `dw`. Asked of the HUD's own program, which has to be built; nothing is said without one that knows the question.
*/
async function microphoneLines(dw) {
	const program = await hudProgramThere(dw);
	if (program === void 0 || !knowsMode(program, "--microphone")) return [];
	const [state = "", app = ""] = (await dw.run(program, ["--microphone"], { stderr: "ignore" })).stdout.trimEnd().split("	");
	if (state === "") return [];
	return [M(state).with("authorized", () => `✓ microphone: allowed for ${app}`).with("notDetermined", () => `• microphone: macOS will ask for ${app} when Spoken question is switched on`).otherwise(() => `• microphone: ${state} for ${app} (System Settings → Privacy & Security → Microphone; only Spoken question needs it)`)];
}
function realOf(program) {
	try {
		return realpathSync(program);
	} catch {
		return program;
	}
}
function beginsWithScriptMark(program) {
	const start = Buffer.alloc(2);
	works(() => {
		const file = openSync(program, "r");
		try {
			readSync(file, start);
		} finally {
			closeSync(file);
		}
	});
	return start.toString("latin1") === "#!";
}
// src/session/effort.ts
var LEVELS = [
	"low",
	"medium",
	"high",
	"session"
];
var USAGE$2 = "usage: dw effort [low|medium|high|session]\n";
/**
* How hard the agent thinks during a walkthrough. The Bridge reads the same file at each model step and takes another
* word, or no file, as medium too (`walkthroughEffort` in hooks/mirror.ts). Called by dw effort and by dw start's report.
*/
function effortSetting(dw) {
	const word = readWord(path.join(dw.paths.home, "agent-effort"));
	return LEVELS.includes(word) ? word : "medium";
}
/**
* `dw effort [low|medium|high|session]`: sets it when a word is given, then prints the setting in force (issue 80).
*
* Any other argument ends with 2 and writes nothing.
*/
function effort(dw, args) {
	const [level = ""] = args;
	if (args.length > 1 || level !== "" && !LEVELS.includes(level)) {
		dw.err(USAGE$2);
		return 2;
	}
	const file = path.join(dw.paths.home, "agent-effort");
	if (level !== "" && !works(() => replaceFile(file, `${level}\n`))) die(`the effort was not changed (${file} could not be written)`);
	dw.out(`effort: ${effortSetting(dw)}\n`);
	return 0;
}
// src/explain/arguments.ts
var USAGE$1 = "usage: dw explain <file.md|-> [--title \"<title>\"] [--local <GitHub-blob-URL> <file>] [--replace] [--back] [--over <page>[.<selection>]] [--page N [--record <name>]] | dw explain --back|--show|--hide|--clear";
/** What an option that takes a value says without one. */
var VALUES = {
	"--title": "needs a value",
	"--page": "needs a number",
	"--over": "needs a page, or a selection of it (4.2)",
	"--record": "needs a record name"
};
/** Whether a word is an option that takes the next word as its value, whatever that word looks like. */
var takesValue = (word) => Object.hasOwn(VALUES, word);
/** Reads the arguments of dw explain. Dies, before anything changes, on one that cannot be. */
function explainRequest(dw, args) {
	const values = {};
	const locals = [];
	let source = "";
	let replace = false;
	let visibility;
	for (let at = 0; at < args.length; at++) {
		const word = args[at];
		if (takesValue(word)) values[word] = args[++at] || die(`${word} ${VALUES[word]}`);
		else if (word === "--local") {
			locals.push(localPair(dw, args[at + 1], args[at + 2]));
			at += 2;
		} else if (word === "--replace") replace = true;
		else if (word === "--hide") visibility = "hide";
		else if (word === "--show") visibility = "show";
		else if (word === "--back") visibility = "back";
		else if (word === "--clear") return { kind: "clear" };
		else if (word === "--clear-code") return { kind: "clearCode" };
		else if (word === "--progress") return { kind: "progress" };
		else if (word === "--rebuild") return { kind: "rebuild" };
		else source = word;
	}
	const { "--title": title, "--page": page, "--over": over, "--record": record } = values;
	const request = {
		...title !== void 0 && { title },
		...page !== void 0 && { page: pageOf(page) },
		...over !== void 0 && { over: overOf(over, page !== void 0 || replace) },
		...record !== void 0 && { record },
		replace,
		back: visibility === "back",
		locals
	};
	if (source !== "") return {
		kind: "page",
		page: {
			source,
			...request
		}
	};
	if (visibility !== void 0) return {
		kind: "visibility",
		visibility,
		...record !== void 0 && { record }
	};
	return die(USAGE$1);
}
/** The number after --page as a decimal one: 010 is page 10, for the look in the index and for the files alike. */
function pageOf(text) {
	if (!/^[0-9]+$/.test(text)) die("--page needs a page number (digits only, from 1): nothing changed");
	if (text.length > 9 || !isPageNumber(Number(text))) die("--page needs a page number between 1 and 999999999: nothing changed");
	return Number(text);
}
/**
* The page after --over, and with `4.2`, as the HUD's message says it, the second selection of page 4.
*
* @param rewrites - --page or --replace stands beside it.
*/
function overOf(text, rewrites) {
	if (!/^[1-9][0-9]{0,8}(?:\.[1-9][0-9]{0,8})?$/.test(text)) die("--over needs a page number, or a selection as the HUD's message names it (4.2): nothing changed");
	if (rewrites) die("--over adds a page: correct a stacked page with --page N alone, it stays where it is");
	const page = Number(text.split(".", 1)[0]);
	return text.includes(".") ? {
		page,
		selection: text
	} : { page };
}
/**
* Whether the arguments of dw explain ask for a page, and where it goes: `back` for one behind the app's window. Undefined
* when they ask for no page.
*
* It reads the options as `explainRequest` does, and never dies. Called for the timing log before the command runs.
*/
function pagePlace(args) {
	let place = "front";
	let shows = false;
	for (let at = 0; at < args.length; at++) {
		const word = args[at];
		if (takesValue(word)) at++;
		else if (word === "--local") at += 2;
		else if (word === "--back") place = "back";
		else if (!word.startsWith("--")) shows = true;
	}
	return shows ? place : void 0;
}
// src/record/clear.ts
/**
* Moves the pages of the walkthrough's Record to pages/cleared-<time>/ and empties its sections.tsv, so that a resume, the
* handbook and a Handout hold only the pages shown since.
*
* The archive is whole, every page and the index copied and compared, before anything leaves the Record. What it could not
* hold (a link whose file is gone, a page set aside that cannot come back) stops the clear before that. Called by dw
* explain --clear under the explainer's lock.
*/
async function clearRecord(dw) {
	const record = recordDir(dw);
	if (record === void 0) return "cleared";
	if (!pagesWritable(dw, record) || saysOdd(dw, record)) return "nothing";
	const pages = path.join(record, "pages");
	const holdPages = () => holdLock(dw, path.join(pages, ".dw-lock"));
	if (isFolder(pages)) {
		const sweeping = await holdPages();
		if (!sweeping) return "nothing";
		const whole = sweepRecord(dw, record);
		sweeping.release();
		if (!whole) {
			dw.err(`dw: explain --clear: ${pages} holds a page a dw set aside (${asideLeft(record) ?? ""}) that could not be put back under its number: rename it to NN-<title>.md, then clear again; nothing was removed\n`);
			return "nothing";
		}
	}
	if (recordPages(dw, record).length === 0) return "cleared";
	const lock = await holdPages();
	if (!lock) return "nothing";
	let archive;
	let cleared;
	let moved = 0;
	try {
		if (saysOdd(dw, record)) return "nothing";
		const listed = recordPages(dw, record);
		archive = await archivePages(dw, record, listed);
		if (archive === void 0) return "nothing";
		const stayed = removeArchived(pages, archive, listed);
		moved = listed.length - stayed.length;
		if (stayed.length > 0) {
			keepRows(dw, record, archive, stayed);
			return moved > 0 ? "part" : "nothing";
		}
		cleared = works(() => replaceIndex(record, "")) ? "cleared" : "part";
		rebuildHandbook(dw, record);
	} finally {
		lock.release();
	}
	const place = `pages/${path.basename(archive)}/`;
	if (!journalTo(dw, record, `🧹 Explainer のページをすべて消去：${moved} 枚を ${place} に移した`)) dw.err(`dw: explain --clear: the journal could not be written; the pages are in ${place}\n`);
	if (cleared === "part") dw.err(`dw: explain --clear: the pages are in ${place}, but sections.tsv could not be emptied (check its permissions): it still lists them, and the panel is left as it was; empty sections.tsv, then clear again\n`);
	return cleared;
}
/** Says an entry of pages/ that the archive could not hold, by its number and kind; false when there is none. */
function saysOdd(dw, record) {
	const odd = oddEntry(record);
	if (!odd) return false;
	dw.err(`dw: explain --clear: page ${odd.number} in pages/ is ${odd.what}: rename or remove it, then clear again; nothing was removed\n`);
	return true;
}
/**
* Copies the pages and sections.tsv into a new folder of pages/ and compares each copy. Gives the folder; undefined, with
* the reason said and no folder left, when one is not whole.
*/
async function archivePages(dw, record, listed) {
	const pages = path.join(record, "pages");
	const archive = newFolder(path.join(pages, `cleared-${folderTime(dw.now())}`));
	const refuse = (why) => {
		if (archive !== void 0) works(() => rmSync(archive, {
			recursive: true,
			force: true
		}));
		dw.err(`dw: explain --clear: ${why}: nothing was removed\n`);
	};
	if (archive === void 0) return refuse(`no archive folder could be made in ${pages}`);
	const copied = async (file) => {
		const { status } = await dw.run("/bin/cp", [
			"-p",
			file,
			`${archive}/`
		]);
		return status === 0 && sameBytes(file, path.join(archive, path.basename(file)));
	};
	for (const { number, file } of listed) if (!await copied(file)) return refuse(`page ${number} could not be copied to the archive`);
	const sections = path.join(pages, "sections.tsv");
	if (isFile(sections) && !await copied(sections)) return refuse("sections.tsv could not be copied to the archive");
	return archive;
}
/** Makes the folder, or the next free name of it: a second clear within one second never copies over the first one's. */
function newFolder(base) {
	for (let tries = 0; tries < 100; tries++) {
		const folder = tries === 0 ? base : `${base}-${tries}`;
		try {
			mkdirSync(folder);
			return folder;
		} catch (error) {
			if (errorCode(error) !== "EEXIST") return void 0;
		}
	}
}
/**
* Removes the archived pages from pages/ and gives the numbers of those that stay.
*
* A page is taken out by a rename first, so an editor's save after it makes a new file, and what was taken is compared
* with the archive. A page saved again since then goes back, or, when a newer save has its place, into the archive beside
* the copy: no save is lost.
*/
function removeArchived(pages, archive, listed) {
	const stayed = [];
	for (const { number, file } of listed) {
		const out = path.join(pages, `.${number}.clearing.${process.pid}`);
		const copy = path.join(archive, path.basename(file));
		if (!works(() => renameSync(file, out))) stayed.push(number);
		else if (sameBytes(out, copy)) works(() => remove(out));
		else {
			const place = isThere(file) ? copy.replace(/\.md$/, ".saved-later.md") : file;
			works(() => renameSync(out, place));
			stayed.push(number);
		}
	}
	return stayed;
}
/** Leaves the rows of the pages that stayed in sections.tsv, and says which pages they are. */
function keepRows(dw, record, archive, stayed) {
	const archived = path.join(archive, "sections.tsv");
	let rows;
	works(() => rows = readFileSync(archived, "latin1"));
	const kept = (rows ?? "").split("\n").filter((line) => /^[0-9]+/.test(line) && stayed.includes(Number(line.split("	", 1)[0]))).map((line) => `${line}\n`);
	const written = rows === void 0 || works(() => replaceIndex(record, Buffer.from(kept.join(""), "latin1")));
	rebuildHandbook(dw, record);
	dw.err(`dw: explain --clear: page(s) ${stayed.join(" ")} could not be removed from pages/, or were saved again meanwhile (they stay, with their sections; pages/${path.basename(archive)}/ holds every page as it was archived)\n`);
	if (written) return;
	dw.err("dw: explain --clear: sections.tsv could not be rewritten (check its permissions): it still lists the archived pages as well\n");
}
/** Stages the text beside sections.tsv and renames it into place: no reader sees half an index. */
function replaceIndex(record, rows) {
	const staged = path.join(record, `pages/.sections.tsv.${process.pid}`);
	try {
		writePrivate(staged, rows);
		installEntry(staged, path.join(record, "pages/sections.tsv"));
	} finally {
		works(() => remove(staged));
	}
}
// src/explain/clear.ts
/**
* `dw explain --clear`: removes every page of the Explainer. The Record keeps its pages in pages/cleared-<time>/, and the
* panel's sources go to explain/cleared/, where `dw` deletes nothing.
*
* Under the explainer's lock, so no page is added meanwhile. The Record's pages are archived first: when that fails nothing
* is removed, and the next page goes on counting after the last one. Dies, saying what stands where, when a step fails.
*
* @param began - The panel this command began on (`panelAtBegin`).
*/
async function clearPanel(dw, began) {
	const { explain } = dw.paths;
	mkdirSync(explain, { recursive: true });
	const lock = await holdLock(dw, path.join(explain, ".dw-lock"));
	if (!lock) throw new Exit(1);
	const staged = `${indexFile(dw)}.part.${process.pid}`;
	try {
		const refusal = panelRefusal(dw, began);
		if (refusal !== void 0) die(`explain --clear: nothing was removed: ${refusal}`);
		if (await savePending(dw) === "unsaved") die("explain --clear: nothing was removed: record the page above first, then clear again");
		if (!works(() => writeFileSync(staged, "{\"current\":0,\"pages\":[]}\n"))) die(`explain --clear: nothing was removed: the panel's index could not be written in ${explain} (check its permissions): the panel and the record keep every page`);
		M(await clearRecord(dw)).with("cleared", () => {}).with("part", () => die("explain --clear: only part of the record was cleared (see above): the panel keeps every page; clear again once what stayed can go")).with("nothing", () => die("explain --clear: nothing was removed: the panel and the record keep every page")).exhaustive();
		emptyPanel(dw, staged);
		works(() => remove(path.join(explain, "rendered.json")));
		works(() => rmSync(path.join(explain, "selections"), {
			recursive: true,
			force: true
		}));
		stampClear(dw);
		if (!notesHaveCodeLinks(dw)) await clearCode(dw);
	} finally {
		works(() => remove(staged));
		lock.release();
	}
	dw.out("explainer: every page removed\n");
}
/** Moves the pages aside and renames the empty index into place. The pages come back when the index cannot be replaced. */
function emptyPanel(dw, staged) {
	const { explain } = dw.paths;
	const pages = path.join(explain, "pages");
	const index = indexFile(dw);
	let kept;
	if (isFolder(pages)) {
		const folder = clearedFolder(dw);
		if (!works(() => {
			mkdirSync(path.dirname(folder), { recursive: true });
			renameSync(pages, folder);
		})) die(`explain --clear: the record was cleared, but the panel's pages could not be kept aside in ${explain}/cleared (check its permissions): the panel keeps them; clear again once that folder can be written`);
		kept = folder;
	}
	if (!isFolder(index) && works(() => renameSync(staged, index))) return;
	if (!(kept === void 0 || works(() => renameSync(kept, pages)))) die(`explain --clear: the record was cleared, but the panel's index (${index}) could not be replaced, and its pages are now in ${kept}: move that folder back to ${pages}, check the index's permissions, then clear again`);
	die(`explain --clear: the record was cleared, but the panel's index (${index}) could not be replaced (check its permissions): the panel keeps every page; clear again once it can be replaced`);
}
/** Dates the clear: the HUD then closes pinned Code previews also when a new page 1 comes before its next look. */
function stampClear(dw) {
	const file = path.join(dw.paths.explain, ".dw-cleared");
	if (!plainOrAbsent(file)) return;
	const stamp = `${Math.floor(dw.now() / 1e3)}-${process.pid}-${randomInt(32768)}\n`;
	works(() => replaceFile(file, stamp, 384));
}
// src/explain/rebuild.ts
/**
* `dw explain --rebuild`: builds every page again from the Markdown kept beside it, so that pages already shown take up a
* change of the template. The HUD loads the page on screen again.
*
* The code that their links point at is read afterwards, which also fills the code cache of a walkthrough made before
* there was one. Under the explainer's lock from the first look at the index to its last update: a page added meanwhile
* would else drop out of the panel.
*/
async function rebuildPages(dw) {
	const { explain } = dw.paths;
	if (!isFile(indexFile(dw))) {
		dw.out("explainer: no pages to rebuild\n");
		return 0;
	}
	const lock = await holdLock(dw, path.join(explain, ".dw-lock"));
	if (!lock) return 1;
	let snapshots = "";
	works(() => snapshots = mkdtempSync(path.join(dw.env["TMPDIR"] || tmpdir(), "dw-rebuild-")));
	const drop = () => void works(() => snapshots !== "" && rmSync(snapshots, {
		recursive: true,
		force: true
	}));
	const forget = dw.onExit(drop);
	const snapshot = (number) => path.join(snapshots, `${number}.md`);
	const rebuilt = [];
	let kept = 0;
	let failed = 0;
	try {
		try {
			if (await savePending(dw) === "unsaved" && isPending(dw)) {
				dw.err("explainer: no page was rebuilt: record the page above with dw record first, then run dw explain --rebuild again\n");
				return 1;
			}
			for (const number of sourceNumbers(explain)) {
				const panel = readPanel(dw);
				const page = listedPage(panel, number);
				if (!panel || !page || page.title === "") continue;
				const { title, section } = page;
				const source = pageSource(dw, number);
				const built = buildPage(dw, {
					number,
					title,
					section,
					source,
					current: panel.current
				});
				const notBuilt = () => {
					dw.err(`explainer: page ${number} could not be rebuilt (its HTML or the index could not be written): it keeps its previous build\n`);
					failed++;
				};
				M(built).with({ kind: "built" }, () => {
					rebuilt.push(number);
					if (snapshots !== "") works(() => copyFileSync(source, snapshot(number)));
				}).with({ kind: "markers" }, ({ problems }) => {
					dw.err(problemLines(`page ${number}`, problems));
					kept++;
				}).with({ kind: "htmlNotWritten" }, notBuilt).with({ kind: "indexNotWritten" }, notBuilt).exhaustive();
			}
		} finally {
			lock.release();
		}
		dw.out(`explainer: ${rebuilt.length} page(s) rebuilt with the current template; the page on screen is loaded again\n`);
		if (kept > 0) dw.out(`explainer: ${kept} page(s) kept their previous build: fix their markers (dw explain <file> --page N)\n`);
		if (failed > 0) dw.err(`explainer: ${failed} page(s) could not be rebuilt: run dw explain --rebuild again\n`);
		const deadline = codeDeadline(dw);
		for (const number of rebuilt) {
			const file = isFile(snapshot(number)) ? snapshot(number) : pageSource(dw, number);
			dw.out(await readCode(dw, {
				text: number,
				file,
				deadline
			}));
		}
		return failed > 0 ? 1 : 0;
	} finally {
		drop();
		forget();
	}
}
/** The numbers of the pages whose Markdown is there, in order. */
function sourceNumbers(explain) {
	let names = [];
	works(() => names = readdirSync(path.join(explain, "pages")));
	return names.filter((name) => /^[0-9]{3,9}\.md$/.test(name)).map((name) => Number(name.slice(0, -3))).toSorted((one, other) => one - other);
}
// src/explain/command.ts
/**
* `dw explain`: a page of the Explainer, or what is asked of the panel itself: in front, behind, closed, emptied, built
* again, or what the reader marked.
*
* Called by the agent. The other commands that end in a page call `showPage`.
*/
function explain(dw, args) {
	return M(explainRequest(dw, args)).with({ kind: "page" }, ({ page }) => {
		stopGate(dw);
		refuseWhenOff(dw, "dw explain", "explainer");
		return showTimed(dw, page, pagePlace(args));
	}).with({ kind: "visibility" }, ({ visibility, record }) => {
		if (visibility === "show") refuseWhenOff(dw, "dw explain --show", "explainer");
		checkBoundRecord(record, recordDir(dw));
		movePanel(dw, visibility);
		return Promise.resolve(0);
	}).with({ kind: "clear" }, async () => {
		await clearPanel(dw, panelAtBegin(dw));
		return 0;
	}).with({ kind: "clearCode" }, async () => {
		await clearCode(dw);
		dw.out("explainer: code cache removed\n");
		return 0;
	}).with({ kind: "progress" }, () => {
		printProgress(dw);
		return Promise.resolve(0);
	}).with({ kind: "rebuild" }, () => rebuildPages(dw)).exhaustive();
}
/** Shows the page, and writes into the timing log when it came on screen. */
async function showTimed(dw, page, place) {
	checkBoundRecord(page.record, recordDir(dw));
	const expectedBuild = dw.env["DW_EXPLAIN_EXPECT_BUILD"];
	const { status, build } = await showPage(dw, {
		...page,
		...expectedBuild && { expectedBuild }
	});
	await timingPageShown(dw, place, build, status);
	return status;
}
/** Asks the HUD to put the Explainer in front, behind the app's window, or away. It looks for the file. */
function movePanel(dw, visibility) {
	const file = path.join(dw.paths.explain, "visibility-request");
	if (!works(() => {
		mkdirSync(dw.paths.explain, { recursive: true });
		writeFileSync(file, visibility);
	})) die(`the Explainer was not asked to do so (${file} could not be written)`);
	if (visibility === "show") hiddenNote(dw, "the panel");
	dw.out(`explainer: ${visibility}\n`);
}
// src/lifecycle/build.ts
/**
* `dw build [--background]`: builds this version's HUD, takes away the ones no launch used for 14 days, and fetches the
* Explainer's libraries.
*
* `--background` is a session start's (hooks/hooks.json): it leaves the work to a process of its own and returns at once.
* While a HUD runs it prepares nothing: the libraries are those of the walkthrough on screen, which can be an older
* version's (issue 223), and a build of 30 s would slow it down. The next session start does it, and so do dw go and
* scripts/plugin-update.
*
* `--ahead` is that process: a HUD that comes up meanwhile keeps its libraries.
*/
async function build(dw, args) {
	const [option = ""] = args;
	if (args.length > 1 || ![
		"",
		"--background",
		"--ahead"
	].includes(option)) {
		dw.err("usage: dw build [--background]\n");
		return 2;
	}
	if (option === "--background") {
		const isReady = () => builtHud(dw) !== void 0 && librariesPresent(dw);
		if (!hudAlive(dw) && !isReady()) startBehind(dw, ["build", "--ahead"], path.join(dw.paths.home, "build.log"));
		return 0;
	}
	if (!await buildHud(dw)) return 3;
	await tidyHudPrograms(dw);
	await ensureLibraries(dw, { ahead: option === "--ahead" });
	return 0;
}
// src/term/terminal.ts
/** Types into a window by its id: no focus, no clipboard and no input method takes part. */
var SEND = `on run argv
  tell application "Terminal" to do script ((ASCII character 21) & (item 2 of argv)) in window id ((item 1 of argv) as integer)
end run
`;
/** The walkthrough's terminal of that name, whether or not its window is there. */
function terminalNamed(dw, name) {
	const folder = path.join(dw.paths.home, "term", name);
	return {
		name,
		folder,
		window: readBody(path.join(folder, "window"))
	};
}
/** Whether a command runs in it: its shell then has a child process. */
async function isBusy(dw, { folder }) {
	const shell = readBody(path.join(folder, "shell_pid"));
	if (shell === "") return false;
	return (await dw.run(dw.tools.PGREP_BIN, ["-P", shell], {
		stdout: "ignore",
		stderr: "ignore"
	})).status === 0;
}
/**
* Whether its window is still open. Asked only of a Terminal that runs: the question itself would start the app.
*
* `-a`: macOS's pgrep leaves out its own ancestors, and the agent itself runs inside Terminal.
*/
async function isOpen(dw, { window }) {
	if ((await dw.run(dw.tools.PGREP_BIN, ["-axq", "Terminal"], {
		stdout: "ignore",
		stderr: "ignore"
	})).status !== 0) return false;
	return await tell(dw, `return id of window id ${window}`) !== void 0;
}
/** Ends the command for a terminal that was never opened, or whose window the user has closed. */
async function requireOpen(dw, terminal) {
	requireRecord(terminal);
	if (await isOpen(dw, terminal)) return;
	die(`walkthrough terminal '${terminal.name}' (w-${terminal.window}) no longer exists (closed?): run dw term open again`);
}
/** Ends the command for a terminal that was never opened. */
function requireRecord({ name, window }) {
	if (window === "") die(`no walkthrough terminal '${name}': run dw term open first`);
}
/** The lines on its screen and above it that are not blank. */
async function linesOf(dw, { window }) {
	return (await tell(dw, `return history of (first tab of window id ${window})`) ?? "").split("\n").filter((line) => line.trim() !== "");
}
/** Asks Terminal one thing. Undefined when it answers with an error. */
async function tell(dw, request) {
	const script = `tell application "Terminal" to ${request}`;
	const { status, stdout } = await dw.run("osascript", ["-e", script], { stderr: "ignore" });
	return status === 0 ? stdout.replace(/\n+$/, "") : void 0;
}
/**
* Types a line and Return into the terminal. False when its window cannot be reached.
*
* Control-U goes first: what already stands on the prompt line, which the user may have typed, never merges with it.
*/
async function send(dw, { window }, line) {
	return (await withInput(dw, () => dw.run("osascript", [
		"-",
		window,
		line
	], {
		input: SEND,
		stdout: "ignore"
	}))).status === 0;
}
// src/term/command.ts
/** The shells a terminal can have. */
var SHELL = /(?:^|[-/])(?:fish|zsh|bash|sh)$/;
/**
* `dw term open|run|check|text|close [-n NAME] …`: a window of the Terminal for the walkthrough, whose commands never hold
* the session up.
*/
async function term(dw, args) {
	const { sub, name, rest } = termArguments(args);
	const terminal = terminalNamed(dw, name);
	switch (sub) {
		case "open": return open(dw, terminal, rest[0] || dw.env["PWD"] || process.cwd());
		case "run": return runLine(dw, terminal, rest.join(" "));
		case "check": return check(dw, terminal, rest);
		case "close": return close(dw, terminal, "asked");
		case "text": {
			await requireOpen(dw, terminal);
			const lines = await linesOf(dw, terminal);
			dw.out(lastLines(lines, count(rest[0], 20)));
			return 0;
		}
		default: return die("usage: dw term open|run|check|text|close [-n NAME] ...");
	}
}
function termArguments([sub = "", ...rest]) {
	if (rest[0] !== "-n") return {
		sub,
		name: "main",
		rest
	};
	return {
		sub,
		name: rest[1] || die("-n needs a name"),
		rest: rest.slice(2)
	};
}
var count = (text, standard) => {
	if (!text) return standard;
	return /^[0-9]+$/.test(text) ? Number(text) : die("usage: dw term check [-n NAME] [SECONDS] [LINES] | dw term text [-n NAME] [LINES]");
};
var lastLines = (lines, most) => (most === 0 ? [] : lines.slice(-most)).map((line) => `${line}\n`).join("");
/**
* Opens a window, has its shell write the exit status of every command into a file, and goes to the folder.
*
* The status is read from the shell itself, instead of being guessed from a prompt's theme.
*/
async function open(dw, { name, folder }, start) {
	await gate(dw);
	mkdirSync(folder, { recursive: true });
	yieldToUser(dw);
	const script = "tell application \"Terminal\" to do script \"\"";
	const opened = await withInput(dw, () => dw.run("osascript", ["-e", script], { stderr: "pipe" }));
	const said = `${opened.stdout}${opened.stderr}`.trimEnd();
	if (opened.status !== 0) die(`cannot drive Terminal.app (grant Automation permission): ${said}`);
	const [, window] = /window id ([0-9]+)/.exec(said) ?? [];
	if (window === void 0) die(`unexpected answer from Terminal: ${said}`);
	writeFileSync(path.join(folder, "window"), `${window}\n`);
	await dw.sleep(1200);
	yieldToUser(dw);
	const tty = await tell(dw, `return tty of (first tab of window id ${window})`) ?? "";
	const pid = await shellOn(dw, tty.replace(/^\/dev\//, ""));
	if (pid === void 0) die(`no shell found on ${tty}`);
	writeFileSync(path.join(folder, "shell_pid"), `${pid}\n`);
	const shell = path.basename((await processField(dw, "comm", pid)).replace(/^-/, ""));
	const hook = statusHook(shell, path.join(folder, "status"));
	yieldToUser(dw);
	const line = [
		`cd ${quoted(start)}`,
		...hook === "" ? [] : [hook],
		"clear"
	].join("; ");
	await send(dw, {
		name,
		folder,
		window
	}, line);
	await dw.sleep(800);
	await fitWindow(dw, `w-${window}`);
	const installed = hook === "" ? "" : " (exit-status hook installed)";
	dw.out(`terminal[${name}]: w-${window} ${tty} shell=${shell} pid=${pid}${installed}\n`);
	if (hook === "") dw.out(`note: unknown shell '${shell}': term check can report finished/running but not the exit status\n`);
	return 0;
}
/** The first shell that runs on a tty. */
async function shellOn(dw, tty) {
	const { stdout } = await dw.run("ps", [
		"-t",
		tty,
		"-o",
		"pid=,comm="
	]);
	for (const line of stdout.split("\n")) {
		const [pid, command = ""] = line.trim().split(/\s+/);
		if (pid && SHELL.test(command)) return pid;
	}
}
/** The line that has a shell write each command's exit status into a file; '' for a shell `dw` does not know. */
function statusHook(shell, file) {
	return {
		fish: `function __dw_status --on-event fish_postexec; echo $status > ${file}; end`,
		zsh: `__dw_status() { echo $? > ${file} }; precmd_functions=(__dw_status $precmd_functions)`,
		bash: `PROMPT_COMMAND='echo $? > ${file};'"\${PROMPT_COMMAND:-}"`
	}[shell] ?? "";
}
/** A path as one word of fish, zsh and bash. */
var quoted = (text) => text.replace(/[^\p{L}\p{M}\p{N}_./:=@%+~-]/gu, "\\$&").replace(/^~/, "\\~");
/** Starts a command and gives back at once. */
async function runLine(dw, terminal, line) {
	if (line === "") die("usage: dw term run [-n NAME] \"<command>\"");
	await gate(dw);
	await requireOpen(dw, terminal);
	if (await isBusy(dw, terminal)) die(`terminal '${terminal.name}' is busy with a running command: dw term check`);
	await fitWindow(dw, `w-${terminal.window}`);
	yieldToUser(dw);
	markAction(dw);
	remove(path.join(terminal.folder, "status"), path.join(terminal.folder, "journaled"));
	writeFileSync(path.join(terminal.folder, "last_cmd"), line);
	if (!await send(dw, terminal, line)) die(`could not reach Terminal window ${terminal.window}`);
	journal(dw, `\`$ ${line}\``);
	dw.out(`started: ${line}\n`);
	return 0;
}
/**
* Says how the last command stands: OK (0), FAILED (1), RUNNING (2), or finished without a status (3).
*
* It looks for the seconds it was given alone, twice a second: a long command is checked again later.
*/
async function check(dw, terminal, [wait, most]) {
	const looks = count(wait, 8) * 2;
	const tail = count(most, 12);
	await requireOpen(dw, terminal);
	const line = readBody(path.join(terminal.folder, "last_cmd"));
	const file = path.join(terminal.folder, "status");
	for (let look = 0; look < looks; look++) {
		if (!await isBusy(dw, terminal) && isFile(file)) break;
		await dw.sleep(500);
	}
	const found = outputOf(line, await linesOf(dw, terminal));
	const lines = found.length === 0 ? [""] : found;
	if (await isBusy(dw, terminal)) {
		dw.out(`${lastLines(lines, 5)}⏳ RUNNING: ${line}\n`);
		return 2;
	}
	dw.out(lastLines(lines, tail));
	if (!isFile(file)) {
		dw.out("❓ finished, but no exit status was recorded: read the output above\n");
		return 3;
	}
	const status = readBody(file).replace(/[^0-9]/g, "");
	const journaled = path.join(terminal.folder, "journaled");
	if (!isFile(journaled)) {
		touch(journaled);
		journal(dw, status === "0" ? "  → OK (exit 0)" : `  → FAILED (exit ${status})`);
	}
	if (status === "0") {
		dw.out(`✅ OK (exit 0): ${line}\n`);
		return 0;
	}
	dw.out(`❌ FAILED (exit ${status}): ${line}\n`);
	return 1;
}
/** The lines from the last one that shows the command; all of them when no command was sent. */
function outputOf(command, lines) {
	if (command === "") return [...lines];
	const [first] = command.split("\n").filter((line) => line.trim() !== "");
	const at = lines.findLastIndex((line) => line.includes(first ?? command));
	return at === -1 ? [] : lines.slice(at);
}
/**
* Closes the terminal's window and forgets it. One that the user has closed already is only forgotten: its record would
* answer every later dw clear with "no longer exists".
*
* @param why - `clearing` for dw clear, which closes nothing without a demonstration.
*/
async function close(dw, terminal, why) {
	const { name, folder, window } = terminal;
	const inDemonstration = dw.call.demonstration !== "";
	if (why === "asked" || inDemonstration) await gate(dw);
	requireRecord(terminal);
	const forget = () => rmSync(folder, {
		recursive: true,
		force: true
	});
	if (!await isOpen(dw, terminal)) {
		forget();
		dw.out(`terminal '${name}' was already closed: its record is removed\n`);
		return 0;
	}
	if (await isBusy(dw, terminal)) die(`terminal '${name}' is still running a command`);
	if (why === "clearing" && !inDemonstration) {
		dw.out(`terminal '${name}' stays open. You can close it in Terminal.\n`);
		return 0;
	}
	if (!inDemonstration) die(`outside a demonstration. First run ${ACT_FORM}`);
	yieldToUser(dw);
	await withInput(dw, () => tell(dw, `close window id ${window}`));
	forget();
	dw.out(`closed terminal '${name}'\n`);
	return 0;
}
/**
* What `dw term` does with the demonstration: a check hands the Mac back, a text is only read.
*
* A window that the user has closed is forgotten without a demonstration (issue 93). Called by the dispatcher.
*/
async function termDemonstration(dw, args) {
	const [sub] = args;
	if (sub === "open" || sub === "run") return "acts";
	if (sub === "check") return "ends";
	if (sub !== "close") return "none";
	stopGate(dw);
	const terminal = terminalNamed(dw, termArguments(args).name);
	return terminal.window !== "" && !await isOpen(dw, terminal) ? "none" : "acts";
}
/** The walkthrough's terminals, by their names. */
function terminals(dw) {
	const folder = path.join(dw.paths.home, "term");
	let names = [];
	works(() => names = readdirSync(folder).toSorted());
	return names.filter((name) => !name.startsWith(".") && isFolder(path.join(folder, name))).map((name) => terminalNamed(dw, name));
}
/**
* Whether dw clear has a window to close, which only a demonstration may do: one that is open, with no command running.
*
* Not once no HUD is there to show it: the window then stays open for the user. Called by the dispatcher's look at dw
* clear, for `closesTerminal`.
*/
async function terminalNeedsDemonstration(dw) {
	if (closeNeedsWalkthrough(dw)) return false;
	for (const terminal of terminals(dw)) if (await isOpen(dw, terminal) && !await isBusy(dw, terminal)) return true;
	return false;
}
/**
* Closes the walkthrough's idle terminals, for dw clear. Gives 0, or the status of Stop (130) and of typing or a message
* (75), which end the whole command: the HUD then stays. A terminal that is busy stays open and holds nothing up.
*
* Called without bridge.lock, before the HUD is asked to quit.
*/
async function clearTerminals(dw) {
	for (const terminal of terminals(dw)) {
		let said = "";
		const note = (text) => void (said += text);
		const status = await contained(() => close({
			...dw,
			out: note,
			err: note
		}, terminal, "clearing"), note);
		dw.out(said.replace(/^(?=.)/gm, "  "));
		if (status === 75 || status === 130) return status;
	}
	return 0;
}
// src/windows/desktopSession.ts
/** The name `dw` gives its sessions of agent-desktop. */
var NAME = "desktop-walkthrough";
/**
* The id of a session: run-<ms>-<pid>-<n>, the pid being the process that ran session start (agent-desktop 1.4.1, checked
* in the VM on 2026-12-22).
*/
var ID = /^run-([0-9]+)-([0-9]+)-[0-9]+$/;
/** How long the list of sessions, and each end of one, may take. */
var CLEAN_UP_MS = 5e3;
var sessionFile = (dw) => path.join(dw.paths.home, "ad_session");
/** How long a session start has: `DW_AD_SESSION_LIMIT` in whole seconds from 1 to 10, else 10, as the HUD has for its first heartbeat. */
function limitOf$1(dw) {
	const asked = dw.env["DW_AD_SESSION_LIMIT"] ?? "";
	return /^(?:[1-9]|10)$/.test(asked) ? Number(asked) : 10;
}
/**
* Starts the walkthrough's session of agent-desktop, which draws the cursor overlay, and keeps its id for `desktop`.
*
* Why it has a limit: a start waits for this while it holds bridge.lock, and an agent-desktop that never answered held dw
* go, and with it dw end and dw step, for good (issue 191). At the limit the program goes with everything it started, and
* the sessions it had made are ended: their overlay would stay on screen with no id that dw end knows (issue 208). The
* same when a signal ends `dw` meanwhile. An id it had printed before stays the walkthrough's, for dw end.
*
* Called by a start, beside the launch of the HUD.
*/
async function startDesktopSession(dw) {
	const began = Math.floor(dw.now() / 1e3) * 1e3;
	const processes = /* @__PURE__ */ new Set();
	const forget = dw.onExit(async () => {
		if (processes.size > 0) await endSessionsOf(dw, processes, began);
	});
	const { stdout, ended } = await dw.run(dw.tools.AGENT_DESKTOP_BIN, [
		"session",
		"start",
		"--cursor",
		"--name",
		NAME
	], {
		stderr: "ignore",
		limitMs: limitOf$1(dw) * 1e3,
		beforeEnd: (pid) => {
			for (const one of [pid, ...groupMembers(pid)]) processes.add(one);
		}
	});
	const id = textOf(fieldsOf(answerOf(stdout)?.["data"])["session_id"]);
	if (id !== "") works(() => writeFileSync(sessionFile(dw), `${id}\n`));
	if (ended === void 0) {
		if (processes.size === 0) forget();
		return {
			kind: "answered",
			id
		};
	}
	const others = await endSessionsOf(dw, processes, began, id);
	forget();
	return {
		kind: "late",
		id,
		others
	};
}
/**
* Ends the open sessions that the processes of one start made, but KEPT. A session of another start, of another state
* folder, stays: its id carries another pid, or it is older. So does one whose id has another form: nothing tells whose it
* is.
*/
async function endSessionsOf(dw, processes, began, kept = "") {
	const listed = await bounded(dw, ["session", "list"], "");
	const answer = didIt(listed) ? answerOf(listed.stdout) : void 0;
	if (answer === void 0) return "open";
	const { sessions } = fieldsOf(answer["data"]);
	const open = (Array.isArray(sessions) ? sessions : []).map(fieldsOf).filter((one) => one["name"] === NAME && (one["ended_at"] ?? null) === null).map((one) => textOf(one["session_id"]));
	const own = open.filter((id) => {
		const [, at, pid] = ID.exec(id) ?? [];
		return at !== void 0 && id !== kept && Number(at) >= began && processes.has(Number(pid));
	});
	if (own.length === 0) return open.some((id) => !ID.test(id)) ? "open" : "none";
	let left = "ended";
	for (const id of own) {
		await bounded(dw, ["cursor-overlay", "disable"], id);
		if (!didIt(await bounded(dw, ["session", "end"], id))) left = "open";
	}
	return left;
}
function bounded(dw, args, session) {
	return dw.run(dw.tools.AGENT_DESKTOP_BIN, args, {
		stderr: "ignore",
		limitMs: CLEAN_UP_MS,
		...session !== "" && { env: { AGENT_DESKTOP_SESSION: session } }
	});
}
var didIt = ({ status, ended }) => status === 0 && ended === void 0;
/**
* Ends the walkthrough's session, its cursor overlay first.
*
* Why: a process of the session draws the overlay and outlives the HUD and `dw`. A session that was replaced without an end
* kept its arrow and label on screen: seven of them after one day of resumes. Called before a start's own session, and by dw
* end.
*/
async function endDesktopSession(dw) {
	if (readBody(sessionFile(dw)) === "") return;
	await desktop(dw, ["cursor-overlay", "disable"], {
		stdout: "ignore",
		stderr: "ignore"
	});
	await desktop(dw, ["session", "end"], {
		stdout: "ignore",
		stderr: "ignore"
	});
	works(() => remove(sessionFile(dw)));
}
/** The report's line for a session start that its limit ended (issue 208). Called by dw go and dw start. */
function lateSessionLine(dw, { id, others }) {
	const limit = `${limitOf$1(dw)} s`;
	const mayBeOpen = "it made may still be open (agent-desktop session list shows it)";
	return `session:  ${(() => {
		if (id !== "") return `${id}, but agent-desktop's session start did not finish within ${limit}: dw end ends it${others === "open" ? `, and another session ${mayBeOpen}` : ""}`;
		return M(others).with("none", () => `agent-desktop did not start within ${limit}`).with("ended", () => `agent-desktop did not start within ${limit} (the session it made was ended)`).with("open", () => `agent-desktop did not start within ${limit}, and a session ${mayBeOpen}`).exhaustive();
	})()}. Fix: run dw doctor.`;
}
// src/lifecycle/leftovers.ts
/** What belongs to one walkthrough alone. A start and an end both take it away. */
var OF_A_WALKTHROUGH = [
	"typing",
	"mirror-suspend",
	"quit",
	"step",
	"place.json",
	"go-report",
	"go-notice",
	"go-checks",
	"go-rules",
	"note-granted",
	"surfaces-told",
	".surfaces-told.*",
	"bridge/acting",
	"bridge/annotate",
	"bridge/annotate-shown",
	"bridge/side-questions.jsonl",
	"bridge/side-answer.json",
	"bridge/side-answer.json.part",
	"bridge/side-window-*",
	"bridge/side-spoken.json",
	"bridge/side-spoken.json.part",
	"side-typing",
	"bridge/held-for-question.*",
	"ask.json",
	"ask-waiter",
	"ask-answer.*",
	".ask-pressed.json",
	"ask-step-file",
	"explain/note.json",
	"explain/note-shown.json",
	"explain/kept",
	"explain/steps",
	"activity-action",
	"activity-narration"
];
/** The panel of the walkthrough before a start, and what the HUD and the Bridge kept beside it: the HUD would open its last page. */
var PANEL_BEFORE_A_START = [
	"bridge/demonstration-shown",
	"bridge/idle-since",
	"bridge/status-card",
	"bridge/answered.json",
	"explain/pages",
	"explain/index.json",
	"explain/rendered.json",
	"explain/rendered",
	"explain/selections",
	"explain/on-screen",
	"explain/progress.json",
	"explain/.recording",
	"explain/aside",
	"keycast"
];
/** What the Bridge of the walkthrough before a start wrote: its deliveries that failed, and every session's place (issues 105, 140). */
var BRIDGE_BEFORE_A_START = [
	"bridge/state.json",
	"bridge/ack",
	"bridge/tool-running",
	"bridge/inbox-failed.json",
	"bridge/inbox.cursor.*.json",
	"bridge/control.cursor.*.json",
	"bridge/lift.cursor.*.json"
];
/** What says that a walkthrough runs, and whose it is. */
var AT_AN_END = [
	"hud.pid",
	"owner.pid",
	"chat_window",
	"hud-closed-by-user",
	"hud-hidden",
	"bridge/owner",
	"bridge/watch.gen",
	"bridge/tool-running",
	"explain/images/pause-*.png"
];
/**
* Takes files and folders of the state folder away, whether or not they are there, and says each that stays: the next
* walkthrough could take it for its own. It ends no command.
*/
function takeAway(dw, names) {
	for (const place of names.flatMap((name) => placesOf(path.join(dw.paths.home, name)))) {
		if (works(() => rmSync(place, {
			recursive: true,
			force: true
		}))) continue;
		if (isThere(place)) dw.err(`dw: ${place} could not be removed\n`);
	}
}
/** The path, or for a name with a `*` every file that has such a name. */
function placesOf(place) {
	const [before, after] = path.basename(place).split("*");
	if (before === void 0 || after === void 0) return [place];
	const folder = path.dirname(place);
	let names = [];
	works(() => names = readdirSync(folder));
	return names.filter((name) => name.startsWith(before) && name.endsWith(after) && name.length > before.length).map((name) => path.join(folder, name));
}
// src/lifecycle/end.ts
var KEEP_DEBUG = "--keep-debug";
/** `dw end [--keep-debug]`: ends the walkthrough. */
function end(dw, [option = ""]) {
	return endWalkthrough(dw, option === KEEP_DEBUG ? "keepDebug" : "end");
}
/** `dw clear`: closes the walkthrough's idle terminals, then ends it. */
function clear(dw) {
	return endWalkthrough(dw, "clear");
}
/**
* What an end does with the demonstration. The close of a Debug browser or a terminal can change the focus, so it needs one
* before anything ends; without either it needs none. Called by the dispatcher.
*/
function endNeeds(dw, args) {
	if (args.length > 0) {
		if (args.length !== 1 || args[0] !== KEEP_DEBUG) die("usage: dw end [--keep-debug]");
		return "none";
	}
	return debugBrowserRuns(dw) ? "closesBrowser" : "none";
}
/** The same for dw clear. */
async function clearNeeds(dw) {
	if (debugBrowserRuns(dw)) return "closesBrowser";
	return await terminalNeedsDemonstration(dw) ? "closesTerminal" : "none";
}
var bridgeLock = (dw) => path.join(dw.paths.bridge, "bridge.lock");
/**
* Ends the walkthrough: its Debug sessions, its HUD and agent-desktop's session, and everything that names it.
*
* Ends with 1 when something could not be cleaned up, which is said, and the walkthrough ends all the same. 75 and 130 are
* the user's: they type, or pressed Stop, while a browser or a terminal was to close; the walkthrough then goes on.
*/
async function endWalkthrough(dw, way) {
	mkdirSync(dw.paths.bridge, { recursive: true });
	const debug = way === "keepDebug" || !hasDebugState(dw) ? "none" : await endDebug(dw);
	if (typeof debug === "number") return debug;
	let lock = await holdLock(dw, bridgeLock(dw));
	if (!lock) {
		if (debug !== "none") dw.err("dw: dw debug end ran (see above), but the walkthrough was not ended: run dw end again\n");
		return 1;
	}
	try {
		const refusal = refusalOfAnother(dw);
		if (refusal !== void 0) {
			dw.err(`${refusal}\n`);
			return 2;
		}
		if (way === "keepDebug" && ownerOfAnother(dw) !== void 0 && !ownerProcess(dw).letGo) die("Run dw end --keep-debug in the owning session.");
		if (way === "clear") {
			const names = () => `${bridgeWord(dw, "owner")} ${bridgeWord(dw, "watch.gen")}`;
			const closing = names();
			lock.release();
			const status = await clearTerminals(dw);
			if (status !== 0) return status;
			lock = await holdLock(dw, bridgeLock(dw));
			if (!lock) return 1;
			if (names() !== closing) {
				dw.err("dw: the walkthrough changed while closing Terminal windows. Left the current walkthrough running.\n");
				return 75;
			}
		}
		if (dw.call.demonstration !== "") yieldToUser(dw);
		const isClean = await dismantle(dw);
		lock.release();
		sayEnded(dw, way);
		return isClean && debug !== "failed" ? 0 : 1;
	} finally {
		lock?.release();
	}
}
/** Why a call of another session may not end this walkthrough; undefined when it may. A call of no session ends whatever runs. */
function refusalOfAnother(dw) {
	const owner = ownerOfAnother(dw);
	if (dw.session === "" || owner === void 0) return void 0;
	const process = ownerProcess(dw);
	return process.letGo ? void 0 : anotherSessionRefused("end", "this command", owner, process);
}
/** Whether dw debug left anything of this walkthrough: its count of Pauses and the Note's place outlive the last session. */
function hasDebugState(dw) {
	return [
		"sessions.json",
		"browser.json",
		"counter.json",
		"layout.json"
	].some((name) => isFile(path.join(dw.paths.home, "debug", name)));
}
/**
* Ends the Debug sessions and the Debug browser: a program left paused would hang its page or its request after the
* walkthrough. A number is the status of an end that may not go on.
*
* bridge.lock is taken and let go before that: a lock another `dw` holds ends dw end here, and held across the IDE's calls,
* minutes at worst, it would keep every other command and the Bridge waiting.
*/
async function endDebug(dw) {
	const look = await underLock(dw, bridgeLock(dw), {}, () => ({ refusal: refusalOfAnother(dw) }));
	if (!look) return 1;
	if (look.refusal !== void 0) {
		dw.err(`${look.refusal}\n`);
		return 2;
	}
	const status = await endDebugSessions(dw);
	if (status === 0) return "ended";
	if (status === 75 || status === 130) return status;
	if (debugBrowserRuns(dw)) dw.err(`dw: dw debug end could not end everything (see above). The walkthrough will end.\n${DEBUG_CLOSE_RETRY}\n`);
	else dw.err("dw: dw debug end could not end everything (see above): the walkthrough ends all the same; run dw debug end again\n");
	return "failed";
}
/** Takes the walkthrough apart, under bridge.lock. False when something of it stayed, which was said. */
async function dismantle(dw) {
	let isClean = true;
	const record = recordDir(dw);
	endDemonstration(dw);
	timingArchive(dw);
	takeAway(dw, ["explain/.walkthrough", "record_dir"]);
	if (!await savePendingAtEnd(dw)) isClean = false;
	if (record !== void 0) journalTo(dw, record, "■ ウォークスルーを終了");
	if (hudAlive(dw)) await quitHud(dw, 3e3);
	const flow = path.join(dw.paths.home, "flow.txt");
	if (!works(() => remove(flow))) {
		isClean = false;
		dw.err(`dw: cannot remove ${flow}. Unlock the file or restore permission to remove it, then run dw end again\n`);
	}
	takeAway(dw, [...OF_A_WALKTHROUGH, ...AT_AN_END]);
	if (!clearShots(dw)) isClean = false;
	await clearCode(dw);
	await endDesktopSession(dw);
	return isClean;
}
function sayEnded(dw, way) {
	if (way === "clear") {
		dw.out("ended: HUD closed, agent-desktop session ended\ncleared: walkthrough panels closed. Edited files and other app windows stay as they are.\n");
		return;
	}
	dw.out("ended: HUD closed, agent-desktop session ended. Windows from 'dw term open' stay open. You can close them in Terminal.\n");
	if (way !== "keepDebug") return;
	dw.out("Debug sessions and browser left unchanged. A paused program can still be waiting. Check dw debug status and resume it in the IDE.\n");
}
// src/record/names.ts
/**
* Whether a text can be the name of a Record: one folder name with no leading dot and no control character, as a line
* break would split every list of Records (issue 207). Called by dw go, dw start and dw record before they write.
*/
function isRecordName(name) {
	return name !== "" && !name.startsWith(".") && !name.includes("/") && !/\p{Cc}/u.test(name);
}
/** A name for a message, with a `?` for each control character. */
var printableName = (name) => name.replace(/\p{Cc}/gu, "?");
/** A pages/ that cannot be listed hides whatever pages it holds (issue 207). */
function hidesPages(record) {
	const pages = path.join(record, "pages");
	return isFolder(pages) && !works(() => accessSync(pages, constants$1.R_OK | constants$1.X_OK));
}
/**
* Why the folder of that name cannot be given to a new walkthrough: it holds pages, and each new page would take the
* place of its page of that number (issue 169). Undefined when it can.
*
* A page counts also when no list holds it, and when a `dw` left it set aside (the next save puts it back under its
* number) or half cleared. dw go takes up a whole Record, its pages and journal.md, and refuses pages without a journal;
* dw start under a name and dw record refuse any folder that holds pages. After dw end, the walkthrough's own Record is
* named as such to dw record. Called by dw go before it builds, by dw start before the build and again under its locks,
* and by dw record under its locks.
*
* @param verb - The word after `dw` in the message, when it is not the command: dw go starts through dw start.
*/
function folderTaken(dw, name, command, verb = command) {
	const record = path.join(dw.paths.records, name);
	const hasJournal = isFile(path.join(record, "journal.md"));
	if (command === "go" && hasJournal) return void 0;
	if (hidesPages(record)) return `dw ${verb}: ${record}/pages cannot be listed. Fix: check its permissions, or use another name.`;
	if (!holdsAnyPage(dw, record)) return void 0;
	const word = shellWord(name);
	if (command === "record") {
		const last = readWord(path.join(dw.paths.home, "last_record"));
		return recordDir(dw) === void 0 && isSamePlace(record, last) ? `dw record: ${record} is the Record of the walkthrough that ended. Fix: run dw go ${word} to take it up, or choose another name (dw records lists the names in use).` : `dw record: ${record} holds the pages of another walkthrough. Fix: choose another name (dw records lists the names in use).`;
	}
	return hasJournal ? `dw ${verb}: ${record} is a Record with pages. Fix: run dw go ${word} to take it up, or use another name.` : `dw ${verb}: ${record} holds pages but no journal.md. Fix: put its journal.md back and run dw go ${word}, or use another name.`;
}
function holdsAnyPage(dw, record) {
	if (recordPages(dw, record, { quiet: true }).length > 0 || oddEntry(record)) return true;
	return pageNames(record).some((name) => /^\.[0-9][^]*\.(?:aside|clearing)\./.test(name));
}
/**
* Whether a Record can be taken up as it is; false when not, with the reason and the fix said.
*
* The panel would come back without an entry that no list holds, and a new page could take its number (issue 207). A page
* that a `dw` left set aside is put back first, under the Record's lock; one that stays aside ends the resume (issue 206).
* Called by dw start for a resume, under bridge.lock and the explainer's lock, before anything ends.
*/
async function recordReady(dw, record) {
	const again = `then run dw go ${shellWord(path.basename(record))} again.`;
	const refuse = (line) => {
		dw.err(`${line}\n`);
		return false;
	};
	if (!isFile(path.join(record, "journal.md"))) return refuse(`dw: ${record} is no Record any more (another dw named it anew, or it was moved): nothing was started. dw records lists the names in use.`);
	if (!pagesWritable(dw, record)) return false;
	if (hidesPages(record)) return refuse(`dw go: ${record}/pages cannot be listed. Fix: check its permissions, ${again}`);
	const odd = oddEntry(record);
	if (odd) return refuse(`dw go: page ${odd.number} in ${record}/pages is ${odd.what}, and the panel would come back without it. Fix: rename or remove it, ${again}`);
	if (asideLeft(record) === void 0) return true;
	const lock = await holdLock(dw, path.join(record, "pages/.dw-lock"));
	if (!lock) return false;
	sweepRecord(dw, record);
	lock.release();
	const left = asideLeft(record);
	if (left === void 0) return true;
	return refuse(`dw go: ${record}/pages holds a page a dw set aside (${left}) that could not be put back under its number. Fix: rename it to NN-<title>.md, ${again}`);
}
/**
* Says where `dw` keeps a page that the Record could not take, as long as no page of the Record holds its text: dw end may
* have asked for this very dw record to save it, before a dw go kept it aside (issue 214).
*
* Nothing is refused for it, as it is safe there. Called by dw record for the name it was given, refused or not.
*/
function sayKeptPages(dw, record) {
	for (const mark of keptMarks(path.join(dw.paths.explain, "cleared"))) {
		const of = firstLine$1(mark);
		if (of === "" || of !== record && !isSamePlace(of, record)) continue;
		const kept = mark.slice(0, -7);
		if (recordPages(dw, record, { quiet: true }).some(({ file }) => sameBytes(kept, file))) continue;
		dw.err(`dw record: a page shown for ${record} is not in it: dw kept it in ${kept}. ${keptPageBack(kept, record)}\n`);
	}
}
/** The names in a folder, in order; none when it cannot be listed. */
function namesIn(folder) {
	let names = [];
	works(() => names = readdirSync(folder));
	return names.toSorted();
}
/** The files beside the kept pages that name their Records. */
function keptMarks(cleared) {
	return namesIn(cleared).filter((folder) => folder.startsWith("pages-")).flatMap((folder) => namesIn(path.join(cleared, folder)).map((name) => path.join(cleared, folder, name))).filter((file) => /^[0-9][^]*\.md\.record$/.test(path.basename(file)));
}
// src/explain/restore.ts
/**
* Puts the pages of a Record back into the Explainer under their numbers, the newest one current, with what the reader had
* marked as read.
*
* A page that cannot be built, as its audience markers do not pair, shows a stand-in under its number that says so: no new
* page takes the number, which would replace the page in the Record. Called by a start for dw resume, on an empty panel
* under the explainer's lock, before the HUD starts: it takes the pages that are there at its launch for read, and leaves
* the panel open or closed.
*/
async function restorePanel(dw, record) {
	await ensureLibraries(dw);
	const { explain } = dw.paths;
	mkdirSync(path.join(explain, "pages"), { recursive: true });
	replaceFile(indexFile(dw), EMPTY_INDEX);
	const sections = sectionsOf(dw, record);
	const restored = {
		pages: [],
		last: 0,
		build: ""
	};
	for (const page of recordPages(dw, record)) {
		const { number } = page;
		const build = randomUUID();
		if (restorePage(dw, record, page, sections, build)) restored.pages.push(number);
		else dw.err(`dw: resume: page ${number} shows a stand-in until its markers are fixed (dw explain <file> --page ${number})\n`);
		restored.last = number;
		restored.build = build;
	}
	const progress = path.join(record, "progress.json");
	if (isFile(progress)) works(() => copyFileSync(progress, path.join(explain, "progress.json")));
	return restored;
}
/** The Record's sections and given titles, read once: without them the pages come back under their own headings. */
function sectionsOf(dw, record) {
	const file = path.join(record, "pages/sections.tsv");
	const found = readPlain(file);
	if (found.kind === "notPlain" || found.kind === "unreadable") dw.err(`dw: resume: ${file} is not a plain file or cannot be read: the pages come back without their sections and given titles\n`);
	return parseSections(found.kind === "read" ? found.bytes.toString("utf8") : "");
}
/** Builds one page of the Record in the panel. False when a stand-in has its place. */
function restorePage(dw, record, { number, file }, sections, buildId) {
	const source = pageSource(dw, number);
	const isCopied = works(() => copyFileSync(file, source));
	const over = stackedOver(record, sections, number);
	const page = {
		number,
		title: recordedTitle({
			number,
			file,
			text: readText(file) ?? ""
		}, sections, "hud"),
		section: sections.get(number)?.section ?? "",
		source,
		current: number,
		buildId,
		...over && { over }
	};
	if (isCopied) {
		const { kind, problems } = buildPage(dw, page);
		if (kind === "built") return true;
		dw.err(problemLines(`page ${number}`, problems));
	}
	showStandIn(dw, page);
	return false;
}
/** Shows what is wrong in the place of a page. Its title is in the index alone: a given one may hold a marker itself. */
function showStandIn(dw, page) {
	const { number, title, section } = page;
	const standIn = path.join(dw.paths.explain, "pages", `.stand-in.${process.pid}`);
	const text = `# ${numberedTitle(number)}

このページは、目印（\`<!-- hud-only -->\` など）の対応が崩れているため表示できません。直したページを \`dw explain <file> --page ${number}\` で表示し直します。
`;
	const isShown = works(() => writeFileSync(standIn, text)) && buildPage(dw, {
		...page,
		source: standIn
	}).kind === "built";
	works(() => remove(standIn));
	if (!isShown) works(() => listPage(dw, {
		number,
		title,
		section
	}, number));
}
/**
* Puts the pictures of the Record's Pauses back into the Explainer, whose copies dw end removed: the HUD draws the page it
* finds at its launch.
*
* No link is followed, neither a picture nor images/ itself, and nothing that stands at the destination is written over or
* written through. A picture that could not be copied leaves no part, so the next resume tries it again. Called by a start
* for dw resume, under bridge.lock: before that a dw end that still held it would remove them again.
*/
function restorePictures(dw, record) {
	const from = path.join(record, "images");
	const to = path.join(dw.paths.explain, "images");
	let names = [];
	if (!isLink(from)) works(() => names = readdirSync(from).toSorted());
	let failed = 0;
	for (const name of names.filter((one) => /^pause-.*\.png$/.test(one))) {
		const [picture, place] = [path.join(from, name), path.join(to, name)];
		if (!isFile(picture) || isLink(picture) || isThere(place)) continue;
		if (!isLink(to) && works(() => mkdirSync(to, { recursive: true })) && works(() => copyFileSync(picture, place))) continue;
		if (!isLink(to)) works(() => remove(place));
		failed++;
	}
	if (failed === 0) return;
	dw.err(`dw: ${failed} of the Pauses' pictures could not be put back into the Explainer (${to}): their pages show no picture\n`);
}
/**
* Reads the code that the links of the restored pages point at, all of them within one limit.
*
* Called once the HUD is up, which waits for none of it: by dw resume, and behind dw go.
*
* @param generation - The code cache's as the walkthrough started: cleared since, nothing is read.
*/
async function readRestoredCode(dw, pages, generation) {
	const deadline = codeDeadline(dw);
	for (const number of pages) {
		const file = pageSource(dw, number);
		dw.out(await readCode(dw, {
			text: number,
			file,
			deadline,
			...generation !== void 0 && { generation }
		}));
	}
}
// src/windows/command.ts
/** `dw windows [App]`: one line for each window, its id first. Prints nothing when agent-desktop gives no list. */
async function windows(dw, [app = ""]) {
	for (const one of await listWindows(dw) ?? []) {
		if (app !== "" && one.app !== app) continue;
		const focus = one.focused ? "FOCUSED" : "-";
		const place = one.visible ? "visible" : "other-desktop/hidden";
		dw.out(`${[
			one.id,
			one.app,
			focus,
			place,
			[...one.title].slice(0, 70).join("")
		].join("	")}\n`);
	}
	return 0;
}
/** `dw front <w-ID|App> [App]`: gives a window or an app the focus and fits it under the Status bar. */
async function front(dw, [target = "", app = ""]) {
	if (target === "") die("usage: dw front <w-ID|App> [App]");
	await gate(dw);
	markAction(dw);
	await bringToFront(dw, target, app);
	const focused = await focusedBrief(dw);
	yieldToUser(dw);
	await fitWindow(dw, target, "focused");
	dw.out(`front: ${focused}\n`);
	return 0;
}
/** `dw layout <left w-ID> <right w-ID>`: two windows side by side. */
async function layout(dw, [left = "", right = ""]) {
	if (left === "" || right === "") die("usage: dw layout <left w-ID> <right w-ID>");
	await gate(dw);
	const width = await tileWindows(dw, [left, right]);
	dw.out(`layout: ${left} | ${right} (${width}pt each)\n`);
	return 0;
}
/** `dw stage <w-ID> [PERCENT]`: the app's window on the left, the Explainer on the right. */
async function stage(dw, [window = "", asked = ""]) {
	const percent = asked || "42";
	if (window === "" || !/^[0-9]+$/.test(percent)) die("usage: dw stage <w-ID> [explainer width in percent of the screen, default 42]");
	await gate(dw);
	refuseWhenOff(dw, "dw stage", "explainer");
	const { app, explainer, bar } = await placeStage(dw, window, Number(percent));
	dw.out(`stage: ${window} ${app.width}pt wide on the left | explainer ${explainer.width}pt on the right | ${bar}\n`);
	return 0;
}
// src/lifecycle/checks.ts
/** Lines that the agent is warned of. */
var WARNS = /^✗|^• permission/;
var inLines = (lines) => lines.map((line) => `${line}\n`).join("");
/** The checks' limit in whole seconds: `DW_GO_CHECK_LIMIT` from 1 to 15, else 15. */
function limitOf(dw) {
	const asked = dw.env["DW_GO_CHECK_LIMIT"] ?? "";
	return /^(?:[1-9]|1[0-5])$/.test(asked) ? Number(asked) : 15;
}
/**
* The doctor, the window list and the IDE, looked at behind dw go: they take seconds, and must hold up no first page.
*
* They run side by side within one limit. What each found goes into go-report, and what the agent has to be told into
* go-notice, under a first line with the walkthrough's generation and the session that ran dw go: the next command of that
* session says it (`goNotice`). A walkthrough that ended meanwhile gets neither: the generation is looked at under the
* lock that a start and an end take.
*/
async function checkBehind(dw, generation) {
	const limit = limitOf(dw);
	const [doctor, list, ide] = await Promise.all([
		within(dw, limit * 1e3, (part) => examine(part, "without the IDE")),
		within(dw, limit * 1e3, (part) => windows(part, [])),
		within(dw, limit * 1e3, async (part) => await debugDoctor(part) ? 0 : 1)
	]);
	const report = checksReport({
		doctor,
		windows: list,
		ide
	}, limit);
	const { bridge, home } = dw.paths;
	await underLock(dw, path.join(bridge, "bridge.lock"), {}, () => {
		if (readWord(path.join(bridge, "watch.gen")) !== generation) return;
		const warnings = report.filter((line) => WARNS.test(line));
		if (warnings.length > 0) {
			const notice = inLines([`${generation} ${dw.session}`, ...warnings]);
			if (!works(() => replaceFile(path.join(home, "go-notice"), notice))) return;
		}
		works(() => replaceFile(path.join(home, "go-report"), inLines(report)));
	});
}
/** The lines of go-report. A check that did not finish is named with its limit (issue 171). */
function checksReport(checks, limit) {
	const late = (check) => [`✗ ${check} did not finish within ${limit} s`];
	const linesOf = ({ output }) => output.split("\n").slice(0, -1);
	const { doctor, windows: list, ide } = checks;
	return [
		...list ? [`windows: ${linesOf(list).length}`] : late("the window list"),
		...ide ? linesOf(ide).filter((line) => /PhpStorm|debugger|^✗/.test(line)).slice(0, 2) : late("the IDE check"),
		...doctor ? doctorLines(doctor.status, linesOf(doctor)) : late("dw doctor")
	];
}
/**
* What the doctor has to say. One that failed without a ✗ line is said with its status and the reason that `dw` gave, never
* with a ✓ line it had printed before it stopped.
*/
function doctorLines(status, lines) {
	const said = lines.filter((line) => WARNS.test(line)).slice(0, 4);
	if (status === 0 || lines.some((line) => line.startsWith("✗"))) return said;
	const reason = lines.find((line) => line.startsWith("dw:"))?.replace(/\.$/, "");
	return [...said, `✗ dw doctor exited with status ${status}${reason === void 0 ? "" : `: ${reason}`}`];
}
/**
* Runs a check for LIMIT ms at most and gives what it printed on both streams, or undefined when it did not finish.
*
* Every program it starts has the time that is left: at the limit it is ended with everything it started, and the check
* goes no further. Gives back once the last of them is gone.
*/
async function within(dw, limitMs, check) {
	const end = dw.now() + limitMs;
	const running = /* @__PURE__ */ new Set();
	const never = new Promise(() => {});
	let output = "";
	const note = (text) => void (output += text);
	const run = async (program, args, options) => {
		const left = end - dw.now();
		if (left <= 0) return never;
		const own = options?.limitMs ?? Number.POSITIVE_INFINITY;
		const started = dw.run(program, args, {
			...options,
			limitMs: Math.min(own, left)
		});
		running.add(started);
		const result = await started;
		running.delete(started);
		return dw.now() >= end || result.ended === "limit" && left <= own ? never : result;
	};
	const checked = async () => {
		const part = {
			...dw,
			run,
			out: note,
			err: note
		};
		try {
			return {
				status: await contained(() => check(part), note),
				output
			};
		} catch (error) {
			note(`dw: ${error instanceof Error ? error.message : String(error)}\n`);
			return {
				status: 1,
				output
			};
		}
	};
	let timer;
	const limit = new Promise((resolve) => {
		timer = setTimeout(() => resolve(void 0), limitMs);
	});
	const result = await Promise.race([checked(), limit]);
	clearTimeout(timer);
	if (result === void 0) await Promise.all(running);
	return result;
}
// src/lifecycle/behind.ts
/** The word after `dw go` that stands for the work of an earlier dw go. No Record that dw go takes begins with `--`. */
var BEHIND = "--behind";
/** Starts the work. Called by a start, under bridge.lock, as the last thing that dw go does there. */
function leaveBehind(dw, work) {
	startBehind(dw, [
		"go",
		BEHIND,
		JSON.stringify(work)
	]);
}
/** `dw go --behind <work>`: the checks, the timing of the restored page and the code of the restored pages, side by side. */
async function workBehind(dw, { generation, pages, codeGeneration, build }) {
	await Promise.all([
		checkBehind(dw, generation),
		build === "" ? void 0 : timeRestoredPage(dw, generation, build),
		readRestoredCode(dw, pages, codeGeneration)
	]);
	return 0;
}
/** The work in the arguments of a dw go; undefined for a dw go that the agent typed. */
function workOf([word, text = "", ...more]) {
	if (word !== BEHIND || more.length > 0) return void 0;
	let work;
	works(() => work = JSON.parse(text));
	const { generation, pages, codeGeneration, build } = fieldsOf(work);
	if (typeof generation !== "string") return void 0;
	return {
		generation,
		pages: Array.isArray(pages) ? pages.filter((page) => typeof page === "number") : [],
		codeGeneration: textOf(codeGeneration),
		build: textOf(build)
	};
}
/**
* Writes into the timing log when a restored page came on screen: the HUD reports it as it does a new one.
*
* It looks for 10 s, and only while the walkthrough is the same. A panel that the user closed stays closed: the HUD then
* confirms the build without a mark, and a later visit is no first page (issue 80).
*/
async function timeRestoredPage(dw, generation, build) {
	const mark = path.join(dw.paths.timing, "pages", build);
	const report = path.join(dw.paths.explain, "rendered", `${build}.json`);
	for (let look = 0; look < 200; look++) {
		if (firstLine$1(path.join(dw.paths.bridge, "watch.gen")) !== generation) return;
		if (isFile(mark) || isFile(report)) return timingPageShown(dw, "front", report, 0);
		await dw.sleep(50);
	}
}
// src/record/resume.ts
/** The most of a Resume section that dw go prints, in bytes. */
var LONGEST_POINT = 2e3;
/** The lines a journal has before anything was explained: its head, the starts and the blank ones. */
var NOT_BEGUN = /^(?:# 記録：.*|開始 .*|## 再開 .*|.*⏯ 再開：.*)?$/;
/**
* Whether something of the walkthrough was kept in the Record's journal yet.
*
* Called by dw go --ask: a Record that was begun has the user's answer already (issue 261).
*/
function isBegun(record) {
	return (readText(path.join(record, "journal.md")) ?? "").split("\n").some((line) => !NOT_BEGUN.test(line));
}
/** Writes into the Record's journal that its walkthrough goes on, and how many pages came back. */
function journalResumed(dw, record, count, next) {
	if (!journalWritable(dw, record)) return;
	const file = path.join(record, "journal.md");
	const now = dw.now();
	writes(file, dw.err, () => appendFileSync(file, `\n## 再開 ${dayOf(now)} ${hourMinute(now)}\n\n`));
	journalTo(dw, record, `⏯ 再開：Explainer のページ ${count} 枚を戻した（次のページは ${next}）`);
}
/**
* Where the walkthrough stopped: the last `## Resume` section of the Record's README on one line, 2000 bytes at most, no
* character cut; '' for none. A README that is a link is not followed.
*
* Why: dw go gives it to the agent, which else had to read the README before the first page. Another heading of level 1 or
* 2 ends the section.
*/
function resumePoint(record) {
	const found = readPlain(path.join(record, "README.md"));
	if (found.kind !== "read") return "";
	let isInside = false;
	let point = "";
	for (const line of found.bytes.toString("utf8").split("\n")) {
		if (/^#{1,2}(?:[ \t\r]|$)/.test(line)) {
			isInside = /^##[ \t]+Resume[ \t\r]*$/.test(line);
			if (isInside) point = "";
			continue;
		}
		const words = line.replace(/[\p{Cc} ]+/gu, " ").replace(/^ | $/g, "");
		if (!isInside || words === "" || Buffer.byteLength(point) >= LONGEST_POINT) continue;
		point += point === "" ? words : ` ${words}`;
	}
	return withinBytes(point, LONGEST_POINT);
}
/** The start of a text that takes MOST bytes at most, with whole characters. */
function withinBytes(text, most) {
	const bytes = Buffer.from(text, "utf8");
	let end = Math.min(most, bytes.length);
	while (end < bytes.length && end > 0 && (bytes[end] & 192) === 128) end--;
	return bytes.toString("utf8", 0, end);
}
// src/record/init.ts
/**
* Makes a folder a Record: its pages/, its journal, and a README that says what it holds and how to perform the
* walkthrough again. What is there already stays. A journal or a README that cannot be written is said, and the pages go on.
*
* Called by dw go and dw start for the walkthrough they start, and by dw record for the name it gives.
*/
function initRecord(dw, record) {
	const name = path.basename(record);
	const now = dw.now();
	const began = `${dayOf(now)} ${hourMinute(now)}`;
	mkdirSync(path.join(record, "pages"), { recursive: true });
	const journal = path.join(record, "journal.md");
	if (!isFile(journal)) writes(journal, dw.err, () => writeFileSync(journal, `# 記録：${name}\n\n開始 ${began}\n`));
	const readme = path.join(record, "README.md");
	if (isFile(readme)) return;
	const text = `# ${name}

desktop-walkthrough が記録したウォークスルーです（開始 ${began}）。

| ファイル | 内容 |
| --- | --- |
| \`handout.html\` | 共有用：全ページを Explainer と同じ見た目で 1 ファイルにまとめたもの（\`dw handout\` で作る） |
| \`handbook.md\` | Explainer に出した全ページの Markdown を、読む順に 1 本につないだもの（原文のまま） |
| \`pages/\` | Explainer のページ 1 枚ずつの Markdown |
| \`journal.md\` | 時系列の記録：章、操作の説明、実行したコマンドと結果、確認とその答え |

## もう一度見せるには

エージェントに「${record} のウォークスルーをもう一度見せて」と頼みます。
エージェントは journal.md の順に同じ操作を行い、pages/ のページを同じ順に表示します。

<!-- ここから下に、このウォークスルーに固有の前提・準備・片付けをエージェントが書き足す -->
`;
	writes(readme, dw.err, () => writeFileSync(readme, text));
}
// src/session/bridge.ts
/** The files the user's messages and presses go into, each with the file that says where the Bridge starts to read. */
var INCOMING = [["inbox.jsonl", "inbox.offset"], ["control.jsonl", "control.offset"]];
/**
* Tells the Bridge of the walkthrough that starts where to begin in the inbox and in the control file: behind the last
* whole line there is now, so that no message of an earlier walkthrough is handed over again.
*
* A file that cannot be read has no offset: the Bridge then begins at its end. False when what stands there could be
* neither replaced nor removed: that is an earlier walkthrough's place. Called by a start before it names the owner, so
* that a Bridge which sees the new owner finds these.
*/
function publishOffsets(dw) {
	return INCOMING.every(([incoming, offset]) => {
		const file = path.join(dw.paths.bridge, offset);
		const end = endOfLastLine(path.join(dw.paths.bridge, incoming));
		if (end !== void 0 && works(() => writeFileSync(file, `${end}\n`))) return true;
		works(() => remove(file));
		return !isThere(file);
	});
}
/** The byte after the last line break of a file, 0 for none; undefined when it is there and cannot be read. */
function endOfLastLine(file) {
	const found = readPlain(file);
	if (found.kind === "absent") return 0;
	return found.kind === "read" ? found.bytes.lastIndexOf("\n") + 1 : void 0;
}
/** Whether a Bridge of this session has written bridge/state.json: it answers. */
function bridgeAnswers(dw) {
	const { sessionId } = fieldsOf(readJson(path.join(dw.paths.bridge, "state.json")));
	return dw.session !== "" && sessionId === dw.session;
}
/**
* Whether a Bridge of this session wrote its line into bridge/mod.log as it was loaded.
*
* The line outlives the session's hooks, and the file keeps the last 50 loads of all sessions: it says that a Bridge was
* there, not that one is (issue 174).
*/
function bridgeWasLoaded(dw) {
	const lines = (readText(path.join(dw.paths.bridge, "mod.log")) ?? "").split("\n");
	return dw.session !== "" && lines.some((line) => line.trim().split(/\s+/)[1] === dw.session);
}
// src/windows/chatWindow.ts
/** Terminal's script: the id of the window whose tab runs on a tty, else ''. Some windows (settings) have no tabs. */
var WINDOW_OF_TTY = `on run argv
  tell application "Terminal"
    repeat with w in windows
      try
        repeat with t in tabs of w
          if tty of t is (item 1 of argv) then return id of w
        end repeat
      end try
    end repeat
  end tell
  return ""
end run
`;
/**
* The id of the Terminal window that Claude Code runs in; '' when that is not known, or it runs in another app.
*
* It is found by the tty of Claude Code's process, and asked only of a Terminal that runs: the question itself would start
* the app. Called by a start: the HUD and the agent have to leave that window alone.
*
* @param owner - The process of Claude Code, '' for none.
*/
async function chatWindow(dw, owner) {
	const tty = owner === "" ? "" : await processField(dw, "tty", owner);
	if (tty === "" || tty === "??") return "";
	if ((await dw.run(dw.tools.PGREP_BIN, ["-axq", "Terminal"], {
		stdout: "ignore",
		stderr: "ignore"
	})).status !== 0) return "";
	const { stdout } = await dw.run("osascript", ["-", `/dev/${tty}`], {
		input: WINDOW_OF_TTY,
		stderr: "ignore"
	});
	return stdout.trim();
}
// src/session/notices.ts
/** dw go's checks have written their report by then, or something ended them. */
var REPORT_DUE_S = 30;
/**
* Says, once and in the session that ran dw go, what its background work found or left undone.
*
* Three files of dw go wait for it: go-notice (warnings), go-checks (no report came), go-rules (nobody answered for the
* Bridge). Each is read where it is first, so a command of another session leaves it alone, then taken by rename, so two
* commands never say it twice (issues 171, 174, 193, 194, 210). Called by the dispatcher before every command that does
* not start a walkthrough.
*
* @param command - dw end and dw clear end the walkthrough: no rule is left to hand over then, and the look for the
*   Bridge would hold them up for 2 s.
*/
async function goNotice(dw, command) {
	warnings(dw);
	reportOverdue(dw);
	if (command !== "end" && command !== "clear") await rulesOverdue(dw);
}
var generationNow = (dw) => firstLine$1(path.join(dw.paths.bridge, "watch.gen"));
function warnings(dw) {
	const file = path.join(dw.paths.home, "go-notice");
	if (!isFile(file)) return;
	const isMine = (text) => {
		const { generation, session } = addressed(text, 2);
		return session === dw.session || generation === "" || generation !== generationNow(dw);
	};
	if (!isMine(readText(file) ?? "")) return;
	const taken = take(dw, file);
	if (taken === void 0) return;
	const { generation, session } = addressed(taken.text, 2);
	if (generation !== "" && generation === generationNow(dw)) {
		if (session === dw.session) {
			for (const warning of taken.text.split("\n").slice(1)) if (warning !== "") dw.err(`⚠ from dw go: ${warning}. Fix: run dw doctor.\n`);
		} else taken.putBack();
	}
	taken.drop();
}
function reportOverdue(dw) {
	const { home } = dw.paths;
	const file = path.join(home, "go-checks");
	if (!isFile(file)) return;
	const reported = () => isFile(path.join(home, "go-report"));
	const isDue = (began) => /^[0-9]+$/.test(began) && Math.floor(dw.now() / 1e3) - Number(began) < REPORT_DUE_S;
	const seen = addressed(readText(file) ?? "", 3);
	if (seen.generation !== "" && seen.generation === generationNow(dw)) {
		if (reported() || seen.session !== dw.session || isDue(seen.began)) return;
	}
	const taken = take(dw, file);
	if (taken === void 0) return;
	const { generation, began, session } = addressed(taken.text, 3);
	if (generation !== "" && generation === generationNow(dw) && !reported() && /^[0-9]+$/.test(began)) {
		if (isDue(began) || session !== dw.session) taken.putBack();
		else dw.err("⚠ from dw go: the doctor, windows and IDE checks wrote no report within 30 s. Fix: run dw doctor.\n");
	}
	taken.drop();
}
async function rulesOverdue(dw) {
	const file = path.join(dw.paths.home, "go-rules");
	if (!isFile(file)) return;
	const taken = take(dw, file);
	if (taken === void 0) return;
	const { generation, session } = addressed(taken.text, 2);
	const current = generation !== "" && generation === generationNow(dw) && session !== "";
	if (current && session !== dw.session) taken.putBack();
	taken.drop();
	if (!current || session !== dw.session) return;
	const answer = await waitForBridge(dw, session);
	if (generation !== generationNow(dw) || answer === "rules") return;
	dw.err(`⚠ from dw go: ${rulesLine(dw, answer !== void 0, session).replace(/^rules: {4}/, "")}\n`);
}
function addressed(text, parts) {
	const words = text.split("\n", 1)[0].trim().split(/[ \t]+/);
	const [generation = "", began = ""] = words;
	return parts === 2 ? {
		generation,
		began: "",
		session: words.slice(1).join(" ")
	} : {
		generation,
		began,
		session: words.slice(2).join(" ")
	};
}
/** Takes a file by rename: exactly one command gets it. `putBack` leaves a newer file of that name in place. */
function take(dw, file) {
	const claimed = path.join(dw.paths.home, `.${path.basename(file)}.${process.pid}`);
	if (!works(() => renameSync(file, claimed))) return void 0;
	return {
		text: readText(claimed) ?? "",
		putBack: () => void works(() => linkSync(claimed, file)),
		drop: () => void works(() => remove(claimed))
	};
}
/**
* Whether the Bridge of a session answers within 2 s: `rules` when it also hands the rules over, undefined for no answer.
*
* The Bridge writes bridge/state.json on its 600 ms tick once the HUD's heartbeat is there. Called by dw go when nothing
* names the session yet, and by the look for go-rules (issue 174).
*/
async function waitForBridge(dw, session) {
	const file = path.join(dw.paths.bridge, "state.json");
	const end = dw.now() + 2e3;
	while (true) {
		const state = readJson(file);
		if (typeof state === "object" && state !== null && "sessionId" in state && state.sessionId === session) return "rules" in state && state.rules === true ? "rules" : "connected";
		if (dw.now() >= end) return void 0;
		await dw.sleep(50);
	}
}
// src/lifecycle/report.ts
/** How often dw start looks whether the Bridge answers, 0.1 s apart: the next tick of a Bridge that is there comes within them. */
var BRIDGE_LOOKS = 30;
/**
* What dw go says of the walkthrough it started, and the work it leaves behind (`workBehind`).
*
* Called under bridge.lock, which the checks behind it take before they write.
*/
async function reportGo(dw, started) {
	const { home } = dw.paths;
	const { generation, record, restored, session } = started;
	dw.out(`hud:      running (pid ${readWord(path.join(home, "hud.pid"))})\n`);
	dw.out(`record:   ${record}\n`);
	if (!restored) dw.out("new:      no pages restored\n");
	dw.out(ownerLine(started));
	const surfaces = surfacesText(dw);
	dw.out(`surfaces: ${surfaces}\n`);
	keepToldSurfaces(dw, generation, surfaces);
	if (session.kind === "late") dw.out(`${lateSessionLine(dw, session)}\n`);
	else if (session.id === "") dw.out("session:  agent-desktop did not start. Fix: run dw doctor.\n");
	dw.out(`${await rulesOfGo(dw, generation)}\n`);
	const began = Math.floor(dw.now() / 1e3);
	works(() => writeFileSync(path.join(home, "go-checks"), `${generation} ${began} ${dw.session}\n`));
	const { pages, build } = restored ?? {
		pages: [],
		build: ""
	};
	leaveBehind(dw, {
		generation,
		pages,
		build,
		codeGeneration: codeGeneration(dw)
	});
}
/**
* The line that says who hands the rules to the agent.
*
* A line of mod.log outlives its session's hooks: dw go goes by it without a wait, and the next command of the session
* looks whether a Bridge answered (`goNotice`). The file keeps the last 50 loads of all sessions, so a long session's
* Bridge may have no line there: it then gets 2 s, as it writes state.json at its next tick (issue 174).
*/
async function rulesOfGo(dw, generation) {
	if (bridgeAnswers(dw)) return rulesLine(dw, true, dw.session);
	if (bridgeWasLoaded(dw)) {
		works(() => writeFileSync(path.join(dw.paths.home, "go-rules"), `${generation} ${dw.session}\n`));
		return "rules:    bridge loaded: wait for the rules before acting, unless this conversation has them already";
	}
	return rulesLine(dw, dw.session !== "" && await waitForBridge(dw, dw.session) !== void 0, dw.session);
}
/** What dw start and dw resume say of the walkthrough. It waits up to 3 s for the Bridge. */
async function reportStart(dw, started) {
	const { bridge, home } = dw.paths;
	const { record, session } = started;
	for (let look = 0; look < BRIDGE_LOOKS && dw.session !== "" && !bridgeAnswers(dw); look++) await dw.sleep(100);
	const isConnected = bridgeAnswers(dw);
	dw.out(`state:    ${home}\n`);
	dw.out(`record:   ${record} (dw record <name> renames it)\n`);
	dw.out(`hud:      ${hudWords(dw, started)}\n`);
	if (session.kind === "late") dw.out(`${lateSessionLine(dw, session)}\n`);
	else dw.out(`session:  ${session.id || "none (agent-desktop session start failed)"}\n`);
	const debug = Object.keys(fieldsOf(readObject(path.join(home, "debug/sessions.json")))).toSorted();
	if (debug.length > 0) dw.out(`debug:    ${debug.join(", ")} still attached from an earlier walkthrough: dw debug end ends them\n`);
	dw.out(ownerLine(started));
	if (isConnected) dw.out("bridge:   connected (mirror, message box and ⏹ are live)\n");
	else if (bridgeWasLoaded(dw)) dw.out(`bridge:   loaded in this session but not answering yet: check ${bridge}/state.json in a few seconds\n`);
	else dw.out("bridge:   not loaded in this session: ask the user to run /reload-plugins (or restart the session). The status bar and its settings work without it; the mirror, the message box and stopping mid-command do not\n");
	dw.out(`${rulesLine(dw, isConnected, dw.session)}\n`);
	if (isConnected) dw.out(`effort:   ${effortSetting(dw)} during this walkthrough (dw effort low|medium|high|session)\n`);
	await reportInputMethod(dw);
	dw.out(`focused:  ${await focusedBrief(dw)}\n`);
}
function hudWords(dw, { launch }) {
	const { home } = dw.paths;
	const log = path.join(home, "hud.log");
	if (launch.kind === "up" && hudAlive(dw)) return `running (pid ${readWord(path.join(home, "hud.pid"))})`;
	if (launch.kind === "silent") return `NOT started (pid ${launch.pid} wrote no heartbeat within 10 s): see ${log}`;
	return `NOT running: see ${log}`;
}
var ownerLine = ({ owner, chat }) => `owner:    ${owner || "unknown"} ${chat === "" ? "" : `chat window w-${chat} (never send input there)`}\n`;
/** Says that an input method is on: keys that are sent one by one would go through it. */
async function reportInputMethod(dw) {
	const { stdout } = await dw.run("defaults", [
		"read",
		"com.apple.HIToolbox",
		"AppleSelectedInputSources"
	], { stderr: "ignore" });
	if (!stdout.includes("inputmethod")) return;
	dw.out("ime:      an input method is active: enter text by ref (type / set-value) or clipboard, never key by key\n");
}
// src/lifecycle/start.ts
/**
* `dw start [--name <name>]`: starts a walkthrough and reports everything a start knows. `dw go` is the agent's way.
*
* `--pages-of <Record>` names the Record whose pages come back; any other word is passed over.
*/
async function start(dw, args) {
	let name = "";
	let restore = "";
	for (let at = 0; at < args.length; at++) if (args[at] === "--name") name = args[++at] || die("--name needs a value");
	else if (args[at] === "--pages-of") restore = args[++at] || die("--pages-of needs a record folder");
	return (await startWalkthrough(dw, {
		command: "start",
		name,
		began: dw.now(),
		...restore !== "" && { restore }
	})).status;
}
/**
* Starts a walkthrough: the panel, the owner, the HUD, agent-desktop's session and the Record.
*
* Everything that can refuse it does so before anything of a walkthrough that runs is ended. bridge.lock is held from
* there until the walkthrough stands, so that no dw end takes ownership away in the middle, and no start that has to wait
* takes a HUD away. Called by dw start and dw go, and through `resumeRecord`.
*/
async function startWalkthrough(dw, plan) {
	const { command, name } = plan;
	const { bridge, records } = dw.paths;
	const program = dw.tools.AGENT_DESKTOP_BIN;
	if (!isProgram(program)) die(`missing executable: ${program} (check scripts/tools)`);
	if (name !== "" && !isRecordName(name)) {
		dw.err(`dw: a record name is one plain folder name under ${records} (no slash, no leading dot, no control character): ${printableName(name)}\n`);
		return { status: 2 };
	}
	if (command === "start" && isTaken(dw, plan)) return { status: 1 };
	mkdirSync(bridge, { recursive: true });
	const lock = await holdLock(dw, path.join(bridge, "bridge.lock"));
	if (!lock) return { status: 1 };
	let started;
	try {
		if (command === "start" && !await buildHud(dw)) return { status: 3 };
		const panel = await takePanel(dw, plan);
		if (!panel) return { status: 1 };
		const begun = await begin(dw, plan, panel);
		if (typeof begun === "number") return { status: begun };
		started = begun;
		if (command === "go") await reportGo(dw, started);
	} finally {
		lock.release();
	}
	const { restored } = started;
	if (command === "go") {
		await reportInputMethod(dw);
		dw.out(`checks:   doctor, windows and IDE in ${path.join(dw.paths.home, "go-report")} when ready\n`);
	} else {
		if (restored) await readRestoredCode(dw, restored.pages);
		await reportStart(dw, started);
	}
	return {
		status: 0,
		restored
	};
}
/**
* Whether the Record's folder holds pages that this start would take for a new walkthrough's, with the way out said (issue
* 169). Only the resume of that very Record takes up a folder with pages.
*/
function isTaken(dw, { command, name, restore }) {
	if (name === "" || restore === path.join(dw.paths.records, name)) return false;
	const why = folderTaken(dw, name, "start", command);
	if (why !== void 0) dw.err(`${why}\n`);
	return why !== void 0;
}
/**
* Ends the walkthrough before this one and gives its panel to this one; undefined, with the reason said and nothing ended,
* when that cannot be.
*
* Under the explainer's lock from the first look to the panel's new mark: a dw explain holds it until its page is in the
* Record, and the panel is not taken away under it (issue 172). The lock goes before anything starts in the background.
*/
async function takePanel(dw, plan) {
	const { explain, records } = dw.paths;
	const { name, restore } = plan;
	mkdirSync(explain, { recursive: true });
	return underLock(dw, path.join(explain, ".dw-lock"), {}, async () => {
		if (await savePending(dw, { keep: true }) === "unsaved") {
			dw.err("dw: the walkthrough was not started: the page above was neither saved nor kept; run dw go again once one of them can be written\n");
			return;
		}
		if (isTaken(dw, plan)) return void 0;
		if (restore !== void 0 && restore === path.join(records, name) && !await recordReady(dw, restore)) return void 0;
		const stuck = whatStays(dw);
		if (stuck !== void 0) {
			dw.err(`dw: cannot remove ${stuck}. Unlock the file or restore permission to remove it, then run dw go again\n`);
			return;
		}
		timingArchive(dw);
		return orGiveUp(dw, () => replaceWalkthrough(dw, plan));
	});
}
/** Ends the walkthrough before this one, empties its panel, and puts the pages of a Record to take up into it. */
async function replaceWalkthrough(dw, { restore }) {
	endDemonstration(dw);
	if (hudAlive(dw)) await quitHud(dw);
	takeAway(dw, [...OF_A_WALKTHROUGH, ...PANEL_BEFORE_A_START]);
	takeAway(dw, ["record_dir", "explain/.walkthrough"]);
	await clearCode(dw);
	if (restore !== void 0) restorePictures(dw, restore);
	const restored = restore === void 0 ? void 0 : await restorePanel(dw, restore);
	const generation = `${Math.floor(dw.now() / 1e3)}-${process.pid}-${randomInt(32768)}`;
	markPanel(dw, `${generation} starting`);
	return {
		generation,
		restored
	};
}
/**
* Runs a part of a start that comes after the walkthrough before it has ended, and takes the start back when that part
* throws: a full disk or a locked file. Nothing half-begun stays: an owner without a HUD, a panel that no Record keeps.
*
* An `Exit` has been said and has put its own things in order.
*/
async function orGiveUp(dw, part, before) {
	try {
		return await part();
	} catch (error) {
		if (!(error instanceof Exit)) {
			await before;
			await giveUp(dw);
		}
		throw error;
	}
}
var markPanel = (dw, line) => writeFileSync(path.join(dw.paths.explain, ".walkthrough"), `${line}\n`);
/**
* The file that would outlive the walkthrough before this one, so that nothing may be ended yet; undefined for none.
*
* With record_dir in place a page of the new panel would replace that Record's page; with explain/.walkthrough a late dw
* explain would take the panel for its own; with flow.txt the new HUD would show the old flow (issue 151). The flow goes
* here already, last: the HUD of a walkthrough that goes on keeps it.
*/
function whatStays(dw) {
	const { explain, home } = dw.paths;
	const stuck = [path.join(home, "record_dir"), path.join(explain, ".walkthrough")].findLast((file) => isThere(file) && !(isWritable(file) && isWritable(path.dirname(file))));
	if (stuck !== void 0) return stuck;
	const flow = path.join(home, "flow.txt");
	return works(() => remove(flow)) ? void 0 : flow;
}
/** Names the owner, starts the HUD with agent-desktop's session beside it, and opens the Record. A number is the status of a start that failed. */
async function begin(dw, plan, panel) {
	await endDesktopSession(dw);
	const starting = startDesktopSession(dw);
	return orGiveUp(dw, () => beginWith(dw, plan, panel, starting), starting);
}
async function beginWith(dw, plan, { generation, restored }, starting) {
	const { bridge, home, records } = dw.paths;
	const owner = dw.env["CLAUDE_PID"] || await ownerPid(dw);
	const chat = await chatWindow(dw, owner);
	const write = (file, text) => void writes(file, dw.err, () => writeFileSync(file, text));
	write(path.join(bridge, "stop"), "off\n");
	if (!publishOffsets(dw)) {
		takeAway(dw, ["explain/.walkthrough"]);
		const [inbox, control] = [path.join(bridge, "inbox.offset"), path.join(bridge, "control.offset")];
		die(`where the Bridge starts to read could be neither written nor removed (${inbox} or ${control}): messages of an earlier walkthrough would be handed over again. Remove the two and run the command again`);
	}
	takeAway(dw, BRIDGE_BEFORE_A_START);
	writeFileSync(path.join(bridge, "watch.gen"), `${generation}\n`);
	clearShots(dw);
	if (!nameOwner(dw)) {
		await starting;
		await endDesktopSession(dw);
		return 1;
	}
	timingBegin(dw, plan.began, dw.session, generation);
	if (plan.asks && !(plan.restore !== void 0 && isBegun(plan.restore))) showChatQuestion(dw);
	else writeStatus(dw, "starting", "準備中…");
	takeAway(dw, ["hud-closed-by-user"]);
	write(path.join(home, "owner.pid"), owner);
	write(path.join(home, "chat_window"), chat);
	const launch = await launchHud(dw, "own");
	const session = await starting;
	if (launch.kind === "notBuilt" || plan.command === "go" && launch.kind !== "up") {
		await giveUp(dw);
		if (launch.kind !== "notBuilt") dw.err(`dw go: the HUD did not start. Fix: see ${path.join(home, "hud.log")}.\n`);
		return 3;
	}
	const now = dw.now();
	const record = path.join(records, plan.name || `${dayOf(now)}-${hourMinute(now).replace(":", "")}`);
	openRecord(dw, record);
	markPanel(dw, generation);
	return {
		generation,
		record,
		restored,
		owner,
		chat,
		session,
		launch
	};
}
/**
* Puts this session's name into bridge/owner by a rename, so that no reader finds the file empty (issue 185). False, with
* the way out said and no owner left, when it cannot: the session before beside the new generation would take this
* walkthrough.
*/
function nameOwner(dw) {
	const { bridge } = dw.paths;
	const owner = path.join(bridge, "owner");
	if (works(() => replaceFile(owner, dw.session))) return true;
	works(() => remove(owner));
	takeAway(dw, ["bridge/watch.gen", "explain/.walkthrough"]);
	dw.err(`dw: the walkthrough's owner could not be written into ${owner}: nothing was started. Fix: remove a folder of that name, or make ${bridge} writable, then run dw go again.\n`);
	return false;
}
/** Takes back a start whose HUD did not come up: no owner, no session, no Record and no timing log of its own stay. */
async function giveUp(dw) {
	await endDesktopSession(dw);
	takeAway(dw, [
		"bridge/owner",
		"bridge/watch.gen",
		"owner.pid",
		"record_dir",
		"explain/.walkthrough"
	]);
	if (dw.call.timing !== "running") return;
	dw.call.timing = "off";
	works(() => rmSync(dw.paths.timing, {
		recursive: true,
		force: true
	}));
}
/** Every walkthrough is recorded. One whose folder cannot be made goes on without a Record, and that is said. */
function openRecord(dw, record) {
	if (works(() => {
		initRecord(dw, record);
		setRecordDir(dw, record);
	})) return;
	dw.err(`dw: the Record ${record} could not be made (check the folder's permissions): this walkthrough is not recorded\n`);
}
// src/lifecycle/resume.ts
/** `dw resume <record name>`: takes up a Record as `dw go` does, with the report of `dw start`. */
async function resume(dw, args) {
	const [name = ""] = args;
	if (name === "") die("usage: dw resume <record name> (dw records lists them)");
	return resumeRecord(dw, {
		command: "start",
		name,
		began: dw.now()
	});
}
/**
* Takes up a walkthrough: its Record goes on, and its pages return to the panel under their numbers, so that new pages
* continue the count and the reader can page back to the earlier days.
*
* Called by dw resume, and by dw go for a name that has a Record.
*/
async function resumeRecord(dw, plan) {
	const record = path.join(dw.paths.records, plan.name);
	if (!isFile(path.join(record, "journal.md"))) die(`no such record: ${record} (dw records lists them)`);
	const { status, restored } = await startWalkthrough(dw, {
		...plan,
		restore: record
	});
	if (status !== 0 || !restored) return status;
	const next = restored.last + 1;
	journalResumed(dw, record, restored.pages.length, next);
	dw.out(`resumed:  ${restored.pages.length} page(s) back in the explainer (open or closed as the user left it); the next page is ${next}\n`);
	const point = plan.command === "go" ? resumePoint(record) : "";
	if (point !== "") dw.out(`resume:   ${point}\n`);
	else dw.out(`          read ${record}/README.md for where it stopped and what to prepare\n`);
	return 0;
}
// src/lifecycle/go.ts
/**
* `dw go <record name> [--ask]`: starts a walkthrough, or takes up the one of that Record, and returns once the bar shows
* its step. The one start the agent needs.
*
* Whatever can be refused is refused, and the HUD is built, before anything of a walkthrough that runs is touched. The
* doctor, the window list and the IDE are looked at behind it (`workBehind`).
*/
async function go(dw, args) {
	const work = workOf(args);
	if (work) return workBehind(dw, work);
	const [name = "", ...options] = args;
	const asks = options.length === 1 && options[0] === "--ask";
	if (options.length > 0 && !asks || name.startsWith("--") || !isRecordName(name)) {
		dw.err(`usage: dw go <record name> [--ask] (one folder under ${dw.paths.records})\n`);
		return 2;
	}
	const taken = folderTaken(dw, name, "go");
	if (taken !== void 0) {
		dw.err(`${taken}\n`);
		return 1;
	}
	const record = path.join(dw.paths.records, name);
	const isRecord = () => isFile(path.join(record, "journal.md"));
	const wasRecord = isRecord();
	const plan = {
		command: "go",
		name,
		asks,
		began: dw.now()
	};
	if (!toolsAreThere(dw) || !await buildHud(dw)) return 3;
	if (!librariesPresent(dw)) await ensureLibraries(dw);
	if (isRecord() || wasRecord && !isThere(record)) return resumeRecord(dw, plan);
	const { status } = await startWalkthrough(dw, plan);
	return status;
}
// src/handout/stop.ts
/** Ends the export with one line on standard output: the code, and what to do about it. */
function stopExport(dw, code, what) {
	dw.out(`handout: ${code} ${what}\n`);
	throw new Exit(1);
}
/** A text without control characters: a record's name, a path or a message that quotes a page goes to the terminal. */
var printable = (text) => text.replace(/\p{Cc}/gu, "");
// src/handout/pages.ts
/**
* Ends the export when pages/ holds an entry of a page's number that no list holds: a link whose file is gone, a folder.
*
* The Handout would be a page short without a word. Said is the number alone: a name comes from the page's title, and
* nothing of a page is printed before the builder has looked for secrets. Called before a Record is taken for an empty one,
* and with every list of its pages: such an entry is in neither of the two lists that the export compares.
*/
function refuseOddEntry(dw, { name, folder }) {
	const odd = oddEntry(folder);
	if (!odd) return;
	stopExport(dw, "HANDOUT_RECORD", `page ${odd.number} of ${name} is ${odd.what}: put the page's own file in pages/ or remove the entry, then export again`);
}
/**
* Reads every page of the Record and builds it for a Handout: `explain/pages/NNN.html` in the scratch folder of the export.
* Pages that changed while they were read are read once more; the second time, the export ends.
*
* The title, the build and the scan for secrets all come from one read of a page: what is checked is what is shown,
* however the page changes meanwhile.
*/
async function stagePages(dw, record, scratch) {
	for (const folder of ["source", "explain/pages"]) mkdirSync(path.join(scratch, folder), { recursive: true });
	writeFileSync(path.join(scratch, "explain/index.json"), EMPTY_INDEX);
	const readings = 2;
	for (let reading = 1; reading <= readings; reading++) {
		const snapshot = await takeSnapshot(dw, record);
		if (snapshot.kind === "duplicate") {
			const { number } = snapshot;
			if (reading === readings) stopExport(dw, "HANDOUT_RECORD", `${record.name} has two files for page ${number} in pages/: keep one, then export again`);
			dw.err(`handout: two files for page ${number} (a page being rewritten?): reading the pages again\n`);
			continue;
		}
		const staged = buildPages(dw, record, snapshot, scratch);
		refuseOddEntry(dw, record);
		if (listingOf(record, recordPages(dw, record.folder)) === snapshot.listing) return staged;
		if (reading < readings) dw.err("handout: the pages changed while they were read: reading them again\n");
	}
	return stopExport(dw, "HANDOUT_RECORD", `the pages of ${record.name} changed while they were read, twice: export again once no page is being written`);
}
/** Reads the list, sections.tsv and every page while no `dw` writes them: under the Record's lock, when it can be locked. */
async function takeSnapshot(dw, record) {
	const folder = path.join(record.folder, "pages");
	const canLock = isWritable(folder);
	const lock = canLock ? await holdLock(dw, path.join(folder, ".dw-lock"), { quiet: true }) : void 0;
	if (canLock && !lock) stopExport(dw, "HANDOUT_RECORD", `the pages of ${record.name} are being written by another dw: export again in a moment`);
	try {
		refuseOddEntry(dw, record);
		const pages = recordPages(dw, record.folder);
		const listing = listingOf(record, pages);
		refuseHiddenPage(dw, record);
		const sections = readSections(dw, record);
		const twice = pages.find(({ number }, at) => pages[at + 1]?.number === number);
		if (twice) return {
			kind: "duplicate",
			number: twice.number
		};
		return {
			kind: "whole",
			pages: pages.map((page) => ({
				page,
				bytes: readPage(dw, record, page)
			})),
			sections,
			listing
		};
	} finally {
		lock?.release();
	}
}
/**
* What the files of a list are right now: each one's inode, size and time to the nanosecond, sections.tsv too.
*
* `dw` saves a page as a new file under its name, and an editor's save changes the time: a page saved again differs.
*/
function listingOf(record, pages) {
	return [...pages.map(({ file }) => file), path.join(record.folder, "pages/sections.tsv")].map((file) => {
		const entry = lstatSync(file, {
			bigint: true,
			throwIfNoEntry: false
		});
		return entry ? `${file} ${entry.ino} ${entry.size} ${entry.mtimeNs}` : `gone: ${file}`;
	}).join("\n");
}
/**
* Ends the export for a page that a `dw` was replacing or clearing when it stopped: it has a hidden name that no list
* reads, and the Handout would be a page short, or without that save.
*/
function refuseHiddenPage(dw, record) {
	const hidden = pageNames(record.folder).find((name) => /^\.[0-9][^]*\.(?:aside|clearing)\./.test(name) && existsSync(path.join(record.folder, "pages", name)));
	if (hidden === void 0) return;
	stopExport(dw, "HANDOUT_RECORD", `a page of ${record.name} was being replaced or cleared when a dw stopped (pages/${hidden}): rename it back to pages/NN-title.md or delete it, then export again`);
}
/** The index of the Record's sections; none is a Record without sections. One that cannot be read would lose every title. */
function readSections(dw, record) {
	const found = readPlain(path.join(record.folder, "pages/sections.tsv"));
	const refuse = (why) => stopExport(dw, "HANDOUT_RECORD", why);
	return M(found).with({ kind: "read" }, ({ bytes }) => parseSections(bytes.toString("utf8"))).with({ kind: "absent" }, () => parseSections("")).with({ kind: "notPlain" }, () => refuse(`${record.name}'s pages/sections.tsv is not a plain file: replace it with the file dw wrote, then export again`)).with({ kind: "unreadable" }, () => refuse(`${record.name}'s pages/sections.tsv could not be read (check its permissions): the pages' sections and titles would be lost`)).exhaustive();
}
function readPage(dw, record, { number, file }) {
	if (isLink(file)) stopExport(dw, "HANDOUT_RECORD", `page ${number} of ${record.name} is a symbolic link: put the page's own file in pages/, then export again`);
	const found = readPlain(file);
	if (found.kind === "read") return found.bytes;
	return stopExport(dw, "HANDOUT_RECORD", `page ${number} of ${record.name} could not be read: check its permissions, then export again`);
}
function buildPages(dw, record, snapshot, scratch) {
	const staging = {
		...dw,
		paths: {
			...dw.paths,
			explain: path.join(scratch, "explain")
		}
	};
	const staged = {
		pages: [],
		stacked: [],
		problems: []
	};
	for (const { page, bytes } of snapshot.pages) {
		const { number: n } = page;
		if (stackedOver(record.folder, snapshot.sections, n)) {
			staged.stacked.push(n);
			continue;
		}
		if (!isUtf8(bytes)) stopExport(dw, "HANDOUT_RECORD", `page ${n} of ${record.name} could not be built for the Handout: it holds bytes that are no UTF-8 text. Save it as UTF-8, then export again`);
		const text = bytes.toString("utf8");
		const title = recordedTitle({
			...page,
			text
		}, snapshot.sections, "handout");
		const section = snapshot.sections.get(n)?.section ?? "";
		const name = String(n).padStart(3, "0");
		const source = path.join(scratch, "source", `${name}.md`);
		writeFileSync(source, bytes);
		const build = buildPage(staging, {
			number: n,
			title,
			section,
			source,
			current: n,
			audience: "handout"
		});
		if (build.kind === "htmlNotWritten" || build.kind === "indexNotWritten") stopExport(dw, "HANDOUT_RECORD", `page ${n} of ${record.name} could not be built for the Handout: export again`);
		staged.problems.push(...build.problems.map((problem) => ({
			page: n,
			problem
		})));
		const read = filterMarkdown(text, "handout", { keepLines: true });
		const markdown = read.failed ? text : read.text;
		staged.pages.push({
			n,
			title,
			section,
			markdown,
			built: `pages/${name}.html`
		});
	}
	return staged;
}
// src/handout/renderer.ts
/** swiftc's flags for the renderer. They count in its digest, as the HUD's do (issue 192). */
var HANDOUT_SWIFTC_FLAGS = [
	"-O",
	"-target",
	"arm64-apple-macos26.0",
	"-swift-version",
	"5"
];
/** The renderer that dw handout runs, and the digest that says of which sources it is; no digest when one cannot be read. */
function rendererProgram(dw) {
	const sources = path.join(dw.paths.plugin, "handout");
	return {
		file: path.join(dw.paths.home, "bin/HandoutRenderer"),
		sources,
		digest: swiftSourcesDigest(sources, HANDOUT_SWIFTC_FLAGS)
	};
}
/** Where a build of the renderer that failed is explained. */
var buildLog = (dw) => path.join(dw.paths.home, "handout-build.log");
/** The log of the last export that ran the renderer. */
var handoutLog = (dw) => path.join(dw.paths.home, "handout.log");
/**
* Copies the renderer of this version's sources to a file, building it first when it is missing or another version's;
* false when it could not be built or copied (`buildLog` says why), or another export held the build for 120 s.
*
* Copied under the lock of the build: an export runs its own copy, never a renderer that another checkout's export put in
* its place afterwards (issue 212). Called by dw handout.
*/
async function copyRenderer(dw, to) {
	const { home } = dw.paths;
	for (const folder of ["locks", "bin"]) mkdirSync(path.join(home, folder), { recursive: true });
	const lock = await holdLock(dw, path.join(home, "locks/handout-build.lock"), {
		wait: 120,
		quiet: true
	});
	if (!lock) return false;
	try {
		const { file, sources, digest } = rendererProgram(dw);
		if (digest === void 0 || !isBuiltFrom(file, digest)) {
			dw.err("handout: building the renderer (once, a few seconds)…\n");
			if ((await buildSwift(dw, file, buildLog(dw), sources, HANDOUT_SWIFTC_FLAGS)).kind !== "built") return false;
		}
		try {
			copyFileSync(file, to);
			return true;
		} catch (error) {
			const why = `the renderer could not be copied to ${to} for this export: ${reasonOf$1(error)}\n`;
			works(() => appendFileSync(buildLog(dw), why));
			return false;
		}
	} finally {
		lock.release();
	}
}
/**
* Runs the renderer on input.json. It adds its own lines to LOG, where its standard error goes too: what a crash says.
*
* A signal that ends `dw` does not end the renderer: it looks whether `dw` is there (`parentPid`), and then takes away what
* it wrote beside the target and publishes nothing. Killed, it would leave that behind.
*
* Its line is its result. It lives on for a second after it (`windDownMs` in handout/main.swift), which nobody waits for: a
* signal in that second would end `dw` before it says that the Handout is there. The line comes through also after a signal,
* where `dw.run` gives nothing any more: `publish` waits for it once the Handout is in its place.
*/
function render(dw, program, input, log) {
	const builder = path.join(dw.paths.plugin, "packages/handout/dist");
	const words = openSync(log, "a");
	return new Promise((resolve) => {
		const onStdout = (said) => {
			const result = resultOf(said);
			if (result) resolve({
				status: 0,
				result
			});
		};
		const running = dw.run(program, [input, builder], {
			stderr: words,
			goesOn: true,
			onStdout
		});
		closeSync(words);
		running.then(({ status, stdout }) => resolve({
			status,
			result: resultOf(stdout)
		}));
	});
}
var listOf = (value) => Array.isArray(value) ? value.map(fieldsOf) : [];
/** The renderer's line as a typed value; undefined for anything else on its standard output. */
function resultOf(line) {
	let result = {};
	if (!works(() => result = fieldsOf(JSON.parse(line))) || result["v"] !== 1) return void 0;
	if (result["ok"] !== true) return {
		ok: false,
		diagnostics: listOf(result["diagnostics"]).map(({ code, message }) => ({
			code: textOf(code),
			message: textOf(message)
		})),
		log: textOf(result["log"])
	};
	const warnings = listOf(result["warnings"]).map(({ page, message }) => ({
		page: typeof page === "number" ? page : void 0,
		message: textOf(message)
	}));
	return {
		ok: true,
		pages: Number(result["pages"]),
		diagrams: Number(result["diagrams"]),
		warnings
	};
}
/**
* Makes the log of this export the one that `handoutLog` names; false when it cannot be written there.
*
* Each export writes a log of its own first, as two may run at the same time. A link there is replaced itself: what it
* points to is never touched. The user alone can read it, as it quotes the pages.
*/
function publishLog(dw, log) {
	const file = handoutLog(dw);
	return works(() => {
		if (isLink(file)) remove(file);
		if (isFolder(file)) throw new Error(`${file} is a folder`);
		replaceFile(file, readFileSync(log), 384);
	});
}
/**
* The target of an export: `--out`, from the folder of the caller, else handout.html in the Record.
*
* That folder has the name the caller gave it (`PWD`): links stay in it, and the path that is said is one the caller knows.
* A folder that is gone has its name still, and `refuseTarget` finds nothing there.
*/
function targetOf(dw, record, out) {
	const asked = out ?? path.join(record, "handout.html");
	if (asked.startsWith("/")) return {
		file: asked,
		shown: printable(asked)
	};
	const folder = dw.env["PWD"] ?? process.cwd();
	if (folder === "") stopExport(dw, "HANDOUT_OUT_EXISTS", `the folder dw was called in is gone, so ${printable(asked)} names no file: give --out a path from /`);
	const file = `${folder}/${asked}`;
	return {
		file,
		shown: printable(file)
	};
}
/**
* Ends the export for a target that can hold no Handout: a folder, a link, a pipe, or a file in a folder that is not there.
*
* Called before the locks of the export, so that a wrong path fails at once and leaves no lock file, and again under them:
* another program may have put something there meanwhile. The renderer looks once more as it writes.
*/
function refuseTarget(dw, { file, shown }) {
	const refuse = (why) => stopExport(dw, "HANDOUT_OUT_EXISTS", why);
	if (isFolder(file)) refuse(`${shown} is a folder: name a file`);
	if (!isFolder(path.dirname(file))) refuse(`the folder of ${shown} does not exist: create it, or choose another --out`);
	if (isLink(file)) refuse(`${shown} is a symbolic link: name the file itself`);
	if (isThere(file) && !isFile(file)) refuse(`${shown} is not a regular file: it was left as it is; choose another --out`);
}
/**
* Ends the export when the target holds a file that is no Handout: such a file is never replaced.
*
* A Handout is a file that begins as one. The text of its marker somewhere else, in a page or a form, makes none. The file
* is opened once, no link followed and no pipe waited for, and what is open is judged.
*/
function refuseForeignFile(dw, { file, shown }) {
	if (!isThere(file) || firstBytes(file, 99) === "<!doctype html>\n<html lang=\"ja\">\n<head>\n<meta charset=\"utf-8\">\n<meta name=\"dw-handout\" content=\"1\">") return;
	stopExport(dw, "HANDOUT_OUT_EXISTS", `${shown} holds a file that is not a Handout: it was left as it is; choose another --out`);
}
function firstBytes(file, length) {
	let opened;
	try {
		opened = openSync(file, constants$1.O_RDONLY | constants$1.O_NONBLOCK | constants$1.O_NOFOLLOW);
	} catch {
		return;
	}
	try {
		if (!fstatSync(opened).isFile()) return void 0;
		const bytes = Buffer.alloc(length);
		return bytes.toString("latin1", 0, readSync(opened, bytes, 0, length, 0));
	} catch {
		return;
	} finally {
		closeSync(opened);
	}
}
/**
* The lock file of an export for a Record or a target: two exports that write one file wait for each other, whatever path
* leads there (`/tmp` and `/private/tmp`, a link to its folder). A link at the end of the path is not followed.
*/
function exportLock(dw, kind, file) {
	const key = createHash("sha256").update(physicalPath(file)).digest("hex");
	return path.join(dw.paths.home, "locks", `handout-${kind}-${key}.lock`);
}
function physicalPath(file) {
	try {
		if (isFolder(file) && !isLink(file)) return realpathSync(file);
		return path.join(realpathSync(path.dirname(file)), path.basename(file));
	} catch {
		return file;
	}
}
/** The largest Handout that is read for its digest: `digestLimitBytes` in handout/main.swift. */
var DIGEST_LIMIT_BYTES = 512n * 1024n * 1024n;
/**
* Notes what the target holds before the pages are built and rendered: the renderer then keeps an edit made during the
* export beside the new Handout, and does not write over it.
*
* Without a digest (a file too large, or one that changed while it was read) the renderer keeps the earlier Handout too.
*/
function snapshotOf(file) {
	if (!isThere(file)) return { existed: false };
	const before = entryOf(file);
	if (!before) return {
		existed: true,
		digest: null
	};
	return {
		existed: true,
		dev: String(before.dev),
		ino: String(before.ino),
		size: String(before.size),
		mtimeSec: String(before.mtimeNs / 1000000000n),
		mtimeNsec: String(before.mtimeNs % 1000000000n).padStart(9, "0"),
		digest: digestOf(file, before)
	};
}
/**
* Whether the target is another file than when the export began: its Handout took that place, or another program's file did.
* Called when a signal ends the export.
*/
function isReplaced({ file }, snapshot) {
	const now = entryOf(file);
	return now !== void 0 && !(snapshot.existed && snapshot.ino === String(now.ino));
}
/** A save, and a file moved away and back, change the time of the entry (ctime): what was read is then not what is there. */
function digestOf(file, before) {
	if (before.size > DIGEST_LIMIT_BYTES) return null;
	const found = readPlain(file);
	const after = entryOf(file);
	if (found.kind !== "read" || !after || BigInt(found.bytes.length) !== before.size) return null;
	return [
		"dev",
		"ino",
		"size",
		"mtimeNs",
		"ctimeNs"
	].every((field) => before[field] === after[field]) ? createHash("sha256").update(found.bytes).digest("hex") : null;
}
function entryOf(file) {
	try {
		return lstatSync(file, {
			bigint: true,
			throwIfNoEntry: false
		});
	} catch {
		return;
	}
}
// src/handout/command.ts
/** How long a signal waits for the line of a renderer that has put its Handout in place: it still compares and reads. */
var LINE_WAIT_MS = 5e3;
/** The renderer's time limit for one page. packages/handout/src/constants.ts has both; scripts/check compares them. */
var HANDOUT_PAGE_LIMIT_MS = 3e4;
/** The renderer's time limit for the whole export. */
var HANDOUT_RUN_LIMIT_MS = 6e5;
/**
* `dw handout [<record>] [--out <path>]`: writes the pages of a Record as one HTML file to share, in the order and with
* the look of the Explainer.
*
* Why it exists: a colleague who did not watch the walkthrough reads its pages in any browser, checked for secrets,
* pictures that are missing and diagrams that did not draw. The way: the Record's pages, each built for a Handout in a
* scratch folder (`stagePages`); input.json; the renderer (handout/main.swift) with the builder (packages/handout), which
* checks and publishes the file; its result as lines for the agent. Whatever stops an export has one line with a code
* (references/handout.md) and leaves the target as it was. Called by the agent.
*
* @param libraries - Those of a test.
*/
async function handout(dw, args, libraries = LIBRARIES) {
	const { name, out } = readArguments(args);
	const record = exportedRecord(dw, name);
	if (isLink(path.join(record.folder, "pages"))) stopExport(dw, "HANDOUT_RECORD", `${record.name}'s pages/ is a symbolic link: put the Record's own pages folder in its place, then export again`);
	const target = targetOf(dw, record.folder, out);
	dw.out(`${printable(`handout: record ${record.name} (${record.folder})`)}\n`);
	refuseTarget(dw, target);
	await withCode(dw, record, () => publish(dw, record, target, libraries));
	return 0;
}
/**
* Runs the work of an export. What ends it without a code, as a disk that is full, gets one: references/handout.md promises
* a code for every export that stops. Of such an error the paths are left out, which can hold the title of a page.
*/
async function withCode(dw, record, work) {
	try {
		return await work();
	} catch (error) {
		if (error instanceof Exit) throw error;
		return stopExport(dw, "HANDOUT_RECORD", `${record.name} could not be exported (${reasonOf$1(error)}): nothing was published. Put that right, then export again`);
	}
}
/** Makes the Handout, puts it at the target and says so, one export of a Record and of a target at a time. */
async function publish(dw, record, target, libraries) {
	const locks = await lockExport(dw, record, target);
	try {
		refuseTarget(dw, target);
		refuseForeignFile(dw, target);
		const targetSnapshot = snapshotOf(target.file);
		refuseUnlistedPages(dw, record);
		await ensureLibraries({
			...dw,
			err: () => {}
		}, {}, libraries);
		let written;
		dw.onExit(async () => {
			if (isReplaced(target, targetSnapshot)) await Promise.race([written, dw.sleep(LINE_WAIT_MS)]);
		});
		await inScratchFolder(dw, async (scratch) => {
			copyLibraries(dw, scratch, libraries);
			const staged = await stagePages(dw, record, scratch);
			refuseMarkerErrors(dw, staged);
			written = runRenderer(dw, scratch, {
				v: 1,
				record: {
					name: record.name,
					dir: record.folder
				},
				explainDir: path.join(scratch, "explain"),
				template: path.join(dw.paths.plugin, "explainer/page.html"),
				out: target.file,
				log: path.join(scratch, "handout.log"),
				limits: {
					pageMs: pageLimitMs(dw),
					runMs: HANDOUT_RUN_LIMIT_MS
				},
				parentPid: process.pid,
				targetSnapshot,
				pages: staged.pages
			}).then((result) => sayWritten(dw, record, target, staged, result));
			await written;
		});
	} finally {
		for (const lock of locks) lock.release();
	}
}
function readArguments(args) {
	const asked = {
		name: "",
		out: void 0
	};
	for (let at = 0; at < args.length; at++) {
		const word = args[at];
		if (word === "--out") asked.out = args[++at] || die("--out needs a path");
		else if (word.startsWith("-")) die("usage: dw handout [<record>] [--out <path>]");
		else asked.name = word;
	}
	return asked;
}
function exportedRecord(dw, name) {
	if (name === "") {
		const folder = defaultRecord(dw) ?? die("there is no record to export yet (dw records lists them)");
		return {
			name: path.basename(folder),
			folder
		};
	}
	if (name.includes("/") || name.startsWith(".")) die("a record name is a plain folder name (dw records lists them)");
	const folder = path.join(dw.paths.records, name);
	if (!isFile(path.join(folder, "journal.md"))) die(`no such record: ${folder} (dw records lists them)`);
	return {
		name,
		folder
	};
}
/**
* The Record that is exported when none is named: the one of the walkthrough that runs, else the last one that was
* started, resumed or named, else the one whose journal changed last (Records from before that pointer).
*/
function defaultRecord(dw) {
	const running = recordDir(dw);
	if (running !== void 0) return running;
	const last = readBody(path.join(dw.paths.home, "last_record"));
	if (last !== "" && isFolder(last)) return last;
	let names = [];
	works(() => names = readdirSync(dw.paths.records));
	let newest;
	for (const name of names.toSorted()) {
		const folder = path.join(dw.paths.records, name);
		const journal = path.join(folder, "journal.md");
		if (name.startsWith(".") || !isFile(journal)) continue;
		const at = statSync(journal).mtimeMs;
		if (!newest || at > newest.at) newest = {
			folder,
			at
		};
	}
	return newest?.folder;
}
/**
* One export at a time for a Record and for a target: always the Record's lock first, so two exports never wait for each
* other in a circle.
*/
async function lockExport(dw, record, target) {
	mkdirSync(path.join(dw.paths.home, "locks"), { recursive: true });
	const options = {
		wait: 120,
		quiet: true
	};
	const ofRecord = await holdLock(dw, exportLock(dw, "record", record.folder), options);
	if (!ofRecord) stopExport(dw, "HANDOUT_RECORD", `another export of ${record.name} is already running: export again in a moment`);
	const ofTarget = await holdLock(dw, exportLock(dw, "target", target.file), options);
	if (!ofTarget) {
		ofRecord.release();
		stopExport(dw, "HANDOUT_OUT_EXISTS", `another export is already writing ${target.shown}: export again in a moment`);
	}
	return [ofTarget, ofRecord];
}
/** Ends the export for a page that no list holds, and for a Record without a page, in this order: one can hide the other. */
function refuseUnlistedPages(dw, record) {
	if (pageNames(record.folder).some((name) => /^[0-9][^]*-[^]*\.md$/.test(name) && name.includes("\n"))) stopExport(dw, "HANDOUT_RECORD", `a page file of ${record.name} has a line break in its name: rename it (pages/NN-title.md), then export again`);
	refuseOddEntry(dw, record);
	if (recordPages(dw, record.folder).length > 0) return;
	stopExport(dw, "HANDOUT_EMPTY", `${record.name} has no pages: pages shown with dw explain while it records end up here`);
}
/** Runs WORK with a scratch folder, which goes however the call ends: it holds copies of the pages. */
async function inScratchFolder(dw, work) {
	let folder = "";
	if (!works(() => folder = mkdtempSync(path.join(dw.env["TMPDIR"] || tmpdir(), "dw-handout.")))) stopExport(dw, "HANDOUT_RENDERER", "no scratch folder could be made (mktemp -d failed: is the disk full?): nothing was read or written");
	const cleanUp = () => {
		const log = path.join(folder, "handout.log");
		if (isFile(log)) publishLog(dw, log);
		works(() => rmSync(folder, {
			recursive: true,
			force: true,
			maxRetries: 10,
			retryDelay: 50
		}));
	};
	const forget = dw.onExit(cleanUp);
	try {
		return await work(folder);
	} finally {
		cleanUp();
		forget();
	}
}
/**
* Copies the libraries that draw the pages into the scratch folder: WebKit loads no script through a link that leads out of
* the folder it may read. The digest is taken of the copy, which is what the renderer loads.
*/
function copyLibraries(dw, scratch, libraries) {
	mkdirSync(path.join(scratch, "explain/vendor"), { recursive: true });
	for (const { name, url, sha256 } of libraries) {
		const copy = path.join(scratch, "explain/vendor", name);
		works(() => copyFileSync(path.join(dw.paths.explain, "vendor", name), copy));
		if (digestOf$2(copy) === sha256) continue;
		stopExport(dw, "HANDOUT_VENDOR", `${name} is missing or not the version dw expects (from ${url}): check the network, then run dw doctor`);
	}
}
/** Says every marker error of every page at once. A page is named by its number: its file name is made from its title. */
function refuseMarkerErrors(dw, { problems }) {
	const errors = problems.filter(({ problem }) => problem.kind === "error");
	if (errors.length === 0) return;
	for (const { page, problem } of errors) dw.out(`handout: HANDOUT_MARKER page ${page}:${problem.line}: ${problem.text}\n`);
	throw new Exit(1);
}
/**
* The time limit of one page. `DW_HANDOUT_PAGE_LIMIT_MS` stands over it for the checks, which render several at a time;
* anything but a whole number from 1 with nine digits at most is no limit.
*/
function pageLimitMs(dw) {
	const asked = dw.env["DW_HANDOUT_PAGE_LIMIT_MS"] ?? "";
	return /^[0-9]{1,9}$/.test(asked) && Number(asked) > 0 ? Number(asked) : HANDOUT_PAGE_LIMIT_MS;
}
/** Hands the renderer its input and gives what it published. Ends the export, with its reasons said, when it did not. */
async function runRenderer(dw, scratch, input) {
	const file = path.join(scratch, "input.json");
	writeFileSync(file, JSON.stringify(input));
	const program = path.join(scratch, "HandoutRenderer");
	if (!await copyRenderer(dw, program)) stopExport(dw, "HANDOUT_RENDERER", `the renderer could not be built or copied: see ${buildLog(dw)} (dw doctor checks swiftc)`);
	dw.err(`handout: checking and rendering ${input.pages.length} page(s)…\n`);
	const { status, result } = await render(dw, program, file, input.log);
	const isPublished = publishLog(dw, input.log);
	if (isPublished) works(() => rmSync(input.log));
	if (!result) stopExport(dw, "HANDOUT_RENDERER", `the renderer ended without a result (exit ${status}): see ${handoutLog(dw)}`);
	if (result.ok) return result;
	for (const { code, message } of result.diagnostics) dw.out(`${printable(`handout: ${code} ${message}`)}\n`);
	if (result.diagnostics.some(({ code }) => code === "HANDOUT_RENDERER")) dw.out(`  log: ${isPublished ? handoutLog(dw) : result.log}\n`);
	throw new Exit(1);
}
/** Says what was written, with every warning, and writes the journal's line. The Handout is there by now: nothing fails. */
function sayWritten(dw, record, { shown }, staged, result) {
	const warnings = [...staged.problems.map(({ page, problem: { line, text } }) => `page ${page}:${line}: HUD wording in text a Handout shows: 「${text}」`), ...result.warnings.map(({ page, message }) => printable(page === void 0 ? message : `page ${page}: ${message}`))];
	const journal = path.join(record.folder, "journal.md");
	const line = `- ${clockTime(dw.now())} 📤 Handout → ${shown}\n`;
	if (!(isFile(journal) && plainOrAbsent(journal) && works(() => appendFileSync(journal, line)))) warnings.push(`${journal} could not be written: the export is not in the journal`);
	if (staged.stacked.length > 0) dw.out(`handout: left out, as each explains a selection of another page: page ${staged.stacked.join(", ")} (dw explain <its Markdown> makes it a page of its own)\n`);
	const { pages, diagrams } = result;
	dw.out(`handout: written ${shown} (${pages} pages, ${diagrams} diagrams, ${warnings.length} warnings)\n`);
	for (const warning of warnings) dw.out(`  warning: ${warning}\n`);
}
// src/mark/command.ts
/**
* `dw code <file>:<from>[-<to>] --in <w-ID>`, or `<file> --match <text file> --in <w-ID>`: opens the file in that window
* of a JetBrains IDE, and marks the lines when it was given a range or a pasted text. Prints where they are on the screen.
*
* It holds the Notes' lock: opening a line can change the file under another dw code or dw note --code. One gate stands
* for the whole command, and each key gives way to the user again. Called by the agent in a demonstration.
*/
async function code(dw, args) {
	const ask = linesAsk(args);
	const lines = await linesToMark(dw, ask);
	await gate(dw);
	if (!await ensureHud(dw)) return 3;
	markAction(dw);
	mkdirSync(dw.paths.explain, { recursive: true });
	const lock = await holdLock(dw, path.join(dw.paths.explain, ".note-lock"));
	if (!lock) return 1;
	try {
		if (ask.match === "" && !ask.target.slice(ask.target.lastIndexOf(":")).includes("-")) {
			await openLines(dw, lines);
			dw.out(`opened: ${lines.file} L${lines.from}\n`);
			return 0;
		}
		const { rect, checked } = await markLines(dw, lines);
		dw.out(`marked: ${lines.file} L${lines.from}-${lines.to} at ${rect}${checked ? "" : " (not read back)"}\n`);
		return 0;
	} finally {
		lock.release();
	}
}
function linesAsk(args) {
	const ask = {
		target: "",
		window: "",
		match: ""
	};
	for (let at = 0; at < args.length; at++) {
		const [word = "", next] = args.slice(at, at + 2);
		if (word === "--in") ask.window = next || die("--in needs a w-ID");
		else if (word === "--match") ask.match = next || die("--match needs a text file");
		else {
			ask.target = word;
			continue;
		}
		at++;
	}
	return ask;
}
// src/record/command.ts
/**
* `dw record [<name>]`: names the Record of the running walkthrough, or starts to record it; the pages already shown are
* kept too. Without a name it says which Record it is.
*
* It holds bridge.lock and then the explainer's lock from before the Record is renamed to the last page saved, the order
* dw go and dw end take them in: a start never records into a folder that is renamed meanwhile (issue 207), two dw record
* take turns, and no page is shown again under another title in between. Called by the agent, also after dw end, for the
* page that dw end names.
*/
async function record(dw, args) {
	const [name = ""] = args;
	if (name === "") {
		const folder = recordDir(dw);
		dw.out(folder === void 0 ? "not recording: dw record <name>\n" : `recording: ${folder}\n`);
		return 0;
	}
	if (!isRecordName(name)) {
		dw.err(`dw record: a record name is one plain folder name (no slash, no leading dot, no control character): ${printableName(name)}\n`);
		return 2;
	}
	const began = panelAtBegin(dw);
	const locks = await holdBoth(dw);
	if (!locks) {
		dw.err(`dw record: the record was not named or started (see above): run dw record ${shellWord(name)} again\n`);
		return 1;
	}
	try {
		return await nameRecord(dw, name, began);
	} finally {
		for (const lock of locks.toReversed()) lock.release();
	}
}
/** Takes bridge.lock and then the explainer's lock; none is held when one is not had. */
async function holdBoth(dw) {
	const { bridge, explain } = dw.paths;
	for (const folder of [bridge, explain]) mkdirSync(folder, { recursive: true });
	const lifecycle = await holdLock(dw, path.join(bridge, "bridge.lock"));
	if (!lifecycle) return void 0;
	const panel = await holdLock(dw, path.join(explain, ".dw-lock"));
	if (panel) return [lifecycle, panel];
	lifecycle.release();
}
async function nameRecord(dw, name, began) {
	let folder = path.join(dw.paths.records, name);
	const word = shellWord(name);
	const refusal = panelRefusal(dw, began);
	if (refusal !== void 0) {
		dw.err(`dw record: the record was not named or started: ${refusal}\n`);
		return 1;
	}
	const taken = isSamePlace(recordDir(dw) ?? "", folder) ? void 0 : folderTaken(dw, name, "record");
	const pending = readPending(dw);
	const settled = await savePending(dw);
	if (settled === "unsaved") {
		dw.err(`dw record: the record was not named or started: record the page above first, then run dw record ${word} again\n`);
		return 1;
	}
	if (taken !== void 0) {
		if (settled === "saved" && recordDir(dw) === void 0 && isSamePlace(pending?.record ?? "", folder)) {
			dw.out(`dw record: page ${pending?.number} went into ${folder}, the Record of the walkthrough that ended (dw go ${word} takes it up)\n`);
			return 0;
		}
		dw.err(`${taken}\n`);
		sayKeptPages(dw, folder);
		return 1;
	}
	const running = recordDir(dw);
	if (running !== void 0 && isSamePlace(running, folder)) folder = running;
	mkdirSync(dw.paths.records, { recursive: true });
	if (running !== void 0 && running !== folder && !isThere(folder)) {
		if (!works(() => renameSync(running, folder))) {
			dw.err(`dw record: ${running} could not be renamed (check its permissions): nothing changed\n`);
			return 1;
		}
		setRecordDir(dw, folder);
	}
	initRecord(dw, folder);
	setRecordDir(dw, folder);
	return savePanel(dw, folder, word);
}
/** Saves the panel's pages that the Record lacks, and says which it could not. */
async function savePanel(dw, folder, word) {
	const panel = isFile(indexFile(dw)) ? readPanel(dw) : {
		current: 0,
		entries: []
	};
	if (!panel) {
		dw.out(`recording: ${folder}\n`);
		dw.err(`dw record: the panel's index (${indexFile(dw)}) could not be read, so its pages were not saved in the record: show a page again (dw explain <file> --page N) or clear the panel, then run dw record ${word}\n`);
		return 1;
	}
	const { missing, lost, unnumbered } = await savePages(dw, folder, panel);
	dw.out(`recording: ${folder}\n`);
	if (missing.length > 0) dw.err(`dw record: page(s) ${missing.join(" ")} of the panel could not be saved in the record yet (see above): run dw record ${word} again to save them\n`);
	if (lost.length > 0) dw.err(`dw record: page(s) ${lost.join(" ")} of the panel have no source left in ${dw.paths.explain}/pages, so the record does not hold them: show each again (dw explain <file> --page N), then run dw record ${word}\n`);
	if (unnumbered > 0) dw.err(`dw record: ${unnumbered} of the entries in the panel's index (${indexFile(dw)}) carry no page number (a whole number from 1): they were not saved\n`);
	sayKeptPages(dw, folder);
	return missing.length === 0 && lost.length === 0 && unnumbered === 0 ? 0 : 1;
}
async function savePages(dw, folder, panel) {
	const missing = [];
	const lost = [];
	let unnumbered = 0;
	for (const entry of panel.entries) {
		const number = panelPage(entry)?.number;
		if (number === void 0) {
			unnumbered++;
			continue;
		}
		if (hasPage(folder, number)) continue;
		const source = pageSource(dw, number);
		if (!isFile(source)) {
			lost.push(number);
			continue;
		}
		const { title, given } = panelTitle(fieldsOf(entry)["title"], number, source);
		if (!await savePage(dw, {
			number,
			title,
			source,
			given,
			record: folder,
			quiet: true
		})) missing.push(number);
	}
	return {
		missing,
		lost,
		unnumbered
	};
}
// src/record/records.ts
/** `dw records`: every recorded walkthrough, how many pages it holds and its folder. Called by the agent for a resume. */
function records(dw) {
	const folder = dw.paths.records;
	if (!isFolder(folder)) {
		dw.out(`no recorded walkthroughs yet: ${folder}\n`);
		return 0;
	}
	for (const name of readdirSync(folder).toSorted()) {
		const record = path.join(folder, name);
		if (name.startsWith(".") || !isFolder(record)) continue;
		dw.out(`${name}\t${recordPages(dw, record).length} pages\t${record}\n`);
	}
	return 0;
}
// src/rules/command.ts
/**
* `dw rules [NAME]`: the rule files with the last hand-over, or the text of one.
*
* Why it exists: the Bridge hands the rules over. This is for looking, and for a session without a Bridge, where the line
* of dw go sends the agent here. Ends with 2 for a name that no rule file has, 3 for a file that cannot be read.
*/
function rules(dw, args) {
	if (!isFile(rulesFile(dw))) die(`the list of rule files is missing: ${rulesFile(dw)}`);
	const [wanted = ""] = args;
	if (wanted !== "") {
		printRule(dw, wanted);
		return 0;
	}
	dw.out("The rule files of a walkthrough, in the order the plugin hands them to the agent:\n");
	for (const { name, file } of rulesList(dw)) {
		const size = isFile(file) ? `${String(fileSize(file)).padStart(7)} B ` : "MISSING   ";
		dw.out(`  ${name.padEnd(20)} ${size} ${file}\n`);
	}
	dw.out(`last hand-over: ${handOverWords(dw)}\n`);
	return 0;
}
function printRule(dw, wanted) {
	const rule = rulesList(dw).find(({ name }) => name === wanted);
	if (!rule) throw new Exit(2, `dw: rules: no rule file is named '${wanted}' (dw rules lists them)`);
	if (!isFile(rule.file)) throw new Exit(3, `dw: rules: the rule file '${wanted}' is missing: ${rule.file}`);
	if (!works(() => dw.out(readFileSync(rule.file, "utf8")))) throw new Exit(3, `dw: rules: the rule file '${wanted}' cannot be read: ${rule.file}`);
}
function handOverWords(dw) {
	const last = lastHandOver(dw);
	if (!last) return "none yet";
	const to = dw.session !== "" && last.session === dw.session ? "this session" : "another session";
	const missing = last.missing.length > 0 ? `, missing: ${last.missing.join(", ")}` : "";
	return `${last.files} file(s) to ${to} at ${dayOf(last.at)} ${hourMinute(last.at)} (${last.why}), ${last.state}${missing}`;
}
// src/narration/step.ts
/**
* `dw step "<section>" [--flow "<flow>"]`: a new section, the prefix of the Status bar's lines and a heading in the
* journal.
*
* `--flow` keeps the section's flow in flow.txt: the bar shows it once the sentence is two minutes old. A step without
* it takes the file away, so a section never shows the flow of the one before. It ends the run of steps (dw note --step).
* Called by the agent at each new section.
*/
async function step(dw, args) {
	stopGate(dw);
	const section = sectionOf(args);
	if (!section) {
		dw.err("dw: step --flow needs the section and the flow\n");
		return 1;
	}
	const missing = emptyField(section.name, "section") ?? missingValue(section.name) ?? (section.flow === "" ? void 0 : emptyField(section.flow, "flow") ?? missingValue(section.flow));
	if (missing) {
		dw.err(valueMissing(missing));
		return 1;
	}
	const { bridge, explain } = dw.paths;
	for (const folder of [bridge, explain]) if (!works(() => mkdirSync(folder, { recursive: true }))) die(`the section was not changed (${folder} could not be made)`);
	const lifecycle = await holdLock(dw, path.join(bridge, "bridge.lock"), { wait: 0 });
	if (!lifecycle) return 1;
	const notes = await holdLock(dw, path.join(explain, ".note-lock"));
	if (!notes) {
		lifecycle.release();
		dw.err("dw: the section was not changed: another dw note or dw step is at work (run dw step again)\n");
		return 1;
	}
	try {
		stopGate(dw);
		clearAnnotations(dw);
		return await writeSection(dw, section);
	} finally {
		notes.release();
		lifecycle.release();
	}
}
/** The section in the arguments; undefined when `--flow` stands where it cannot, as it would pass for a name. */
function sectionOf(args) {
	const [name = "", flag, flow = ""] = args;
	if (args.length === 3 && flag === "--flow" && name !== "" && name !== "--flow" && flow !== "" && flow !== "--flow") return {
		name,
		flow
	};
	return args.includes("--flow") ? void 0 : {
		name: args.join(" "),
		flow: ""
	};
}
var emptyField = (text, field) => withoutBlanks(text) === "" ? `empty ${field}` : void 0;
/**
* Writes the name, the flow and the end of the run of steps together (issues 81, 131).
*
* Everything is staged first. What was there goes back when the line cannot be shown: on Stop (130) and when the HUD
* could not be built (3) too, which keep their own status. Called by `step` under both locks.
*/
async function writeSection(dw, { name, flow }) {
	const { home, explain } = dw.paths;
	const stepFile = path.join(home, "step");
	const flowFile = path.join(home, "flow.txt");
	const unchanged = (why) => {
		dw.err(`dw: the section was not changed (${why}\n`);
		return 1;
	};
	if (!plainOrAbsent(flowFile)) return unchanged(`${flowFile} is not a plain file)`);
	let stage = "";
	if (!works(() => stage = mkdtempSync(path.join(home, ".section.")))) return 1;
	const staged = (part) => path.join(stage, part);
	const drop = () => rmSync(stage, {
		recursive: true,
		force: true
	});
	const locked = `${stepFile} could not be written): the run of steps is as it was`;
	if (!(plainOrAbsent(stepFile) && works(() => {
		writeFileSync(staged("step"), name);
		if (isFile(stepFile)) copyKept(stepFile, staged("previous"));
	}))) {
		drop();
		return unchanged(locked);
	}
	if (flow !== "" && !works(() => writeFileSync(staged("new-flow"), `【${name}】 ${flow}\n`))) {
		drop();
		return unchanged(`${flowFile} could not be written)`);
	}
	if (isFile(flowFile) && !works(() => renameSync(flowFile, staged("flow")))) {
		drop();
		return unchanged(`${flowFile} could not be removed)`);
	}
	const flowBack = () => !isFile(staged("flow")) || works(() => renameSync(staged("flow"), flowFile));
	if (!works(() => renameSync(staged("step"), stepFile))) {
		if (!flowBack()) return 1;
		drop();
		return unchanged(locked);
	}
	const said = await contained(() => say$1(dw, [flow || name], { forSection: true }), dw.err);
	if (said !== 0) {
		if (!works(() => isFile(staged("previous")) ? renameSync(staged("previous"), stepFile) : remove(stepFile)) || !flowBack()) return 1;
		drop();
		return said === 3 || said === 130 ? said : 1;
	}
	const run = path.join(explain, "steps");
	if (isFolder(run) && !works(() => rmSync(run, { recursive: true }))) {
		drop();
		dw.err(`dw: the section is "${name}" now, but the run of steps before it could not be removed (${run}): remove that folder, or the next step is counted wrong\n`);
		return 1;
	}
	const record = recordDir(dw);
	if (record !== void 0 && journalWritable(dw, record)) {
		const file = path.join(record, "journal.md");
		writes(file, dw.err, () => appendFileSync(file, `\n## ${name}\n\n`));
	}
	if (flow !== "" && !works(() => renameSync(staged("new-flow"), flowFile))) {
		drop();
		dw.err(`dw: the section is "${name}" but ${flowFile} could not be written: after two minutes the bar will not keep it\n`);
		return 1;
	}
	drop();
	return 0;
}
/** `cp -p`: the copy that goes back in place of the file has the file's own bits and time. */
function copyKept(from, to) {
	copyFileSync(from, to, constants$1.COPYFILE_FICLONE);
	const { atime, mtime } = statSync(from);
	utimesSync(to, atime, mtime);
}
// src/timing/measure.ts
var NOTHING = {
	busy: 0,
	dw: 0,
	webkit: 0,
	tools: 0,
	model: 0,
	answering: 0
};
/** dw start is over when one of these comes, also when the HUD never came up */
var AFTER_START = /* @__PURE__ */ new Set([
	"dw.hud",
	"dw.page",
	"dw.note",
	"dw.annotate",
	"tool.start",
	"tool.end",
	"turn.start",
	"turn.end"
]);
/**
* Measures the waits in the lines of a log.
*
* - hud, first-page: from the prompt that ran /dw (without one: from dw go) to the bar's first drawing,
*   and to the first explanation after it: a page, a Note or an Annotation.
* - next-prepared, next: from 次へ to the next one of these; prepared when no tool call began in between.
* - question: from a message that left the Mirror to the first text of the reply, to the answer's kept Note, or to its
*   Annotation.
* - side: from the Return of a Side question to the first character of its answer, or to the line that says what is looked
*   up. side-lookup: from the same Return to the first character of an answer that needed a lookup.
*
* A page counts when a dw explain put it in front (dw.page), a Note when it arrived on screen (note.shown). A log
* without the HUD's own lines is measured to dw's (dw.hud, dw.note). An Annotation is always measured to dw's
* (dw.annotate). Called by dw timing, for a table and for --tsv.
*/
function measure(lines) {
	const found = [];
	const hudWrites = lines.some(({ event }) => event === "hud.shown" || event === "note.shown");
	const answering = answerTimes(lines);
	const spent = { ...NOTHING };
	let last;
	const open = {
		tools: 0,
		dw: 0,
		webkit: 0,
		answering: false
	};
	let start;
	let press;
	let asked;
	let side;
	let hudDone = false;
	let pageDone = false;
	let ownStart = false;
	const from = (at) => ({
		at,
		...spent
	});
	const emit = (wait, at, mark) => {
		const part = (key) => spent[key] - mark[key];
		const total = at - mark.at - part("answering");
		found.push({
			wait,
			total,
			commands: part("busy"),
			outside: total - part("busy"),
			dw: part("dw"),
			webkit: part("webkit"),
			tools: part("tools"),
			model: part("model"),
			answering: part("answering")
		});
	};
	const onScreen = (at) => {
		if (start && !pageDone) {
			emit("first-page", at, start);
			pageDone = true;
		}
		if (press) emit(press.began ? "next" : "next-prepared", at, press);
		press = void 0;
	};
	lines.forEach((line, index) => {
		const { at, detail } = line;
		if (last !== void 0) {
			const time = at - last;
			if (open.answering) spent.answering += time;
			else {
				if (open.tools > 0) spent.busy += time;
				spent[open.webkit > 0 ? "webkit" : open.dw > 0 ? "dw" : open.tools > 0 ? "tools" : "model"] += time;
			}
		}
		last = at;
		open.answering = answering.get(index) ?? open.answering;
		if (ownStart && AFTER_START.has(line.event)) {
			open.tools = Math.max(0, open.tools - 1);
			ownStart = false;
		}
		switch (hudWrites ? line.event : line.event.replace("dw.hud", "hud.shown").replace("dw.note", "note.shown")) {
			case "tool.start":
				open.tools++;
				if (press) press.began = true;
				break;
			case "tool.end":
				open.tools = Math.max(0, open.tools - 1);
				break;
			case "turn.end":
				open.tools = 0;
				break;
			case "dw.in":
				open.dw++;
				break;
			case "dw.out":
				open.dw = Math.max(0, open.dw - 1);
				break;
			case "hud.page":
				open.webkit++;
				break;
			case "prompt":
				if (detail !== "skill") break;
				start = from(at);
				hudDone = false;
				pageDone = false;
				break;
			case "dw.start":
				if (!start || hudDone) {
					start = from(at);
					hudDone = false;
					pageDone = false;
				}
				if (open.tools === 0) {
					open.tools = 1;
					ownStart = true;
				}
				break;
			case "hud.shown":
				if (start && !hudDone) {
					emit("hud", at, start);
					hudDone = true;
				}
				break;
			case "dw.page":
				open.webkit = Math.max(0, open.webkit - 1);
				if (detail.startsWith("front")) onScreen(at);
				break;
			case "note.shown":
				if (detail !== "keep") onScreen(at);
				else if (asked) {
					emit("question", at, asked);
					asked = void 0;
				}
				break;
			case "dw.annotate":
				onScreen(at);
				if (asked) emit("question", at, asked);
				asked = void 0;
				break;
			case "card.press":
				press = detail === "ok read" ? {
					...from(at),
					began: false
				} : void 0;
				break;
			case "mirror.sent":
				asked = from(at);
				break;
			case "side.sent":
				side = {
					...from(at),
					isLookedUp: false
				};
				break;
			case "side.look":
				if (side && !side.isLookedUp) emit("side", at, side);
				if (side) side.isLookedUp = true;
				break;
			case "side.text":
				if (side) emit(side.isLookedUp ? "side-lookup" : "side", at, side);
				side = void 0;
				break;
			case "reply.first":
				if (asked) emit("question", at, asked);
				asked = void 0;
		}
	});
	return found;
}
/** At which lines the user's time over a question in the chat begins and ends. A question without its answer has none. */
function answerTimes(lines) {
	const turns = /* @__PURE__ */ new Map();
	let asked;
	lines.forEach(({ event }, index) => {
		if (event === "question.asked") asked = index;
		else if (event === "question.answered" && asked !== void 0) {
			turns.set(asked, true);
			turns.set(index, false);
			asked = void 0;
		} else if (event === "turn.end") asked = void 0;
	});
	return turns;
}
/** The limit of a wait in ms, and its words. The limits are issue 80's, set against ChatGPT at high effort. */
function rowOf(wait) {
	return M(wait).with("hud", () => ({
		limit: 5e3,
		words: "/dw → the HUD on screen"
	})).with("first-page", () => ({
		limit: 2e4,
		words: "/dw → the first explanation"
	})).with("next-prepared", () => ({
		limit: 3e3,
		words: "次へ → the next Note or page, prepared"
	})).with("next", () => ({
		limit: 1e4,
		words: "次へ → the next Note or page, not prepared"
	})).with("question", () => ({
		limit: 5e3,
		words: "a Mirror question → the first line of the answer"
	})).with("side", () => ({
		limit: 1500,
		words: "a Side question → the first character of the answer"
	})).with("side-lookup", () => ({
		limit: 1e4,
		words: "a Side question → an answer with a lookup"
	})).exhaustive();
}
// src/timing/command.ts
var WAITS = [
	"hud",
	"first-page",
	"next-prepared",
	"next",
	"question",
	"side",
	"side-lookup"
];
/**
* `dw timing [<record>] [--tsv]`: where the time of a walkthrough went (issue 80).
*
* Reads the walkthrough that runs, else the newest log of a Record (a folder, or a name dw records lists). `--tsv` prints
* the measurements themselves for scripts/dw-bench. Ends with 1 when there is no log.
*/
function timing(dw, args) {
	const tsv = args.includes("--tsv");
	const named = args.findLast((word) => word !== "--tsv");
	const folder = named ? newestLog(isFolder(named) ? named : path.join(dw.paths.records, named)) : runningLog(dw);
	if (folder === void 0 || !isFolder(folder)) die("there is no timing log here: it is written while a walkthrough runs (dw go to dw end) and kept in its record under timing/");
	const measured = measure(timingLines(folder));
	dw.out(tsv ? measured.map(tsvLine).join("") : timingTable(measured));
	return 0;
}
var runningLog = (dw) => isFolder(dw.paths.timing) ? dw.paths.timing : newestLog(recordDir(dw));
/** The folder of the newest log a Record keeps (<record>/timing/<when it began>). */
function newestLog(record) {
	if (record === void 0 || !isFolder(path.join(record, "timing"))) return void 0;
	const newest = readdirSync(path.join(record, "timing"), { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name).toSorted().at(-1);
	return newest === void 0 ? void 0 : path.join(record, "timing", newest);
}
function tsvLine(one) {
	const { wait, total, commands, outside, dw, webkit, tools, model, answering } = one;
	return `${[
		wait,
		total,
		commands,
		outside,
		dw,
		webkit,
		tools,
		model,
		answering
	].join("	")}\n`;
}
var seconds = (ms) => `${(ms / 1e3).toFixed(1)} s`;
var columns = (n, figures, limit, ok, words) => `${n.padStart(3)} ${figures.map((figure) => figure.padStart(9)).join(" ")} ${limit.padStart(6)}  ${ok}  ${words}\n`;
/**
* The table of dw timing: for each wait how often it was measured, the median with its own split, what 95 of 100 stay
* under, and the worst.
*
* The median is a measurement that was made: the upper of two middle ones. The words come last, as they hold wide
* characters, which no column width counts right.
*/
function timingTable(measured) {
	let table = columns("n", [
		"median",
		"95 of 100",
		"worst",
		"commands",
		"outside",
		"dw+HUD",
		"WebKit",
		"answering"
	], "limit", "  ", "from → to");
	for (const wait of WAITS) {
		const { limit, words } = rowOf(wait);
		const all = measured.filter((one) => one.wait === wait).toSorted((one, other) => one.total - other.total);
		const median = all[Math.floor(all.length / 2)];
		const worst = all.at(-1);
		if (!median || !worst) {
			table += columns("0", Array(8).fill("-"), `${limit / 1e3} s`, "  ", words);
			continue;
		}
		const { total, commands, outside, dw, webkit, answering } = median;
		const figures = [
			total,
			(all[Math.ceil(all.length * .95) - 1] ?? worst).total,
			worst.total,
			commands,
			outside,
			dw,
			webkit,
			answering
		].map(seconds);
		table += columns(String(all.length), figures, `${limit / 1e3} s`, worst.total <= limit ? "ok" : "✗ ", words);
	}
	return table;
}
// src/windows/ad.ts
/** Commands of agent-desktop that read in the background: they need no demonstration without `--headed` and modifiers. */
var READS = /* @__PURE__ */ new Set([
	"snapshot",
	"find",
	"get",
	"is",
	"screenshot",
	"list-windows",
	"list-displays",
	"list-apps",
	"list-surfaces",
	"clipboard-get",
	"status",
	"version",
	"help",
	"--help"
]);
var isHeaded = (word) => word === "--headed" || word.startsWith("--headed=");
var namesModifiers = (word) => word === "--modifiers" || word.startsWith("--modifiers=");
/**
* Whether an action says itself where it goes: a window, or an element of a snapshot. An app alone does not say it: its key goes to
* whichever window of the app has the focus.
*/
var namesTarget = (args) => args[commandAt(args)] !== "batch" && args.some((word) => /^--window-id(?:=|$)|^@(?:[a-z0-9]+:)?e\d+$/.test(word));
/**
* `dw ad <agent-desktop args>`: agent-desktop in the session of the walkthrough, after the gate. Gives its status.
*
* A key sent this way is shown like one of dw press, and the modifiers that an action names are released after it.
*/
async function ad(dw, args) {
	const isAct = args[commandAt(args)] !== "wait" && !onlyReads(args);
	const wasAsking = userAsks(dw) || wasHeldForQuestion(dw);
	/**
	* After a question the user may be in another app, window or field, and after the act of another `dw` the focus too: a key that
	* names no place would land there.
	*/
	const knowsItsPlace = () => {
		if (namesTarget(args)) return Promise.resolve();
		throw new Exit(75, `✍️ this waited for a question of the user, or for another dw command, and the focus may be somewhere else now: nothing was sent. Look at the screen, then run it again${args[commandAt(args)] === "batch" ? "" : ", or name the place: --window-id <w-ID>, or the ref of an element"}`);
	};
	await gate(dw);
	if (!await ensureHud(dw)) return 3;
	markAction(dw);
	yieldToUser(dw);
	if (isAct && wasAsking) await knowsItsPlace();
	const [name, combo = ""] = args;
	const run = () => {
		if (name === "press" && combo !== "" && !combo.startsWith("-")) keycast(dw, combo);
		return desktop(dw, args, {
			stdin: "inherit",
			stdout: "inherit",
			finishes: true
		});
	};
	const { status } = isAct ? await withInput(dw, run, knowsItsPlace) : await run();
	if (name === "batch" || args.some(namesModifiers)) await releaseModifiers(dw);
	return status;
}
/**
* Releases the modifiers that an action of agent-desktop left set. False, with the reason said, when one stayed.
*
* Why: a mouse action with `--modifiers` posts its events with the modifier's flag and never the modifier's own release.
* The flag stays in the system's state, and every later click and key on the Mac carries it: a Shift click selects from
* the caret, a Command click leaves the HUD behind (issue 77; agent-desktop 1.4.0, macOS 26.7 and 27.0). `press` leaves
* nothing, as it posts the key to the app's own process. The HUD's program releases what is set while neither of its keys
* is down, so a key the user holds stays. The running HUD looks for such a flag too, a second later.
*/
async function releaseModifiers(dw) {
	const mode = "--release-modifiers";
	const program = await hudProgramThere(dw);
	if (program !== void 0 && knowsMode(program, mode)) return (await dw.run(program, [mode], { stdout: "inherit" })).status === 0;
	const place = program ?? hudProgram(dw)?.file ?? "the HUD's program";
	const why = isFile(place) ? `was built before ${mode}` : "is missing";
	dw.err(`dw: the modifiers of the action just sent were not released: ${place} ${why} (dw go builds it anew); a Shift or Command it left set changes every click and key until then\n`);
	return false;
}
/**
* What `dw ad` does with the demonstration: a wait hands the Mac back, a read in the background needs none.
*
* Even a click by reference can focus an app, and `--headed` always takes the Mac, wherever it stands. Called by the
* dispatcher.
*/
async function adDemonstration(dw, args) {
	const takesTheMac = args.some((word) => isHeaded(word) || namesModifiers(word));
	if (args[commandAt(args)] === "wait") {
		endDemonstration(dw);
		if (takesTheMac) die("dw ad wait gives the Mac back: remove --headed and --modifiers");
		return "none";
	}
	return onlyReads(args) ? "none" : "acts";
}
/** Whether a call reads in the background and takes no focus. */
function onlyReads(args) {
	return READS.has(args[0] ?? "") && !args.some((word) => isHeaded(word) || namesModifiers(word));
}
/** Where the command stands behind the global options, so that an argument of a click is never taken for a wait. */
function commandAt(args) {
	let at = 0;
	while (at < args.length) {
		const word = args[at];
		if (word === "--modifiers") at += 2;
		else if (isHeaded(word) || namesModifiers(word)) at++;
		else break;
	}
	return at;
}
// src/windows/click.ts
var USAGE = "usage: dw click-xy [--shot <file>] X,Y --in <window> [--expect <name>]";
/**
* `dw click-xy [--shot <png>] X,Y --in <w-ID|App> [--expect <name>]`: clicks a point after a look at the focus, the window
* and the element there.
*
* The Mirror and the Notes float above every app, so they are off the screen while it clicks (the file mirror-suspend).
*/
async function clickXy(dw, args) {
	const click = clickOf(args);
	await gate(dw);
	await requireFocus(dw, ["--in", click.target]);
	const hud = click.expected === "" ? "" : await elementProgram(dw);
	yieldToUser(dw);
	markAction(dw);
	const suspend = path.join(dw.paths.home, "mirror-suspend");
	const resume = () => void works(() => remove(suspend));
	const forget = dw.onExit(resume);
	if (!works(() => touch(suspend))) die("could not suspend the Mirror");
	try {
		await dw.sleep(450);
		yieldToUser(dw);
		const find = () => click.shot === "" ? onScreen(dw, click, hud) : onShot(dw, click, hud);
		const { x, y } = await find();
		return await clickAt(dw, {
			x,
			y
		}, async () => {
			const again = await find();
			if (again.x !== x || again.y !== y) die("the window moved while the user asked something: click again");
		});
	} finally {
		resume();
		forget();
	}
}
function clickOf(args) {
	let point = "";
	const options = {
		"--shot": "",
		"--expect": "",
		"--in": ""
	};
	const needs = {
		"--shot": "--shot needs the PNG from dw shot",
		"--expect": "--expect needs an element name",
		"--in": "--in needs a window"
	};
	for (let at = 0; at < args.length; at++) {
		const word = args[at];
		if (word === "--shot" || word === "--expect" || word === "--in") options[word] = args[++at] || die(needs[word]);
		else if (point === "") point = word;
		else die(`unexpected argument: ${word}`);
	}
	const [, x, y] = /^(-?[0-9]+),(-?[0-9]+)$/.exec(point) ?? [];
	if (x === void 0 || y === void 0) die(USAGE);
	const { "--shot": shot, "--expect": expected, "--in": target } = options;
	if (shot !== "" && !isWindowId(target)) die("--shot needs --in <w-ID> from dw shot");
	return {
		x: Number(x),
		y: Number(y),
		target,
		shot,
		expected
	};
}
/** The HUD's program for the look at the element. One built before that mode would start a second HUD. */
async function elementProgram(dw) {
	const program = await buildHud(dw);
	if (!program) die("could not build the HUD for the Accessibility check");
	if (!knowsMode(program.file, "--element-at")) die("the HUD has no --element-at mode: rebuild it before clicking");
	return program.file;
}
/** The point to click for a pixel of a shot. The window is looked at again after the element, which can take seconds. */
async function onShot(dw, click, hud) {
	const point = await shotPoint(dw, click.shot, click.target, click);
	if (click.expected === "") return point;
	await expectElement(dw, hud, point, click.expected);
	const again = await shotPoint(dw, click.shot, click.target, click);
	if (!isSameWindow(point.window, again.window)) {
		yieldToUser(dw);
		die("the window changed during the Accessibility check: take another shot");
	}
	return point;
}
/** The point to click for a point of the screen: the same window has the focus, at the same place, after the look. */
async function onScreen(dw, click, hud) {
	if (click.expected === "") {
		await requireFocus(dw, ["--in", click.target]);
		return click;
	}
	const focused = async () => {
		const window = await shownWindow(dw, click.target, "focused");
		if (window) return window;
		yieldToUser(dw);
		die(`refused: ${click.target} is not focused`);
	};
	const window = await focused();
	await expectElement(dw, hud, {
		window,
		x: click.x,
		y: click.y
	}, click.expected);
	if (!isSameWindow(window, await focused())) {
		yieldToUser(dw);
		die("the window changed during the Accessibility check: check the screen point again");
	}
	return click;
}
/**
* Ends the command unless the element at the point has the name, in this very window: a panel can cover it with another
* element of the same name.
*/
async function expectElement(dw, hud, { window, x, y }, expected) {
	const args = [
		"--element-at",
		String(x),
		String(y),
		window.id,
		String(window.pid)
	];
	const { status, stdout } = await dw.run(hud, args);
	yieldToUser(dw);
	const at = `${x},${y}`;
	if (status === 2) die(`refused: Accessibility could not confirm ${window.id} at ${at}. Check for a covering window`);
	const name = stdout.replace(/\n+$/, "");
	if (status !== 0 || name === "") die(`no accessible name at ${at}: check the target and Accessibility permission`);
	if (name !== expected) die(`refused: expected '${expected}' at ${at}, found '${name}'`);
}
/** Clicks and prints agent-desktop's answer, a refusal too. Gives the status of the command. */
async function clickAt(dw, { x, y }, look) {
	const args = [
		"--headed",
		"mouse-click",
		"--xy",
		`${x},${y}`
	];
	const { status, stdout } = await withInput(dw, () => desktop(dw, args, { finishes: true }), look);
	await dw.sleep(300);
	const answer = answerOf(stdout);
	if (!answer) die("could not read the click result");
	const { ok, error } = answer;
	const code = typeof error === "object" && error !== null && "code" in error ? error.code : null;
	dw.out(`${JSON.stringify({
		ok: ok ?? null,
		error: code
	})}\n`);
	if (status !== 0) return status;
	return ok === true ? 0 : 1;
}
// src/windows/focusChat.ts
/** Terminal's script: selects the tab of a tty, brings its window to the front and gives the window's id, else ''. */
var SELECT_TAB = `on run argv
  tell application "Terminal"
    repeat with w in windows
      try
        repeat with t in tabs of w
          if tty of t is (item 1 of argv) then
            set selected of t to true
            set index of w to 1
            activate
            return id of w
          end if
        end repeat
      end try
    end repeat
  end tell
  return ""
end run
`;
/**
* `dw focus-chat`: brings the Terminal tab that Claude Code runs in to the front, for a question that takes a longer
* answer. The Dialog goes, and the bar sends the user to the terminal.
*
* The tab is found by the tty of Claude Code's process (issue 165). Without one the Dialog stays, and nothing is guessed.
*/
async function focusChat(dw) {
	await gate(dw);
	const owner = dw.env["CLAUDE_PID"] || readWord(path.join(dw.paths.home, "owner.pid"));
	const tty = owner === "" ? "" : await processField(dw, "tty", owner);
	if (tty === "" || tty === "??") die("cannot tell which terminal runs the chat");
	yieldToUser(dw);
	works(() => remove(path.join(dw.paths.home, "ask.json")));
	showChatQuestion(dw);
	const { stdout } = await withInput(dw, () => dw.run("osascript", ["-", `/dev/${tty}`], {
		input: SELECT_TAB,
		stderr: "ignore"
	}));
	const window = stdout.trim();
	if (window === "") die(`the chat is not in Terminal.app (tty ${tty}): ask the user to switch to it`);
	dw.out(`chat in front: Terminal window ${window} (${tty})\n`);
	return 0;
}
// src/windows/press.ts
/** The checks by which agent-desktop refuses a key because it cannot see where the keyboard is. */
var FOCUS_CHECKS = /* @__PURE__ */ new Set(["window_active", "process_focus"]);
/**
* `dw press <combo> --in <w-ID|App>`: sends one key to the window or app that has the focus.
*
* It ends with 1 and the reason when the key did not go out: until issue 257 it ended with 0, and the agent went on as if
* the key had arrived. A Chrome that has just started names no element with the keyboard, and agent-desktop then sends
* nothing: the page is read once, which wakes that, and the key is sent again.
*/
async function press(dw, [combo = "", ...focus]) {
	if (combo === "") die("usage: dw press <combo> --in <w-ID|App>");
	await gate(dw);
	const window = await requireFocus(dw, focus);
	let target = focus[1];
	yieldToUser(dw);
	markAction(dw);
	const send = async (to) => keyAnswer((await withInput(dw, () => desktop(dw, [
		"press",
		combo,
		to,
		target
	], { finishes: true }), () => requireFocus(dw, ["--in", target]))).stdout);
	let answer = await send(target.startsWith("w-") ? "--window-id" : "--app");
	if (answer && hasNoKeyboardYet(answer)) {
		target = window.id;
		await desktopFor(dw, 5e3, [
			"find",
			"--window-id",
			target,
			"--role",
			"button",
			"--name",
			"dw"
		]);
		yieldToUser(dw);
		await requireFocus(dw, ["--in", target]);
		yieldToUser(dw);
		answer = await send("--window-id");
	}
	if (answer?.ok || answer?.delivery !== "not_delivered") keycast(dw, combo);
	if (answer) dw.out(`${JSON.stringify({
		ok: answer.ok,
		error: answer.code ?? null
	})}\n`);
	if (answer?.ok) return 0;
	if (answer?.delivery !== "not_delivered") die(`the key may have arrived or not (${answer?.message ?? "agent-desktop gave no answer"}). Look at the window before you press again`);
	die(`the key did not go out (${answer.message ?? ""})${nextStep(answer, target)}`);
}
/**
* Whether agent-desktop could not see where the keyboard is, and sent nothing. A shortcut to an app in the background is
* refused too: no read of the page changes that.
*/
function hasNoKeyboardYet({ delivery, check, cause }) {
	return delivery === "not_delivered" && FOCUS_CHECKS.has(check) && cause !== "background_chord";
}
function nextStep({ check, code }, target) {
	if (FOCUS_CHECKS.has(check)) return `. Run dw front "${target}", click where the key belongs, then press again`;
	return code === "AMBIGUOUS_TARGET" ? ". Name the window by its id (dw windows)" : "";
}
function keyAnswer(stdout) {
	const answer = answerOf(stdout);
	if (!answer) return void 0;
	const error = part(answer, "error");
	const details = part(error, "details");
	return {
		ok: answer["ok"] === true,
		delivery: part(error, "disposition")["delivery"],
		message: typeof error["message"] === "string" ? error["message"] : void 0,
		code: error["code"],
		check: details["check"],
		cause: details["cause"]
	};
}
/** An object inside an answer; an empty one when it is not there. */
function part(value, name) {
	const found = value[name];
	return typeof found === "object" && found !== null ? found : {};
}
// src/commands.ts
var reads = () => "reads";
var endsWalkthrough = () => "ends";
var acts = () => "acts";
var ends = () => "ends";
/** Every command, by the word the agent types. */
var COMMANDS = {
	act: { run: act },
	ad: {
		run: ad,
		demonstration: adDemonstration
	},
	annotate: {
		run: annotate,
		demonstration: (dw, [option]) => {
			if (option === "--clear" || !isFile(path.join(dw.paths.bridge, "demonstration"))) return "none";
			stopGate(dw);
			refuseWhenOff(dw, "dw annotate", "annotation");
			return "acts";
		}
	},
	build: { run: build },
	clear: {
		run: clear,
		access: endsWalkthrough,
		demonstration: clearNeeds
	},
	ask: {
		run: ask,
		demonstration: ends
	},
	"click-xy": {
		run: clickXy,
		demonstration: acts
	},
	code: {
		run: code,
		demonstration: () => "acts"
	},
	debug: {
		run: debug,
		access: debugAccess,
		demonstration: debugDemonstration
	},
	diff: {
		run: diff,
		access: ([verb]) => verb === "progress" ? "reads" : "changes",
		demonstration: (dw, [verb]) => verb === "show" && isFile(path.join(dw.paths.bridge, "demonstration")) ? "acts" : "none"
	},
	doctor: {
		run: doctor,
		access: reads
	},
	effort: {
		run: effort,
		access: (args) => args.length === 0 ? "reads" : "changes"
	},
	end: {
		run: end,
		access: endsWalkthrough,
		demonstration: endNeeds
	},
	"focus-chat": {
		run: focusChat,
		demonstration: acts
	},
	front: {
		run: front,
		demonstration: acts
	},
	explain: {
		run: explain,
		access: (args) => args.length === 1 && args[0] === "--progress" ? "reads" : "changes"
	},
	go: { run: go },
	gate: {
		run: gateCommand,
		demonstration: ends
	},
	handout: {
		run: handout,
		access: reads
	},
	keycast: { run: keycastCommand },
	layout: {
		run: layout,
		demonstration: acts
	},
	press: {
		run: press,
		demonstration: acts
	},
	note: {
		run: note,
		access: (args) => args[0] === "--clear" && args.length <= 2 ? "ends" : "changes",
		demonstration: (dw, args) => {
			if (!opensCode(args)) return "none";
			stopGate(dw);
			refuseWhenOff(dw, "dw note", "note");
			return "acts";
		}
	},
	pause: {
		run: (dw, args) => pause(dw, args),
		demonstration: () => "ends"
	},
	record: {
		run: record,
		access: (args) => args.length === 0 ? "reads" : "changes"
	},
	records: {
		run: records,
		access: reads
	},
	resume: { run: resume },
	rules: {
		run: rules,
		access: reads
	},
	say: {
		run: say$1,
		demonstration: (_dw, args) => args[0] === "--near" ? "acts" : "none"
	},
	shot: {
		run: shot,
		access: reads
	},
	stage: {
		run: stage,
		demonstration: acts
	},
	start: { run: start },
	step: { run: step },
	term: {
		run: term,
		demonstration: termDemonstration
	},
	timing: {
		run: timing,
		access: reads
	},
	"wait-user": {
		run: waitUser,
		demonstration: ends
	},
	windows: {
		run: windows,
		access: reads
	}
};
/** Whether a word is a command: `constructor`, which every object has, is none. Asked by the dispatcher first of all. */
var isCommand = (word) => Object.hasOwn(COMMANDS, word);
/** `dw gate`: only the Stop and typing check. Called by the agent before it acts by another way than `dw`. */
async function gateCommand(dw) {
	await gate(dw);
	return 0;
}
/** `dw keycast "<combo>"`: draws a combination that was sent by another way than dw press. */
async function keycastCommand(dw, [combo = ""]) {
	if (combo === "") die("usage: dw keycast \"<combo>\" (cmd+v, shift+down, escape)");
	await gate(dw);
	if (!await ensureHud(dw)) return 3;
	markAction(dw);
	return keycast(dw, combo) ? 0 : 1;
}
// src/call.ts
/** Commands that start a walkthrough, or run outside one: they open a log of their own and take the walkthrough over. */
var STARTS = /* @__PURE__ */ new Set([
	"start",
	"resume",
	"go",
	"build"
]);
/** The internal form with which packages/debug looks at the demonstration again. */
var CHECK_DEMONSTRATION = "--check-demonstration";
/** Signals that end a call. Its clean-up runs first. */
var ENDING_SIGNALS = [
	"SIGTERM",
	"SIGINT",
	"SIGHUP"
];
/**
* Runs one call of `dw` from its arguments to its exit status, clean-up included.
*
* The order is that of every command: the owner of the walkthrough, the timing log, what dw go left to say, the
* demonstration, then the command. Called once, by cli.ts.
*/
async function runCall(dw, argv) {
	const [name = "", ...args] = argv;
	let isOver = false;
	const signal = new Promise((resolve) => {
		for (const one of ENDING_SIGNALS) process.on(one, () => {
			dw.call.ending ||= !isOver;
			resolve(128 + constants.signals[one]);
		});
	});
	dw.onExit(() => timingCommandEnd(dw));
	const status = await Promise.race([dispatch(dw, name, args), signal]);
	isOver = true;
	while (dw.cleanups.length > 0) try {
		await dw.cleanups.pop()?.(status);
	} catch {}
	return status;
}
async function dispatch(dw, name, args) {
	try {
		if (name === CHECK_DEMONSTRATION) return checkAgain(dw);
		if (!isCommand(name)) {
			dw.out(USAGE$10);
			return 2;
		}
		const command = COMMANDS[name];
		const { bridge, home } = dw.paths;
		for (const folder of [
			bridge,
			path.join(home, "bin"),
			path.join(home, "term")
		]) works(() => mkdirSync(folder, { recursive: true }));
		if (!STARTS.has(name)) {
			dw.call.panelAtBegin = panelOf(dw);
			refuseAnotherSession(dw, name, command.access?.(args) ?? "changes", armsStep(name, args));
			await noteOwner(dw);
			timingCommandBegin(dw);
			await goNotice(dw, name);
			if (name !== "end" && name !== "clear") sayChangedSurfaces(dw);
		}
		await checkDemonstration(dw, await command.demonstration?.(dw, args) ?? "none");
		return await command.run(dw, args);
	} catch (error) {
		if (error instanceof Exit) {
			if (error.message !== "") dw.err(`${error.message}\n`);
			return mistake(name, error.status);
		}
		dw.err(`dw: ${name} could not go on: ${error instanceof Error ? error.message : String(error)}\n`);
		return mistake(name, 1);
	}
}
/**
* The status of a call that ended before its answer: 1 of dw ask and dw wait-user is the user's second answer and nothing
* else, as the agent goes on by it (issue 354). What went wrong before that ends with 2.
*/
var mistake = (name, status) => status === 1 && (name === "ask" || name === "wait-user") ? 2 : status;
/**
* Looks at the demonstration again for packages/debug, after it waited for the IDE or for Chrome: 0 while the one that dw
* debug began in is still on, else 75, or 130 for Stop.
*
* A newer request is never taken for that one. Outside the timing log: this is a part of the command that goes on.
*/
function checkAgain(dw) {
	dw.call.demonstration = dw.env["DW_DEBUG_DEMONSTRATION"] ?? "";
	if (dw.call.demonstration === "") {
		stopGate(dw);
		throw new Exit(75, `dw: outside a demonstration. First run ${ACT_FORM}`);
	}
	yieldToUser(dw);
	return 0;
}
/** Whether a Dialog is asked to run a step at 次へ. --ok, --no and --button take a value, which may read like an option. */
function armsStep(name, args) {
	if (name !== "wait-user") return false;
	for (let at = 0; at < args.length; at++) {
		if (args[at] === "--then") return true;
		if ([
			"--ok",
			"--no",
			"--button"
		].includes(args[at])) at++;
	}
	return false;
}
// src/dw.ts
/**
* The call this process makes. Called once, by cli.ts; tests start from it and replace parts.
*
* @param env - The environment of the process, the one the launcher changed put back.
*/
function createDw(env) {
	const home = env["DW_HOME"] || path.join(env["HOME"] || homedir(), ".local/state/desktop-walkthrough");
	const config = env["DW_CONFIG"] || path.join(env["HOME"] || homedir(), ".config/desktop-walkthrough");
	const plugin = env["DW_SKILL_DIR"] || pluginFolder(import.meta.dirname);
	const cleanups = [];
	const onExit = (cleanup) => {
		cleanups.push(cleanup);
		return () => {
			const at = cleanups.indexOf(cleanup);
			if (at !== -1) cleanups.splice(at, 1);
		};
	};
	const call = {
		demonstration: "",
		appOfWindow: /* @__PURE__ */ new Map(),
		placed: /* @__PURE__ */ new Map(),
		hasInput: false,
		inboxAtGate: void 0,
		panelAtBegin: "",
		githubStopped: false,
		ending: false,
		timing: "off"
	};
	const unlessEnded = async (work) => {
		const isCleanup = call.ending;
		const result = await work;
		return call.ending && !isCleanup ? new Promise(() => {}) : result;
	};
	return {
		paths: {
			home,
			bridge: path.join(home, "bridge"),
			explain: path.join(home, "explain"),
			timing: path.join(home, "timing"),
			records: path.join(config, "walkthroughs"),
			plugin
		},
		env,
		tools: readTools(plugin, env),
		session: env["CLAUDE_CODE_SESSION_ID"] ?? "",
		call,
		now: Date.now,
		sleep: (ms) => unlessEnded(new Promise((resolve) => setTimeout(resolve, ms))),
		run: (program, args, options) => unlessEnded(run(program, args, {
			...options,
			env: {
				...env,
				...options?.env
			}
		}, onExit)),
		out: (text) => write(1, text),
		err: (text) => write(2, text),
		cleanups,
		onExit
	};
}
/** The nearest folder above that holds the plugin's manifest: the bundle and the sources lie at different depths. */
function pluginFolder(from) {
	let folder = from;
	while (!isThere(path.join(folder, ".claude-plugin/plugin.json"))) {
		const above = path.dirname(folder);
		if (above === folder) throw new Error(`dw: no .claude-plugin/plugin.json above ${from}`);
		folder = above;
	}
	return folder;
}
/**
* Writes at once. Why not `process.stdout.write`: on a pipe it goes on after the call, and `process.exit` cuts it.
*
* A reader that has gone is no error of the command.
*/
function write(stream, text) {
	let rest = Buffer.from(text, "utf8");
	while (rest.length > 0) try {
		rest = rest.subarray(writeSync(stream, rest));
	} catch (error) {
		const code = errorCode(error);
		if (code === "EAGAIN") Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5);
		else if (code === "EPIPE" || stream === 2) return;
		else throw error;
	}
}
// src/cli.ts
/** What scripts/dw keeps of its caller before it starts Node, by the variable each belongs in: `=<value>`, or '' for unset. */
var CALLERS = {
	DW_CALLER_PATH: "PATH",
	DW_CALLER_NODE_VERSION: "VP_NODE_VERSION",
	DW_CALLER_VP_HOME: "VP_HOME",
	DW_CALLER_VP_TOOLS: "VP_PATH_INJECTED_TOOLS"
};
/**
* Goes back to the folder `dw` was called in, and gives the environment as the caller had it.
*
* Why: scripts/dw starts Node in `/`, and Vite+'s node puts a Node and an npm of its own first on PATH. The HUD, an editor
* or a project's command that `dw` starts would inherit both.
*/
function backToCaller() {
	const env = { ...process.env };
	const folder = env["DW_CALLER_FOLDER"];
	if (folder !== void 0) {
		works(() => process.chdir(folder));
		env["PWD"] = folder;
	}
	delete env["DW_CALLER_FOLDER"];
	for (const [kept, name] of Object.entries(CALLERS)) {
		const value = env[kept];
		delete env[kept];
		if (value === void 0) continue;
		if (value === "") delete env[name];
		else env[name] = value.replace(/^=/, "");
	}
	return env;
}
var [first, ...rest] = process.argv.slice(2);
process.exit(await (first === "--watch-prepared-step" ? watchStep(rest) : runCall(createDw(backToCaller()), process.argv.slice(2))));
