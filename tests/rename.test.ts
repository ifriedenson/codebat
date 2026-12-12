import { describe, expect, it } from "vitest";
import {
	MAX_RENAME_CHARS,
	applyScopeRename,
	checkNewName,
	countEdits,
	toCodePointColumn,
	withinAnalyseLimit,
	type PythonFile,
} from "../src/ide/rename";
import messages from "../src/ide/rename_messages.json";
import { detectLanguage, fileHeading, kindText, refusalText, summaryText } from "../src/ide/locale";

describe("scope-aware rename", () => {
	const files: PythonFile[] = [
		{ path: "app.py", source: "value = 1\n\n\ndef f():\n    value = 2\n    return value\n" },
	];

	it("changes only the spans Python returned", () => {
		const plan = applyScopeRename(files, [{ path: "app.py", line: 5, column: 4, endColumn: 9 }], "total");
		expect(plan).toHaveLength(1);
		expect(plan[0].after).toBe("value = 1\n\n\ndef f():\n    total = 2\n    return value\n");
		expect(plan[0].changes).toEqual([{ line: 5, before: "value = 2", after: "total = 2" }]);
		expect(countEdits(plan)).toBe(1);
	});

	it("applies two edits on one line from right to left", () => {
		const source: PythonFile[] = [{ path: "a.py", source: "value = value + value\n" }];
		const plan = applyScopeRename(
			source,
			[
				{ path: "a.py", line: 1, column: 0, endColumn: 5 },
				{ path: "a.py", line: 1, column: 8, endColumn: 13 },
				{ path: "a.py", line: 1, column: 16, endColumn: 21 },
			],
			"n",
		);
		expect(plan[0].after).toBe("n = n + n\n");
	});

	it("counts columns in code points, not UTF-16 units", () => {
		const line = 'label = "ñ" ; value = 1';
		const column = line.indexOf("value") + 1;
		expect(toCodePointColumn(line, column)).toBe(column);
		const source: PythonFile[] = [{ path: "a.py", source: "a😀old = 1\nprint(a😀old)\n" }];
		const plan = applyScopeRename(
			source,
			[
				{ path: "a.py", line: 1, column: 2, endColumn: 5 },
				{ path: "a.py", line: 2, column: 8, endColumn: 11 },
			],
			"new",
		);
		expect(plan[0].after).toBe("a😀new = 1\nprint(a😀new)\n");
	});

	it("rejects a keyword, a duplicate and a broken name", () => {
		expect(checkNewName("value", "class")).toEqual({ ok: false, name: "class", problem: "keyword" });
		expect(checkNewName("value", " value ")).toEqual({ ok: false, name: "value", problem: "same" });
		expect(checkNewName("value", "1value").problem).toBe("syntax");
		expect(checkNewName("value", "  ").problem).toBe("empty");
		expect(checkNewName("value", "count").ok).toBe(true);
	});

	it("refuses more code than one analysis allows", () => {
		expect(withinAnalyseLimit([{ path: "a.py", source: "x" }])).toBe(true);
		expect(withinAnalyseLimit([{ path: "a.py", source: "x".repeat(MAX_RENAME_CHARS + 1) }])).toBe(false);
	});
});

describe("rename words", () => {
	const sections = ["panel", "kinds", "refusals"] as const;

	it("has every English sentence in Spanish, with no fallback", () => {
		for (const section of sections) {
			const english = Object.keys(messages.en[section]);
			expect(english.length).toBeGreaterThan(5);
			expect(Object.keys(messages.es[section]).sort()).toEqual(english.slice().sort());
			for (const key of english) {
				const value = (messages.es[section] as Record<string, string>)[key];
				expect(typeof value).toBe("string");
				expect(value.trim().length).toBeGreaterThan(0);
			}
		}
	});

	it("translates rather than repeating the English text", () => {
		for (const section of sections) {
			for (const key of Object.keys(messages.en[section])) {
				const english = (messages.en[section] as Record<string, string>)[key];
				const spanish = (messages.es[section] as Record<string, string>)[key];
				expect(spanish).not.toBe(english);
			}
		}
	});

	it("fills a refusal with its data in both languages", () => {
		const refusal = { code: "star_import", data: { path: "pkg/any.py", module: "pkg.core" } };
		expect(refusalText("en", refusal)).toContain("pkg/any.py");
		expect(refusalText("en", refusal)).toContain("import *");
		expect(refusalText("es", refusal)).toContain("pkg/any.py");
		expect(refusalText("es", refusal)).toContain("no sabe qué nombres define");
	});

	it("names the kind and counts files", () => {
		expect(kindText("en", "local", "inner")).toBe("Local variable in inner");
		expect(kindText("es", "local", "inner")).toBe("Variable local de inner");
		expect(kindText("en", "global", "<module>")).toBe("Name in this module");
		expect(summaryText("en", 1, 1)).toBe("1 change in 1 file");
		expect(summaryText("en", 8, 3)).toBe("8 changes in 3 files");
		expect(summaryText("es", 8, 3)).toBe("8 cambios en 3 archivos");
		expect(fileHeading("es", "a.py", 1)).toBe("a.py · 1 cambio");
	});

	it("reads the interface language from Obsidian", () => {
		expect(detectLanguage("es")).toBe("es");
		expect(detectLanguage("es-ES")).toBe("es");
		expect(detectLanguage("en-GB")).toBe("en");
		expect(detectLanguage(null)).toBe("en");
	});
});
