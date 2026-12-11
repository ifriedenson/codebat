import { createHash } from "node:crypto";
import { deflateSync, inflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { GitReader, unifiedDiff, type GitFs, type Inflate } from "../src/ide/git";

const decoder = new TextDecoder();

/** Node's zlib stands in for the browser's DecompressionStream. */
const inflate: Inflate = async (bytes) => new Uint8Array(inflateSync(bytes));

function objectBytes(type: string, body: Buffer): Buffer {
	const header = Buffer.from(`${type} ${body.length}\0`, "binary");
	return Buffer.concat([header, body]);
}

function shaOf(type: string, body: Buffer): string {
	return createHash("sha1").update(objectBytes(type, body)).digest("hex");
}

function stored(type: string, body: Buffer): Uint8Array {
	return new Uint8Array(deflateSync(objectBytes(type, body)));
}

function treeBody(entries: Array<{ name: string; sha: string; mode?: string }>): Buffer {
	const parts: Buffer[] = [];
	for (const entry of entries) {
		parts.push(Buffer.from(`${entry.mode ?? "100644"} ${entry.name}\0`, "binary"));
		parts.push(Buffer.from(entry.sha, "hex"));
	}
	return Buffer.concat(parts);
}

function commitBody(input: {
	tree: string;
	parent?: string;
	message: string;
	seconds?: number;
}): Buffer {
	const seconds = input.seconds ?? 1_700_000_000;
	let text = `tree ${input.tree}\n`;
	if (input.parent) text += `parent ${input.parent}\n`;
	text += `author Isaac <isaac@example.com> ${seconds} +0000\n`;
	text += `committer Isaac <isaac@example.com> ${seconds} +0000\n\n`;
	text += `${input.message}\n`;
	return Buffer.from(text, "utf8");
}

class FakeFs implements GitFs {
	files = new Map<string, string | Uint8Array>();

	set(path: string, value: string | Uint8Array): void {
		this.files.set(path, value);
	}

	async exists(path: string): Promise<boolean> {
		return this.files.has(path);
	}

	async readText(path: string): Promise<string | null> {
		const value = this.files.get(path);
		if (value === undefined) return null;
		return typeof value === "string" ? value : decoder.decode(value);
	}

	async readBinary(path: string): Promise<ArrayBuffer | null> {
		const value = this.files.get(path);
		if (value === undefined) return null;
		const bytes = typeof value === "string" ? new TextEncoder().encode(value) : value;
		return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
	}
}

interface Repo {
	fs: FakeFs;
	first: string;
	second: string;
}

function makeRepo(): Repo {
	const fs = new FakeFs();
	const appText = Buffer.from("print(1)\n", "utf8");
	const appBlob = shaOf("blob", appText);
	const rootTree = shaOf("tree", treeBody([{ name: "app.py", sha: appBlob }]));

	const firstBody = commitBody({ tree: rootTree, message: "first commit", seconds: 1_700_000_000 });
	const first = shaOf("commit", firstBody);

	const otherText = Buffer.from("x = 2\n", "utf8");
	const otherBlob = shaOf("blob", otherText);
	const secondTree = shaOf(
		"tree",
		treeBody([
			{ name: "app.py", sha: appBlob },
			{ name: "other.py", sha: otherBlob },
		]),
	);
	const secondBody = commitBody({
		tree: secondTree,
		parent: first,
		message: "second commit",
		seconds: 1_700_000_100,
	});
	const second = shaOf("commit", secondBody);

	const put = (sha: string, bytes: Uint8Array): void => {
		fs.set(`.git/objects/${sha.slice(0, 2)}/${sha.slice(2)}`, bytes);
	};

	fs.set(".git/HEAD", "ref: refs/heads/main\n");
	fs.set(".git/refs/heads/main", `${second}\n`);
	put(appBlob, stored("blob", appText));
	put(otherBlob, stored("blob", otherText));
	put(rootTree, stored("tree", treeBody([{ name: "app.py", sha: appBlob }])));
	put(
		secondTree,
		stored(
			"tree",
			treeBody([
				{ name: "app.py", sha: appBlob },
				{ name: "other.py", sha: otherBlob },
			]),
		),
	);
	put(first, stored("commit", firstBody));
	put(second, stored("commit", secondBody));

	return { fs, first, second };
}

describe("GitReader", () => {
	it("recognises a missing repository", async () => {
		const reader = new GitReader(new FakeFs(), { inflate });
		expect(await reader.isRepository()).toBe(false);
		expect(await reader.head()).toBeNull();
		expect(await reader.log()).toEqual([]);
		expect(await reader.status("a.py", "")).toEqual({ path: "a.py", state: "not-a-repository" });
	});

	it("reads the branch and the newest commit", async () => {
		const { fs, second } = makeRepo();
		const reader = new GitReader(fs, { inflate });
		expect(await reader.isRepository()).toBe(true);
		expect(await reader.branch()).toBe("main");
		const head = await reader.head();
		expect(head?.sha).toBe(second);
		expect(head?.message).toBe("second commit");
		expect(head?.author).toBe("Isaac");
		expect(head?.date).toBe("2023-11-14T22:15:00.000Z");
	});

	it("compares a file with the last commit", async () => {
		const { fs } = makeRepo();
		const reader = new GitReader(fs, { inflate });
		expect((await reader.status("app.py", "print(1)\n")).state).toBe("unchanged");
		expect((await reader.status("app.py", "print(2)\n")).state).toBe("modified");
		expect((await reader.status("new.py", "print(3)\n")).state).toBe("untracked");
	});

	it("builds a diff of the working text", async () => {
		const { fs } = makeRepo();
		const reader = new GitReader(fs, { inflate });
		const hunks = await reader.diff("app.py", "print(2)\n");
		expect(hunks).toHaveLength(1);
		expect(hunks[0].lines).toEqual([
			{ kind: "del", text: "print(1)" },
			{ kind: "add", text: "print(2)" },
		]);
		const untracked = await reader.diff("new.py", "print(3)\n");
		expect(untracked[0].lines).toEqual([{ kind: "add", text: "print(3)" }]);
	});

	it("walks the history through parents", async () => {
		const { fs, first, second } = makeRepo();
		const reader = new GitReader(fs, { inflate });
		const log = await reader.log(10);
		expect(log.map((commit) => commit.sha)).toEqual([second, first]);
		expect(log.map((commit) => commit.message)).toEqual(["second commit", "first commit"]);
		expect(await reader.log(1)).toHaveLength(1);
	});

	it("handles a detached HEAD", async () => {
		const { fs, first } = makeRepo();
		fs.set(".git/HEAD", `${first}\n`);
		const reader = new GitReader(fs, { inflate });
		expect(await reader.branch()).toBeNull();
		expect((await reader.head())?.sha).toBe(first);
	});

	it("reads a ref from packed-refs", async () => {
		const { fs, second } = makeRepo();
		fs.files.delete(".git/refs/heads/main");
		fs.set(".git/packed-refs", `# pack-refs with: peeled fully-peeled sorted\n${second} refs/heads/main\n`);
		const reader = new GitReader(fs, { inflate });
		expect(await reader.branch()).toBe("main");
		expect((await reader.head())?.sha).toBe(second);
	});

	it("reports a missing inflate clearly", async () => {
		const { fs } = makeRepo();
		const failing: Inflate = async () => {
			throw new Error("DecompressionStream is missing");
		};
		const reader = new GitReader(fs, { inflate: failing });
		await expect(reader.head()).rejects.toThrow("DecompressionStream is missing");
	});
});

describe("unifiedDiff", () => {
	it("returns nothing for equal text", () => {
		expect(unifiedDiff("a\nb\n", "a\nb\n", "a", "b")).toEqual([]);
	});

	it("shows added, removed and context lines", () => {
		const hunks = unifiedDiff("a\nb\nc\n", "a\nB\nc\n", "a.py", "b.py");
		expect(hunks).toHaveLength(1);
		expect(hunks[0].lines).toEqual([
			{ kind: "context", text: "a" },
			{ kind: "del", text: "b" },
			{ kind: "add", text: "B" },
			{ kind: "context", text: "c" },
		]);
		expect(hunks[0].header).toContain("@@ -1,3 +1,3 @@");
	});

	it("shows an insertion", () => {
		const hunks = unifiedDiff("a\nb", "a\nx\nb", "old", "new");
		expect(hunks[0].lines.filter((line) => line.kind === "add").map((line) => line.text)).toEqual(["x"]);
	});

	it("handles an empty old file", () => {
		const hunks = unifiedDiff("", "one\ntwo\n", "/dev/null", "new.py");
		expect(hunks[0].lines).toHaveLength(2);
		expect(hunks[0].lines.every((line) => line.kind === "add")).toBe(true);
	});

	it("splits distant changes into separate hunks", () => {
		const oldText = Array.from({ length: 40 }, (_, index) => `line ${index}`).join("\n");
		const next = oldText.split("\n");
		next[1] = "changed 1";
		next[35] = "changed 35";
		const hunks = unifiedDiff(oldText, next.join("\n"), "a", "b");
		expect(hunks).toHaveLength(2);
	});
});
