import { describe, expect, it } from "vitest";
import { RenameError, planRename } from "../src/ide/rename";
import { diffLines, previewLines } from "../src/ide/diff";
import { replaceMatchInText, searchInText } from "../src/ide/search";

describe("vault rename", () => {
	it("plans a rename across files and ignores strings", () => {
		const plan = planRename(
			[
				{ path: "a.py", text: "def old(x):\n    return x\n" },
				{ path: "b.py", text: 'from a import old\nprint("old", old(1))\n' },
			],
			"old",
			"fresh",
		);
		expect(plan.files).toHaveLength(2);
		expect(plan.total).toBe(3);
		expect(plan.files[1].after).toContain('"old", fresh(1)');
	});

	it("rejects a keyword and an unchanged name", () => {
		expect(() => planRename([{ path: "a.py", text: "x = 1\n" }], "x", "class")).toThrow(RenameError);
		expect(() => planRename([{ path: "a.py", text: "x = 1\n" }], "x", "x")).toThrow(RenameError);
	});

	it("replaces one match without shifting an earlier match", () => {
		const text = "print(one, one)\n";
		const [first] = searchInText("a.py", text, "one");
		expect(replaceMatchInText(text, first, "two")).toBe("print(two, one)\n");
	});
});

describe("diff preview", () => {
	it("keeps changed lines and context", () => {
		const lines = diffLines("a\nb\nc\n", "a\nB\nc\n");
		expect(lines.filter((line) => line.kind !== "same").map((line) => line.text)).toEqual(["b", "B"]);
		expect(previewLines(lines).some((line) => line.kind === "add")).toBe(true);
	});
});
