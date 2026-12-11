import { createHash } from "node:crypto";
import { deflateSync, inflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import {
	GitCommitter,
	GitWriteError,
	gitObjectBytes,
	type GitWriteFs,
} from "../src/ide/gitWrite";

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function toBytes(value: ArrayBuffer | Uint8Array): Uint8Array {
	return value instanceof Uint8Array ? value : new Uint8Array(value);
}

class MemoryFs implements GitWriteFs {
	readonly text = new Map<string, string>();
	readonly binary = new Map<string, Uint8Array>();

	async exists(path: string): Promise<boolean> {
		return this.text.has(path) || this.binary.has(path);
	}

	async readText(path: string): Promise<string | null> {
		return this.text.get(path) ?? null;
	}

	async readBinary(path: string): Promise<ArrayBuffer | Uint8Array | null> {
		const value = this.binary.get(path);
		return value ? value.slice() : null;
	}

	async writeText(path: string, value: string): Promise<void> {
		this.text.set(path, value);
		this.binary.delete(path);
	}

	async writeBinary(path: string, value: Uint8Array): Promise<void> {
		this.binary.set(path, value.slice());
		this.text.delete(path);
	}

	keys(): string[] {
		return [...this.text.keys(), ...this.binary.keys()].sort();
	}

	async remove(path: string): Promise<void> {
		this.text.delete(path);
		this.binary.delete(path);
	}
}

interface SeedFile {
	text: string;
	mode?: string;
}

interface SeedResult {
	sha: string;
	tree: string;
}

function sha1(bytes: Uint8Array): string {
	return createHash("sha1").update(bytes).digest("hex");
}

function objectBytes(type: string, body: Uint8Array): Uint8Array {
	return gitObjectBytes(type, body);
}

function objectPath(sha: string): string {
	return `.git/objects/${sha.slice(0, 2)}/${sha.slice(2)}`;
}

async function writeObject(fs: MemoryFs, type: string, body: Uint8Array): Promise<string> {
	const bytes = objectBytes(type, body);
	const sha = sha1(bytes);
	await fs.writeBinary(objectPath(sha), new Uint8Array(deflateSync(bytes)));
	return sha;
}

async function seedRepo(fs: MemoryFs, files: Record<string, SeedFile>): Promise<SeedResult> {
	interface Dir {
		files: Map<string, SeedFile>;
		dirs: Map<string, Dir>;
	}
	const root: Dir = { files: new Map(), dirs: new Map() };
	for (const [path, file] of Object.entries(files)) {
		const segments = path.split("/");
		let node = root;
		for (let index = 0; index < segments.length - 1; index++) {
			let child = node.dirs.get(segments[index]);
			if (!child) {
				child = { files: new Map(), dirs: new Map() };
				node.dirs.set(segments[index], child);
			}
			node = child;
		}
		node.files.set(segments[segments.length - 1], file);
		await fs.writeBinary(path, encoder.encode(file.text));
	}
	const writeDir = async (node: Dir): Promise<string> => {
		const entries: Array<{ name: string; mode: string; sha: string }> = [];
		for (const [name, file] of node.files) {
			entries.push({
				name,
				mode: file.mode ?? "100644",
				sha: await writeObject(fs, "blob", encoder.encode(file.text)),
			});
		}
		for (const [name, child] of node.dirs) {
			entries.push({ name, mode: "40000", sha: await writeDir(child) });
		}
		entries.sort((left, right) => {
			const leftKey = `${left.name}${left.mode === "40000" ? "/" : ""}`;
			const rightKey = `${right.name}${right.mode === "40000" ? "/" : ""}`;
			return leftKey < rightKey ? -1 : leftKey > rightKey ? 1 : 0;
		});
		const body = new Uint8Array(
			entries.reduce((total, entry) => total + encoder.encode(`${entry.mode} ${entry.name}\0`).length + 20, 0),
		);
		let cursor = 0;
		for (const entry of entries) {
			const header = encoder.encode(`${entry.mode} ${entry.name}\0`);
			body.set(header, cursor);
			cursor += header.length;
			body.set(Uint8Array.from(Buffer.from(entry.sha, "hex")), cursor);
			cursor += 20;
		}
		return writeObject(fs, "tree", body);
	};

	const tree = await writeDir(root);
	const identity = "Isaac <isaac@example.com> 1704067200 +0000";
	const commitBody = encoder.encode(
		`tree ${tree}\nauthor ${identity}\ncommitter ${identity}\n\nInitial commit\n`,
	);
	const sha = await writeObject(fs, "commit", commitBody);
	await fs.writeText(".git/HEAD", "ref: refs/heads/main\n");
	await fs.writeText(".git/refs/heads/main", `${sha}\n`);
	return { sha, tree };
}

async function readObject(fs: MemoryFs, sha: string): Promise<{ type: string; body: Uint8Array }> {
	const compressed = await fs.readBinary(objectPath(sha));
	if (!compressed) throw new Error(`missing object ${sha}`);
	const raw = new Uint8Array(inflateSync(toBytes(compressed)));
	let nul = 0;
	while (nul < raw.length && raw[nul] !== 0) nul++;
	const header = decoder.decode(raw.subarray(0, nul));
	const space = header.indexOf(" ");
	return { type: header.slice(0, space), body: raw.subarray(nul + 1) };
}

function treeEntries(body: Uint8Array): Array<{ mode: string; name: string; sha: string }> {
	const entries: Array<{ mode: string; name: string; sha: string }> = [];
	let cursor = 0;
	while (cursor < body.length) {
		let space = cursor;
		while (space < body.length && body[space] !== 0x20) space++;
		const mode = decoder.decode(body.subarray(cursor, space));
		let nul = space + 1;
		while (nul < body.length && body[nul] !== 0) nul++;
		const name = decoder.decode(body.subarray(space + 1, nul));
		const sha = Buffer.from(body.subarray(nul + 1, nul + 21)).toString("hex");
		entries.push({ mode, name, sha });
		cursor = nul + 21;
	}
	return entries;
}

function parseIndex(bytes: Uint8Array): {
	count: number;
	entries: Array<{ path: string; sha: string; mode: number; size: number }>;
	checksumOk: boolean;
} {
	expect(decoder.decode(bytes.subarray(0, 4))).toBe("DIRC");
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	const count = view.getUint32(8);
	const entries: Array<{ path: string; sha: string; mode: number; size: number }> = [];
	let cursor = 12;
	for (let index = 0; index < count; index++) {
		const flags = view.getUint16(cursor + 60);
		const nameLength = flags & 0x0fff;
		const nameStart = cursor + 62;
		const path = decoder.decode(bytes.subarray(nameStart, nameStart + nameLength));
		entries.push({
			path,
			sha: Buffer.from(bytes.subarray(cursor + 40, cursor + 60)).toString("hex"),
			mode: view.getUint32(cursor + 24),
			size: view.getUint32(cursor + 36),
		});
		const entryLength = 62 + nameLength + 1;
		cursor += Math.ceil(entryLength / 8) * 8;
	}
	const expected = sha1(bytes.subarray(0, bytes.length - 20));
	const actual = Buffer.from(bytes.subarray(bytes.length - 20)).toString("hex");
	return { count, entries, checksumOk: expected === actual };
}

const seedFiles: Record<string, SeedFile> = {
	"a.py": { text: "a = 1\n" },
	"delete.txt": { text: "remove me\n" },
	"run.sh": { text: "echo hi\n", mode: "100755" },
	"nested/b.py": { text: "b = 2\n" },
};

describe("GitCommitter", () => {
	it("previews tracked modifications and explicit new files without writing", async () => {
		const fs = new MemoryFs();
		const initial = await seedRepo(fs, seedFiles);
		await fs.writeBinary("a.py", encoder.encode("a = 2\n"));
		await fs.writeBinary("new.py", encoder.encode("n = 3\n"));
		await fs.remove("delete.txt");
		const writer = new GitCommitter(fs);
		const before = fs.keys();
		const preview = await writer.preview({ includeNewPaths: ["new.py"] });

		expect(preview.branch).toBe("main");
		expect(preview.head).toBe(initial.sha);
		expect(preview.changes).toEqual([
			{ path: "a.py", state: "modified", mode: "100644" },
			{ path: "delete.txt", state: "deleted", mode: "100644" },
			{ path: "new.py", state: "added", mode: "100644" },
		]);
		expect(fs.keys()).toEqual(before);
	});

	it("writes blobs, tree, commit, ref and a v2 index with a clean checksum", async () => {
		const fs = new MemoryFs();
		const initial = await seedRepo(fs, seedFiles);
		await fs.writeBinary("a.py", encoder.encode("a = 2\n"));
		await fs.writeBinary("new.py", encoder.encode("n = 3\n"));
		await fs.writeBinary("untracked.py", encoder.encode("ignore me\n"));
		await fs.remove("delete.txt");
		const writer = new GitCommitter(fs);
		const now = new Date("2024-01-02T03:04:05Z");
		const result = await writer.commit({
			message: "Update files\n\nDetails",
			authorName: "Isaac",
			authorEmail: "isaac@example.com",
			includeNewPaths: ["new.py"],
			now,
		});

		expect(result.parent).toBe(initial.sha);
		expect(result.branch).toBe("main");
		expect(result.files).toEqual(["a.py", "delete.txt", "new.py"]);
		expect(await fs.readText(".git/refs/heads/main")).toBe(`${result.sha}\n`);
		expect(await fs.readText(".git/COMMIT_EDITMSG")).toBeNull();

		const blob = await readObject(fs, sha1(objectBytes("blob", encoder.encode("a = 2\n"))));
		expect(blob.type).toBe("blob");
		expect(decoder.decode(blob.body)).toBe("a = 2\n");

		const commit = await readObject(fs, result.sha);
		expect(commit.type).toBe("commit");
		expect(decoder.decode(commit.body)).toContain(`tree ${result.tree}\nparent ${initial.sha}\n`);
		expect(decoder.decode(commit.body)).toContain("author Isaac <isaac@example.com> 1704164645 +0000");
		expect(decoder.decode(commit.body)).toContain("Update files\n\nDetails\n");

		const expectedBody = encoder.encode(
			`tree ${result.tree}\nparent ${initial.sha}\nauthor Isaac <isaac@example.com> 1704164645 +0000\ncommitter Isaac <isaac@example.com> 1704164645 +0000\n\nUpdate files\n\nDetails\n`,
		);
		expect(result.sha).toBe(sha1(objectBytes("commit", expectedBody)));

		const tree = treeEntries((await readObject(fs, result.tree)).body);
		expect(tree.map((entry) => `${entry.mode}:${entry.name}`)).toEqual([
			"100644:a.py",
			"40000:nested",
			"100644:new.py",
			"100755:run.sh",
		]);
		expect(tree.some((entry) => entry.name === "delete.txt")).toBe(false);

		const indexBytes = toBytes((await fs.readBinary(".git/index")) ?? new Uint8Array());
		const index = parseIndex(indexBytes);
		expect(index.count).toBe(4);
		expect(index.checksumOk).toBe(true);
		expect(index.entries.map((entry) => entry.path)).toEqual(["a.py", "nested/b.py", "new.py", "run.sh"]);
		expect(index.entries.find((entry) => entry.path === "run.sh")?.mode).toBe(0o100755);
		expect(index.entries.find((entry) => entry.path === "a.py")?.sha).toBe(
			sha1(objectBytes("blob", encoder.encode("a = 2\n"))),
		);
		expect(index.entries.some((entry) => entry.path === "untracked.py")).toBe(false);
	});

	it("preserves the executable mode of a modified tracked file", async () => {
		const fs = new MemoryFs();
		await seedRepo(fs, seedFiles);
		await fs.writeBinary("run.sh", encoder.encode("echo bye\n"));
		const writer = new GitCommitter(fs);
		const result = await writer.commit({
			message: "Make the script say bye",
			authorName: "Isaac",
			authorEmail: "isaac@example.com",
			now: new Date("2024-01-02T03:04:05Z"),
		});
		const tree = treeEntries((await readObject(fs, result.tree)).body);
		expect(tree.find((entry) => entry.name === "run.sh")?.mode).toBe("100755");
		const index = parseIndex(toBytes((await fs.readBinary(".git/index")) ?? new Uint8Array()));
		expect(index.entries.find((entry) => entry.path === "run.sh")?.mode).toBe(0o100755);
	});

	it("refuses missing repositories, missing HEAD, detached HEAD, empty messages and no changes", async () => {
		const empty = new MemoryFs();
		await expect(new GitCommitter(empty).preview()).rejects.toMatchObject({
			code: "not-a-repository",
		});

		const missingHead = new MemoryFs();
		await seedRepo(missingHead, seedFiles);
		await missingHead.writeText(".git/HEAD", "ref: refs/heads/missing\n");
		await expect(new GitCommitter(missingHead).preview()).rejects.toMatchObject({
			code: "missing-head",
		});

		const detached = new MemoryFs();
		const initial = await seedRepo(detached, seedFiles);
		await detached.writeText(".git/HEAD", `${initial.sha}\n`);
		await expect(new GitCommitter(detached).preview()).rejects.toMatchObject({
			code: "detached-head",
		});

		const emptyMessage = new MemoryFs();
		await seedRepo(emptyMessage, seedFiles);
		await emptyMessage.writeBinary("a.py", encoder.encode("a = 2\n"));
		await expect(
			new GitCommitter(emptyMessage).commit({
				message: "  \n",
				authorName: "Isaac",
				authorEmail: "isaac@example.com",
			}),
		).rejects.toMatchObject({ code: "empty-message" });

		const noChanges = new MemoryFs();
		await seedRepo(noChanges, seedFiles);
		const writer = new GitCommitter(noChanges);
		expect((await writer.preview()).changes).toEqual([]);
		await expect(
			writer.commit({
				message: "Nothing",
				authorName: "Isaac",
				authorEmail: "isaac@example.com",
			}),
		).rejects.toMatchObject({ code: "no-changes" });
	});

	it("keeps tracked hidden files in the tree and index without committing their changes", async () => {
		const fs = new MemoryFs();
		await seedRepo(fs, { ...seedFiles, ".env.local": { text: "secret=1\n" } });
		const initialHidden = sha1(objectBytes("blob", encoder.encode("secret=1\n")));
		await fs.writeBinary(".env.local", encoder.encode("secret=2\n"));
		await fs.writeBinary("a.py", encoder.encode("a = 2\n"));
		const writer = new GitCommitter(fs);
		expect((await writer.preview()).changes).toEqual([
			{ path: "a.py", state: "modified", mode: "100644" },
		]);
		const result = await writer.commit({
			message: "Hidden file stays put",
			authorName: "Isaac",
			authorEmail: "isaac@example.com",
			now: new Date("2024-01-02T03:04:05Z"),
		});
		const tree = treeEntries((await readObject(fs, result.tree)).body);
		expect(tree.find((entry) => entry.name === ".env.local")?.sha).toBe(initialHidden);
		const index = parseIndex(toBytes((await fs.readBinary(".git/index")) ?? new Uint8Array()));
		expect(index.entries.find((entry) => entry.path === ".env.local")?.sha).toBe(initialHidden);
	});

	it("rejects new hidden paths", async () => {
		const fs = new MemoryFs();
		await seedRepo(fs, seedFiles);
		const writer = new GitCommitter(fs);
		await expect(
			writer.preview({ includeNewPaths: [".obsidian/plugin.json"] }),
		).rejects.toMatchObject({ code: "invalid-path" });
		await expect(
			writer.preview({ includeNewPaths: ["node_modules/pkg/index.js"] }),
		).rejects.toMatchObject({ code: "invalid-path" });
		const error = new GitWriteError("invalid-path", "test");
		expect(error.name).toBe("GitWriteError");
	});
});
