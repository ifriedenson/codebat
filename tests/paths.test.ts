import { describe, expect, it } from "vitest";
import {
	basenameOf,
	dirnameOf,
	extensionOf,
	isIgnoredPath,
	isTextLikePath,
	joinVaultPath,
	languageIdForPath,
	normalizeVaultPath,
	validateNewFilePath,
} from "../src/core/paths";

describe("normalizeVaultPath", () => {
	it("normalises separators, duplicates and relative segments", () => {
		expect(normalizeVaultPath("/notes//today.md")).toBe("notes/today.md");
		expect(normalizeVaultPath("notes\\today.md")).toBe("notes/today.md");
		expect(normalizeVaultPath("notes/../scripts/./run.py")).toBe("scripts/run.py");
		expect(normalizeVaultPath("./")).toBe("");
	});

	it("splits names and directories", () => {
		expect(basenameOf("a/b/c.py")).toBe("c.py");
		expect(dirnameOf("a/b/c.py")).toBe("a/b");
		expect(dirnameOf("c.py")).toBe("");
		expect(extensionOf("a/b/c.PY")).toBe("py");
		expect(extensionOf("Makefile")).toBe("");
		expect(joinVaultPath("a/b", "c.py")).toBe("a/b/c.py");
		expect(joinVaultPath("", "c.py")).toBe("c.py");
	});
});

describe("what the tree shows", () => {
	it("ignores hidden folders, node_modules and binaries", () => {
		expect(isIgnoredPath(".obsidian/plugins/codebat/main.js")).toBe(true);
		expect(isIgnoredPath("node_modules/left-pad/index.js")).toBe(true);
		expect(isIgnoredPath("notes/today.md")).toBe(false);
		expect(isTextLikePath("notes/today.md")).toBe(true);
		expect(isTextLikePath("scripts/run.py")).toBe(true);
		expect(isTextLikePath("Makefile")).toBe(true);
		expect(isTextLikePath("image.png")).toBe(false);
		expect(isTextLikePath("archive.zip")).toBe(false);
		expect(isTextLikePath(".hidden/x.md")).toBe(false);
	});

	it("maps extensions to Monaco languages", () => {
		expect(languageIdForPath("run.py")).toBe("python");
		expect(languageIdForPath("notes.md")).toBe("markdown");
		expect(languageIdForPath("data.json")).toBe("json");
		expect(languageIdForPath("blob.bin")).toBe("plaintext");
	});
});

describe("validateNewFilePath", () => {
	it("accepts a new code file inside a folder", () => {
		expect(validateNewFilePath("scripts/new.py")).toEqual({ ok: true, path: "scripts/new.py" });
	});

	it("rejects paths that escape the vault", () => {
		expect(validateNewFilePath("../escape.py").ok).toBe(false);
		expect(validateNewFilePath("a/../../escape.py").ok).toBe(false);
		expect(validateNewFilePath("/etc/passwd").ok).toBe(false);
		expect(validateNewFilePath("C:/windows/x.py").ok).toBe(false);
	});

	it("rejects hidden, binary and empty names", () => {
		expect(validateNewFilePath("").ok).toBe(false);
		expect(validateNewFilePath(".obsidian/x.md").ok).toBe(false);
		expect(validateNewFilePath("image.png").ok).toBe(false);
		expect(validateNewFilePath("folder/").ok).toBe(false);
	});
});
