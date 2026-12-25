import { accessSync, appendFileSync, chmodSync, closeSync, constants, copyFileSync, fstatSync, linkSync, lstatSync, mkdirSync, mkdtempSync, openSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, rmdirSync, statSync, utimesSync, writeFileSync, writeSync } from "node:fs";
import { constants as constants$1, homedir, tmpdir } from "node:os";
import path from "node:path";
import { createHash, randomBytes, randomInt } from "node:crypto";
import { spawn } from "node:child_process";
import { isUtf8 } from "node:buffer";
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
// src/os/files.ts
/** The code of a file system error, such as `ENOENT`. Called by every catch that tells one failure from another. */
function errorCode(error) {
	return error instanceof Error && "code" in error && typeof error.code === "string" ? error.code : void 0;
}
/**
* Reads a file that has to be a plain one: opened once, no link followed, no pipe waited for.
*
* Why: a look at the path and then an open can meet two different things. What is open is judged here. Called where
* `dw` reads a Record's index, a Note's files and what the HUD or the user could have replaced.
*/
function readPlain(file) {
	return readOpened(file, constants.O_NOFOLLOW);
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
		opened = openSync(file, constants.O_RDONLY | constants.O_NONBLOCK | flags);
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
/** Whether something is at the path, a link that points nowhere included. */
function isThere(file) {
	return lstatSync(file, { throwIfNoEntry: false }) !== void 0;
}
/** `[ -f file ]`: a plain file, or a link to one. */
function isFile(file) {
	return statSync(file, { throwIfNoEntry: false })?.isFile() ?? false;
}
/** `[ -d folder ]`: a folder, or a link to one. */
function isFolder(folder) {
	return statSync(folder, { throwIfNoEntry: false })?.isDirectory() ?? false;
}
/** `[ -L file ]`. */
function isLink(file) {
	return lstatSync(file, { throwIfNoEntry: false })?.isSymbolicLink() ?? false;
}
/** `[ -f file ] && [ -x file ]`: a program that can be started. */
function isProgram(file) {
	return isFile(file) && allows(file, constants.X_OK);
}
/** `[ -w file ]`. */
function isWritable(file) {
	return allows(file, constants.W_OK);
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
	return lstatSync(file, { throwIfNoEntry: false })?.isFile() ?? true;
}
/** The size of a file in bytes, 0 when there is none. */
function fileSize(file) {
	const stat = statSync(file, { throwIfNoEntry: false });
	return stat?.isFile() ? stat.size : 0;
}
/** When a plain file that is no link was last written, in ms since 1970; undefined for anything else. */
function writtenAt(file) {
	const stat = lstatSync(file, { throwIfNoEntry: false });
	return stat?.isFile() ? stat.mtimeMs : void 0;
}
/** `touch file`: its time becomes now, and it is made when it is not there. */
function touch(file) {
	if (!touchExisting(file)) closeSync(openSync(file, constants.O_WRONLY | constants.O_CREAT | constants.O_NONBLOCK, 438));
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
// src/os/lock.ts
/** `open(2)` takes the file's advisory lock with this flag on macOS, the lock `flock(2)` takes. Node has no name for it. */
var O_EXLOCK = 32;
/** How often a lock that another `dw` holds is asked for again. */
var LOOK_MS = 15;
/**
* Holds the lock file while the caller changes what it guards; undefined, with the reason said, when it is not had.
*
* Why: two `dw` calls at the same time would take the same page number, delete each other's page or race on one file.
* It is the lock that the bash `dw` takes with `flock`, so both kinds of `dw` and `perl` wait for each other. No child
* inherits it: a program that `dw` starts never keeps it. Called by every command that changes a file others read.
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
			held = openSync(file, constants.O_RDWR | constants.O_CREAT | constants.O_NONBLOCK | constants.O_NOFOLLOW | O_EXLOCK, 438);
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
		await dw.sleep(LOOK_MS);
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
/** Whole seconds, or 10 for anything else, as the bash `dw` reads `DW_LOCK_WAIT`. */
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
// src/record/store.ts
/** The folder of the Record this walkthrough is kept in; undefined when it is kept in none. */
function recordDir(dw) {
	const folder = readBody(path.join(dw.paths.home, "record_dir"));
	return folder !== "" && isFolder(folder) ? folder : void 0;
}
/** The number a page's file name begins with: 1 and up, nine digits at most; undefined for a name that has none. */
function pageNumber(name) {
	const [, digits] = /^([0-9]{1,9})-/.exec(name) ?? [];
	const number = Number(digits ?? 0);
	return number >= 1 ? number : void 0;
}
/**
* The pages of a Record in reading order. Folders (pages/cleared-*) hold no pages.
*
* The one lister for resume, the handbook, records and handout. A page file with a line break in its name is said and
* left out.
*/
function recordPages(dw, record) {
	const folder = path.join(record, "pages");
	let names = [];
	works(() => names = readdirSync(folder));
	const pages = [];
	for (const name of names.toSorted()) {
		const file = path.join(folder, name);
		if (!/^[0-9][^]*-[^]*\.md$/.test(name) || !isFile(file)) continue;
		if (name.includes("\n")) {
			dw.err(`dw: a page file in ${folder} has a line break in its name: rename it\n`);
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
*/
function journalTo(dw, record, line) {
	if (!journalWritable(dw, record)) return;
	const file = path.join(record, "journal.md");
	writes(file, dw.err, () => appendFileSync(file, `- ${clockTime(dw.now())} ${line}\n`));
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
// src/session/owner.ts
/**
* The session that owns the walkthrough when it is another one than this call's; undefined when it is this one's or
* nobody's.
*
* '' stands for a walkthrough started outside Claude Code. Compared byte for byte, so a walkthrough started with no
* session takes a call with none. Called by the dispatcher, by a card before it arms a step, at every look of a
* prepared step, and by dw end once it holds bridge.lock (issue 185).
*/
function ownerOfAnother(dw) {
	const file = path.join(dw.paths.bridge, "owner");
	if (!isFile(file)) return void 0;
	const owner = firstLine$1(file);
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
* for a step it would arm on the owner's card. Nothing is refused while nobody owns a walkthrough. Called by the
* dispatcher before anything else runs, for every command that does not start a walkthrough.
*
* @param armsStep - The command is a card with `--then`: a prepared step runs for the owner alone.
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
	const { stdout } = await dw.run("/bin/ps", [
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
* Tells the agent that what was just shown waits out of sight: the user has taken the HUD off the screen.
*
* Called by the commands that show something, after they did.
*
* @param what - What was shown, such as `the page`.
*/
function hiddenNote(dw, what) {
	const file = path.join(dw.paths.home, "hud-hidden");
	if (!isFile(file) || !hudAlive(dw)) return;
	const keys = readBody(file);
	dw.err(`note: the user has hidden the HUD${keys ? ` (they bring it back with ${keys})` : ""}: ${what} shows when they do. Leave it hidden; say in the chat what is waiting if it cannot wait.\n`);
}
/** The words of a one-line state file of the Bridge. */
function bridgeWord(dw, name) {
	return readWord(path.join(dw.paths.bridge, name));
}
// src/session/preparedStep.ts
/**
* Whether the waiter may still run its prepared step: 0, or the status that says why not.
*
* 77: another card, walkthrough or session has taken over, or the waiter is gone. 130: Stop. 75: the user types. 76: a
* new message. A press takes ask.json away, and the waiter's line survives it, but not a card that replaced this one.
* The owner is read at every look too: another session's dw go writes its generation a moment before its name (issue
* 185). The waiter has to be alive: one that KILL ended leaves its line (issue 197). Called by `preparedStepGate` in the
* step, and by the waiter at each look.
*
* @param waiting - The card is still open: a draft in the HUD then ends nothing until the press.
*/
function preparedStepStatus(dw, wait, waiting = false) {
	const { bridge, home } = dw.paths;
	const owner = firstLine$1(path.join(home, "ask-waiter"));
	const [waiter = "", card = ""] = splitOnce(owner);
	if (firstLine$1(path.join(bridge, "watch.gen")) !== wait.generation || owner !== wait.owner || ownerOfAnother(dw) !== void 0 || !isAlive(waiter) || holdsAnotherCard(dw, card)) return 77;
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
/** Whether ask.json holds another card than this one. One read decides: a press takes the file away by rename. */
function holdsAnotherCard(dw, card) {
	const ask = readText(path.join(dw.paths.home, "ask.json")) ?? "";
	return ask.trim() !== "" && !ask.includes(`"id": "${card}"`) && !ask.includes(`"id":"${card}"`);
}
function splitOnce(line) {
	const at = line.indexOf(" ");
	return at === -1 ? [line, line] : [line.slice(0, at), line.slice(at + 1)];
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
// src/os/json.ts
/** A JSON value as an object whose fields the caller checks; undefined when it is none (a list, a text, null). */
function objectOf(value) {
	return typeof value === "object" && value !== null && !Array.isArray(value) ? value : void 0;
}
/** The JSON object of a file; undefined when the file cannot be read or holds anything else. */
function readObject(file) {
	return objectOf(readJson(file));
}
/** A field that is a text, '' for any other. */
function textIn(value) {
	return typeof value === "string" ? value : "";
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
		files: listOf(files, diffFileOf),
		excluded: listOf(excluded, stringOf),
		steps: listOf(steps, actionOf),
		shown: listOf(shown, stringOf)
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
function listOf(value, read) {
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
	const read = listOf(files, actionFileOf);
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
	const files = listOf(Array.isArray(pages) ? pages.flat() : void 0, fileOf$1);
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
function fileOf$1(value) {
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
var refuse = (why) => die(`dw diff open: ${why}: ${NOTHING$2}`);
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
var USAGE$6 = "usage: dw diff open <pull request URL> --map <file.json> [--exclude \"<glob>\"]... [--pace <seconds>]";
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
	if (ask.url === "" || ask.map === "") die(USAGE$6);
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
// src/compose.ts
/**
* Runs another command of `dw` as a part of this one and gives its status; what it prints goes where this one's goes.
*
* A command that is in TypeScript runs in this process, as a function call: this call's demonstration, gate and locks hold
* for it. One that is still in bash runs as a program of its own. Called by the commands that are made of others: dw act
* shows the Explainer, a Pause is a page and a Note.
*/
async function runCommand(dw, name, args) {
	const command = COMMANDS[name];
	if (command) return contained(() => command.run(dw, args), dw.err);
	const program = path.join(dw.paths.plugin, "scripts/dw");
	const { status } = await dw.run(program, [name, ...args], { stdout: "inherit" });
	return status;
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
// src/session/timing.ts
var EVENTS = new Set("dw.start dw.hud dw.page dw.note dw.in dw.out hud.page hud.shown note.shown card.press mirror.sent prompt turn.start turn.end tool.start tool.end question.asked question.answered reply.first".split(" "));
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
* Writes one line of `dw`'s own. Never fails its caller and never waits: no link is followed, and a pipe put under the
* name does not hold `dw` up. Without a log (outside a walkthrough) it does nothing.
*
* @param at - When it happened, in ms; now when left out.
*/
function timingMark(dw, event, detail = "", at) {
	if (!isFolder(dw.paths.timing)) return;
	const { O_WRONLY, O_APPEND, O_CREAT, O_NONBLOCK, O_NOFOLLOW } = constants;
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
	return readdirSync(folder).filter((name) => name.startsWith(`turn-${tag}-`) && name.endsWith(".tsv")).toSorted().toSorted((one, other) => {
		const [a, partA] = order(one);
		const [b, partB] = order(other);
		return a < b ? -1 : a > b ? 1 : partA - partB;
	});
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
// src/hud/program.ts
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
var md5 = (bytes) => createHash("md5").update(bytes).digest("hex");
/**
* The digest of what a program is built from: the MD5 of its flags and of the names and contents of the folder's
* *.swift. The folder's own path does not count. Undefined when a file cannot be read.
*
* The bash `dw` makes the same digest with `md5 -r`, so both find one program. Called for the HUD and for the Handout's
* renderer (issues 178, 192).
*/
function swiftSourcesDigest(folder, flags) {
	let sums = "";
	return works(() => {
		const names = readdirSync(folder).filter((name) => name.endsWith(".swift") && !name.startsWith("."));
		if (names.length === 0) throw new Error("no sources");
		names.sort((one, other) => Buffer.compare(Buffer.from(one), Buffer.from(other)));
		sums = names.map((name) => `${md5(readFileSync(path.join(folder, name)))} ${name}`).join("\n");
	}) ? md5(`${flags.join(" ")}\n${sums}\n`) : void 0;
}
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
			...files.toSorted().map((name) => path.join(folder, name)),
			"-o",
			part
		], {
			stderr: "pipe",
			stdout: "inherit"
		});
		note(built.stderr);
		if (built.status !== 0) return { kind: "failed" };
		try {
			remove(sources);
			renameSync(part, program);
		} catch (error) {
			note(`${errorCode(error) ?? String(error)}: ${program} could not be put in place\n`);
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
	mkdirSync(path.join(dw.paths.home, "bin"), { recursive: true });
	const tidy = await holdLock(dw, path.join(dw.paths.home, "bin/.tidy-lock"));
	if (!tidy) return void 0;
	const dated = works(() => {
		mkdirSync(folder, { recursive: true });
		utimesSync(folder, /* @__PURE__ */ new Date(), /* @__PURE__ */ new Date());
	});
	tidy.release();
	if (!dated) return void 0;
	const lock = await holdLock(dw, path.join(folder, "build.lock"), { wait: 120 });
	if (!lock) return void 0;
	try {
		if (isBuiltFrom(program.file, program.digest)) return program;
		return M(await buildSwift(dw, program.file, log, sources, HUD_SWIFTC_FLAGS)).with({ kind: "built" }, () => program).with({ kind: "noDigest" }, () => failed(`the digest of ${sources}/*.swift could not be taken (md5)`, "check that the folder can be read, then run dw build again.")).with({ kind: "failed" }, () => {
			const lines = (readText(log) ?? "").split("\n");
			dw.err(`${lines.find((line) => line.includes("error:")) ?? lines[0]}\n`);
			return failed(`full log: ${log}`, "correct the source and run dw build again.");
		}).with({ kind: "noDigestAfter" }, () => failed(`the HUD was built, but the digest of ${sources}/*.swift could not be taken again (md5)`, "check that the folder can be read, then run dw build again.")).with({ kind: "notPlain" }, () => failed(`${program.file} is not a plain file`, "remove it, then run dw build again.")).with({ kind: "digestNotWritten" }, () => failed(`the HUD was built, but ${program.file}.sources could not be written: every command would build it again`, "make that path a writable file, then run dw build again.")).exhaustive();
	} finally {
		lock.release();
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
	return M(await launchHud(dw, "join")).with("up", () => {
		dw.err("dw: the HUD was not running: relaunched it\n");
		return true;
	}).with("failed", () => true).with("notBuilt", () => false).exhaustive();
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
/** `cmp -s`: whether two files hold the same bytes. The sizes are compared first, as most calls find no difference. */
function sameBytes(one, other) {
	if (statSync(one).size !== statSync(other, { throwIfNoEntry: false })?.size) return false;
	return readFileSync(one).equals(readFileSync(other));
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
	if (!lock) return "notBuilt";
	try {
		if (hudAlive(dw)) {
			if (why === "join") return "up";
			await quitHud(dw);
		}
		await prepareAssets(dw);
		const known = hudProgram(dw);
		const program = known && isBuiltFrom(known.file, known.digest) ? known : await buildHud(dw);
		if (!program) return "notBuilt";
		works(() => utimesSync(path.dirname(program.file), /* @__PURE__ */ new Date(), /* @__PURE__ */ new Date()));
		const digest = firstLine$1(`${program.file}.sources`);
		works(() => copyFileSync(path.join(plugin, "packages/mirror/dist/index.html"), state("mirror/index.html")));
		works(() => remove(state("hud.alive"), state("place.json")));
		const hud = startHud(dw, program.file);
		if (!await hasHeartbeat(dw, hud)) {
			if (hud.exitCode === null && hud.signalCode === null) hud.kill("SIGKILL");
			return "failed";
		}
		nameHudSources(dw, hud.pid, digest);
		timingMark(dw, "dw.hud");
		return "up";
	} finally {
		lock.release();
	}
}
/** Starts the program apart from this call: a process group of its own, which an end of a prepared step never reaches. */
function startHud(dw, program) {
	const { home } = dw.paths;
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
// src/session/demonstration.ts
/** How every message tells the agent to ask for a demonstration. */
var ACT_FORM = "dw act \"<what to show>\" --left <w-ID> --right <w-ID>|explainer (one window: --full <w-ID>, nothing to arrange: --as-is \"<reason>\")";
/** The HUD renews its acknowledgment every quarter second. An older one is a HUD that hangs. */
var SHOWN_MS = 2e3;
/**
* What one press of 実演を始める covers: this HUD, walkthrough, turn and inbox. Undefined outside a walkthrough of this
* session with a HUD.
*
* `dw act` keeps it with its card, and each later command compares: a Bridge can queue another turn without an idle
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
/** Whether ask.json is there and names the card. Called by the wait of a card and by what takes one away. */
function askNames(dw, card) {
	const ask = readJson(path.join(dw.paths.home, "ask.json"));
	return typeof ask === "object" && ask !== null && "id" in ask && ask.id === card;
}
/**
* Takes the card of a demonstration away: its request, and the card and the waiter if they are still this one's.
*
* Called under .ask-lock, by `endDemonstration` and by the waiter of the card as it ends.
*/
function withdrawDemonstrationCard(dw, card) {
	const { bridge, home } = dw.paths;
	remove(path.join(bridge, `demonstration-pending.${card}`));
	if (askNames(dw, card)) remove(path.join(home, "ask.json"));
	const waiter = path.join(home, "ask-waiter");
	if (firstLine$1(waiter).endsWith(` ${card}`)) remove(waiter);
}
/** Ends the demonstration, and a question for one that is still open: a late answer cannot start it again. */
async function endDemonstration(dw) {
	const { bridge, home } = dw.paths;
	for (const name of readdirSync(bridge).toSorted()) {
		if (!name.startsWith("demonstration-pending.act-") || !isFile(path.join(bridge, name))) continue;
		const lock = await holdLock(dw, path.join(home, ".ask-lock"), { wait: 5 });
		const gone = lock !== void 0 && works(() => withdrawDemonstrationCard(dw, name.slice(name.lastIndexOf(".") + 1)));
		lock?.release();
		if (!gone) die("cannot withdraw the demonstration request");
	}
	const files = [
		"demonstration",
		"demonstration-ready",
		"caption.json",
		"caption-shown"
	];
	if (!works(() => remove(...files.map((name) => path.join(bridge, name))))) die("cannot end the demonstration");
}
/** A failed close of the Debug browser leaves its records, and dw end takes the HUD away: where the next approval is had. */
var DEBUG_CLOSE_RETRY = "The Debug browser may still be open. When the user requests a new walkthrough, run dw go, then dw act \"デバッグ用のブラウザを閉じます\" --as-is \"閉じるだけ\". After approval, retry the command.";
/** Whether no HUD is there to approve a close: only a HUD that crashed comes back at `dw act`. */
function approvalNeedsStart(dw) {
	return (!isFile(path.join(dw.paths.bridge, "owner")) || isFile(path.join(dw.paths.home, "hud-closed-by-user"))) && !hudAlive(dw);
}
/**
* Lets a command that acts through only inside a demonstration the user approved, whose screen is arranged.
*
* Even a click by reference can focus an app. Called by the dispatcher with what the command says of its own arguments.
*/
async function checkDemonstration(dw, need) {
	const { bridge, home } = dw.paths;
	if (need === "none") return;
	if (need === "ends") return endDemonstration(dw);
	stopGate(dw);
	if (need === "closesBrowser" && approvalNeedsStart(dw)) die(DEBUG_CLOSE_RETRY);
	if (isFile(path.join(home, "hud-closed-by-user")) && !hudAlive(dw)) die("outside a demonstration. The user quit the HUD. Continue in chat until the user requests a new walkthrough.");
	const owner = path.join(bridge, "owner");
	if (need !== "acts" && isFile(owner) && bridgeWord(dw, "owner") !== dw.session) die("Retry with dw act in the owning session. If it is gone, wait for the user to request a new walkthrough, run dw go, then dw act … --as-is \"<reason>\" and retry after approval.");
	dw.call.demonstration = bridgeWord(dw, "demonstration");
	if (!demonstrationShown(dw)) die(`outside a demonstration. First run ${ACT_FORM}`);
	if (bridgeWord(dw, "demonstration-ready") !== dw.call.demonstration) die("dw act still arranges the screen: wait until it ends. If it has ended, run dw act again");
	touchExisting(path.join(bridge, "demonstration"));
}
// src/session/gate.ts
/**
* Honors the HUD before a command acts: Stop ends it (130), a message that is being typed is waited for.
*
* The wait has a limit, so a tool call never hangs the session: 75 means "still typing". Called first by every command
* that takes the keyboard or moves a window, and by dw gate.
*/
async function gate(dw) {
	stopGate(dw);
	const base = dw.env["DW_INBOX_BASE"];
	dw.call.inboxAtGate = base ? Number(base) : inboxSize(dw);
	if (dw.call.demonstration !== "") return yieldToUser(dw);
	const limit = Number(dw.env["DW_GATE_WAIT"] || 100);
	let looks = 0;
	while (userTypes(dw)) {
		if (looks === 0) dw.err("✍️ the user is typing a message in the HUD: waiting\n");
		await dw.sleep(200);
		looks++;
		if (stopOn(dw)) throw new Exit(130, STOPPED);
		if (looks >= limit * 5) throw new Exit(75, `✍️ the user is still typing after ${limit}s: do nothing else; run 'dw gate' again to keep waiting`);
	}
	if (looks === 0) return;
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
	const { n, pace } = showAsk(args);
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
function showAsk(args) {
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
* Shows the page through dw explain, which gives it its number, its place in the Record and its confirmation. Gives the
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
		return await runCommand(withEnvironment(dw, {
			DW_CODE_BUDGET: dw.env["DW_CODE_BUDGET"] || "10",
			dw_wrote_the_text: "1"
		}), "explain", [
			file,
			"--title",
			page.title
		]);
	} finally {
		drop();
		forget();
	}
}
/** The same call with more in its environment, for a command that runs as a part of it. */
function withEnvironment(dw, more) {
	return {
		...dw,
		env: {
			...dw.env,
			...more
		},
		run: (program, args, options) => dw.run(program, args, {
			...options,
			env: {
				...more,
				...options?.env
			}
		})
	};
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
* Waits until the page's last file is out. Stop, typing and a message end the wait, with their status.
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
		if (dw.now() >= until) return 0;
		await dw.sleep(200);
	}
}
// src/diff/command.ts
var USAGE$5 = "usage: dw diff open <pull request URL> --map <file.json> [--exclude \"<glob>\"]... [--pace <seconds>] | dw diff show <n> [--pace <seconds>] | dw diff progress";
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
	die(USAGE$5);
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
// src/session/effort.ts
var LEVELS = [
	"low",
	"medium",
	"high",
	"session"
];
var USAGE$4 = "usage: dw effort [low|medium|high|session]\n";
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
		dw.err(USAGE$4);
		return 2;
	}
	const file = path.join(dw.paths.home, "agent-effort");
	if (level !== "" && !works(() => replaceFile(file, `${level}\n`))) die(`the effort was not changed (${file} could not be written)`);
	dw.out(`effort: ${effortSetting(dw)}\n`);
	return 0;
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
// src/os/stoppable.ts
/**
* Gives a view of the call for a piece of work that a clean-up has to be able to stop.
*
* Why it exists: a signal ends the call while a command is in the middle of its work, and `runCall` then runs the
* clean-up beside that work. dw code would send its next key while its clean-up moves the keyboard away. A shell's trap
* waits for the program in front and never goes back to the work. Called by `markLines`.
*/
function stoppable(dw) {
	let stopped = false;
	let running = Promise.resolve();
	const never = new Promise(() => {});
	const held = async (work) => {
		if (stopped) return never;
		const result = await work();
		return stopped ? never : result;
	};
	const run = (...args) => held(() => {
		const program = dw.run(...args);
		running = program;
		return program;
	});
	return {
		dw: {
			...dw,
			run,
			sleep: (ms) => held(() => dw.sleep(ms))
		},
		stop: async () => {
			stopped = true;
			await running;
		}
	};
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
* @param options.of - The window the caller asks about: while `dw act` places windows, that one's app alone is asked.
*/
async function listWindows(dw, options = {}) {
	const app = options.of === void 0 ? void 0 : dw.call.appOfWindow.get(options.of);
	const { status, stdout } = await desktop(dw, ["list-windows", ...app ? ["--app", app] : []], { stderr: "ignore" });
	const answer = status === 0 ? answerOf(stdout) : void 0;
	if (!answer || answer["ok"] === false || !Array.isArray(answer["data"])) return void 0;
	const windows = answer["data"].filter((one) => typeof one === "object" && one !== null).map(windowOf$1);
	return options.short ? windows : windows.filter(({ frame }) => (frame?.height ?? 0) > LOWEST);
}
function windowOf$1(value) {
	const { id, app_name: app, pid, title, is_focused: focused, visible, bounds } = value;
	return {
		id: String(id ?? ""),
		app: String(app ?? ""),
		pid: typeof pid === "number" ? pid : void 0,
		title: typeof title === "string" ? title : "",
		focused: focused === true,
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
/** What has the focus, in words for a message: `w-12 Safari`, `none ` when nothing has. */
async function focusedBrief(dw) {
	const found = (await listWindows(dw))?.find(({ focused }) => focused);
	return `${found?.id ?? "none"} ${found?.app ?? ""}`;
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
		focusedRole: textIn(state["focusedRole"]),
		windowGone: typeof windows === "number" && windows > 0 && !("window" in state),
		areas: Array.isArray(areas) ? areas.flatMap((area) => areaOf(area) ?? []) : []
	};
}
function areaOf(value) {
	const area = objectOf(value);
	if (!area) return void 0;
	const { text, line, bounds, focused } = area;
	return {
		text: textIn(text),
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
// src/mark/keyboard.ts
/**
* Moves the keyboard out of the editor: with the IDE's own ActivateProjectToolWindow over its MCP server (PhpStorm and
* WebStorm), else by giving the focus to the Project tool window through accessibility.
*
* Both are addressed to the IDE. A click could land on a surface of the HUD that lies over the tool window, an answer of a
* Prompt card among them.
*/
async function moveKeyboardOut(dw, lines, editor) {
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
		const { status } = await runDebug(dw, [
			"ide-action",
			"--ide",
			ide,
			"--project",
			project,
			"ActivateProjectToolWindow"
		], {
			stdout: "ignore",
			stderr: "ignore"
		});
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
	const { status } = await dw.run(editor.hud, args, {
		stderr: "ignore",
		stdout: "ignore"
	});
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
// src/windows/place.ts
/**
* The layout of the HUD that runs; undefined when there is none, it is another HUD's or its numbers are odd.
*
* layout.json is never opened without a live HUD: the file of one that is gone says nothing.
*/
function layoutOf(dw) {
	const pid = firstLine$1(path.join(dw.paths.home, "hud.pid"));
	if (!/^[0-9]+$/.test(pid) || !isAlive(pid)) return void 0;
	const value = readJson(path.join(dw.paths.home, "layout.json"));
	if (typeof value !== "object" || value === null) return void 0;
	const layout = value;
	const { top, bottom, primary, screen } = layout;
	if (String(layout["pid"]) !== pid || typeof primary !== "boolean" || !isPoints(top)) return void 0;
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
/** Whether the HUD has measured the room under its bar: windows are then placed exactly. */
function isMeasured(room) {
	return room?.bottom !== void 0 && room.width !== void 0 && room.height !== void 0;
}
/**
* Moves a window to a frame and looks that it got there. Ends the command when it did not after three tries.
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
	const limit = fitBottom ?? frame.y + frame.height;
	let { y } = frame;
	let grows = false;
	let seen;
	for (let attempt = 1; attempt <= 3; attempt++) {
		checkLayout();
		yieldToUser(dw);
		if (measured) {
			await desktop(dw, size, quiet);
			let read = y;
			if (fitBottom !== void 0 && frame.y > room.top) read = await upperEdge(dw, id, frame.y, fitBottom);
			checkLayout();
			yieldToUser(dw);
			if (read === void 0) die(`cannot read the frame of ${id}`);
			y = read;
			if (y < room.top) die(noRoom);
		}
		if (!grows) {
			if ((await desktop(dw, [
				"move-window",
				"--window-id",
				id,
				"--x",
				String(frame.x),
				"--y",
				String(y)
			], quiet)).status !== 0) die(`cannot move ${id}${moveHint}`);
		}
		if (!measured) {
			yieldToUser(dw);
			await desktop(dw, size, quiet);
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
	if (!seen) die(`cannot read the frame of ${id}`);
	throw new Exit(1, `${command}: ${id} is ${Math.floor(seen.width)}x${Math.floor(seen.height)} at ${Math.floor(seen.x)},${Math.floor(seen.y)}, not ${frame.width}x${frame.height} at ${frame.x},${y}: the app did not take that place and size${fitHint}`);
}
var isShown = (frame) => frame.width > 0 && frame.height > 0;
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
// src/mark/text.ts
/** Fewer characters than this in one pasted line match too much. */
var SHORTEST = 8;
/** The lines of a file as an editor holds them: line ends made the same, without a byte order mark. */
function linesOf$1(text) {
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
	const lines = linesOf$1(file).map((line) => line.trim());
	const paste = linesOf$1(pasted).map((line) => line.trim());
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
var USAGE$3 = "usage: dw code <file>:<from>[-<to>] --in <w-ID> | dw code <file> --match <text file> --in <w-ID>";
/** The SHA-256 of a file's bytes, '' when it cannot be read. */
function digestOf(file) {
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
	if (target === "") die(USAGE$3);
	if (!id.startsWith("w-")) die("dw code needs --in <w-ID>: the window of the JetBrains IDE to mark the lines in (dw windows lists them)");
	const [, before = "", range = ""] = /^([^]*):([^:]*)$/.exec(target) ?? [];
	const [, first, last = first] = /^([0-9]{1,7})(?:-([0-9]{1,7}))?$/.exec(range) ?? [];
	const given = paste === "" ? before : target;
	if (paste === "" && first === void 0) die(`dw code takes <file>:<from>[-<to>] (like app/Foo.php:53-59), or <file> --match <text file>: not "${target}"`);
	if (!isFile(given)) die(`no such file: ${given} (a path from the current folder, or an absolute one)`);
	const file = path.join(realpathSync(path.dirname(given)), path.basename(given));
	const text = readText(file);
	const lines = text === void 0 ? [] : linesOf$1(text);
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
		digest: digestOf(file)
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
		const { stdout } = await desktop(dw, [
			"press",
			"shift+down",
			"--window-id",
			window
		], {
			stderr: "ignore",
			finishes: true
		});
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
	const work = stoppable(dw);
	const title = await openLines(work.dw, lines);
	const editor = {
		hud: program.file,
		pid: lines.pid,
		title
	};
	await waitForEditor(work.dw, lines, editor);
	let ending;
	const leave = (status) => ending ??= work.stop().then(() => leftSelected(dw, lines, editor, status));
	const forget = dw.onExit(leave);
	let read;
	try {
		const checked = await selectLines(work.dw, lines, editor);
		await work.dw.sleep(300);
		if (checked) read = await keyboardOut(work.dw, lines, editor);
	} catch (error) {
		if (error instanceof Exit && error.message !== "") dw.err(`${error.message}\n`);
		await leave(error instanceof Exit ? error.status : 1);
		throw error instanceof Exit ? new Exit(error.status) : error;
	} finally {
		forget();
	}
	const [x, y, width, height] = await stillRectangle(dw, lines, editor, read);
	if (digestOf(lines.file) !== lines.digest) die(`${lines.file} changed while dw code ran: look at it in the IDE (Edit → Undo) before you go on`);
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
// src/explain/vendor.ts
/** explain_vendor: puts the libraries in place that draw a page and a Note. */
function ensureLibraries(_dw, _options = {}) {
	return Promise.resolve();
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
		id: textIn(note["id"]),
		title: textIn(note["title"]),
		seq: typeof note["seq"] === "number" ? note["seq"] : 0,
		code: textIn(note["code"]),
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
// src/codeLinks/index.ts
/** code_local_pair: one --local pair. */
function localPair(_dw, url, file) {
	return {
		key: url ?? "",
		file: file ?? ""
	};
}
/** explain_code_enabled. */
function codePreviewsOn(_dw) {
	return true;
}
/** code_gen. */
function codeGeneration(_dw) {
	return "";
}
/** explain_code. */
function readCode(_dw, _read) {
	return Promise.resolve("");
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
async function reportLinks(dw, ask, { id, links, step, marked }) {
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
		generation: links.generation
	});
	if (report !== "") dw.out(report.endsWith("\n") ? report : `${report}\n`);
}
// src/note/options.ts
/** The options of dw note that take a value: what is said when it is missing. */
var VALUED = {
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
/** Reads the arguments of dw note. Ends the command for an option without its value. */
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
		if (isValued(word)) {
			if (!next) die(VALUED[word]);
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
		else source = word;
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
var isValued = (word) => Object.hasOwn(VALUED, word);
/** A step's name and place show in a row, on the reading card and in a list on a Pause's page. */
var oneLine = (text) => text.replace(/[\r\n\t]/g, " ");
/** A step's name is its Note's title unless one is given. */
var titleOf = (ask) => ask.title || ask.step;
/**
* What dw note refuses among its options before it reads anything; undefined when they can go together.
*
* One rule for dw note, and for the check of a prepared Note before its card opens (issue 172).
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
* It reads the words as `noteAsk` does: a title that says `--code` is a title. Called by the dispatcher and by a card that
* is asked to run a prepared Note.
*
* @param args - What stands after `note`.
*/
function opensCode(args) {
	for (let at = 0; at < args.length; at++) {
		const word = args[at];
		if (word === "--code") return true;
		if (word === "--local") at += 2;
		else if (isValued(word)) at++;
	}
	return false;
}
// src/os/input.ts
/**
* The whole standard input of the call.
*
* Read as a stream: a pipe that has nothing yet would fail a read of file 0. Called for a source of `-`.
*/
async function readInput() {
	const chunks = [];
	for await (const chunk of process.stdin) chunks.push(Buffer.from(chunk));
	return Buffer.concat(chunks);
}
// src/record/slug.ts
/** The bytes a title may take in a file name: macOS allows 255, and a number and `.md` stand around it. */
var LONGEST = 200;
/**
* A title as a part of a file name: no backtick, slash, colon or control character, one `-` for blanks in a row, 200
* bytes at most, cut between two characters.
*
* Called where a page or a Note is kept in the Record.
*/
function titleSlug(title) {
	const slug = title.replaceAll("`", "").replace(/[/:\t]/g, "-").replace(/[\p{Cc}]/gu, "").replace(/[ -]+/g, "-");
	let bytes = 0;
	let cut = "";
	for (const one of slug) {
		bytes += Buffer.byteLength(one);
		if (bytes > LONGEST) break;
		cut += one;
	}
	return cut;
}
// src/note/page.ts
var LINKS_BEGIN = "<!-- hud: code links begin -->";
var LINKS_END = "<!-- hud: code links end -->";
/**
* The HTML of a Note: explainer/note.html with the Note's data, and with the script for code links that the pages carry
* between two marks in explainer/page.html (@dw/codepreview holds the marks to their places). Undefined without them.
*
* The data is JSON inside a <script>: `<` is escaped, so no text can end that element.
*
* @param kept - The page lies one folder down, in explain/kept: a <base> points its libraries at explain/vendor (issue 78).
*/
function notePage(dw, note, kept) {
	const template = readText(path.join(dw.paths.plugin, "explainer/note.html"));
	const lines = (readText(path.join(dw.paths.plugin, "explainer/page.html")) ?? "").split("\n");
	const [begin, end] = [lines.indexOf(LINKS_BEGIN), lines.indexOf(LINKS_END)];
	if (template === void 0 || begin === -1 || end < begin) return void 0;
	const links = lines.slice(begin + 1, end);
	const data = JSON.stringify(note).replaceAll("<", String.raw`\u003c`);
	return template.split("\n").flatMap((line) => {
		if (line.includes("<!--DW_CODE_LINKS-->")) return links;
		if (line.includes("<!--DW_DATA-->")) return [data];
		return kept && line.includes("<meta charset=\"utf-8\">") ? [line, "<base href=\"../\">"] : [line];
	}).join("\n");
}
// src/note/steps.ts
var MOST_STEPS = 40;
/** The bytes that the text of one step may have, and those of a run's steps together. */
var MOST_TEXT = 32768;
var MOST_TEXTS = 409600;
var stepsFolder = (dw) => path.join(dw.paths.explain, "steps");
var runFile = (dw) => path.join(stepsFolder(dw), "run.json");
var textFile = (dw, n) => path.join(stepsFolder(dw), `${n}.md`);
/** Reads the run of the current section. Called by dw note, and by the reading card that names its step. */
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
	const read = steps.map(stepOf$1);
	return read.every((one) => one !== void 0) ? {
		section,
		planned,
		steps: read,
		current
	} : void 0;
}
function stepOf$1(value) {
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
// src/note/place.ts
/** The kept Notes there are at most: a sixth one closes the oldest. */
var MOST_KEPT = 5;
/** The width of a Note in points, when none is asked for. */
var WIDTH = 460;
/** Writes the Note's page and its .json beside their places. Ends the command, with nothing left, when it cannot. */
function stageNote(dw, ask, content) {
	const { step, about, anchor, lines } = content;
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
		...about === "" ? {} : { code: about },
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
var closedTitle = ({ title }) => title || "メモ";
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
	})) journal(dw, `💡 メモ「${title}」 → notes/${name}`);
	else dw.err(`dw: the note is shown, but the record could not keep it (${folder}): check that folder's permissions\n`);
}
// src/explain/filter.ts
/**
* Words a page uses for the HUD itself. They mean nothing to a reader of a Handout: outside a hud-only block they give a
* warning. Kept by hand beside the labels in hud/*.swift, with the words that real pages used for the surfaces.
*/
var HUD_WORDS = [
	"HUD",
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
			if (closes(fence, line)) fence = void 0;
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
		text: endsWithBreak ? text : text.replace(/\n+$/, ""),
		problems,
		failed: problems.some(({ kind }) => kind === "error")
	};
}
/** A code block ends where its container does: at a line with fewer quote markers, or one left of the list item's text. */
function hasLeft(fence, line) {
	if (fence.quotes > 0) return quoteDepth(line) < fence.quotes;
	return fence.indent > 0 && !/^[ \t]*$/.test(line) && columns$1(/^[ \t]*/.exec(line)[0]) < fence.indent;
}
function closes(fence, line) {
	let inner = line;
	for (let quote = 0; quote < fence.quotes; quote++) inner = inner.replace(/^ {0,3}>[ ]?/, "");
	const [, lead, mark] = /^([ \t]*)(`{3,}|~{3,})[ \t]*$/.exec(inner) ?? [];
	if (lead === void 0 || mark === void 0) return false;
	return columns$1(lead) <= fence.indent + 3 && mark[0] === fence.mark[0] && mark.length >= fence.mark.length;
}
/** The code block that a line opens. "```x```" is code inside a line of text: it would hide every marker after it. */
function opened(line) {
	const prefix = CONTAINERS.exec(line)?.[0] ?? "";
	const [, mark, info = ""] = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line.slice(prefix.length)) ?? [];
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
// src/note/shown.ts
/** Languages of a fenced block that holds no code to run: a diagram, values, a recorded log, a command's output. */
var NO_CODE = new Set("mermaid values record text txt plain plaintext output console log".split(" ").concat(""));
/**
* What the agent showed last, which is what a reading card that opens now is about: the file of the newest Note on screen
* (.json), or the Markdown of the newest page (.md); undefined for neither.
*
* It goes by what was shown last also when the user has gone back to an earlier page. Called once for a card, whose
* buttons and light then never speak of two things, and by dw note.
*/
function shownLast(dw) {
	const plain = plainNote(dw).json;
	const note = everyNote(dw).filter(({ file, id }) => id !== "" && isOnScreen(file, id)).toSorted((one, other) => one.seq - other.seq).at(-1)?.file;
	const page = newestPage(dw);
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
* Whether the Markdown, as the HUD shows it, holds code that can run: a code link, or a fenced block that names a language.
*
* A page of dw diff show has a block of its own, which counts. Called for the reading card's Playground (issue 238) and for
* what a Note's file says of its text.
*/
function hasCode(markdownFile) {
	const source = readText(markdownFile);
	if (source === void 0) return false;
	let open = "";
	for (const raw of filterMarkdown(source, "hud").text.split("\n")) {
		const line = raw.replace(/\r$/, "").replace(/^[ \t>]*(?:[-*+]|[0-9]+[.)])?[ \t>]*/, "");
		if (open !== "") {
			if (line.startsWith(open) && /^(?:`{3,}|~{3,})[ \t]*$/.test(line)) open = "";
			continue;
		}
		const [, fence, info = ""] = /^(`{3,}|~{3,})(.*)$/.exec(line) ?? [];
		if (fence !== void 0) {
			open = fence;
			const language = info.toLowerCase().replace(/^[ \t]+/, "");
			if (!NO_CODE.has(language.replace(/[ \t{,].*$/, ""))) return true;
		} else if (/https:\/\/github\.com\/[^/ \t]+\/[^/ \t]+\/blob\//.test(line)) return true;
	}
	return false;
}
/**
* Whether a reading card opened now is for the Explainer's page: the page is what the agent showed last, and the agent has
* not turned to an app since (issue 243).
*
* explain/aside says that it has: there from dw explain --back or --hide, from the start of a demonstration and from a Note
* with a place, also once the user has closed it; gone with a new page and dw explain --show. `Explainer.isAside` in the
* HUD reads it too. Called by the reading card and by dw note.
*/
function cardIsForPage(dw, shown = shownLast(dw)) {
	if (!shown?.endsWith(".md")) return false;
	const asked = readWord(path.join(dw.paths.explain, "visibility-request"));
	if (asked === "back" || asked.startsWith("hide")) return false;
	return asked === "show" || !isThere(path.join(dw.paths.explain, "aside"));
}
/**
* Says that the screen stays bright around WHAT (`this Note`), and HOW to give the place.
*
* No refusal: a place the agent forgot went unseen in 13 of 156 cards. Silent with the user's switch off, when a place would
* change nothing. Called by a card and by dw note.
*/
function noPlaceNote(dw, what, how) {
	const settings = readPlain(path.join(dw.paths.home, "settings.json"));
	if (settings.kind === "read" && dimmingIsOff(settings.bytes.toString("utf8"))) return;
	dw.err(`note: nothing is dark around ${what}: it names no place on the screen. Give the place with ${how}. --no-anchor: the text is about nothing on the screen.\n`);
}
function dimmingIsOff(settings) {
	try {
		return objectOf(JSON.parse(settings))?.["explain.dimming"] === 0;
	} catch {
		return false;
	}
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
// src/note/show.ts
/** How long the HUD has to say that the Note is on screen: 80 looks, 50 ms apart. */
var LOOKS = 80;
/**
* Puts the Note on screen and waits for the HUD's report of it. Gives the status when it is not shown.
*
* Called by `note` under the Notes' lock.
*/
async function showNote(dw, ask, wasFile, lines, context) {
	const markdown = path.join(dw.paths.explain, "note.md");
	const text = await noteText(ask.source, wasFile);
	const unread = () => die(`the Note is not shown: its text could not be read or is empty (${ask.source})`);
	if (!text || !/\S/.test(text.toString("utf8"))) return unread();
	if (!isUtf8(text)) die(`the Note is not shown: its text is not UTF-8 (${ask.source})`);
	if (!works(() => replaceFile(markdown, text))) return unread();
	if (ask.step !== "" && !stepOf(dw, ask, void 0, void 0, markdown)) return 1;
	let marked;
	if (lines) {
		markAction(dw);
		marked = await markLines(dw, lines);
		dw.out(`marked: ${lines.file} L${rangeText(lines)} at ${marked.rect}${marked.checked ? "" : " (not read back)"}\n`);
	}
	const step = ask.step === "" ? void 0 : stepOf(dw, ask, lines, marked, markdown);
	if (ask.step !== "" && !step) return 1;
	const staged = stageNote(dw, ask, {
		text,
		about: await codeOf(dw, ask, lines, markdown, context),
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
			dw.out("note: written, but the popup did not confirm it is on screen (HUD closed?)\n");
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
	if (source === "-") return readInput();
	if (!wasFile && !isFile(source)) return Buffer.from(`${source}\n`);
	let text;
	works(() => text = readFileSync(source));
	return text;
}
/** The run with this Note's step; undefined, with the reason said, when the run cannot take it. */
function stepOf(dw, ask, lines, marked, markdown) {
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
/**
* Which code the Note is about, for the card beside it (`explainedCode`): a file and its lines, `-` for code dw cannot
* name, '' for none.
*/
async function codeOf(dw, ask, lines, markdown, context) {
	if (lines) return `${await inProject(dw, lines.file)}:${rangeText(lines)}`;
	if (context.about) return context.about;
	if (/:[0-9]+(?:-[0-9]+)?$/.test(ask.place)) return ask.place;
	return hasCode(markdown) ? "-" : "";
}
/** A file as its project names it (src/Cart.php), or as it was given outside a git checkout. */
async function inProject(dw, file) {
	const prefix = await dw.run(dw.tools.GIT_BIN, [
		"-C",
		path.dirname(file),
		"rev-parse",
		"--show-prefix"
	], { stderr: "ignore" });
	return prefix.status === 0 ? `${prefix.stdout.trimEnd()}${path.basename(file)}` : file;
}
/** The frame that the HUD reports once the Note is on screen, in words; undefined when no report came. */
async function frameOnScreen(dw, { shown }, id) {
	for (let look = 0; look <= LOOKS; look++) {
		const report = readObject(shown);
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
var USAGE$2 = "usage: dw note \"<markdown>\"|<file.md>|- [--title \"<title>\"] [--local <GitHub-blob-URL> <file>] [--anchor X,Y,W,H | --code <file>[:<from>[-<to>]] --in <w-ID> [--match <text file>] | --no-anchor] [--width N] [--keep | --step \"<name>\" [--place \"<File:line>\"] [--planned <file>] [--first] [--replace <n>]] | dw note --clear [<id>]";
/**
* `dw note "<markdown>"|<file.md>|- …`: a short explanation in a popup beside the thing it explains (selected code, a
* button, a row).
*
* Why it exists: the bar holds a line, and the Explainer's page lies behind the app while the app is read. A Note puts a few
* sentences where the reader is already looking. One without --keep gives way to the next one; one with --keep (an answer to
* a question) stays until the reader closes it, five at most. With --step it is one step of the section's run, and with
* --code the lines are marked in the IDE first.
*
* It takes no keyboard and is shown also while the user types. With --code keys go to the IDE, which waits for the user as
* every action on another app does. Called by the agent, by dw debug show for a Pause, and by a card's prepared step.
*/
async function note(dw, args, context = {}) {
	const ask = noteAsk(dw, args);
	if (ask.clear !== void 0) return clearNotes(dw, ask.clear);
	if (ask.source === "") die(USAGE$2);
	const wasFile = ask.source !== "-" && isFile(ask.source);
	const template = path.join(dw.paths.plugin, "explainer/note.html");
	if (!isFile(template)) die(`note template missing: ${template}`);
	const refusal = noteOptionsRefusal(ask);
	if (refusal !== void 0) die(refusal);
	const lines = await linesOf(dw, ask);
	if (lines) await gate(dw);
	else stopGate(dw);
	if (!await ensureHud(dw)) return 3;
	markNarration(dw);
	await ensureLibraries(dw);
	mkdirSync(dw.paths.explain, { recursive: true });
	const isPlaceless = ask.anchor === "" && !lines && !ask.noAnchor && !cardIsForPage(dw) && !cardShowsPage(dw);
	const lock = await holdLock(dw, noteLock(dw));
	if (!lock) return 1;
	let shown;
	try {
		shown = await showNote(dw, ask, wasFile, lines, context);
	} finally {
		lock.release();
	}
	if (typeof shown === "number") return shown;
	hiddenNote(dw, "the note");
	if (isPlaceless) noPlaceNote(dw, "this Note", "--anchor X,Y,W,H or --code");
	timingMark(dw, "dw.note", ask.keep ? "keep" : ask.step === "" ? "plain" : "step");
	dw.out(`note: shown (${titleOf(ask) || "untitled"}) at ${shown.frame} (bottom-left origin) id=${shown.id}\n`);
	await reportLinks(dw, ask, shown);
	return 0;
}
var noteLock = (dw) => path.join(dw.paths.explain, ".note-lock");
/** Whether the card that is open is one for the Explainer's page. */
var cardShowsPage = (dw) => readObject(path.join(dw.paths.home, "ask.json"))?.["page"] === true;
/** The lines that --code names, looked at before anything is done; undefined without --code. */
async function linesOf(dw, ask) {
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
// src/playground/list.ts
var listFile = (record) => path.join(record, "playground/files.json");
/** The lock file of a Record's list. */
var listLock = (record) => path.join(record, "playground/.dw-lock");
/** What is said of a list that cannot be read. */
var unreadableList = (record) => `${listFile(record)} cannot be read`;
/**
* The files dw made inside projects for this Record, none when there is no list yet; undefined when it cannot be read.
*
* A new list over one that cannot be read would forget files that stand in the user's projects.
*/
function playgroundFiles(record) {
	const file = listFile(record);
	if (!isThere(file)) return [];
	const value = readJson(file);
	if (!Array.isArray(value)) return void 0;
	const files = value.map(fileOf);
	return files.every((one) => one !== void 0) ? files : void 0;
}
function fileOf(value) {
	const { path: file, digest, state } = objectOf(value) ?? {};
	if (typeof file !== "string" || typeof digest !== "string") return void 0;
	return state === "made" || state === "ready" || state === "left" ? {
		path: file,
		digest,
		state
	} : void 0;
}
/** Writes the list. False, with the one before it still there, when it cannot. */
function keepPlaygroundFiles(record, files) {
	return works(() => {
		mkdirSync(path.join(record, "playground"), { recursive: true });
		replaceFile(listFile(record), `${JSON.stringify(files)}\n`);
	});
}
/** The SHA-256 of a file's text, '' when it cannot be read. */
function playgroundDigest(file) {
	let digest = "";
	works(() => digest = createHash("sha256").update(readFileSync(file)).digest("hex"));
	return digest;
}
/** Whether git tracks a path, also one that is deleted and not staged; `unknown` when git could not say. */
async function trackedByGit(dw, file) {
	const { status, stdout } = await dw.run(dw.tools.GIT_BIN, [
		"-C",
		path.dirname(file),
		"ls-files",
		"--",
		path.basename(file)
	], {
		env: { GIT_LITERAL_PATHSPECS: "1" },
		stderr: "ignore"
	});
	if (status !== 0) return "unknown";
	return stdout.trim() === "" ? "no" : "yes";
}
/** Looks at a noted file against the digest it was noted with. */
async function fileNow(dw, { path: file, digest }) {
	if (!isThere(file)) return "gone";
	if (isLink(file) || !isFile(file)) return "other";
	return M(await trackedByGit(dw, file)).with("yes", () => "tracked").with("unknown", () => "unknown").with("no", () => playgroundDigest(file) === digest ? "ready" : "changed").exhaustive();
}
// src/playground/away.ts
/**
* Moves the files dw made inside projects into the Record (playground/away): those that are not ready yet, and with ALL
* those as the agent left them too (issue 238). False when one has to be tried again, or the list cannot be read.
*
* Why it exists: the walkthrough leaves the user's projects as they were. Nothing is deleted, so a wrong move loses nothing.
* A file the user changed, git tracks, or something else in its place stays, and is named once. Called by dw playground
* clear, and with ALL by dw end and by a dw go that takes over, before they let go of the Record.
*/
async function putAway(dw, record, all = false) {
	if (!isFolder(path.join(record, "playground"))) return true;
	const lock = await holdLock(dw, listLock(record), { wait: 5 });
	if (!lock) return false;
	try {
		const files = playgroundFiles(record);
		if (!files) {
			dw.err(`dw playground: ${unreadableList(record)}, so its files stay in the projects\n`);
			return false;
		}
		const rest = [];
		let isDone = true;
		for (const file of files) {
			if (file.state === "left" || file.state === "ready" && !all) {
				rest.push(file);
				continue;
			}
			const fate = await putOneAway(dw, record, file);
			if (fate.kind === "away") continue;
			dw.out(`playground: left ${file.path} (${fate.why})\n`);
			if (fate.kind === "later") isDone = false;
			rest.push(fate.kind === "later" ? file : {
				...file,
				state: "left"
			});
		}
		return keepPlaygroundFiles(record, rest) && isDone;
	} finally {
		lock.release();
	}
}
async function putOneAway(dw, record, file) {
	return M(await fileNow(dw, file)).returnType().with("gone", () => ({ kind: "away" })).with("tracked", () => ({
		kind: "theirs",
		why: "git tracks it now"
	})).with("unknown", () => ({
		kind: "later",
		why: "git could not say whether it tracks it"
	})).with("other", () => ({
		kind: "theirs",
		why: "it is no plain file any more"
	})).with("ready", () => moveAway(dw, record, file)).with("changed", () => file.state === "made" ? moveAway(dw, record, file) : {
		kind: "theirs",
		why: "it was changed since"
	}).exhaustive();
}
function moveAway(dw, record, { path: from, digest, state }) {
	const folder = path.join(record, "playground/away");
	const place = (n) => path.join(folder, `${n}-${path.basename(from)}`);
	let n = 1;
	while (isThere(place(n))) n++;
	const to = place(n);
	if (!works(() => {
		mkdirSync(folder, { recursive: true });
		moveFile(from, to);
	}) || !isFile(to) || isThere(from)) return {
		kind: "later",
		why: "it could not be moved"
	};
	if (state === "ready" && playgroundDigest(to) !== digest) {
		if (!isThere(from)) works(() => moveFile(to, from));
		return {
			kind: "theirs",
			why: `it was changed since${isThere(to) ? `; its copy is ${to}` : ""}`
		};
	}
	dw.out(`playground: moved ${from} to ${to}\n`);
	journalTo(dw, record, `🛝 Playground のファイルを記録へ移しました：${from} → playground/away/${path.basename(to)}`);
	return { kind: "away" };
}
/** Moves a file, also to another volume. Throws, with the file where it was, when it cannot. */
function moveFile(from, to) {
	try {
		renameSync(from, to);
	} catch (error) {
		if (errorCode(error) !== "EXDEV") throw error;
		copyFileSync(from, to, constants.COPYFILE_EXCL);
		rmSync(from);
	}
}
// src/playground/command.ts
var USAGE$1 = "usage: dw playground new \"<name>\" | file <path> | ready | list | clear";
/**
* `dw playground new "<name>" | file <path> | ready | list | clear`: where the agent puts what runs the code explained
* (issue 238). See references/playground.md.
*/
async function playground(dw, args) {
	const [verb = "", name = ""] = args;
	const takesName = verb === "new" || verb === "file";
	if (!takesName && ![
		"ready",
		"list",
		"clear"
	].includes(verb)) die(USAGE$1);
	if (args.length !== (takesName ? 2 : 1) || takesName && name === "") die(USAGE$1);
	const record = recordDir(dw);
	if (record === void 0) die("dw playground: no walkthrough runs. Fix: dw go first");
	if (verb === "new") makeFolder(dw, record, name);
	else if (verb === "file") await makeFile(dw, record, name);
	else if (verb === "ready") await takeAsReady(dw, record);
	else if (verb === "list") await list(dw, record);
	else if (!await putAway(dw, record)) die("dw playground: not everything was put away");
	return 0;
}
/** `new`: a folder of its own in the Record, also for a name that was used before. */
function makeFolder(dw, record, name) {
	const all = path.join(record, "playground");
	const slug = [...name.replace(/[/:\p{Cc}]+/gu, "-").replace(/\s+/g, "-").replace(/^[-.]+|-+$/g, "")].slice(0, 60).join("") || "playground";
	const makes = (n) => works(() => {
		mkdirSync(all, { recursive: true });
		if (readdirSync(all).some((entry) => entry.startsWith(`${n}-`))) throw new Error("taken");
		mkdirSync(path.join(all, `${n}-${slug}`));
	});
	let n = 1;
	while (!makes(n)) if (++n > 999) die(`dw playground: no folder could be made in ${all}`);
	journal(dw, `🛝 Playground「${name}」 → playground/${n}-${slug}`);
	dw.out(`${path.join(all, `${n}-${slug}`)}\n`);
}
/**
* `file`: one new, empty file inside a project, for a runner that finds tests only there. Never over anything that is
* there, so that clearing up can never take a file of the user's.
*/
async function makeFile(dw, record, given) {
	const nothing = "Nothing was written";
	const name = given.slice(given.lastIndexOf("/") + 1);
	if ([
		"",
		".",
		".."
	].includes(name)) die(USAGE$1);
	let parent = "";
	works(() => parent = realpathSync(path.dirname(given)));
	if (!isFolder(parent)) die(`dw playground: the folder of ${given} is not there. ${nothing}`);
	const file = path.join(parent, name);
	if (/[\p{Cc}\\]/u.test(given + file)) die(`dw playground: a path with a control character or a backslash cannot be kept. ${nothing}`);
	if ((await dw.run(dw.tools.GIT_BIN, [
		"-C",
		parent,
		"rev-parse",
		"--is-inside-work-tree"
	], { stderr: "ignore" })).stdout.trim() !== "true") die(`dw playground: ${file} is in no git checkout: use dw playground new. ${nothing}`);
	if (isThere(file)) die(`dw playground: ${file} is there already. ${nothing}`);
	if (await trackedByGit(dw, file) !== "no") die(`dw playground: ${file} is a file git tracks (deleted now), or git could not say. ${nothing}`);
	works(() => mkdirSync(path.join(record, "playground"), { recursive: true }));
	const lock = await holdLock(dw, listLock(record));
	if (!lock) die(`dw playground: the Record's list is not free. ${nothing}`);
	try {
		if (recordDir(dw) !== record) die(`dw playground: the walkthrough changed meanwhile. ${nothing}`);
		const files = playgroundFiles(record);
		if (!files) die(`dw playground: ${unreadableList(record)}. ${nothing}`);
		if (!works(() => writeFileSync(file, "", { flag: "wx" }))) die(`dw playground: ${file} cannot be made. ${nothing}`);
		const noted = {
			path: file,
			digest: playgroundDigest(file),
			state: "made"
		};
		if (!keepPlaygroundFiles(record, [...files.filter((one) => one.path !== file), noted])) {
			if (fileSize(file) === 0) works(() => remove(file));
			die(`dw playground: ${file} could not be noted in the Record, so it was removed again`);
		}
	} finally {
		lock.release();
	}
	journal(dw, `🛝 Playground のファイルを作りました：${file}`);
	dw.out(`playground: made ${file} (empty). Write into it, run it, then dw playground ready\n`);
}
/** `ready`: takes the files as they are now for the agent's. Once only: what changes in one afterwards is the user's. */
async function takeAsReady(dw, record) {
	if (!isFolder(path.join(record, "playground"))) {
		dw.out("playground: nothing was prepared\n");
		return;
	}
	const lock = await holdLock(dw, listLock(record));
	if (!lock) die("dw playground: the Record's list is not free");
	try {
		const files = playgroundFiles(record);
		if (!files) die(`dw playground: ${unreadableList(record)}`);
		if (!keepPlaygroundFiles(record, files.map((one) => one.state === "made" && isFile(one.path) && !isLink(one.path) ? {
			...one,
			digest: playgroundDigest(one.path),
			state: "ready"
		} : one))) die("dw playground: the Record's list could not be written");
	} finally {
		lock.release();
	}
	await list(dw, record);
}
/** `list`: the folders in the Record, then each file inside a project and how it is now. */
async function list(dw, record) {
	const all = path.join(record, "playground");
	let names = [];
	works(() => names = readdirSync(all));
	for (const name of names.toSorted()) {
		const folder = path.join(all, name);
		if (name !== "away" && isFolder(folder) && !isLink(folder)) dw.out(`${folder}\n`);
	}
	const files = playgroundFiles(record);
	if (!files) die(`dw playground: ${unreadableList(record)}`);
	for (const file of files) dw.out(`${file.state === "ready" ? await fileNow(dw, file) : file.state}\t${file.path}\n`);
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
// src/narration/say.ts
var NEAR_USAGE = "usage: dw say --near X,Y,W,H \"<one short sentence>\" (screen points, positive width and height)";
/** What the bar shows of a line; a Caption has to fit whole. */
var LINE_CHARACTERS = 70;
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
async function say(dw, args, options = {}) {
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
* A stale acknowledgment, even for the same text, never lets it through. The HUD looks every quarter second.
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
	for (let look = 0; look < 30; look++) {
		yieldToUser(dw);
		if (bridgeWord(dw, "caption-shown") === id) return;
		await dw.sleep(50);
	}
	const now = readJson(file);
	if (typeof now === "object" && now !== null && "id" in now && now.id === id) works(() => remove(file));
	die("the HUD could not show the Caption. Check X,Y,W,H in screen points and leave room beside the target");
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
	const said = await contained(() => say(dw, [flow || name], { forSection: true }), dw.err);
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
	copyFileSync(from, to, constants.COPYFILE_FICLONE);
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
	"tool.start",
	"tool.end",
	"turn.start",
	"turn.end"
]);
/**
* Measures the waits in the lines of a log.
*
* - hud, first-page: from the prompt that ran /desktop-walkthrough (without one: from dw go) to the bar's first drawing,
*   and to the first page or Note after it.
* - next-prepared, next: from 次へ to the next page or Note; prepared when no tool call began in between.
* - question: from a message that left the Mirror to the first text of the reply, or to the answer's kept Note.
*
* A page counts when a dw explain put it in front (dw.page), a Note when it arrived on screen (note.shown). A log
* without the HUD's own lines is measured to dw's (dw.hud, dw.note). Called by dw timing, for a table and for --tsv.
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
			case "card.press":
				press = detail === "ok read" ? {
					...from(at),
					began: false
				} : void 0;
				break;
			case "mirror.sent":
				asked = from(at);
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
		words: "/desktop-walkthrough → the HUD on screen"
	})).with("first-page", () => ({
		limit: 2e4,
		words: "/desktop-walkthrough → the first page or Note"
	})).with("next-prepared", () => ({
		limit: 3e3,
		words: "次へ → the next Note or page, prepared"
	})).with("next", () => ({
		limit: 1e4,
		words: "次へ → the next Note or page, not prepared"
	})).with("question", () => ({
		limit: 5e3,
		words: "a Mirror question → the first line of the answer"
	})).exhaustive();
}
// src/timing/command.ts
var WAITS = [
	"hud",
	"first-page",
	"next-prepared",
	"next",
	"question"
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
* The table of dw timing: for each wait how often it was measured, the median with its own split, and the worst.
*
* The median is a measurement that was made: the upper of two middle ones. The words come last, as they hold wide
* characters, which no column width counts right.
*/
function timingTable(measured) {
	let table = columns("n", [
		"median",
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
			table += columns("0", Array(7).fill("-"), `${limit / 1e3} s`, "  ", words);
			continue;
		}
		const { total, commands, outside, dw, webkit, answering } = median;
		const figures = [
			total,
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
// src/commands.ts
var reads = () => "reads";
/** Every command that runs in TypeScript, by the word the agent types. scripts/dw names the same ones in its list. */
var COMMANDS = {
	code: {
		run: code,
		demonstration: () => "acts"
	},
	diff: {
		run: diff,
		access: ([verb]) => verb === "progress" ? "reads" : "changes",
		demonstration: (dw, [verb]) => verb === "show" && isFile(path.join(dw.paths.bridge, "demonstration")) ? "acts" : "none"
	},
	effort: {
		run: effort,
		access: (args) => args.length === 0 ? "reads" : "changes"
	},
	gate: {
		run: gateCommand,
		demonstration: () => "ends"
	},
	keycast: { run: keycastCommand },
	note: {
		run: note,
		access: (args) => args[0] === "--clear" && args.length <= 2 ? "ends" : "changes",
		demonstration: (_dw, args) => opensCode(args) ? "acts" : "none"
	},
	playground: { run: playground },
	records: {
		run: records,
		access: reads
	},
	rules: {
		run: rules,
		access: reads
	},
	say: {
		run: say,
		demonstration: (_dw, args) => args[0] === "--near" ? "acts" : "none"
	},
	step: { run: step },
	timing: {
		run: timing,
		access: reads
	}
};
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
// src/usage.ts
/**
* What `dw` prints for no word and for a word that is no command: every command with its arguments.
*
* The agent reads it (SKILL.md: `$DW` alone lists the commands). A new command or option gets its line here.
*/
var USAGE = `dw — helper for desktop walkthroughs (HUD lifecycle, narration, focus checks, non-blocking Terminal).

Why it exists: every command here encodes a failure seen in real runs (keys typed into the wrong
window, a session blocked on a slow command, a HUD nobody could dismiss). Called by the agent
following SKILL.md. The programs it runs are the fixed paths of scripts/tools; window ids, shells and owners
are read at run time.

Usage: dw <command> [args]
  doctor                         check agent-desktop install, permissions, tools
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
  clear                          end and close idle walkthrough terminals with approval. After end or a HUD quit,
                                 remaining windows stay open for the user to close in Terminal
  step "<name>" [--flow "<flow>"]  set the section name and optional flow on the Status bar
  say "<what and why>"           show the current action on the Status bar (honors Stop, even while the user types)
  say --near X,Y,W,H "<line>"    in a demonstration, also show a Caption beside the target (screen points from
                                 top left). Wait for it before acting. Plain say or the end clears the Caption.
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
  explain --hide                 close the panel (the book button on the bar, a new page or --show reopens it)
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
                                 show a short explanation in a popup beside what it explains: the anchor is that
                                 thing's screen rectangle (points from the top-left corner, as element bounds and
                                 screenshots give them); the popup takes the side with room. --no-anchor: the text is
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
                                 ask once on the Prompt card, wait for the HUD to show who has the Mac, then bring the
                                 named windows to the front by themselves, place them (halves, or one window wide) and
                                 check that nothing covers them. No other command acts before that. Ends with 1 and the
                                 reason when they do not come. Nothing moves before the press. PERCENT: the Explainer's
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
  wait-user --read TEXT --until-answered --then pause|note|explain ARGS
                                 run one prepared command on 次へ while this card still owns the wait. After Playground
                                 explain alone runs: check the setup, then run note or pause yourself
  wait-user --wait --until-answered --then pause|note|explain ARGS
                                 the same on the reading card that is still open, after a message ended its wait (76)
  ask … --until-answered | wait-user … --until-answered   the same wait without its time limit, for a background task
                                 (it ends with 77 when its card is gone: another dw go, dw end or a newer card)
  playground new "<name>"        a new folder in the record for something that runs the code explained; prints it
  playground file <path>         make one new, empty file inside a project, for a runner that finds tests only there. Never
                                 over anything that is there. dw moves it into the record at the end
  playground ready               take the files as they are now for the agent's: a later change is the user's
  playground list | clear        what was prepared | move the files that are not ready yet into the record (次へ came
                                 first). dw end moves the ready ones too, but for those the user changed
  ask "<question>" | ask --wait  one-click approval on the HUD: 続ける (exit 0) / キャンセル (1) / no answer yet (75) / user message (76)
  wait-user "<what to do>" | wait-user --wait   the user does a step themselves (login, approval):
                                 HUD shows 完了しました (exit 0) / できない・中断 (1) / no answer yet (75) / user message (76)
  wait-user --read "<what to read>"             the user reads: 次へ (exit 0), 質問 (focus the Mirror and keep waiting) and the
                                 feedback buttons 読んでいます and, while the Note or the page explains code, Playground
                                 (prepare something that runs that code: dw playground; the answer after it prints
                                 "↩ Playground since HH:MM", check the state first); a question comes from the mirror (76)
                                 --playground: the card itself explains code; --no-playground: no such button
  wait-user --read --step ["<text>"]            the reading card of the current step: it says
                                 ステップ 3/5「<name>」のメモを読んでください from the run (dw note --step)
    both take: --ok "<label>" --no "<label>"   rename the answers. Omit --no with --read
               --anchor X,Y,W,H                what the card explains on the screen (points from the top-left corner):
                                               the HUD keeps it and the card lit and the rest dark. Without it the
                                               place of the open note counts. A card to read (--read) needs none when
                                               the page is what you showed last: the HUD brings the explainer in front
                                               and lights it (after --back or a demonstration: explain --show first)
               --no-anchor (with --read)       the text is about nothing on the screen: nothing is dark, no page comes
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
                                 show the Pause: a Note under the browser, and an explainer page (the line's meaning,
                                 the code with its run-time values, a picture of the browser) in the closed panel:
                                 the book button opens it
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
// src/call.ts
/** Commands that start a walkthrough, or run outside one: they open a log of their own and take the walkthrough over. */
var STARTS = /* @__PURE__ */ new Set([
	"start",
	"resume",
	"go",
	"build"
]);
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
	const signal = new Promise((resolve) => {
		for (const one of ENDING_SIGNALS) process.once(one, () => resolve(128 + constants$1.signals[one]));
	});
	dw.onExit(() => timingCommandEnd(dw));
	const status = await Promise.race([dispatch(dw, name, args), signal]);
	while (dw.cleanups.length > 0) try {
		await dw.cleanups.pop()?.(status);
	} catch {}
	return status;
}
async function dispatch(dw, name, args) {
	try {
		const command = COMMANDS[name];
		if (!command) {
			dw.out(USAGE);
			return 2;
		}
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
		}
		await checkDemonstration(dw, await command.demonstration?.(dw, args) ?? "none");
		return await command.run(dw, args);
	} catch (error) {
		if (error instanceof Exit) {
			if (error.message !== "") dw.err(`${error.message}\n`);
			return error.status;
		}
		dw.err(`dw: ${name} could not go on: ${error instanceof Error ? error.message : String(error)}\n`);
		return 1;
	}
}
/** Whether a card is asked to run a step at 次へ. --ok, --no and --button take a value, which may read like an option. */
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
// src/os/run.ts
/** How long a program that got TERM has before KILL. */
var KILL_AFTER_MS = 1e3;
/**
* Starts a program and waits for its end. Never throws for what the program does.
*
* The event loop runs meanwhile, so a signal to `dw` is heard at once. Called through `dw.run`.
*/
function run(program, args, options = {}) {
	if (program === "") return Promise.resolve({
		status: 127,
		stdout: "",
		stderr: "",
		ended: void 0
	});
	const bounded = options.limitMs !== void 0 || options.stopWhen !== void 0;
	const stdio = [
		options.input === void 0 ? "ignore" : "pipe",
		options.stdout ?? "pipe",
		options.stderr ?? "inherit"
	];
	return new Promise((resolve) => {
		const child = spawn(program, args, {
			env: options.env,
			cwd: options.cwd,
			stdio,
			detached: bounded
		});
		const stdout = [];
		const stderr = [];
		let ended;
		let kill;
		child.stdout?.on("data", (chunk) => stdout.push(chunk));
		child.stderr?.on("data", (chunk) => stderr.push(chunk));
		child.stdin?.on("error", () => {});
		child.stdin?.end(options.input);
		const end = (why) => {
			if (ended) return;
			ended = why;
			signalGroup(child.pid, "SIGTERM");
			kill = setTimeout(() => signalGroup(child.pid, "SIGKILL"), KILL_AFTER_MS);
		};
		const limit = options.limitMs === void 0 ? void 0 : setTimeout(() => end("limit"), options.limitMs);
		const look = options.stopWhen === void 0 ? void 0 : setInterval(() => options.stopWhen?.() && end("stopped"), 50);
		const finish = (status) => {
			clearTimeout(limit);
			clearInterval(look);
			clearTimeout(kill);
			resolve({
				status,
				stdout: Buffer.concat(stdout).toString("utf8"),
				stderr: Buffer.concat(stderr).toString("utf8"),
				ended
			});
		};
		options.onStart?.(() => {
			if (bounded) signalGroup(child.pid, "SIGTERM");
			else child.kill("SIGTERM");
		});
		child.on("error", (error) => finish(errorCode(error) === "ENOENT" ? 127 : 126));
		child.on("exit", (code, signal) => {
			if (ended) {
				signalGroup(child.pid, "SIGKILL");
				finish(statusOf(code, signal));
			}
		});
		child.on("close", (code, signal) => finish(statusOf(code, signal)));
	});
}
/** The status a shell gives for how a program ended. */
function statusOf(code, signal) {
	return code ?? 128 + (signal ? constants$1.signals[signal] : 0);
}
/** Sends a signal to the process group that PID leads; to the process alone when it leads none. */
function signalGroup(pid, signal) {
	if (pid === void 0) return;
	try {
		process.kill(-pid, signal);
	} catch {}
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
		for (const line of (readText(file) ?? "").split("\n")) {
			const [, name, value] = /^([A-Z]+(?:_[A-Z]+)*_BIN)=(.*)$/.exec(line) ?? [];
			if (name && value !== void 0) tools[name] = pathOf(value, env);
		}
	}
	return new Proxy(tools, { get: (all, name) => all[name] ?? "" });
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
// src/dw.ts
/**
* The call this process makes. Called once, by cli.ts; tests start from it and replace parts.
*
* @param env - The environment of the process, the one the launcher changed put back.
*/
function createDw(env) {
	const home = env["DW_HOME"] || path.join(env["HOME"] || homedir(), ".local/state/desktop-walkthrough");
	const config = env["DW_CONFIG"] || path.join(env["HOME"] || homedir(), ".config/desktop-walkthrough");
	const plugin = env["SKILL_DIR"] || env["DW_SKILL_DIR"] || pluginFolder(import.meta.dirname);
	const cleanups = [];
	const onExit = (cleanup) => {
		cleanups.push(cleanup);
		return () => {
			const at = cleanups.indexOf(cleanup);
			if (at !== -1) cleanups.splice(at, 1);
		};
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
		call: {
			demonstration: "",
			actContext: "",
			appOfWindow: /* @__PURE__ */ new Map(),
			placed: /* @__PURE__ */ new Map(),
			inboxAtGate: void 0,
			panelAtBegin: "",
			timing: "off"
		},
		now: Date.now,
		sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
		run: async (program, args, options) => {
			let forget;
			try {
				return await run(program, args, {
					...options,
					env: {
						...env,
						...options?.env
					},
					onStart: (end) => forget = options?.finishes ? void 0 : onExit(end)
				});
			} finally {
				forget?.();
			}
		},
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
		if (errorCode(error) === "EAGAIN") Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5);
		else return;
	}
}
// src/cli.ts
/** What scripts/dw keeps of its caller before it starts Node, by the variable each belongs in. '' stands for unset. */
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
	if (folder && works(() => process.chdir(folder))) env["PWD"] = folder;
	delete env["DW_CALLER_FOLDER"];
	for (const [kept, name] of Object.entries(CALLERS)) {
		const value = env[kept];
		delete env[kept];
		if (value === void 0) continue;
		if (value === "") delete env[name];
		else env[name] = value;
	}
	return env;
}
process.exit(await runCall(createDw(backToCaller()), process.argv.slice(2)));
