/**
 * Read-only git for a vault.
 *
 * CodeBat shows the state of a file, its diff against the last commit and the
 * recent history. It never writes: a plugin that rewrites the index and refs
 * can race the user's own git client, so staging and committing stay outside
 * CodeBat.
 *
 * Only browser APIs are used. Git objects are zlib streams, unpacked with
 * DecompressionStream("deflate"), which Chromium has.
 */

export interface GitFs {
	exists(path: string): Promise<boolean>;
	readText(path: string): Promise<string | null>;
	readBinary(path: string): Promise<ArrayBuffer | null>;
}

export interface GitFileStatus {
	path: string;
	state: "modified" | "untracked" | "unchanged" | "not-a-repository";
}

export interface GitCommitInfo {
	sha: string;
	message: string;
	author: string;
	date: string;
}

export interface GitDiffLine {
	kind: "add" | "del" | "context";
	text: string;
}

export interface GitDiffHunk {
	header: string;
	lines: GitDiffLine[];
}

export type Inflate = (bytes: Uint8Array) => Promise<Uint8Array>;

interface GitObject {
	type: string;
	bytes: Uint8Array;
}

interface TreeEntry {
	mode: string;
	name: string;
	sha: string;
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const HUNK_CONTEXT = 3;

/** zlib's default wrapper, which is what loose git objects use. */
async function streamInflate(bytes: Uint8Array): Promise<Uint8Array> {
	if (typeof DecompressionStream === "undefined") {
		throw new Error("This browser cannot unpack git objects: DecompressionStream is missing.");
	}
	const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate"));
	return new Uint8Array(await new Response(stream).arrayBuffer());
}

function bytesToHex(bytes: Uint8Array): string {
	let hex = "";
	for (const byte of bytes) hex += byte.toString(16).padStart(2, "0");
	return hex;
}

function isHexSha(value: string): boolean {
	return /^[0-9a-f]{40}$/i.test(value);
}

function textOfBytes(bytes: Uint8Array): string {
	return decoder.decode(bytes);
}

function parseTree(bytes: Uint8Array): TreeEntry[] {
	const entries: TreeEntry[] = [];
	let cursor = 0;
	while (cursor < bytes.length) {
		let space = cursor;
		while (space < bytes.length && bytes[space] !== 0x20) space++;
		if (space >= bytes.length) break;
		const mode = decoder.decode(bytes.subarray(cursor, space));
		let nul = space + 1;
		while (nul < bytes.length && bytes[nul] !== 0) nul++;
		if (nul + 21 > bytes.length) break;
		const name = decoder.decode(bytes.subarray(space + 1, nul));
		const sha = bytesToHex(bytes.subarray(nul + 1, nul + 21));
		entries.push({ mode, name, sha });
		cursor = nul + 21;
	}
	return entries;
}

interface ParsedCommit {
	tree: string;
	parents: string[];
	author: string;
	date: string;
	message: string;
}

function parseCommit(bytes: Uint8Array): ParsedCommit {
	const text = textOfBytes(bytes);
	const split = text.indexOf("\n\n");
	const header = split === -1 ? text : text.slice(0, split);
	const message = split === -1 ? "" : text.slice(split + 2).trimEnd();
	let tree = "";
	let author = "";
	let date = "";
	const parents: string[] = [];

	for (const line of header.split("\n")) {
		if (line.startsWith("tree ")) tree = line.slice(5).trim();
		else if (line.startsWith("parent ")) parents.push(line.slice(7).trim());
		else if (line.startsWith("author ")) {
			const match = /^(.*?) <.*?> (\d+) ([+-]\d{4})$/.exec(line.slice(7));
			if (match) {
				author = match[1];
				const seconds = Number(match[2]);
				const stamp = new Date(seconds * 1000);
				date = Number.isFinite(seconds) && !Number.isNaN(stamp.getTime()) ? stamp.toISOString() : "";
			} else {
				author = line.slice(7);
			}
		}
	}

	return { tree, parents, author, date, message };
}

/**
 * Line diff with a bounded LCS table. Very large files fall back to "every old
 * line removed, every new line added" rather than freezing the pane.
 */
export function unifiedDiff(
	oldText: string,
	newText: string,
	oldLabel: string,
	newLabel: string,
): GitDiffHunk[] {
	const oldLines = oldText === "" ? [] : oldText.split("\n");
	const newLines = newText === "" ? [] : newText.split("\n");
	if (oldLines.length > 0 && oldLines[oldLines.length - 1] === "") oldLines.pop();
	if (newLines.length > 0 && newLines[newLines.length - 1] === "") newLines.pop();

	const cells = (oldLines.length + 1) * (newLines.length + 1);
	const useTable = cells <= 4_000_000;
	type Op = { kind: "add" | "del" | "context"; text: string };

	const ops: Op[] = [];
	if (!useTable) {
		for (const text of oldLines) ops.push({ kind: "del", text });
		for (const text of newLines) ops.push({ kind: "add", text });
	} else {
		const width = newLines.length + 1;
		const table = new Uint32Array((oldLines.length + 1) * width);
		for (let i = oldLines.length - 1; i >= 0; i--) {
			for (let j = newLines.length - 1; j >= 0; j--) {
				table[i * width + j] =
					oldLines[i] === newLines[j]
						? table[(i + 1) * width + (j + 1)] + 1
						: Math.max(table[(i + 1) * width + j], table[i * width + (j + 1)]);
			}
		}
		let i = 0;
		let j = 0;
		while (i < oldLines.length && j < newLines.length) {
			if (oldLines[i] === newLines[j]) {
				ops.push({ kind: "context", text: oldLines[i] });
				i++;
				j++;
			} else if (table[(i + 1) * width + j] >= table[i * width + (j + 1)]) {
				ops.push({ kind: "del", text: oldLines[i] });
				i++;
			} else {
				ops.push({ kind: "add", text: newLines[j] });
				j++;
			}
		}
		while (i < oldLines.length) ops.push({ kind: "del", text: oldLines[i++] });
		while (j < newLines.length) ops.push({ kind: "add", text: newLines[j++] });
	}

	const changed: number[] = [];
	ops.forEach((op, index) => {
		if (op.kind !== "context") changed.push(index);
	});
	if (changed.length === 0) return [];

	const ranges: Array<[number, number]> = [];
	for (const index of changed) {
		const start = Math.max(0, index - HUNK_CONTEXT);
		const end = Math.min(ops.length - 1, index + HUNK_CONTEXT);
		const last = ranges[ranges.length - 1];
		if (last && start <= last[1] + 1) last[1] = Math.max(last[1], end);
		else ranges.push([start, end]);
	}

	const hunks: GitDiffHunk[] = [];
	let oldConsumed = 0;
	let newConsumed = 0;
	let cursor = 0;
	const labels = oldLabel || newLabel ? ` ${oldLabel} → ${newLabel}` : "";

	for (const [start, end] of ranges) {
		while (cursor < start) {
			if (ops[cursor].kind !== "add") oldConsumed++;
			if (ops[cursor].kind !== "del") newConsumed++;
			cursor++;
		}
		const oldStart = oldConsumed + 1;
		const newStart = newConsumed + 1;
		let oldCount = 0;
		let newCount = 0;
		const lines: GitDiffLine[] = [];
		for (let index = start; index <= end; index++) {
			const op = ops[index];
			lines.push({ kind: op.kind, text: op.text });
			if (op.kind !== "add") oldCount++;
			if (op.kind !== "del") newCount++;
		}
		hunks.push({
			header: `@@ -${oldStart},${oldCount} +${newStart},${newCount} @@${labels}`,
			lines,
		});
		oldConsumed += oldCount;
		newConsumed += newCount;
		cursor = end + 1;
	}

	return hunks;
}

export class GitReader {
	private readonly fs: GitFs;
	private readonly gitDir: string;
	private readonly inflate: Inflate;
	private readonly trees = new Map<string, TreeEntry[]>();

	constructor(fs: GitFs, options: { gitDir?: string; inflate?: Inflate } = {}) {
		this.fs = fs;
		this.gitDir = options.gitDir ?? ".git";
		this.inflate = options.inflate ?? streamInflate;
	}

	private path(...parts: string[]): string {
		return [this.gitDir, ...parts].filter(Boolean).join("/");
	}

	private async exists(relative: string): Promise<boolean> {
		return this.fs.exists(this.path(relative));
	}

	private async readText(relative: string): Promise<string | null> {
		return this.fs.readText(this.path(relative));
	}

	async isRepository(): Promise<boolean> {
		try {
			return await this.exists("HEAD");
		} catch {
			return false;
		}
	}

	private async packedRefs(): Promise<Map<string, string>> {
		const refs = new Map<string, string>();
		const text = await this.readText("packed-refs");
		if (!text) return refs;
		for (const line of text.split("\n")) {
			const trimmed = line.trim();
			if (!trimmed || trimmed.startsWith("#") || trimmed.startsWith("^")) continue;
			const space = trimmed.indexOf(" ");
			if (space === -1) continue;
			const sha = trimmed.slice(0, space);
			const name = trimmed.slice(space + 1);
			if (isHexSha(sha)) refs.set(name, sha);
		}
		return refs;
	}

	private async resolveRef(name: string): Promise<string | null> {
		const direct = await this.readText(name);
		if (direct && isHexSha(direct.trim())) return direct.trim().toLowerCase();
		const packed = await this.packedRefs();
		return packed.get(name)?.toLowerCase() ?? null;
	}

	/** The symbolic ref name ("refs/heads/main") when HEAD is not detached. */
	private async headRefName(): Promise<string | null> {
		const head = await this.readText("HEAD");
		if (!head) return null;
		const trimmed = head.trim();
		return trimmed.startsWith("ref: ") ? trimmed.slice(5).trim() : null;
	}

	private async headSha(): Promise<string | null> {
		const head = await this.readText("HEAD");
		if (!head) return null;
		const trimmed = head.trim();
		if (trimmed.startsWith("ref: ")) return this.resolveRef(trimmed.slice(5).trim());
		return isHexSha(trimmed) ? trimmed.toLowerCase() : null;
	}

	async branch(): Promise<string | null> {
		const ref = await this.headRefName();
		if (!ref) return null;
		return ref.startsWith("refs/heads/") ? ref.slice("refs/heads/".length) : ref;
	}

	private async readObject(sha: string): Promise<GitObject | null> {
		if (!isHexSha(sha)) return null;
		const lower = sha.toLowerCase();
		const binary = await this.fs.readBinary(this.path("objects", lower.slice(0, 2), lower.slice(2)));
		if (!binary) return null;
		let raw: Uint8Array;
		try {
			raw = await this.inflate(new Uint8Array(binary));
		} catch (error) {
			const detail = error instanceof Error ? error.message : String(error);
			throw new Error(`Could not unpack git object ${lower.slice(0, 8)}: ${detail}`);
		}
		let nul = 0;
		while (nul < raw.length && raw[nul] !== 0) nul++;
		if (nul >= raw.length) throw new Error(`Git object ${lower.slice(0, 8)} has no header.`);
		const header = decoder.decode(raw.subarray(0, nul));
		const space = header.indexOf(" ");
		const type = space === -1 ? header : header.slice(0, space);
		return { type, bytes: raw.subarray(nul + 1) };
	}

	private async tree(sha: string): Promise<TreeEntry[]> {
		const cached = this.trees.get(sha);
		if (cached) return cached;
		const object = await this.readObject(sha);
		if (!object || object.type !== "tree") throw new Error(`Git tree ${sha.slice(0, 8)} is missing.`);
		const entries = parseTree(object.bytes);
		this.trees.set(sha, entries);
		return entries;
	}

	private async commitInfo(sha: string): Promise<GitCommitInfo | null> {
		const object = await this.readObject(sha);
		if (!object || object.type !== "commit") return null;
		const commit = parseCommit(object.bytes);
		const subject = commit.message.split("\n")[0] ?? "";
		return {
			sha,
			message: subject,
			author: commit.author,
			date: commit.date,
		};
	}

	async head(): Promise<GitCommitInfo | null> {
		if (!(await this.isRepository())) return null;
		const sha = await this.headSha();
		if (!sha) return null;
		return this.commitInfo(sha);
	}

	/** Loose blob sha for a vault path at HEAD, or null when it is not tracked. */
	private async blobShaAtHead(path: string): Promise<string | null> {
		const head = await this.headSha();
		if (!head) return null;
		const commit = await this.readObject(head);
		if (!commit || commit.type !== "commit") return null;
		const parsed = parseCommit(commit.bytes);
		let current = parsed.tree;
		const segments = path.split("/").filter(Boolean);
		for (let index = 0; index < segments.length; index++) {
			const entries = await this.tree(current);
			const entry = entries.find((item) => item.name === segments[index]);
			if (!entry) return null;
			if (index === segments.length - 1) {
				return entry.mode === "160000" ? null : entry.sha;
			}
			if (entry.mode !== "40000") return null;
			current = entry.sha;
		}
		return null;
	}

	async status(path: string, workingText: string): Promise<GitFileStatus> {
		const clean = path.replace(/^\/+/, "");
		if (!(await this.isRepository())) return { path: clean, state: "not-a-repository" };
		const sha = await this.blobShaAtHead(clean);
		if (!sha) return { path: clean, state: "untracked" };
		const object = await this.readObject(sha);
		if (!object || object.type !== "blob") return { path: clean, state: "untracked" };
		const committed = textOfBytes(object.bytes);
		return { path: clean, state: committed === workingText ? "unchanged" : "modified" };
	}

	async diff(path: string, workingText: string): Promise<GitDiffHunk[]> {
		const clean = path.replace(/^\/+/, "");
		const sha = await this.blobShaAtHead(clean);
		if (!sha) {
			return unifiedDiff("", workingText, "/dev/null", clean);
		}
		const object = await this.readObject(sha);
		if (!object || object.type !== "blob") return unifiedDiff("", workingText, "/dev/null", clean);
		return unifiedDiff(textOfBytes(object.bytes), workingText, `a/${clean}`, `b/${clean}`);
	}

	async log(limit = 20): Promise<GitCommitInfo[]> {
		if (!(await this.isRepository())) return [];
		const commits: GitCommitInfo[] = [];
		let sha: string | null = await this.headSha();
		while (sha && commits.length < Math.max(1, limit)) {
			const object = await this.readObject(sha);
			if (!object || object.type !== "commit") break;
			const parsed = parseCommit(object.bytes);
			const subject = parsed.message.split("\n")[0] ?? "";
			commits.push({ sha, message: subject, author: parsed.author, date: parsed.date });
			sha = parsed.parents[0] ?? null;
		}
		return commits;
	}
}

export function describeGitStatus(status: GitFileStatus): string {
	switch (status.state) {
		case "modified":
			return "Modified since the last commit";
		case "untracked":
			return "Not tracked by git";
		case "unchanged":
			return "No changes since the last commit";
		default:
			return "This vault is not a git repository, or .git is hidden from the plugin";
	}
}

/** Small helper for the tests and for callers that build objects by hand. */
export function gitObjectBytes(type: string, body: Uint8Array): Uint8Array {
	const header = encoder.encode(`${type} ${body.length}\0`);
	const out = new Uint8Array(header.length + body.length);
	out.set(header, 0);
	out.set(body, header.length);
	return out;
}
