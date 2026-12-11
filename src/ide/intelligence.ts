/**
 * Language features without a language server: the file's own definitions,
 * signatures and usages. Python-backed documentation and formatting live in the
 * editor provider, not here.
 */
import { PYTHON_BUILTINS, PYTHON_KEYWORDS, STDLIB_MODULES, MODULE_HINTS } from "./vocabulary";

export type SymbolKind = "class" | "function" | "method" | "variable" | "import";

export interface PythonSymbol {
	name: string;
	kind: SymbolKind;
	line: number;
	column: number;
	detail: string;
	depth: number;
}

export interface TextPosition {
	line: number;
	column: number;
}

export interface TextRange {
	start: TextPosition;
	end: TextPosition;
}

export interface RenameEdit {
	start: TextPosition;
	end: TextPosition;
}

export interface CompletionEntry {
	label: string;
	kind: "keyword" | "builtin" | "module" | "local" | "function" | "class" | "parameter";
	detail: string;
}

/** Blank strings and comments, keeping columns and line count intact. */
export function maskPython(source: string): string {
	const out: string[] = [];
	let quote: string | null = null;
	let triple = false;
	let index = 0;
	while (index < source.length) {
		const char = source[index];
		if (quote) {
			if (char === "\\") {
				out.push("  ");
				index += 2;
				continue;
			}
			if (!triple && char === quote) {
				out.push(" ");
				quote = null;
				index++;
				continue;
			}
			if (triple && char === quote && source[index + 1] === quote && source[index + 2] === quote) {
				out.push("   ");
				index += 3;
				quote = null;
				triple = false;
				continue;
			}
			out.push(char === "\n" ? "\n" : " ");
			index++;
			continue;
		}
		if (char === "#") {
			while (index < source.length && source[index] !== "\n") {
				out.push(" ");
				index++;
			}
			continue;
		}
		if (char === '"' || char === "'") {
			triple = source[index + 1] === char && source[index + 2] === char;
			quote = char;
			out.push(triple ? "   " : " ");
			index += triple ? 3 : 1;
			continue;
		}
		out.push(char);
		index++;
	}
	return out.join("");
}

const DEF_PATTERN = /^(\s*)(?:async\s+)?def\s+([A-Za-z_]\w*)\s*\(/;
const CLASS_PATTERN = /^(\s*)class\s+([A-Za-z_]\w*)/;
const ASSIGN_PATTERN = /^(\s*)([A-Za-z_]\w*)\s*(?::[^=\n]+)?=(?!=)/;
const FROM_PATTERN = /^(\s*)from\s+([\w.]+)\s+import\s+([\w*,() ]+)/;
const IMPORT_PATTERN = /^(\s*)import\s+([\w., ]+)/;

export function documentSymbols(source: string): PythonSymbol[] {
	const masked = maskPython(source).split("\n");
	const original = source.split("\n");
	const symbols: PythonSymbol[] = [];
	let classIndent: number | null = null;
	let functionIndent: number | null = null;

	for (let i = 0; i < masked.length; i++) {
		const line = masked[i];
		if (!line.trim()) continue;
		const indent = line.length - line.trimStart().length;
		const depth = Math.floor(indent / 4);
		if (functionIndent !== null && indent <= functionIndent) functionIndent = null;
		if (classIndent !== null && indent <= classIndent) classIndent = null;

		const def = DEF_PATTERN.exec(line);
		if (def) {
			symbols.push({
				name: def[2],
				kind: indent > 0 ? "method" : "function",
				line: i + 1,
				column: indent + 1,
				detail: signatureFromLine(original[i], indent),
				depth,
			});
			functionIndent = indent;
			continue;
		}
		const klass = CLASS_PATTERN.exec(line);
		if (klass) {
			symbols.push({
				name: klass[2],
				kind: "class",
				line: i + 1,
				column: indent + 1,
				detail: original[i].trim(),
				depth,
			});
			classIndent = indent;
			functionIndent = null;
			continue;
		}
		if (indent > 0) {
			if (classIndent !== null && indent > classIndent && functionIndent === null) {
				const attribute = ASSIGN_PATTERN.exec(line);
				if (attribute) {
					symbols.push({
						name: attribute[2],
						kind: "variable",
						line: i + 1,
						column: indent + 1,
						detail: original[i].trim(),
						depth,
					});
				}
			}
			continue;
		}
		const from = FROM_PATTERN.exec(line);
		if (from) {
			for (const name of from[3].split(",")) {
				const clean = name.trim().replace(/[()]/g, "").split(/\s+as\s+/).pop()?.trim();
				if (clean && /^[A-Za-z_]\w*$/.test(clean) && clean !== "*") {
					symbols.push({ name: clean, kind: "import", line: i + 1, column: 1, detail: `from ${from[2]}`, depth: 0 });
				}
			}
			continue;
		}
		const imported = IMPORT_PATTERN.exec(line);
		if (imported) {
			for (const part of imported[2].split(",")) {
				const clean = part.trim().split(/\s+as\s+/).pop()?.trim();
				if (clean && /^[A-Za-z_]\w*$/.test(clean)) {
					symbols.push({ name: clean, kind: "import", line: i + 1, column: 1, detail: "import", depth: 0 });
				}
			}
			continue;
		}
		const assigned = ASSIGN_PATTERN.exec(line);
		if (assigned) {
			symbols.push({
				name: assigned[2],
				kind: "variable",
				line: i + 1,
				column: indent + 1,
				detail: original[i].trim(),
				depth: 0,
			});
		}
	}

	return symbols;
}

function signatureFromLine(line: string, indent: number): string {
	const start = line.indexOf("(");
	if (start === -1) return line.trim();
	let depth = 0;
	for (let i = start; i < line.length; i++) {
		if (line[i] === "(") depth++;
		else if (line[i] === ")") {
			depth--;
			if (depth === 0) return line.slice(indent).slice(0, i - indent + 1).trim();
		}
	}
	return line.trim();
}

export interface SignatureParameter {
	label: string;
}

export interface Signature {
	label: string;
	parameters: SignatureParameter[];
}

export function signatureOf(source: string, name: string): Signature | null {
	const lines = source.split("\n");
	for (let i = 0; i < lines.length; i++) {
		const match = new RegExp(`^\\s*(?:async\\s+)?def\\s+${name}\\s*\\(`).exec(lines[i]);
		if (!match) continue;
		const collected: string[] = [];
		let depth = 0;
		let body = "";
		for (let j = i; j < lines.length; j++) {
			const text = j === i ? lines[j].slice(lines[j].indexOf("(")) : lines[j];
			for (const char of text) {
				if (char === "(" || char === "[" || char === "{") depth++;
				if (char === ")" || char === "]" || char === "}") depth--;
				if (depth === 0) break;
				body += char;
			}
			if (depth === 0) break;
			body += "\n";
		}
		const inner = body.replace(/^\(/, "");
		let current = "";
		let nested = 0;
		for (const char of inner) {
			if ("([{".includes(char)) nested++;
			if (")]}".includes(char)) nested--;
			if (char === "," && nested === 0) {
				collected.push(current.trim());
				current = "";
				continue;
			}
			current += char;
		}
		if (current.trim()) collected.push(current.trim());
		const parameters = collected
			.filter(Boolean)
			.map((item) => ({ label: item.replace(/\s*=\s*[\s\S]*$/, "").trim() }));
		return {
			label: `${name}(${collected.join(", ")})`,
			parameters,
		};
	}
	return null;
}

export function functionDoc(source: string, name: string): string | null {
	const lines = source.split("\n");
	for (let i = 0; i < lines.length; i++) {
		if (!new RegExp(`^\\s*(?:async\\s+)?def\\s+${name}\\s*\\(`).test(lines[i])) continue;
		const doc: string[] = [];
		const next = lines[i + 1]?.trim() ?? "";
		if (!/^("""|''')/.test(next)) return null;
		const marker = next.slice(0, 3);
		let started = false;
		for (let j = i + 1; j < Math.min(lines.length, i + 40); j++) {
			const text = lines[j].trim();
			if (!started) {
				started = true;
				const after = text.slice(3);
				if (after.endsWith(marker)) {
					doc.push(after.slice(0, -3).trim());
					break;
				}
				if (after.trim()) doc.push(after.trim());
				continue;
			}
			if (text.includes(marker)) {
				doc.push(text.slice(0, text.indexOf(marker)).trim());
				break;
			}
			doc.push(text);
		}
		const text = doc.filter(Boolean).join("\n").trim();
		return text || null;
	}
	return null;
}

export function findDefinition(source: string, name: string): TextPosition | null {
	const symbols = documentSymbols(source);
	const match = symbols.find(
		(symbol) => symbol.name === name && (symbol.kind === "function" || symbol.kind === "class" || symbol.kind === "method"),
	);
	if (match) return { line: match.line, column: match.column };
	const assigned = symbols.find((symbol) => symbol.name === name);
	if (assigned) return { line: assigned.line, column: assigned.column };
	return null;
}

export function findUsages(source: string, name: string): RenameEdit[] {
	if (!/^[A-Za-z_]\w*$/.test(name)) return [];
	const masked = maskPython(source).split("\n");
	const original = source.split("\n");
	const pattern = new RegExp(`\\b${name}\\b`, "g");
	const edits: RenameEdit[] = [];
	for (let i = 0; i < masked.length; i++) {
		const line = masked[i];
		if (!line.includes(name)) continue;
		let match: RegExpExecArray | null;
		pattern.lastIndex = 0;
		while ((match = pattern.exec(line)) !== null) {
			edits.push({
				start: { line: i + 1, column: match.index + 1 },
				end: { line: i + 1, column: match.index + 1 + name.length },
			});
		}
		void original;
	}
	return edits;
}

function enclosingParameters(source: string, line: number): string[] {
	const lines = source.split("\n");
	const current = lines[line - 1] ?? "";
	const currentIndent = current.length - current.trimStart().length;
	for (let i = line - 2; i >= 0; i--) {
		const text = lines[i];
		if (!text.trim()) continue;
		const indent = text.length - text.trimStart().length;
		const match = /^\s*(?:async\s+)?def\s+([A-Za-z_]\w*)\s*\(/.exec(text);
		if (match && indent < currentIndent) {
			const signature = signatureOf(source, match[1]);
			return signature
				? signature.parameters.map((parameter) => parameter.label.split(/[=:]/)[0].trim())
				: [];
		}
		if (indent === 0) break;
	}
	return [];
}

export function localCompletions(source: string, line: number, extraNames: readonly string[] = []): CompletionEntry[] {
	const seen = new Map<string, CompletionEntry>();
	const add = (entry: CompletionEntry): void => {
		if (!seen.has(entry.label)) seen.set(entry.label, entry);
	};

	for (const symbol of documentSymbols(source)) {
		const kind = symbol.kind === "class" ? "class" : symbol.kind === "variable" || symbol.kind === "import" ? "local" : "function";
		add({ label: symbol.name, kind, detail: symbol.detail });
	}
	for (const parameter of enclosingParameters(source, line)) {
		if (/^[A-Za-z_]\w*$/.test(parameter)) add({ label: parameter, kind: "parameter", detail: "parameter" });
	}
	for (const name of extraNames) add({ label: name, kind: "local", detail: "installed package" });
	for (const name of PYTHON_KEYWORDS) add({ label: name, kind: "keyword", detail: "keyword" });
	for (const name of PYTHON_BUILTINS) add({ label: name, kind: "builtin", detail: "built-in" });
	for (const name of STDLIB_MODULES) {
		add({ label: name, kind: "module", detail: MODULE_HINTS[name] ?? "standard library" });
	}
	return [...seen.values()];
}

export function moduleCompletions(): CompletionEntry[] {
	return STDLIB_MODULES.map((name) => ({ label: name, kind: "module", detail: MODULE_HINTS[name] ?? "standard library" }));
}

export function hoverMarkdown(source: string, name: string): string | null {
	const signature = signatureOf(source, name);
	const doc = functionDoc(source, name);
	const symbol = documentSymbols(source).find((item) => item.name === name);
	if (signature) {
		return ["```python", signature.label, "```", doc ? `\n${doc}` : ""].join("\n").trim();
	}
	if (symbol) {
		return ["```python", symbol.detail, "```"].join("\n");
	}
	if (MODULE_HINTS[name]) return `**${name}** — ${MODULE_HINTS[name]}`;
	if (PYTHON_BUILTINS.includes(name)) return `**${name}** — Python built-in.`;
	return null;
}

export interface OutlineRow {
	label: string;
	kind: SymbolKind;
	line: number;
	depth: number;
	detail: string;
}

export function outlineRows(source: string): OutlineRow[] {
	return documentSymbols(source)
		.filter((symbol) => symbol.kind !== "import")
		.map((symbol) => ({
			label: symbol.name,
			kind: symbol.kind,
			line: symbol.line,
			depth: symbol.depth,
			detail: symbol.detail,
		}));
}
