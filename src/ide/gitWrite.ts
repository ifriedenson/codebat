/**
 * A small, browser-only Git commit writer.
 *
 * It commits changes to files that are already tracked at HEAD. New files are
 * included only when the caller names them explicitly. It never stages
 * untracked files by itself, never pushes, and never changes Git config.
 *
 * The writer updates the branch ref and the v2 index, so a later `git status`
 * in a normal terminal sees the same clean tree. All hashing and compression
 * use browser APIs: crypto.subtle (SHA-1) and CompressionStream("deflate").
 */

export interface GitWriteFs {
	exists(path: string): Promise<boolean>;
	readText(path: string): Promise<string | null>;
	readBinary(path: string): Promise<ArrayBuffer | Uint8Array | null>;
	/** Create parent folders when needed. */
	writeText(path: string, text: string): Promise<void>;
	/** Create parent folders when needed. */
	writeBinary(path: string, bytes: Uint8Array): Promise<void>;
}

export type GitChangeState = "modified" | "deleted" | "added";

export interface GitChange {
	path: string;
	state: GitChangeState;
	/** Octal Git mode, for example "100644". */
	mode: string;
}

export interface GitCommitPreview {
	branch: string;
	head: string;
	changes: GitChange[];
}

export interface GitCommitOptions {
	message: string;
	authorName: string;
	authorEmail: string;
	/** New, untracked paths to include. Modified tracked paths are automatic. */
	includeNewPaths?: string[];
	/** Fixed date for tests; defaults to now. */
	now?: Date;
}

export interface GitCommitResult {
	sha: string;
	tree: string;
	parent: string;
	branch: string;
	files: string[];
}

export type GitWriteErrorCode =
	| "not-a-repository"
	| "missing-head"
	| "detached-head"
	| "empty-message"
	| "missing-author"
	| "no-changes"
	| "invalid-path"
	| "missing-file"
	| "bad-tree";

export class GitWriteError extends Error {
	constructor(
		readonly code: GitWriteErrorCode,
		message: string,
	) {
		super(message);
		this.name = "GitWriteError";
	}
}

interface HeadEntry {
	sha: string;
	mode: string;
}

interface HeadState {
	head: string;
	branch: string;
	ref: string;
}

interface TreeEntry {
	mode: string;
	name: string;
	sha: string;
}

interface Collected {
	head: HeadState;
	tree: Map<string, HeadEntry>;
	sizes: Map<string, number>;
	blobs: Map<string, Uint8Array>;
	changes: GitChange[];
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const SKIPPED_NAMES = new Set([".git", ".obsidian", "node_modules"]);

function toBytes(value: ArrayBuffer | Uint8Array): Uint8Array {
	return value instanceof Uint8Array ? value : new Uint8Array(value);
}

function concat(...parts: Uint8Array[]): Uint8Array {
	let length = 0;
	for (const part of parts) length += part.length;
	const out = new Uint8Array(length);
	let offset = 0;
	for (const part of parts) {
		out.set(part, offset);
		offset += part.length;
	}
	return out;
}

function bytesToHex(bytes: Uint8Array): string {
	let hex = "";
	for (const byte of bytes) hex += byte.toString(16).padStart(2, "0");
	return hex;
}

function hexToBytes(hex: string): Uint8Array {
	if (!/^[0-9a-f]{40}$/i.test(hex)) throw new GitWriteError("bad-tree", "Invalid Git object id.");
	const out = new Uint8Array(20);
	for (let index = 0; index < 20; index++) {
		out[index] = Number.parseInt(hex.slice(index * 2, index * 2 + 2), 16);
	}
	return out;
}

function compareBytes(left: Uint8Array, right: Uint8Array): number {
	const length = Math.min(left.length, right.length);
	for (let index = 0; index < length; index++) {
		if (left[index] !== right[index]) return left[index] - right[index];
	}
	return left.length - right.length;
}

async function sha1(bytes: Uint8Array): Promise<string> {
	const digest = await crypto.subtle.digest("SHA-1", bytes);
	return bytesToHex(new Uint8Array(digest));
}

async function deflate(bytes: Uint8Array): Promise<Uint8Array> {
	if (typeof CompressionStream === "undefined") {
		throw new GitWriteError("bad-tree", "This browser cannot write Git objects: CompressionStream is missing.");
	}
	const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream("deflate"));
	return new Uint8Array(await new Response(stream).arrayBuffer());
}

async function inflate(bytes: Uint8Array): Promise<Uint8Array> {
	const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate"));
	return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** The exact bytes Git hashes, including the "<type> <size>\0" header. */
export function gitObjectBytes(type: string, body: Uint8Array): Uint8Array {
	return concat(encoder.encode(`${type} ${body.length}\0`), body);
}

function objectPath(gitDir: string, sha: string): string {
	return `${gitDir}/objects/${sha.slice(0, 2)}/${sha.slice(2)}`;
}

function isSkipped(path: string): boolean {
	return path.split("/").some((segment) => !segment || SKIPPED_NAMES.has(segment) || segment.startsWith("."));
}

function cleanNewPath(path: string): string {
	const clean = path.replace(/\\/g, "/").replace(/^\/+/, "").trim();
	const segments = clean.split("/");
	if (!clean || segments.some((segment) => !segment || segment === "." || segment === "..")) {
		throw new GitWriteError("invalid-path", `Invalid Git path: ${path}`);
	}
	if (segments.some((segment) => SKIPPED_NAMES.has(segment) || segment.startsWith("."))) {
		throw new GitWriteError("invalid-path", `CodeBat does not commit hidden or ignored paths: ${path}`);
	}
	return clean;
}

function parseTree(bytes: Uint8Array): TreeEntry[] {
	const entries: TreeEntry[] = [];
	let cursor = 0;
	while (cursor < bytes.length) {
		let space = cursor;
		while (space < bytes.length && bytes[space] !== 0x20) space++;
		if (space >= bytes.length) throw new GitWriteError("bad-tree", "A Git tree entry has no mode.");
		const mode = decoder.decode(bytes.subarray(cursor, space));
		let nul = space + 1;
		while (nul < bytes.length && bytes[nul] !== 0) nul++;
		if (nul + 21 > bytes.length) throw new GitWriteError("bad-tree", "A Git tree entry is truncated.");
		const name = decoder.decode(bytes.subarray(space + 1, nul));
		const sha = bytesToHex(bytes.subarray(nul + 1, nul + 21));
		entries.push({ mode, name, sha });
		cursor = nul + 21;
	}
	return entries;
}

function parseCommit(bytes: Uint8Array): { tree: string; parents: string[]; author: string } {
	const text = decoder.decode(bytes);
	const split = text.indexOf("\n\n");
	const header = split === -1 ? text : text.slice(0, split);
	let tree = "";
	let author = "";
	const parents: string[] = [];
	for (const line of header.split("\n")) {
		if (line.startsWith("tree ")) tree = line.slice(5).trim();
		else if (line.startsWith("parent ")) parents.push(line.slice(7).trim());
		else if (line.startsWith("author ")) author = line.slice(7).trim();
	}
	return { tree, parents, author };
}

export class GitCommitter {
	private readonly gitDir: string;

	constructor(
		private readonly fs: GitWriteFs,
		options: { gitDir?: string } = {},
	) {
		this.gitDir = options.gitDir ?? ".git";
	}

	private path(...parts: string[]): string {
		return [this.gitDir, ...parts].filter(Boolean).join("/");
	}

	private async readRef(name: string): Promise<string | null> {
		const direct = await this.fs.readText(this.path(name));
		if (direct && /^[0-9a-f]{40}$/i.test(direct.trim())) return direct.trim().toLowerCase();
		const packed = await this.fs.readText(this.path("packed-refs"));
		if (!packed) return null;
		for (const line of packed.split("\n")) {
			const trimmed = line.trim();
			if (!trimmed || trimmed.startsWith("#") || trimmed.startsWith("^")) continue;
			const space = trimmed.indexOf(" ");
			if (space > 0) {
				const sha = trimmed.slice(0, space);
				const ref = trimmed.slice(space + 1);
				if (ref === name && /^[0-9a-f]{40}$/i.test(sha)) return sha.toLowerCase();
			}
		}
		return null;
	}

	private async head(): Promise<HeadState> {
		const raw = await this.fs.readText(this.path("HEAD"));
		if (!raw) throw new GitWriteError("not-a-repository", "This vault has no readable .git/HEAD.");
		const trimmed = raw.trim();
		if (!trimmed.startsWith("ref: ")) {
			throw new GitWriteError("detached-head", "HEAD is detached. Check out a branch before committing.");
		}
		const ref = trimmed.slice(5).trim();
		if (!ref.startsWith("refs/heads/")) {
			throw new GitWriteError("detached-head", "HEAD does not point to a local branch.");
		}
		const head = await this.readRef(ref);
		if (!head) throw new GitWriteError("missing-head", `Branch ${ref} has no commit yet.`);
		return { head, branch: ref.slice("refs/heads/".length), ref };
	}

	private async readObject(sha: string): Promise<{ type: string; body: Uint8Array }> {
		const binary = await this.fs.readBinary(objectPath(this.gitDir, sha));
		if (!binary) throw new GitWriteError("bad-tree", `Git object ${sha.slice(0, 8)} is missing.`);
		let raw: Uint8Array;
		try {
			raw = await inflate(toBytes(binary));
		} catch (error) {
			throw new GitWriteError("bad-tree", `Git object ${sha.slice(0, 8)} is not valid zlib: ${String(error)}`);
		}
		let nul = 0;
		while (nul < raw.length && raw[nul] !== 0) nul++;
		if (nul >= raw.length) throw new GitWriteError("bad-tree", `Git object ${sha.slice(0, 8)} has no header.`);
		const header = decoder.decode(raw.subarray(0, nul));
		const space = header.indexOf(" ");
		if (space <= 0) throw new GitWriteError("bad-tree", `Git object ${sha.slice(0, 8)} has a bad header.`);
		return { type: header.slice(0, space), body: raw.subarray(nul + 1) };
	}

	private async headTree(head: string): Promise<Map<string, HeadEntry>> {
		const commit = await this.readObject(head);
		if (commit.type !== "commit") throw new GitWriteError("missing-head", "HEAD does not point to a commit.");
		const tree = parseCommit(commit.body).tree;
		if (!tree) throw new GitWriteError("bad-tree", "The HEAD commit has no tree.");
		const files = new Map<string, HeadEntry>();
		const walk = async (treeSha: string, prefix: string, depth: number): Promise<void> => {
			if (depth > 100) throw new GitWriteError("bad-tree", "The Git tree is too deep.");
			const object = await this.readObject(treeSha);
			if (object.type !== "tree") throw new GitWriteError("bad-tree", `Object ${treeSha.slice(0, 8)} is not a tree.`);
			for (const entry of parseTree(object.body)) {
				const path = prefix ? `${prefix}/${entry.name}` : entry.name;
				if (entry.mode === "40000") await walk(entry.sha, path, depth + 1);
				else files.set(path, { sha: entry.sha, mode: entry.mode });
			}
		};
		await walk(tree, "", 0);
		return files;
	}

	private async writeObject(type: string, body: Uint8Array): Promise<string> {
		const bytes = gitObjectBytes(type, body);
		const sha = await sha1(bytes);
		const target = objectPath(this.gitDir, sha);
		if (!(await this.fs.exists(target))) {
			await this.fs.writeBinary(target, await deflate(bytes));
		}
		return sha;
	}

	private async collect(includeNewPaths: string[]): Promise<Collected> {
		const head = await this.head();
		const tracked = await this.headTree(head.head);
		const next = new Map(tracked);
		const sizes = new Map<string, number>();
		const blobs = new Map<string, Uint8Array>();
		const changes: GitChange[] = [];

		for (const [path, entry] of tracked) {
			if (isSkipped(path)) continue;
			const working = await this.fs.readBinary(path);
			if (!working) {
				next.delete(path);
				changes.push({ path, state: "deleted", mode: entry.mode });
				continue;
			}
			const bytes = toBytes(working);
			sizes.set(path, bytes.length);
			const sha = await sha1(gitObjectBytes("blob", bytes));
			if (sha !== entry.sha) {
				next.set(path, { sha, mode: entry.mode });
				blobs.set(sha, bytes);
				changes.push({ path, state: "modified", mode: entry.mode });
			}
		}

		for (const raw of includeNewPaths) {
			const path = cleanNewPath(raw);
			if (tracked.has(path)) continue;
			const working = await this.fs.readBinary(path);
			if (!working) throw new GitWriteError("missing-file", `New file not found: ${path}`);
			const bytes = toBytes(working);
			sizes.set(path, bytes.length);
			const sha = await sha1(gitObjectBytes("blob", bytes));
			next.set(path, { sha, mode: "100644" });
			blobs.set(sha, bytes);
			changes.push({ path, state: "added", mode: "100644" });
		}

		changes.sort((left, right) => left.path.localeCompare(right.path));
		return { head, tree: next, sizes, blobs, changes };
	}

	/** Preview is read-only: it never creates an object, ref or index. */
	async preview(options: { includeNewPaths?: string[] } = {}): Promise<GitCommitPreview> {
		const collected = await this.collect(options.includeNewPaths ?? []);
		return {
			branch: collected.head.branch,
			head: collected.head.head,
			changes: collected.changes,
		};
	}

	private async writeBlob(sha: string, bytes: Uint8Array): Promise<void> {
		const target = objectPath(this.gitDir, sha);
		if (!(await this.fs.exists(target))) {
			await this.fs.writeBinary(target, await deflate(gitObjectBytes("blob", bytes)));
		}
	}

	private async writeTree(files: Map<string, HeadEntry>): Promise<string> {
		interface Dir {
			files: Map<string, HeadEntry>;
			dirs: Map<string, Dir>;
		}
		const root: Dir = { files: new Map(), dirs: new Map() };
		for (const [path, entry] of files) {
			const segments = path.split("/");
			let node = root;
			for (let index = 0; index < segments.length - 1; index++) {
				const segment = segments[index];
				if (node.files.has(segment)) throw new GitWriteError("bad-tree", `Path conflict at ${segment}.`);
				let child = node.dirs.get(segment);
				if (!child) {
					child = { files: new Map(), dirs: new Map() };
					node.dirs.set(segment, child);
				}
				node = child;
			}
			const name = segments[segments.length - 1];
			if (node.dirs.has(name) || node.files.has(name)) {
				throw new GitWriteError("bad-tree", `Duplicate Git path: ${path}`);
			}
			node.files.set(name, entry);
		}

		const writeDir = async (node: Dir): Promise<string> => {
			const entries: Array<{ name: string; mode: string; sha: string }> = [];
			for (const [name, entry] of node.files) entries.push({ name, ...entry });
			for (const [name, child] of node.dirs) {
				entries.push({ name, mode: "40000", sha: await writeDir(child) });
			}
			entries.sort((left, right) =>
				compareBytes(
					encoder.encode(`${left.name}${left.mode === "40000" ? "/" : ""}`),
					encoder.encode(`${right.name}${right.mode === "40000" ? "/" : ""}`),
				),
			);
			const parts = entries.map((entry) =>
				concat(encoder.encode(`${entry.mode} ${entry.name}\0`), hexToBytes(entry.sha)),
			);
			return this.writeObject("tree", concat(...parts));
		};

		return writeDir(root);
	}

	private async indexBytes(files: Map<string, HeadEntry>, sizes: Map<string, number>): Promise<Uint8Array> {
		const paths = [...files.keys()].sort((left, right) =>
			compareBytes(encoder.encode(left), encoder.encode(right)),
		);
		const entries: Uint8Array[] = [];
		for (const path of paths) {
			const entry = files.get(path);
			if (!entry) continue;
			const name = encoder.encode(path);
			const fixed = new Uint8Array(62);
			const view = new DataView(fixed.buffer);
			view.setUint32(24, Number.parseInt(entry.mode, 8), false);
			view.setUint32(36, sizes.get(path) ?? 0, false);
			fixed.set(hexToBytes(entry.sha), 40);
			view.setUint16(60, Math.min(0xfff, name.length), false);
			const raw = concat(fixed, name, new Uint8Array(1));
			const padding = (8 - (raw.length % 8)) % 8;
			entries.push(padding > 0 ? concat(raw, new Uint8Array(padding)) : raw);
		}
		const header = new Uint8Array(12);
		header.set(encoder.encode("DIRC"), 0);
		const view = new DataView(header.buffer);
		view.setUint32(4, 2, false);
		view.setUint32(8, paths.length, false);
		const body = concat(header, ...entries);
		return concat(body, hexToBytes(await sha1(body)));
	}

	async commit(options: GitCommitOptions): Promise<GitCommitResult> {
		const message = options.message.replace(/\r\n/g, "\n").trimEnd();
		if (!message.trim()) throw new GitWriteError("empty-message", "Write a commit message first.");
		const authorName = options.authorName.trim();
		const authorEmail = options.authorEmail.trim();
		if (!authorName || !authorEmail) {
			throw new GitWriteError("missing-author", "Set a name and email for the commit author.");
		}
		const collected = await this.collect(options.includeNewPaths ?? []);
		if (collected.changes.length === 0) {
			throw new GitWriteError("no-changes", "There are no tracked changes to commit.");
		}

		for (const [sha, bytes] of collected.blobs) await this.writeBlob(sha, bytes);
		const tree = await this.writeTree(collected.tree);
		const seconds = Math.floor((options.now ?? new Date()).getTime() / 1000);
		const identity = `${authorName} <${authorEmail}> ${seconds} +0000`;
		const body = encoder.encode(
			`tree ${tree}\nparent ${collected.head.head}\nauthor ${identity}\ncommitter ${identity}\n\n${message}\n`,
		);
		const commitSha = await this.writeObject("commit", body);
		const index = await this.indexBytes(collected.tree, collected.sizes);
		await this.fs.writeBinary(this.path("index"), index);
		await this.fs.writeText(this.path(collected.head.ref), `${commitSha}\n`);

		return {
			sha: commitSha,
			tree,
			parent: collected.head.head,
			branch: collected.head.branch,
			files: collected.changes.map((change) => change.path),
		};
	}
}
