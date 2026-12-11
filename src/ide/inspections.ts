/**
 * Offline Python inspections: undefined names, unused imports, shadowed
 * built-ins and a small PEP 8 set. Everything works on one buffer with no
 * runtime, so the Problems panel and Monaco markers update as the user types.
 *
 * The rules are deliberately conservative: a name is only reported when the
 * whole file never binds it. False negatives are fine; false positives train
 * people to ignore the panel.
 */

export type Severity = "error" | "warning" | "info";

export interface DiagnosticFix {
	title: string;
	edits: Array<{ line: number; startColumn: number; endColumn: number; text: string }>;
}

export interface Diagnostic {
	line: number;
	column: number;
	endLine: number;
	endColumn: number;
	severity: Severity;
	code: string;
	message: string;
	fix?: DiagnosticFix;
}

const KEYWORDS = new Set([
	"False",
	"None",
	"True",
	"and",
	"as",
	"assert",
	"async",
	"await",
	"break",
	"case",
	"class",
	"continue",
	"def",
	"del",
	"elif",
	"else",
	"except",
	"finally",
	"for",
	"from",
	"global",
	"if",
	"import",
	"in",
	"is",
	"lambda",
	"match",
	"nonlocal",
	"not",
	"or",
	"pass",
	"raise",
	"return",
	"try",
	"type",
	"while",
	"with",
	"yield",
]);

const BUILTINS = new Set([
	"BaseException",
	"BaseExceptionGroup",
	"Exception",
	"ExceptionGroup",
	"GeneratorExit",
	"KeyboardInterrupt",
	"SystemExit",
	"ArithmeticError",
	"AssertionError",
	"AttributeError",
	"BufferError",
	"EOFError",
	"ImportError",
	"ModuleNotFoundError",
	"LookupError",
	"IndexError",
	"KeyError",
	"MemoryError",
	"NameError",
	"NotImplementedError",
	"OSError",
	"OverflowError",
	"RecursionError",
	"ReferenceError",
	"RuntimeError",
	"StopAsyncIteration",
	"StopIteration",
	"SyntaxError",
	"IndentationError",
	"TabError",
	"SystemError",
	"TypeError",
	"UnboundLocalError",
	"UnicodeError",
	"UnicodeDecodeError",
	"UnicodeEncodeError",
	"UnicodeTranslateError",
	"ValueError",
	"ZeroDivisionError",
	"Warning",
	"UserWarning",
	"DeprecationWarning",
	"PendingDeprecationWarning",
	"SyntaxWarning",
	"RuntimeWarning",
	"FutureWarning",
	"ImportWarning",
	"UnicodeWarning",
	"BytesWarning",
	"ResourceWarning",
	"abs",
	"aiter",
	"all",
	"anext",
	"any",
	"ascii",
	"bin",
	"bool",
	"breakpoint",
	"bytearray",
	"bytes",
	"callable",
	"chr",
	"classmethod",
	"compile",
	"complex",
	"delattr",
	"dict",
	"dir",
	"divmod",
	"enumerate",
	"eval",
	"exec",
	"filter",
	"float",
	"format",
	"frozenset",
	"getattr",
	"globals",
	"hasattr",
	"hash",
	"help",
	"hex",
	"id",
	"input",
	"int",
	"isinstance",
	"issubclass",
	"iter",
	"len",
	"list",
	"locals",
	"map",
	"max",
	"memoryview",
	"min",
	"next",
	"object",
	"oct",
	"open",
	"ord",
	"pow",
	"print",
	"property",
	"range",
	"repr",
	"reversed",
	"round",
	"set",
	"setattr",
	"slice",
	"sorted",
	"staticmethod",
	"str",
	"sum",
	"super",
	"tuple",
	"type",
	"vars",
	"zip",
	"__import__",
	"Ellipsis",
	"NotImplemented",
]);

type BindingKind =
	| "assignment"
	| "for"
	| "with"
	| "except"
	| "def"
	| "param"
	| "class"
	| "import"
	| "global"
	| "lambda"
	| "case"
	| "walrus";

interface Binding {
	name: string;
	line: number;
	column: number;
	kind: BindingKind;
}

interface Bindings {
	all: Binding[];
	bound: Set<string>;
	importLines: Set<number>;
	imports: Binding[];
	starImport: boolean;
}

const IDENTIFIER = /[A-Za-z_][A-Za-z0-9_]*/g;

interface Identifier {
	name: string;
	index: number;
	precededByDot: boolean;
}

function identifiers(text: string): Identifier[] {
	const found: Identifier[] = [];
	IDENTIFIER.lastIndex = 0;
	let match: RegExpExecArray | null;
	while ((match = IDENTIFIER.exec(text))) {
		found.push({
			name: match[0],
			index: match.index,
			precededByDot: match.index > 0 && text[match.index - 1] === ".",
		});
	}
	return found;
}

/**
 * Replace string contents and comments with spaces, keeping every offset the
 * same. A quote inside a comment no longer starts a string, and a `#` inside a
 * string no longer starts a comment.
 */
function maskSource(source: string): string {
	const out = source.split("");
	const length = source.length;
	const prefixes = "rRbBuUfF";
	let i = 0;

	while (i < length) {
		const ch = source[i];

		if (ch === "#") {
			while (i < length && source[i] !== "\n") {
				out[i] = " ";
				i++;
			}
			continue;
		}

		if (ch === '"' || ch === "'") {
			let prefixAt = i - 1;
			let prefixCount = 0;
			while (prefixAt >= 0 && prefixCount < 2 && prefixes.includes(source[prefixAt])) {
				out[prefixAt] = " ";
				prefixAt--;
				prefixCount++;
			}

			const triple = source.startsWith(ch.repeat(3), i);
			let end: number;
			if (triple) {
				end = i + 3;
				while (end < length) {
					if (source[end] === "\\") {
						end += 2;
						continue;
					}
					if (source.startsWith(ch.repeat(3), end)) {
						end += 3;
						break;
					}
					end++;
				}
			} else {
				end = i + 1;
				while (end < length) {
					const next = source[end];
					if (next === "\\") {
						end += 2;
						continue;
					}
					if (next === "\n") break;
					end++;
					if (next === ch) break;
				}
			}

			for (let k = i; k < Math.min(end, length); k++) {
				if (source[k] !== "\n") out[k] = " ";
			}
			i = end;
			continue;
		}

		i++;
	}

	return out.join("");
}

function columnAt(index: number): number {
	return index + 1;
}

function isDunder(name: string): boolean {
	return name.length > 4 && name.startsWith("__") && name.endsWith("__");
}

function cutAnnotation(text: string): string {
	let depth = 0;
	for (let i = 0; i < text.length; i++) {
		const ch = text[i];
		if (ch === "(" || ch === "[" || ch === "{") depth++;
		else if (ch === ")" || ch === "]" || ch === "}") depth = Math.max(0, depth - 1);
		else if (ch === ":" && depth === 0) return text.slice(0, i);
	}
	return text;
}

function depthAt(text: string, index: number): number {
	let depth = 0;
	for (let i = 0; i < index; i++) {
		const ch = text[i];
		if (ch === "(" || ch === "[" || ch === "{") depth++;
		else if (ch === ")" || ch === "]" || ch === "}") depth = Math.max(0, depth - 1);
	}
	return depth;
}

function pushBinding(
	out: Binding[],
	name: string,
	line: number,
	column: number,
	kind: BindingKind,
): void {
	if (!name || KEYWORDS.has(name)) return;
	out.push({ name, line, column, kind });
}

function assignmentTargets(line: string): Array<{ name: string; column: number }> {
	let depth = 0;
	for (let i = 0; i < line.length; i++) {
		const ch = line[i];
		if (ch === "(" || ch === "[" || ch === "{") {
			depth++;
			continue;
		}
		if (ch === ")" || ch === "]" || ch === "}") {
			depth = Math.max(0, depth - 1);
			continue;
		}
		if (ch !== "=" || depth !== 0) continue;

		const previous = line[i - 1] ?? "";
		const next = line[i + 1] ?? "";
		if (next === "=") {
			i++;
			continue;
		}
		if ("=!<>".includes(previous)) continue;
		if (":+-*/%&|^@".includes(previous)) continue;

		const left = cutAnnotation(line.slice(0, i));
		const targets: Array<{ name: string; column: number }> = [];
		for (const id of identifiers(left)) {
			if (id.precededByDot || KEYWORDS.has(id.name)) continue;
			targets.push({ name: id.name, column: columnAt(id.index) });
		}
		return targets;
	}
	return [];
}

function bindTargets(
	text: string,
	baseColumn: number,
	line: number,
	kind: BindingKind,
	out: Binding[],
): void {
	for (const id of identifiers(text)) {
		if (id.precededByDot || KEYWORDS.has(id.name) || id.name === "_") continue;
		pushBinding(out, id.name, line, baseColumn + id.index, kind);
	}
}

function defHeader(maskedLines: string[], startIndex: number): string {
	const first = maskedLines[startIndex] ?? "";
	const open = first.indexOf("(");
	if (open === -1) return "";
	let depth = 0;
	let text = "";
	for (let li = startIndex; li < maskedLines.length && li < startIndex + 60; li++) {
		const line = maskedLines[li];
		const from = li === startIndex ? open : 0;
		for (let i = from; i < line.length; i++) {
			const ch = line[i];
			text += ch;
			if (ch === "(") depth++;
			else if (ch === ")") {
				depth--;
				if (depth === 0) return text;
			}
		}
		text += "\n";
	}
	return text;
}

function splitTopLevel(text: string, separator: string): string[] {
	const parts: string[] = [];
	let depth = 0;
	let current = "";
	for (const ch of text) {
		if (ch === "(" || ch === "[" || ch === "{") depth++;
		else if (ch === ")" || ch === "]" || ch === "}") depth = Math.max(0, depth - 1);
		if (ch === separator && depth === 0) {
			parts.push(current);
			current = "";
			continue;
		}
		current += ch;
	}
	parts.push(current);
	return parts;
}

function collectBindings(
	maskedLines: string[],
	originalLines: string[],
): Bindings {
	const all: Binding[] = [];
	const imports: Binding[] = [];
	const importLines = new Set<number>();
	let starImport = false;

	for (let index = 0; index < maskedLines.length; index++) {
		const line = maskedLines[index];
		const lineNumber = index + 1;
		const original = originalLines[index] ?? "";

		const from = /^(\s*)from\s+([\w.]+)\s+import\s+(.+)$/.exec(line);
		if (from) {
			importLines.add(lineNumber);
			const module = from[2];
			const rest = from[3].trim();
			if (module === "__future__") continue;
			if (rest === "*") {
				starImport = true;
				continue;
			}
			if (rest.includes("(")) continue;
			let searchFrom = line.indexOf(rest);
			for (const part of rest.split(",")) {
				const trimmed = part.trim();
				if (!trimmed) continue;
				const match = /^([A-Za-z_][A-Za-z0-9_]*)(?:\s+as\s+([A-Za-z_][A-Za-z0-9_]*))?$/.exec(
					trimmed,
				);
				if (!match) continue;
				const name = match[2] ?? match[1];
				const at = line.indexOf(name, searchFrom);
				searchFrom = at === -1 ? searchFrom : at + name.length;
				const binding: Binding = {
					name,
					line: lineNumber,
					column: at === -1 ? 1 : columnAt(at),
					kind: "import",
				};
				all.push(binding);
				imports.push(binding);
			}
			continue;
		}

		const plain = /^(\s*)import\s+(.+)$/.exec(line);
		if (plain) {
			importLines.add(lineNumber);
			const rest = plain[2].trim();
			if (rest.includes("(")) continue;
			let searchFrom = line.indexOf(rest);
			for (const part of rest.split(",")) {
				const trimmed = part.trim();
				if (!trimmed) continue;
				const match = /^([A-Za-z_][A-Za-z0-9_.]*)(?:\s+as\s+([A-Za-z_][A-Za-z0-9_]*))?$/.exec(
					trimmed,
				);
				if (!match) continue;
				const name = match[2] ?? match[1].split(".")[0];
				const at = line.indexOf(name, searchFrom);
				searchFrom = at === -1 ? searchFrom : at + name.length;
				const binding: Binding = {
					name,
					line: lineNumber,
					column: at === -1 ? 1 : columnAt(at),
					kind: "import",
				};
				all.push(binding);
				imports.push(binding);
			}
			continue;
		}

		const def = /^(\s*)(?:async\s+)?def\s+([A-Za-z_][A-Za-z0-9_]*)/.exec(line);
		if (def) {
			const name = def[2];
			pushBinding(all, name, lineNumber, line.indexOf(name) + 1, "def");

			const typeParameters = /^\s*(?:async\s+)?def\s+[A-Za-z_][A-Za-z0-9_]*\s*\[([^\]]*)\]/.exec(
				line,
			);
			if (typeParameters) bindTargets(typeParameters[1], 1, lineNumber, "def", all);

			const header = defHeader(maskedLines, index);
			const open = header.indexOf("(");
			const close = header.lastIndexOf(")");
			if (open !== -1 && close > open) {
				for (const part of splitTopLevel(header.slice(open + 1, close), ",")) {
					const trimmed = part.trim();
					if (!trimmed || trimmed === "*" || trimmed === "/") continue;
					const withoutStars = trimmed.replace(/^\*+/, "");
					const param = /^([A-Za-z_][A-Za-z0-9_]*)/.exec(withoutStars);
					if (!param) continue;
					const column = original.indexOf(param[1]) + 1;
					pushBinding(
						all,
						param[1],
						lineNumber,
						column > 0 ? column : 1,
						"param",
					);
				}
			}
			continue;
		}

		const cls = /^(\s*)class\s+([A-Za-z_][A-Za-z0-9_]*)/.exec(line);
		if (cls) {
			const name = cls[2];
			pushBinding(all, name, lineNumber, line.indexOf(name) + 1, "class");
			const typeParameters = /^\s*class\s+[A-Za-z_][A-Za-z0-9_]*\s*\[([^\]]*)\]/.exec(
				line,
			);
			if (typeParameters) bindTargets(typeParameters[1], 1, lineNumber, "class", all);
			continue;
		}

		const withMatch = /\b(?:async\s+)?with\s+(.+?):\s*$/.exec(line);
		if (withMatch) {
			for (const asMatch of withMatch[1].matchAll(/\bas\s+([A-Za-z_][A-Za-z0-9_]*)/g)) {
				const name = asMatch[1];
				const at = withMatch[1].indexOf(name, asMatch.index) + withMatch.index;
				pushBinding(all, name, lineNumber, at + 1, "with");
			}
		}

		const exceptMatch = /^\s*except\b[^:]*\bas\s+([A-Za-z_][A-Za-z0-9_]*)/.exec(line);
		if (exceptMatch) {
			const name = exceptMatch[1];
			pushBinding(all, name, lineNumber, line.indexOf(name) + 1, "except");
		}

		for (const forMatch of line.matchAll(/\b(?:async\s+)?for\s+(.+?)\s+in\b/g)) {
			const target = forMatch[1];
			bindTargets(target, forMatch.index + forMatch[0].indexOf(target), lineNumber, "for", all);
		}

		for (const lambdaMatch of line.matchAll(/\blambda\b([^:]*):/g)) {
			let offset = lambdaMatch.index + lambdaMatch[0].indexOf(lambdaMatch[1]);
			for (const part of lambdaMatch[1].split(",")) {
				const trimmed = part.trim();
				const name = /^([A-Za-z_][A-Za-z0-9_]*)/.exec(trimmed.replace(/^\*+/, ""));
				if (name) {
					const at = line.indexOf(name[1], offset);
					pushBinding(all, name[1], lineNumber, at === -1 ? offset + 1 : at + 1, "lambda");
				}
				offset += part.length + 1;
			}
		}

		const caseMatch = /^\s*case\s+(.+):\s*$/.exec(line);
		if (caseMatch) {
			const pattern = caseMatch[1];
			for (const id of identifiers(pattern)) {
				if (id.precededByDot || KEYWORDS.has(id.name)) continue;
				const after = pattern.slice(id.index + id.name.length).trimStart();
				if (after.startsWith("(") || after.startsWith("=")) continue;
				if (id.name === "_") continue;
				pushBinding(all, id.name, lineNumber, id.index + 1, "case");
			}
		}

		const globalMatch = /^\s*(?:global|nonlocal)\s+(.+)$/.exec(line);
		if (globalMatch) {
			for (const name of globalMatch[1].split(",")) {
				const trimmed = name.trim();
				if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(trimmed)) {
					pushBinding(all, trimmed, lineNumber, line.indexOf(trimmed) + 1, "global");
				}
			}
		}

		for (const walrus of line.matchAll(/\b([A-Za-z_][A-Za-z0-9_]*)\s*:=/g)) {
			pushBinding(all, walrus[1], lineNumber, walrus.index + 1, "walrus");
		}

		const augmented = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*(?:\*\*|\/\/|>>|<<|[-+*/%&|^@])=/.exec(
			line,
		);
		if (augmented) {
			pushBinding(all, augmented[1], lineNumber, augmented[0].indexOf(augmented[1]) + 1, "assignment");
		}

		for (const target of assignmentTargets(line)) {
			pushBinding(all, target.name, lineNumber, target.column, "assignment");
		}
	}

	const bound = new Set(all.map((binding) => binding.name));
	return { all, bound, importLines, imports, starImport };
}

function isKeywordArgument(line: string, end: number): boolean {
	let i = end;
	while (i < line.length && line[i] === " ") i++;
	if (line[i] !== "=") return false;
	if (line[i + 1] === "=") return false;
	return depthAt(line, end) > 0;
}

function blankLinesBefore(lines: string[], index: number): number {
	let count = 0;
	for (let i = index - 1; i >= 0; i--) {
		if (lines[i].trim() === "") count++;
		else break;
	}
	return count;
}

function previousNonBlank(lines: string[], index: number): number {
	for (let i = index - 1; i >= 0; i--) {
		if (lines[i].trim() !== "") return i;
	}
	return -1;
}

export function inspectPython(
	source: string,
	options?: { maxLineLength?: number },
): Diagnostic[] {
	if (source === "") return [];
	const maxLineLength = options?.maxLineLength ?? 79;
	const masked = maskSource(source);
	const originalLines = source.split(/\r?\n/);
	const maskedLines = masked.split(/\r?\n/);
	const bindings = collectBindings(maskedLines, originalLines);
	const diagnostics: Diagnostic[] = [];

	const reportedUndefined = new Set<string>();
	for (let li = 0; li < maskedLines.length; li++) {
		if (bindings.importLines.has(li + 1)) continue;
		const line = maskedLines[li];
		for (const id of identifiers(line)) {
			const name = id.name;
			if (
				KEYWORDS.has(name) ||
				BUILTINS.has(name) ||
				isDunder(name) ||
				name === "_" ||
				id.precededByDot ||
				bindings.bound.has(name) ||
				bindings.starImport ||
				reportedUndefined.has(name)
			) {
				continue;
			}
			if (isKeywordArgument(line, id.index + name.length)) continue;
			reportedUndefined.add(name);
			diagnostics.push({
				line: li + 1,
				column: id.index + 1,
				endLine: li + 1,
				endColumn: id.index + 1 + name.length,
				severity: "error",
				code: "undefined-name",
				message: `Name "${name}" is not defined.`,
			});
		}
	}

	const usesAll =
		/^\s*__all__\s*=/m.test(source) || /^\s*__all__\s*=/m.test(originalLines.join("\n"));
	if (!usesAll) {
		const withoutImports = originalLines
			.map((text, index) => (bindings.importLines.has(index + 1) ? "" : text))
			.join("\n");
		const perLine = new Map<number, number>();
		for (const binding of bindings.imports) {
			perLine.set(binding.line, (perLine.get(binding.line) ?? 0) + 1);
		}
		for (const binding of bindings.imports) {
			const lineText = originalLines[binding.line - 1] ?? "";
			if (/noqa\b/i.test(lineText)) continue;
			const pattern = new RegExp(`\\b${binding.name}\\b`);
			if (pattern.test(withoutImports)) continue;
			const diagnostic: Diagnostic = {
				line: binding.line,
				column: binding.column,
				endLine: binding.line,
				endColumn: binding.column + binding.name.length,
				severity: "warning",
				code: "unused-import",
				message: `"${binding.name}" is imported but never used.`,
			};
			if (perLine.get(binding.line) === 1) {
				diagnostic.fix = {
					title: "Remove the unused import",
					edits: [
						{
							line: binding.line,
							startColumn: 1,
							endColumn: lineText.length + 1,
							text: "",
						},
					],
				};
			}
			diagnostics.push(diagnostic);
		}
	}

	const reportedShadow = new Set<string>();
	for (const binding of bindings.all) {
		if (binding.kind === "import" || binding.name === "_") continue;
		if (!BUILTINS.has(binding.name)) continue;
		if (reportedShadow.has(binding.name)) continue;
		reportedShadow.add(binding.name);
		diagnostics.push({
			line: binding.line,
			column: binding.column,
			endLine: binding.line,
			endColumn: binding.column + binding.name.length,
			severity: "warning",
			code: "shadow-builtin",
			message: `Shadows the built-in name "${binding.name}".`,
		});
	}

	for (let li = 0; li < originalLines.length; li++) {
		const original = originalLines[li];
		const line = maskedLines[li] ?? "";
		const lineNumber = li + 1;
		const insideString = original.trim() !== "" && line.trim() === "";

		const trailing = /[ \t]+$/.exec(original);
		if (trailing) {
			diagnostics.push({
				line: lineNumber,
				column: trailing.index + 1,
				endLine: lineNumber,
				endColumn: original.length + 1,
				severity: "warning",
				code: "trailing-whitespace",
				message: "Trailing whitespace.",
				fix: {
					title: "Remove trailing whitespace",
					edits: [
						{
							line: lineNumber,
							startColumn: trailing.index + 1,
							endColumn: original.length + 1,
							text: "",
						},
					],
				},
			});
		}

		if (!insideString) {
			const indentation = /^[ \t]*/.exec(original)?.[0] ?? "";
			if (indentation.includes("\t")) {
				diagnostics.push({
					line: lineNumber,
					column: 1,
					endLine: lineNumber,
					endColumn: indentation.length + 1,
					severity: "warning",
					code: "indent-tabs",
					message: "Use spaces, not tabs, for indentation.",
					fix: {
						title: "Replace tabs with spaces",
						edits: [
							{
								line: lineNumber,
								startColumn: 1,
								endColumn: indentation.length + 1,
								text: indentation.replace(/\t/g, "    "),
							},
						],
					},
				});
			}
		}

		if (original.length > maxLineLength) {
			diagnostics.push({
				line: lineNumber,
				column: maxLineLength + 1,
				endLine: lineNumber,
				endColumn: original.length + 1,
				severity: "warning",
				code: "line-too-long",
				message: `Line is longer than ${maxLineLength} characters.`,
			});
		}

		if (insideString) continue;

		for (const match of line.matchAll(/(?:==|!=)\s*None\b/g)) {
			const operator = match[0].startsWith("==") ? "==" : "!=";
			const at = match.index;
			diagnostics.push({
				line: lineNumber,
				column: at + 1,
				endLine: lineNumber,
				endColumn: at + operator.length + 1,
				severity: "warning",
				code: "none-comparison",
				message: `Use "${operator === "==" ? "is" : "is not"}" to compare with None.`,
				fix: {
					title: `Replace "${operator}" with "${operator === "==" ? "is" : "is not"}"`,
					edits: [
						{
							line: lineNumber,
							startColumn: at + 1,
							endColumn: at + operator.length + 1,
							text: operator === "==" ? "is" : "is not",
						},
					],
				},
			});
		}

		for (const match of line.matchAll(/\bNone\s*(==|!=)/g)) {
			const operator = match[1];
			const at = match.index + match[0].indexOf(operator);
			diagnostics.push({
				line: lineNumber,
				column: at + 1,
				endLine: lineNumber,
				endColumn: at + operator.length + 1,
				severity: "warning",
				code: "none-comparison",
				message: `Use "${operator === "==" ? "is" : "is not"}" to compare with None.`,
				fix: {
					title: `Replace "${operator}" with "${operator === "==" ? "is" : "is not"}"`,
					edits: [
						{
							line: lineNumber,
							startColumn: at + 1,
							endColumn: at + operator.length + 1,
							text: operator === "==" ? "is" : "is not",
						},
					],
				},
			});
		}

		if (/^\s*except\s*:\s*$/.test(line)) {
			const at = line.indexOf("except");
			diagnostics.push({
				line: lineNumber,
				column: at + 1,
				endLine: lineNumber,
				endColumn: at + 7,
				severity: "warning",
				code: "bare-except",
				message: "Name the exception to catch, for example \"except Exception:\".",
			});
		}

		for (const match of line.matchAll(/,\S/g)) {
			const next = line[match.index + 1];
			if (")]},:;=".includes(next)) continue;
			const at = match.index + 2;
			diagnostics.push({
				line: lineNumber,
				column: at,
				endLine: lineNumber,
				endColumn: at + 1,
				severity: "warning",
				code: "missing-comma-space",
				message: "Put one space after a comma.",
				fix: {
					title: "Add a space after the comma",
					edits: [
						{ line: lineNumber, startColumn: at, endColumn: at, text: " " },
					],
				},
			});
		}
	}

	for (let index = 0; index < maskedLines.length; index++) {
		const line = maskedLines[index];
		const startsDefinition = /^(?:async\s+)?def\s|^class\s/.test(line);
		const startsDecorator = /^@/.test(line);
		if (!startsDefinition && !startsDecorator) continue;

		const previous = previousNonBlank(maskedLines, index);
		if (previous === -1) continue;
		if (maskedLines[previous].startsWith("@")) continue;

		const blanks = blankLinesBefore(maskedLines, index);
		if (blanks >= 2) continue;
		diagnostics.push({
			line: index + 1,
			column: 1,
			endLine: index + 1,
			endColumn: 1,
			severity: "warning",
			code: "e302",
			message: `Expected 2 blank lines before a top-level definition, found ${blanks}.`,
		});
	}

	diagnostics.sort(
		(a, b) => a.line - b.line || a.column - b.column || a.code.localeCompare(b.code),
	);
	return diagnostics;
}
