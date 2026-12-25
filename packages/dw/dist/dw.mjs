import { accessSync, appendFileSync, chmodSync, closeSync, constants, copyFileSync, fstatSync, ftruncateSync, linkSync, lstatSync, mkdirSync, mkdtempSync, openSync, readFileSync, readdirSync, renameSync, rmSync, statSync, utimesSync, writeFileSync, writeSync } from "node:fs";
import { constants as constants$1, homedir, tmpdir } from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { createHash, randomBytes, randomInt, randomUUID } from "node:crypto";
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
function firstLine(file) {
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
var targetOf = (file) => statOf(() => statSync(file, { throwIfNoEntry: false }));
/** Whether something is at the path, a link that points nowhere included. */
function isThere(file) {
	return entryAt(file) !== void 0;
}
/** `[ -f file ]`: a plain file, or a link to one. */
function isFile(file) {
	return targetOf(file)?.isFile() ?? false;
}
/** `[ -d folder ]`: a folder, or a link to one. */
function isFolder(folder) {
	return targetOf(folder)?.isDirectory() ?? false;
}
/** `[ -L file ]`. */
function isLink(file) {
	return entryAt(file)?.isSymbolicLink() ?? false;
}
/** `[ one -ef other ]`: whether two paths lead to one file or folder, as `Demo` and `demo` do on this disk. */
function isSamePlace(one, other) {
	const [a, b] = [targetOf(one), targetOf(other)];
	return a !== void 0 && b !== void 0 && a.dev === b.dev && a.ino === b.ino;
}
/** `cmp -s`: whether two files hold the same bytes; false when one cannot be read. The sizes are compared first. */
function sameBytes(one, other) {
	const [a, b] = [targetOf(one), targetOf(other)];
	if (!a?.isFile() || !b?.isFile() || a.size !== b.size) return false;
	try {
		return readFileSync(one).equals(readFileSync(other));
	} catch {
		return false;
	}
}
/** `[ -f file ] && [ -x file ]`: a program that can be started. */
function isProgram(file) {
	return isFile(file) && allows(file, constants.X_OK);
}
/** `[ -r file ]`. */
function isReadable(file) {
	return allows(file, constants.R_OK);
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
	return entryAt(file)?.isFile() ?? true;
}
/** The size of a file in bytes, 0 when there is none. */
function fileSize(file) {
	const stat = targetOf(file);
	return stat?.isFile() ? stat.size : 0;
}
/** When a plain file that is no link was last written, in ms since 1970; undefined for anything else. */
function writtenAt(file) {
	const stat = entryAt(file);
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
// src/session/state.ts
/** Whether the HUD of this walkthrough runs: the process that hud.pid names. */
function hudAlive(dw) {
	return isAlive(firstLine(path.join(dw.paths.home, "hud.pid")));
}
/** Whether the user pressed Stop. The Bridge and the HUD write the file. */
function stopOn(dw) {
	return firstLine(path.join(dw.paths.bridge, "stop")) === "on";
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
	if (works(() => appendFileSync(file, `- ${clockTime(dw.now())} ${line}\n`))) return true;
	dw.err(`dw: ${file} cannot be written (check its permissions): the journal line was not written\n`);
	return false;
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
	const owner = firstLine(file);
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
	const pid = firstLine(path.join(dw.paths.home, "owner.pid"));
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
	if (pid === "" || pid === firstLine(file) || !isAlive(pid)) return;
	const lock = await holdLock(dw, path.join(dw.paths.bridge, "bridge.lock"), {
		wait: 0,
		fixed: true,
		quiet: true
	});
	if (!lock) return;
	if (isMine()) writeFileSync(file, pid);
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
	return statSync(program).mtimeMs <= statSync(sources).mtimeMs && firstLine(sources) === digest;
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
		const digest = firstLine(`${program.file}.sources`);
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
		const [, beatOf = ""] = /^.* (\S*)$/.exec(firstLine(path.join(home, "hud.alive"))) ?? [];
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
// src/session/effort.ts
var LEVELS = [
	"low",
	"medium",
	"high",
	"session"
];
var USAGE$1 = "usage: dw effort [low|medium|high|session]\n";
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
		dw.err(USAGE$1);
		return 2;
	}
	const file = path.join(dw.paths.home, "agent-effort");
	if (level !== "" && !works(() => replaceFile(file, `${level}\n`))) die(`the effort was not changed (${file} could not be written)`);
	dw.out(`effort: ${effortSetting(dw)}\n`);
	return 0;
}
// src/codeLinks/index.ts
function localPair(_dw, url, file) {
	return {
		key: url ?? "",
		file: file ?? ""
	};
}
function codeLinks(_markdown) {
	return [];
}
function codeDeadline(dw) {
	return dw.now() + 2e4;
}
function readCode(_dw, _read) {
	return Promise.resolve("");
}
function clearCode(_dw) {
	return Promise.resolve();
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
	return [path.join(dw.paths.explain, ".walkthrough"), path.join(dw.paths.bridge, "watch.gen")].map((file) => `${firstLine(file)}|`).join("");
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
// src/explain/arguments.ts
var USAGE = "usage: dw explain <file.md|-> [--title \"<title>\"] [--local <GitHub-blob-URL> <file>] [--replace] [--back] [--over <page>[.<selection>]] [--page N [--record <name>]] | dw explain --back|--show|--hide|--clear";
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
	return die(USAGE);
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
// src/os/json.ts
/** The fields of a JSON object, none for any other value: the caller checks each field it takes. */
function fieldsOf(value) {
	return typeof value === "object" && value !== null && !Array.isArray(value) ? value : {};
}
/** A string field, '' for anything else. */
function textOf(value) {
	return typeof value === "string" ? value : "";
}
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
// src/note/clear.ts
/**
* Removes the Note shown without --keep, and leaves the kept ones: an answer the reader keeps outlives the page (issue
* 78). Called by a new page of the Explainer and by dw debug resume, as both were what that Note was about.
*/
function clearUnkeptNote(dw) {
	const { explain } = dw.paths;
	works(() => remove(path.join(explain, "note.json"), path.join(explain, "note-shown.json")));
}
/**
* Whether a Note that is there has a code link, those of earlier steps included.
*
* Only its data counts: the hover script of its page names GitHub itself. Called by dw explain --clear, which leaves the
* code cache to such a Note.
*/
function notesHaveCodeLinks(dw) {
	const { explain } = dw.paths;
	const kept = path.join(explain, "kept");
	let names = [];
	works(() => names = readdirSync(kept));
	const notes = names.filter((name) => name.endsWith(".json") && !name.endsWith("-shown.json"));
	return [path.join(explain, "note.json"), ...notes.map((name) => path.join(kept, name))].some((note) => {
		const html = note.replace(/\.json$/, ".html");
		return isFile(note) && isFile(html) && codeLinks(dataLine(html)).length > 0;
	});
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
	const [hadList, nowList] = await Promise.all([listOf(dw, file), listOf(dw, staged)]);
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
async function listOf(dw, file) {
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
/** The first level-1 heading that an audience reads, '' when there is none or the markers do not pair. */
function firstHeading(source, audience) {
	const { text } = filterMarkdown(source, audience);
	return /^# +(.*)$/m.exec(text)?.[1] ?? "";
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
function readSections(record) {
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
	const sections = readSections(record);
	const parts = [Buffer.from(`# ${path.basename(record)}\n\n解説パネルに表示したページを、読む順にまとめたものです（desktop-walkthrough の記録）。\n`)];
	for (const { number, file } of recordPages(dw, record)) {
		parts.push(Buffer.from("\n\n---\n\n"));
		const over = stackedOver(record, sections, number);
		if (over) {
			const what = over.asked === "" ? `${over.page} に重ねた説明` : `${over.page} で選んだ「${over.asked}」の説明`;
			parts.push(Buffer.from(`（解説 ${what}）\n\n`));
		}
		works(() => parts.push(readFileSync(file)));
	}
	return Buffer.concat(parts);
}
/**
* Puts TEXT into handbook.md. A plain file with one name is written in place: it keeps its owner, its permissions and its
* access control list, which a new file renamed over it would not. A write cut short is repaired by the next save.
*
* What is open is judged itself, so a link put there after a look is never written through. A link, a pipe or a second
* name of another file is replaced by a new file; for a second name with that file's bits, so a private handbook stays
* private. Throws when it is a folder or cannot be written.
*/
function replaceHandbook(staged, file, text) {
	const bits = writeInPlace(file, text);
	if (bits === "written") return;
	writePrivate(staged, text);
	chmodSync(staged, bits);
	if (isLink(file)) rmSync(file);
	if (isFolder(file)) throw new Error(`${file} is a folder`);
	renameSync(staged, file);
}
/** Writes a plain file that has one name; else gives the bits for the file that takes its place. */
function writeInPlace(file, text) {
	let opened;
	try {
		opened = openSync(file, constants.O_WRONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW);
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
	const heading = firstHeading(readText(file) ?? "", "hud") || `解説 ${Number(digits)}`;
	const place = path.join(pages, `${digits}-${titleSlug(heading)}.md`);
	return !isThere(place) && works(() => renameSync(file, place));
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
	if (!journalTo(dw, record, `🧹 解説をすべて消去：${moved} 枚を ${place} に移した`)) dw.err(`dw: explain --clear: the journal could not be written; the pages are in ${place}\n`);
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
	const rows = readText(path.join(archive, "sections.tsv"));
	const kept = (rows ?? "").split("\n").filter((line) => /^[0-9]+/.test(line) && stayed.includes(Number(line.split("	", 1)[0]))).map((line) => `${line}\n`);
	const written = rows === void 0 || works(() => replaceIndex(record, kept.join("")));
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
// src/os/shell.ts
/** A text as one word of a shell, in single quotes: for a command that a message tells the agent to run. */
function shellWord(text) {
	return `'${text.replaceAll("'", String.raw`'\''`)}'`;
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
	const rows = M(readPlain(sections)).with({ kind: "read" }, ({ bytes }) => bytes.toString("utf8")).with({ kind: "absent" }, () => "").with({ kind: "notPlain" }, () => refuse(`: ${sections} is not a plain file (a link, a pipe or a folder): put the file dw wrote back, or remove it; the record was left as it was`)).with({ kind: "unreadable" }, () => refuse(`: ${sections} cannot be read: the record was left as it was`)).exhaustive();
	if (rows === void 0) return void 0;
	const listed = listedPage(readPanel(dw), number);
	const row = [String(number), oneField(listed?.section ?? "")];
	if (listed?.over !== void 0) row.push(oneField(page.given), String(listed.over), oneField(listed.asked ?? ""));
	else if (page.given !== "") row.push(oneField(page.given));
	if (!works(() => writePrivate(index, withRow(rows, number, row.join("	"))))) return refuse(": the record's sections.tsv could not be written: the record was left as it was");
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
	return journalTo(dw, record, `📖 解説 ${number}「${title}」${over === void 0 ? "" : `（解説 ${over} に重ねた）`} → pages/${path.basename(file)}`) ? "saved" : "journalFailed";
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
/** Writes the mark of a page. */
function markPending(dw, { number, build, record }) {
	writeFileSync(pendingFile(dw), `${number}\n${build}\n${record}\n`);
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
	const numbered = `解説 ${number}`;
	const title = (typeof listed === "number" || typeof listed === "boolean" ? String(listed) : textOf(listed)) || heading || numbered;
	return {
		title,
		given: title !== heading && (heading !== "" || title !== numbered) ? title : ""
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
// src/explain/reading.ts
/**
* The page the reader has before them (`top`), or the one under every stacked page (`base`), as the HUD wrote it into
* explain/on-screen (`7 4`); undefined when no HUD said it.
*
* Called by dw explain, which waits for a page only where the reader sees it, and by the two briefs below.
*/
function pageOnScreen(dw, which) {
	const [top = "", ...rest] = firstLine(path.join(dw.paths.explain, "on-screen")).trim().split(/ +/);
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
* only reads the file. `DW_KEYCAST=0` leaves it out. Called once a key went out.
*/
function keycast(dw, combo) {
	if (dw.env["DW_KEYCAST"] === "0") return;
	works(() => appendFileSync(path.join(dw.paths.home, "keycast"), `${Math.floor(dw.now() / 1e3)}\t${combo}\n`));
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
	const owner = firstLine(path.join(home, "ask-waiter"));
	const [waiter = "", card = ""] = splitOnce(owner);
	if (firstLine(path.join(bridge, "watch.gen")) !== wait.generation || owner !== wait.owner || ownerOfAnother(dw) !== void 0 || !isAlive(waiter) || holdsAnotherCard(dw, card)) return 77;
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
	const lacks = ({ name, sha256 }) => digestOf(libraryFile(dw, name)) !== sha256;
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
			if (digestOf(part) === library.sha256 && works(() => replaceLibrary(part, file))) continue;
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
/** The SHA-256 of a plain file, undefined for anything else. */
function digestOf(file) {
	const found = readPlain(file);
	return found.kind === "read" ? createHash("sha256").update(found.bytes).digest("hex") : void 0;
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
			again: `page again (--page ${number})`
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
	if (!works(() => replaceFile(markdown, text, 384))) die(`the page could not be written to ${markdown}: page ${number} stays as it was`);
	const title = request.title ?? (firstHeading(text.toString("utf8"), "hud") || `解説 ${number}`);
	markNarration(dw);
	if (request.page === void 0 && under === void 0) clearUnkeptNote(dw);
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
	const { number, title, build, under, shown, rewrites } = page;
	if (rewrites && number !== (pageOnScreen(dw, "top") ?? shown)) {
		dw.out(`explainer: page ${number} rewritten (${title}); the reader sees it when they open it again\n`);
		return 0;
	}
	const report = await waitForReport(dw, number, build);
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
		for (const file of files) {
			const report = fieldsOf(readJson(file));
			if (report["page"] === number && report["buildId"] === build) return report;
		}
	}
}
// src/explain/command.ts
/**
* `dw explain`: a page of the Explainer, or what is asked of the panel itself: in front, behind, closed, emptied, built
* again, or what the reader marked.
*
* Called by the agent. The other commands that end in a page call `showPage`.
*/
function explain(dw, args) {
	return M(explainRequest(dw, args)).with({ kind: "page" }, ({ page }) => showTimed(dw, page, pagePlace(args))).with({ kind: "visibility" }, ({ visibility, record }) => {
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
	const pid = firstLine(path.join(home, "hud.pid"));
	const generation = firstLine(path.join(bridge, "watch.gen"));
	if (firstLine(path.join(bridge, "owner")) !== dw.session || pid === "" || generation === "") return void 0;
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
	return firstLine(shown) === demonstration && firstLine(request) === demonstration && !isThere(typing) && !stopOn(dw);
}
function isYoung(dw, file, limit) {
	const written = writtenAt(file);
	if (written === void 0) return false;
	const age = Math.round(dw.now() - written);
	return age >= 0 && age <= limit;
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
	if (firstLine(waiter).endsWith(` ${card}`)) remove(waiter);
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
// src/record/init.ts
/**
* Makes a folder a Record: its pages/, its journal, and a README that says what it holds and how to perform the
* walkthrough again. What is there already stays.
*
* Called by dw go and dw start for the walkthrough they start, and by dw record for the name it gives.
*/
function initRecord(dw, record) {
	const name = path.basename(record);
	const now = dw.now();
	const began = `${dayOf(now)} ${hourMinute(now)}`;
	mkdirSync(path.join(record, "pages"), { recursive: true });
	const journal = path.join(record, "journal.md");
	if (!isFile(journal)) writeFileSync(journal, `# 記録：${name}\n\n開始 ${began}\n`);
	const readme = path.join(record, "README.md");
	if (isFile(readme)) return;
	writeFileSync(readme, `# ${name}

desktop-walkthrough が記録したウォークスルーです（開始 ${began}）。

| ファイル | 内容 |
| --- | --- |
| \`handout.html\` | 共有用：全ページを解説パネルと同じ見た目で 1 ファイルにまとめたもの（\`dw handout\` で作る） |
| \`handbook.md\` | 解説パネルに出した全ページの Markdown を、読む順に 1 本につないだもの（原文のまま） |
| \`pages/\` | 解説ページ 1 枚ずつの Markdown |
| \`journal.md\` | 時系列の記録：章、操作の説明、実行したコマンドと結果、確認とその答え |

## もう一度実演するには

エージェントに「${record} のウォークスルーをもう一度実演して」と頼みます。
エージェントは journal.md の順に同じ操作を行い、pages/ のページを同じ順に表示します。

<!-- ここから下に、このウォークスルーに固有の前提・準備・片付けをエージェントが書き足す -->
`);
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
	return isFolder(pages) && !works(() => accessSync(pages, constants.R_OK | constants.X_OK));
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
* Says where `dw` keeps a page that the Record could not take, as long as no page of the Record holds its text: dw end may
* have asked for this very dw record to save it, before a dw go kept it aside (issue 214).
*
* Nothing is refused for it, as it is safe there. Called by dw record for the name it was given, refused or not.
*/
function sayKeptPages(dw, record) {
	for (const mark of keptMarks(path.join(dw.paths.explain, "cleared"))) {
		const of = firstLine(mark);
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
	works(() => appendFileSync(path.join(dw.paths.home, "narration.log"), `${clockTime(dw.now())} ${text}\n`));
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
	mkdirSync(bridge, { recursive: true });
	mkdirSync(explain, { recursive: true });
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
	if (record !== void 0 && journalWritable(dw, record)) works(() => appendFileSync(path.join(record, "journal.md"), `\n## ${name}\n\n`));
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
	effort: {
		run: effort,
		access: (args) => args.length === 0 ? "reads" : "changes"
	},
	explain: {
		run: explain,
		access: (args) => args.length === 1 && args[0] === "--progress" ? "reads" : "changes"
	},
	gate: {
		run: gateCommand,
		demonstration: () => "ends"
	},
	keycast: { run: keycastCommand },
	record: {
		run: record,
		access: (args) => args.length === 0 ? "reads" : "changes"
	},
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
	keycast(dw, combo);
	return 0;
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
var generationNow = (dw) => firstLine(path.join(dw.paths.bridge, "watch.gen"));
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
		await dw.cleanups.pop()?.();
	} catch {}
	return status;
}
async function dispatch(dw, name, args) {
	try {
		const command = COMMANDS[name];
		if (!command) throw new Exit(2, `dw: no such command: ${name}`);
		const { bridge, home } = dw.paths;
		for (const folder of [
			bridge,
			path.join(home, "bin"),
			path.join(home, "term")
		]) mkdirSync(folder, { recursive: true });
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
		if (!(error instanceof Exit)) throw error;
		if (error.message !== "") dw.err(`${error.message}\n`);
		return error.status;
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
	const lookUp = /^\$\(type -P ([\w.-]+) \|\| true\)$/.exec(value);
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
		run: (program, args, options) => run(program, args, {
			...options,
			env: {
				...env,
				...options?.env
			}
		}),
		out: (text) => write(1, text),
		err: (text) => write(2, text),
		cleanups,
		onExit: (cleanup) => {
			cleanups.push(cleanup);
			return () => {
				const at = cleanups.indexOf(cleanup);
				if (at !== -1) cleanups.splice(at, 1);
			};
		}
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
/** The environment as the caller of scripts/dw had it: the launcher names Node's version for this process alone. */
function callerEnvironment() {
	const { VP_NODE_VERSION: _pinned, DW_CALLER_NODE_VERSION: callers, ...env } = process.env;
	if (callers) env["VP_NODE_VERSION"] = callers;
	return env;
}
process.exit(await runCall(createDw(callerEnvironment()), process.argv.slice(2)));
