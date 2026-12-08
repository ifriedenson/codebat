import { beforeEach, describe, expect, it } from "vitest";
import { EditorSession } from "../src/core/session";

describe("EditorSession", () => {
	let session: EditorSession;

	beforeEach(() => {
		session = new EditorSession();
	});

	it("is clean when text matches disk", () => {
		session.open("a.py", "print(1)");
		expect(session.isDirty()).toBe(false);
		expect(session.requiresConfirm("a.py")).toBe(false);
	});

	it("marks edits as dirty and clears them on save", () => {
		session.open("a.py", "print(1)");
		session.setText("print(2)");
		expect(session.isDirty()).toBe(true);
		expect(session.dirtyPaths()).toEqual(["a.py"]);
		session.markSaved();
		expect(session.isDirty()).toBe(false);
		expect(session.savedText()).toBe("print(2)");
	});

	it("keeps per-file drafts when switching buffers", () => {
		session.open("a.py", "a = 1");
		session.setText("a = 2");
		session.open("b.py", "b = 1");
		expect(session.isDirty("a.py")).toBe(true);
		expect(session.isDirty("b.py")).toBe(false);
		expect(session.dirtyPaths()).toEqual(["a.py"]);
		expect(session.requiresConfirm("a.py")).toBe(true);
		session.open("a.py", "a = 1");
		expect(session.text()).toBe("a = 2");
	});

	it("discards edits back to the saved text", () => {
		session.open("a.py", "a = 1");
		session.setText("a = 2");
		session.discard("a.py");
		expect(session.text()).toBe("a = 1");
		expect(session.hasUnsaved()).toBe(false);
	});

	it("keeps unsaved text when the file changes on disk, but not otherwise", () => {
		session.open("a.py", "a = 1");
		session.setText("a = 2");
		session.reload("a.py", "a = 1  # changed elsewhere");
		expect(session.text()).toBe("a = 2");
		expect(session.savedText()).toBe("a = 1  # changed elsewhere");

		session.open("clean.py", "x = 1");
		session.reload("clean.py", "x = 2");
		expect(session.text()).toBe("x = 2");
	});

	it("hands dirty drafts to the plugin and restores them", () => {
		session.open("a.py", "a = 1");
		session.setText("a = 2");
		const drafts = session.dirtyTexts();
		expect(drafts).toEqual({ "a.py": "a = 2" });

		const restored = new EditorSession();
		restored.restoreDraft("a.py", drafts["a.py"], "a = 1");
		expect(restored.isDirty("a.py")).toBe(true);
		expect(restored.text("a.py")).toBe("a = 2");
	});

	it("forgets closed buffers", () => {
		session.open("a.py", "a = 1");
		session.close("a.py");
		expect(session.has("a.py")).toBe(false);
		expect(session.active).toBeNull();
	});
});
