import { accessSync, appendFileSync, chmodSync, closeSync, constants, copyFileSync, fstatSync, linkSync, lstatSync, mkdirSync, mkdtempSync, openSync, readFileSync, readdirSync, renameSync, rmSync, rmdirSync, statSync, utimesSync, writeFileSync, writeSync } from "node:fs";
import { constants as constants$1, homedir } from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { createHash, randomBytes, randomInt } from "node:crypto";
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
* @param options.of - The window the caller asks about: while `dw act` places windows, that one's app alone is asked.
*/
async function listWindows(dw, options = {}) {
	const app = options.of === void 0 ? void 0 : dw.call.appOfWindow.get(options.of);
	const { status, stdout } = await desktop(dw, ["list-windows", ...app ? ["--app", app] : []], { stderr: "ignore" });
	const answer = status === 0 ? answerOf(stdout) : void 0;
	if (!answer || answer["ok"] === false || !Array.isArray(answer["data"])) return void 0;
	return answer["data"].filter((one) => typeof one === "object" && one !== null).filter((one) => options.short || heightOf(one) > LOWEST).map(windowOf);
}
/** The height alone: a window whose origin is missing is still one that can have the focus. */
function heightOf(value) {
	const bounds = "bounds" in value ? value.bounds : void 0;
	const height = typeof bounds === "object" && bounds !== null && "height" in bounds ? bounds.height : 0;
	return typeof height === "number" ? height : 0;
}
function windowOf(value) {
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
// src/windows/place.ts
/** Where windows begin without a Status bar over them: under the menu bar. */
var UNDER_MENU_BAR = 33;
/**
* The layout of the HUD that runs; undefined when there is none, it is another HUD's or its numbers are odd.
*
* layout.json is never opened without a live HUD: the file of one that is gone says nothing.
*/
function layoutOf(dw) {
	const pid = firstLine(path.join(dw.paths.home, "hud.pid"));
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
	return (await dw.run("osascript", [
		"-",
		window,
		line
	], {
		input: SEND,
		stdout: "ignore"
	})).status === 0;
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
		case "open": return open(dw, terminal, rest[0] || process.cwd());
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
	const opened = await dw.run("osascript", ["-e", "tell application \"Terminal\" to do script \"\""], { stderr: "pipe" });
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
	await tell(dw, `close window id ${window}`);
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
* `dw ad <agent-desktop args>`: agent-desktop in the session of the walkthrough, after the gate. Gives its status.
*
* A key sent this way is shown like one of dw press, and the modifiers that an action names are released after it.
*/
async function ad(dw, args) {
	await gate(dw);
	if (!await ensureHud(dw)) return 3;
	markAction(dw);
	yieldToUser(dw);
	const [name, combo = ""] = args;
	if (name === "press" && combo !== "" && !combo.startsWith("-")) keycast(dw, combo);
	const { status } = await desktop(dw, args, { stdout: "inherit" });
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
		await endDemonstration(dw);
		if (takesTheMac) die("dw ad wait gives the Mac back: remove --headed and --modifiers");
		return "none";
	}
	return READS.has(args[0] ?? "") && !takesTheMac ? "none" : "acts";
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
	return (await desktop(dw, [
		"click",
		ref,
		"--timeout-ms",
		"1000"
	], {
		stdout: "ignore",
		stderr: "ignore"
	})).status === 0;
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
	return (await dw.run(program, args, {
		stdout: "ignore",
		stderr: "ignore"
	})).status === 0;
}
/**
* Has agent-desktop raise a window and give it the focus, for 1.5 s at most. Whether it came is `isFocused`'s to say.
*
* It raises the window at once and then looks for the focus: at a Chrome window it did so for its full 5 s though the
* window had it, and Stop had to wait (issue 244). `--headed`: it refuses to raise a window without it.
*/
async function focusById(dw, id) {
	yieldToUser(dw);
	await desktopFor(dw, 1500, [
		"--headed",
		"focus-window",
		"--window-id",
		id
	]);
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
	const app = name || ((await listWindows(dw, { short: true }))?.find((one) => one.id === id)?.app ?? "");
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
		await desktop(dw, ["launch", app], quiet);
		yieldToUser(dw);
		await desktop(dw, [
			"--headed",
			"launch",
			app,
			"--activate",
			"--timeout",
			"1000"
		], quiet);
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
// src/windows/click.ts
var USAGE$1 = "usage: dw click-xy [--shot <file>] X,Y --in <window> [--expect <name>]";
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
		return await clickAt(dw, click.shot === "" ? await onScreen(dw, click, hud) : await onShot(dw, click, hud));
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
	if (x === void 0 || y === void 0) die(USAGE$1);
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
async function clickAt(dw, { x, y }) {
	yieldToUser(dw);
	const { status, stdout } = await desktop(dw, [
		"--headed",
		"mouse-click",
		"--xy",
		`${x},${y}`
	]);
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
	const { app, explainer, bar } = await placeStage(dw, window, Number(percent));
	dw.out(`stage: ${window} ${app.width}pt wide on the left | explainer ${explainer.width}pt on the right | ${bar}\n`);
	return 0;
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
* answer. The card goes, and the bar sends the user to the terminal.
*
* The tab is found by the tty of Claude Code's process (issue 165). Without one the card stays, and nothing is guessed.
*/
async function focusChat(dw) {
	await gate(dw);
	const owner = dw.env["CLAUDE_PID"] || readWord(path.join(dw.paths.home, "owner.pid"));
	const tty = owner === "" ? "" : await processField(dw, "tty", owner);
	if (tty === "" || tty === "??") die("cannot tell which terminal runs the chat");
	yieldToUser(dw);
	works(() => remove(path.join(dw.paths.home, "ask.json")));
	showChatQuestion(dw);
	const { stdout } = await dw.run("osascript", ["-", `/dev/${tty}`], {
		input: SELECT_TAB,
		stderr: "ignore"
	});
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
	const send = async (to) => keyAnswer((await desktop(dw, [
		"press",
		combo,
		to,
		target
	])).stdout);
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
var acts = () => "acts";
/** Every command that runs in TypeScript, by the word the agent types. scripts/dw names the same ones in its list. */
var COMMANDS = {
	ad: {
		run: ad,
		demonstration: adDemonstration
	},
	"click-xy": {
		run: clickXy,
		demonstration: acts
	},
	effort: {
		run: effort,
		access: (args) => args.length === 0 ? "reads" : "changes"
	},
	"focus-chat": {
		run: focusChat,
		demonstration: acts
	},
	front: {
		run: front,
		demonstration: acts
	},
	gate: {
		run: gateCommand,
		demonstration: () => "ends"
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
	shot: {
		run: shot,
		access: reads
	},
	stage: {
		run: stage,
		demonstration: acts
	},
	step: { run: step },
	term: {
		run: term,
		demonstration: termDemonstration
	},
	timing: {
		run: timing,
		access: reads
	},
	windows: {
		run: windows,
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
		await dw.cleanups.pop()?.();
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
					onStart: (end) => forget = onExit(end)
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
