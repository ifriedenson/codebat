/** Everything the IDE panels keep between sessions. */
import { normalizeRunConfigs, type RunConfig } from "./runConfigs";

export interface Bookmark {
	path: string;
	line: number;
	label: string;
}

export interface IdeState {
	runConfigs: Record<string, RunConfig>;
	/** Packages to load when Python starts. */
	savedPackages: string[];
	breakpoints: Record<string, number[]>;
	bookmarks: Bookmark[];
	/** Split editor on/off, kept per workspace rather than per file. */
	splitEditor: boolean;
	lastTool: string;
}

export const DEFAULT_IDE_STATE: IdeState = {
	runConfigs: {},
	savedPackages: [],
	breakpoints: {},
	bookmarks: [],
	splitEditor: false,
	lastTool: "files",
};

function normalizeBreakpoints(raw: unknown): Record<string, number[]> {
	if (!raw || typeof raw !== "object") return {};
	const out: Record<string, number[]> = {};
	for (const [path, value] of Object.entries(raw as Record<string, unknown>)) {
		if (!Array.isArray(value)) continue;
		const lines = [...new Set(value.filter((item): item is number => Number.isInteger(item) && item > 0))].sort(
			(a, b) => a - b,
		);
		if (lines.length > 0) out[path] = lines;
	}
	return out;
}

function normalizeBookmarks(raw: unknown): Bookmark[] {
	if (!Array.isArray(raw)) return [];
	return raw
		.filter((item): item is Bookmark => {
			if (!item || typeof item !== "object") return false;
			const value = item as Partial<Bookmark>;
			return typeof value.path === "string" && typeof value.line === "number" && Number.isInteger(value.line) && value.line > 0;
		})
		.map((item) => ({
			path: item.path,
			line: item.line,
			label: typeof item.label === "string" ? item.label : "",
		}))
		.slice(0, 200);
}

export function normalizeIdeState(raw: unknown): IdeState {
	if (!raw || typeof raw !== "object") return { ...DEFAULT_IDE_STATE, bookmarks: [] };
	const value = raw as Partial<IdeState>;
	return {
		runConfigs: normalizeRunConfigs(value.runConfigs),
		savedPackages: Array.isArray(value.savedPackages)
			? [...new Set(value.savedPackages.filter((item): item is string => typeof item === "string"))]
			: [],
		breakpoints: normalizeBreakpoints(value.breakpoints),
		bookmarks: normalizeBookmarks(value.bookmarks),
		splitEditor: value.splitEditor === true,
		lastTool: typeof value.lastTool === "string" ? value.lastTool : "files",
	};
}

export function toggleBreakpoint(lines: readonly number[], line: number): number[] {
	const set = new Set(lines);
	if (set.has(line)) set.delete(line);
	else set.add(line);
	return [...set].sort((a, b) => a - b);
}
