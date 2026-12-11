/** Search across the vault and the edits a rename needs. */
import { maskPython } from "./intelligence";

export interface SearchOptions {
	regex?: boolean;
	caseSensitive?: boolean;
	wholeWord?: boolean;
	maxResults?: number;
	/** Limit to Python files when renaming. */
	pythonOnly?: boolean;
}

export interface SearchMatch {
	path: string;
	line: number;
	column: number;
	endColumn: number;
	text: string;
}

export interface SearchFile {
	path: string;
	text: string;
}

export const DEFAULT_SEARCH_OPTIONS: Required<SearchOptions> = {
	regex: false,
	caseSensitive: false,
	wholeWord: false,
	maxResults: 400,
	pythonOnly: false,
};

function escapeRegExp(text: string): string {
	return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function buildPattern(query: string, options: Required<SearchOptions>): RegExp | null {
	if (!query) return null;
	const body = options.regex ? query : escapeRegExp(query);
	try {
		return new RegExp(options.wholeWord ? `\\b(?:${body})\\b` : body, options.caseSensitive ? "g" : "gi");
	} catch {
		return null;
	}
}

export function searchInText(
	path: string,
	text: string,
	query: string,
	options: Partial<SearchOptions> = {},
): SearchMatch[] {
	const merged = { ...DEFAULT_SEARCH_OPTIONS, ...options };
	const pattern = buildPattern(query, merged);
	if (!pattern) return [];
	const out: SearchMatch[] = [];
	const lines = text.split(/\r?\n/);
	for (let i = 0; i < lines.length; i++) {
		if (merged.wholeWord && !merged.regex && !new RegExp(`\\b${escapeRegExp(query)}\\b`, merged.caseSensitive ? "" : "i").test(lines[i])) {
			continue;
		}
		pattern.lastIndex = 0;
		let match: RegExpExecArray | null;
		while ((match = pattern.exec(lines[i])) !== null) {
			if (match[0] === "") {
				pattern.lastIndex++;
				continue;
			}
			out.push({
				path,
				line: i + 1,
				column: match.index + 1,
				endColumn: match.index + match[0].length + 1,
				text: lines[i].trim(),
			});
			if (out.length >= merged.maxResults) return out;
		}
	}
	return out;
}

export function searchFiles(
	files: readonly SearchFile[],
	query: string,
	options: Partial<SearchOptions> = {},
): SearchMatch[] {
	const merged = { ...DEFAULT_SEARCH_OPTIONS, ...options };
	const out: SearchMatch[] = [];
	for (const file of files) {
		if (merged.pythonOnly && !file.path.endsWith(".py") && !file.path.endsWith(".pyi")) continue;
		out.push(...searchInText(file.path, file.text, query, { ...merged, maxResults: merged.maxResults - out.length }));
		if (out.length >= merged.maxResults) break;
	}
	return out;
}

export function groupMatches(matches: readonly SearchMatch[]): Array<{ path: string; matches: SearchMatch[] }> {
	const map = new Map<string, SearchMatch[]>();
	for (const match of matches) {
		const list = map.get(match.path) ?? [];
		list.push(match);
		map.set(match.path, list);
	}
	return [...map.entries()].map(([path, list]) => ({ path, matches: list }));
}

/** Every whole-word use in a Python file, ignoring strings and comments. */
export function renameOccurrences(path: string, text: string, name: string): SearchMatch[] {
	if (!/^[A-Za-z_]\w*$/.test(name)) return [];
	const masked = maskPython(text);
	return searchInText(path, masked, name, {
		regex: false,
		caseSensitive: true,
		wholeWord: true,
		maxResults: 2000,
	}).map((match) => {
		const sourceLines = text.split(/\r?\n/);
		return { ...match, text: (sourceLines[match.line - 1] ?? "").trim() };
	});
}

export function replaceMatchInText(text: string, match: SearchMatch, replacement: string): string {
	const lines = text.split(/\r?\n/);
	const line = lines[match.line - 1];
	if (line === undefined) return text;
	const start = Math.max(0, Math.min(line.length, match.column - 1));
	const end = Math.max(start, Math.min(line.length, match.endColumn - 1));
	lines[match.line - 1] = line.slice(0, start) + replacement + line.slice(end);
	return lines.join(text.includes("\r\n") ? "\r\n" : "\n");
}

export function replaceInText(
	text: string,
	occurrences: readonly SearchMatch[],
	replacement: string,
): string {
	const lines = text.split(/\r?\n/);
	const byLine = new Map<number, SearchMatch[]>();
	for (const match of occurrences) {
		const list = byLine.get(match.line) ?? [];
		list.push(match);
		byLine.set(match.line, list);
	}
	for (const [line, matches] of byLine) {
		const source = lines[line - 1] ?? "";
		let result = source;
		for (const match of [...matches].sort((a, b) => b.column - a.column)) {
			result = result.slice(0, match.column - 1) + replacement + result.slice(match.endColumn - 1);
		}
		lines[line - 1] = result;
	}
	return lines.join(text.includes("\r\n") ? "\r\n" : "\n");
}
