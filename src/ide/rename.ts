/**
 * Scope-aware rename: the JavaScript half. Python resolves the name and sends
 * back spans; this module validates the new name, applies the spans to the file
 * texts and keeps the lines the panel shows. It never decides what a name
 * means, so it cannot disagree with the interpreter.
 */
import { PYTHON_KEYWORDS } from "./vocabulary";

export interface PythonFile {
	path: string;
	source: string;
}

export interface ScopeRenameEdit {
	path: string;
	line: number;
	/** 0-based code point column, as Python's tokenizer counts. */
	column: number;
	endColumn: number;
}

export interface RenameRefusal {
	code: string;
	data: Record<string, unknown>;
}

export interface ScopeRenamePlan {
	name: string;
	kind: string;
	owner: string;
	edits: ScopeRenameEdit[];
}

export interface RenameChange {
	line: number;
	before: string;
	after: string;
}

export interface RenameFile {
	path: string;
	before: string;
	after: string;
	changes: RenameChange[];
}

export type ScopeRenameResponse =
	| ({ ok: true } & ScopeRenamePlan)
	| { ok: false; refusal: RenameRefusal };

export type NameProblem = "empty" | "syntax" | "keyword" | "same";

export interface NameCheck {
	ok: boolean;
	name: string;
	problem: NameProblem | null;
}

/** Files and characters CodeBat will analyse in one rename. */
export const MAX_RENAME_FILES = 2000;
export const MAX_RENAME_CHARS = 6_000_000;

export function checkNewName(current: string, next: string): NameCheck {
	const name = next.trim();
	if (!name) return { ok: false, name, problem: "empty" };
	if (!/^[A-Za-z_]\w*$/.test(name)) return { ok: false, name, problem: "syntax" };
	if (PYTHON_KEYWORDS.includes(name)) return { ok: false, name, problem: "keyword" };
	if (name === current) return { ok: false, name, problem: "same" };
	return { ok: true, name, problem: null };
}

/** A Monaco column (1-based, UTF-16) as a 1-based code point column. */
export function toCodePointColumn(line: string, column: number): number {
	const prefix = line.slice(0, Math.max(0, column - 1));
	let count = 0;
	for (const _ of prefix) count += 1;
	return count + 1;
}

function utf16Offset(line: string, codePointColumn: number): number {
	let offset = 0;
	let index = 0;
	for (const character of line) {
		if (index >= codePointColumn) break;
		index += 1;
		offset += character.length;
	}
	return offset;
}

/** Apply the spans Python returned. Edits on one line go right to left. */
export function applyScopeRename(
	files: readonly PythonFile[],
	edits: readonly ScopeRenameEdit[],
	newName: string,
): RenameFile[] {
	const byPath = new Map<string, ScopeRenameEdit[]>();
	for (const edit of edits) {
		const list = byPath.get(edit.path) ?? [];
		list.push(edit);
		byPath.set(edit.path, list);
	}
	const sources = new Map(files.map((file) => [file.path, file.source]));
	const out: RenameFile[] = [];
	for (const [path, list] of byPath) {
		const before = sources.get(path);
		if (before === undefined) continue;
		const lines = before.split("\n");
		const byLine = new Map<number, ScopeRenameEdit[]>();
		for (const edit of list) {
			const row = byLine.get(edit.line) ?? [];
			row.push(edit);
			byLine.set(edit.line, row);
		}
		const changes: RenameChange[] = [];
		for (const [line, row] of [...byLine.entries()].sort((a, b) => a[0] - b[0])) {
			const original = lines[line - 1];
			if (original === undefined) continue;
			let result = original;
			for (const edit of [...row].sort((a, b) => b.column - a.column)) {
				const start = utf16Offset(result, edit.column);
				const end = utf16Offset(result, edit.endColumn);
				result = result.slice(0, start) + newName + result.slice(end);
			}
			if (result === original) continue;
			lines[line - 1] = result;
			changes.push({ line, before: original.trim(), after: result.trim() });
		}
		if (changes.length === 0) continue;
		out.push({ path, before, after: lines.join("\n"), changes });
	}
	return out.sort((a, b) => a.path.localeCompare(b.path));
}

export function countEdits(files: readonly RenameFile[]): number {
	return files.reduce((sum, file) => sum + file.changes.length, 0);
}

/** Keep the payload under a size the worker can analyse without freezing. */
export function withinAnalyseLimit(files: readonly PythonFile[]): boolean {
	if (files.length > MAX_RENAME_FILES) return false;
	let total = 0;
	for (const file of files) {
		total += file.source.length;
		if (total > MAX_RENAME_CHARS) return false;
	}
	return true;
}
