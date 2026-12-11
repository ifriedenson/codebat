/**
 * Extract variable / extract function as text edits. Columns are 1-based and
 * end coordinates are exclusive, the same shape Monaco uses.
 */
import { PYTHON_BUILTINS, PYTHON_KEYWORDS } from "./vocabulary";

export interface TextEdit {
	startLine: number;
	startColumn: number;
	endLine: number;
	endColumn: number;
	text: string;
}

export interface RefactorResult {
	edits: TextEdit[];
	preview: string;
}

export class RefactorError extends Error {}

export interface Selection {
	startLine: number;
	startColumn: number;
	endLine: number;
	endColumn: number;
}

const IDENTIFIER = /^[A-Za-z_]\w*$/;

function linesOf(source: string): string[] {
	return source.split(/\r?\n/);
}

function indentOf(line: string): string {
	return line.slice(0, line.length - line.trimStart().length);
}

function selectedText(lines: string[], selection: Selection): string {
	if (selection.startLine === selection.endLine) {
		const line = lines[selection.startLine - 1] ?? "";
		return line.slice(selection.startColumn - 1, selection.endColumn - 1);
	}
	const out: string[] = [];
	for (let line = selection.startLine; line <= selection.endLine; line++) {
		const text = lines[line - 1] ?? "";
		if (line === selection.startLine) out.push(text.slice(selection.startColumn - 1));
		else if (line === selection.endLine) out.push(text.slice(0, selection.endColumn - 1));
		else out.push(text);
	}
	return out.join("\n");
}

export function applyTextEdits(source: string, edits: readonly TextEdit[]): string {
	if (edits.length === 0) return source;
	const lines = linesOf(source);
	// Apply from the bottom so earlier coordinates stay valid.
	const ordered = [...edits].sort((a, b) =>
		a.startLine === b.startLine ? a.startColumn - b.startColumn : a.startLine - b.startLine,
	);
	for (let i = ordered.length - 1; i >= 0; i--) {
		const edit = ordered[i];
		const startLine = lines[edit.startLine - 1] ?? "";
		const endLine = lines[edit.endLine - 1] ?? "";
		const head = startLine.slice(0, edit.startColumn - 1);
		const tail = endLine.slice(edit.endColumn - 1);
		const inserted = `${head}${edit.text}${tail}`.split("\n");
		lines.splice(edit.startLine - 1, edit.endLine - edit.startLine + 1, ...inserted);
	}
	return lines.join("\n");
}

function validateName(name: string): string {
	const clean = name.trim();
	if (!IDENTIFIER.test(clean)) throw new RefactorError("Enter a valid Python name.");
	if (PYTHON_KEYWORDS.includes(clean)) throw new RefactorError(`${clean} is a Python keyword.`);
	return clean;
}

export function extractVariable(source: string, selection: Selection, name: string): RefactorResult {
	const clean = validateName(name);
	const lines = linesOf(source);
	const expression = selectedText(lines, selection);
	if (!expression.trim()) throw new RefactorError("Select an expression first.");
	if (expression.includes("\n") && expression.includes("\n\n")) {
		throw new RefactorError("Select one statement or expression, not several blocks.");
	}

	const lineText = lines[selection.startLine - 1] ?? "";
	const indent = indentOf(lineText);
	const spread = expression
		.split("\n")
		.slice(1)
		.map((line) => `${indent}${line}`)
		.join("\n");
	const assigned = `${indent}${clean} = ${expression.split("\n")[0]}${spread ? `\n${spread}` : ""}`;

	const edits: TextEdit[] = [
		{ startLine: selection.startLine, startColumn: 1, endLine: selection.startLine, endColumn: 1, text: `${assigned}\n` },
		{
			startLine: selection.startLine,
			startColumn: selection.startColumn,
			endLine: selection.endLine,
			endColumn: selection.endColumn,
			text: clean,
		},
	];
	return { edits, preview: applyTextEdits(source, edits) };
}

/** Free names in a block: read, never bound inside it, not builtins. */
export function freeNames(block: string): string[] {
	const masked = block
		.replace(/#[^\n]*/g, (text) => " ".repeat(text.length))
		.replace(/(["'])(?:\\.|(?!\1).)*\1/g, (text) => " ".repeat(text.length));
	const bound = new Set<string>();
	for (const match of masked.matchAll(/^\s*(?:for\s+)?([A-Za-z_]\w*)\s*(?::[^=\n]+)?=(?!=)/gm)) bound.add(match[1]);
	for (const match of masked.matchAll(/^\s*def\s+([A-Za-z_]\w*)\s*\(([^)]*)\)/gm)) {
		bound.add(match[1]);
		for (const parameter of match[2].split(",")) {
			const name = parameter.trim().split(/[=:]/)[0].trim();
			if (name) bound.add(name);
		}
	}
	for (const match of masked.matchAll(/^\s*import\s+(.+)$/gm)) {
		for (const part of match[1].split(",")) {
			const bits = part.trim().split(/\s+as\s+/);
			const module = bits[0].split(".")[0].trim();
			if (module) bound.add(module);
			if (bits[1]) bound.add(bits[1].trim());
		}
	}
	for (const match of masked.matchAll(/^\s*from\s+[\w.]+\s+import\s+(.+)$/gm)) {
		for (const part of match[1].split(",")) {
			const bits = part.trim().split(/\s+as\s+/);
			if (bits[0]) bound.add(bits[0].trim());
			if (bits[1]) bound.add(bits[1].trim());
		}
	}
	const reads = new Set<string>();
	for (const match of masked.matchAll(/\b([A-Za-z_]\w*)\b/g)) {
		const name = match[1];
		if (bound.has(name) || PYTHON_KEYWORDS.includes(name) || PYTHON_BUILTINS.includes(name)) continue;
		if (/^\d/.test(name)) continue;
		if (match.index > 0 && masked[match.index - 1] === ".") continue;
		reads.add(name);
	}
	return [...reads].sort();
}

export function extractFunction(source: string, selection: Selection, name: string): RefactorResult {
	const clean = validateName(name);
	const lines = linesOf(source);
	const block = selectedText(lines, selection);
	if (!block.trim()) throw new RefactorError("Select the statements to move into a function.");
	if (selection.startLine === selection.endLine) {
		throw new RefactorError("Select two or more lines, or select a whole line.");
	}

	const blockIndent = indentOf(lines[selection.startLine - 1] ?? "");
	const bodyLines = block.split("\n");
	const common = Math.min(
		...bodyLines.filter((line) => line.trim()).map((line) => indentOf(line).length),
	);
	const dedented = bodyLines.map((line) => line.slice(common));
	const parameters = freeNames(dedented.join("\n")).filter((item) => item !== clean);
	const parameterList = parameters.join(", ");

	const definition = [
		`${blockIndent}def ${clean}(${parameterList}):`,
		...dedented.map((line) => `${blockIndent}    ${line}`),
		"",
		"",
	].join("\n");

	const edits: TextEdit[] = [
		{ startLine: selection.startLine, startColumn: 1, endLine: selection.startLine, endColumn: 1, text: definition },
		{
			startLine: selection.startLine,
			startColumn: selection.startColumn,
			endLine: selection.endLine,
			endColumn: selection.endColumn,
			text: `${blockIndent}${clean}(${parameterList})`,
		},
	];
	return { edits, preview: applyTextEdits(source, edits) };
}
