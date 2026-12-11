/**
 * Monaco is bundled into main.js (no CDN at runtime). Its language worker is
 * handed to Monaco as a blob URL; if the host refuses blob workers the editor
 * still works, just without background services (find, links, folding stats).
 */
import * as monaco from "monaco-editor/esm/vs/editor/editor.api";
import "monaco-editor/esm/vs/editor/editor.all.js";
import { conf as cssConf, language as cssLanguage } from "monaco-editor/esm/vs/basic-languages/css/css";
import { conf as htmlConf, language as htmlLanguage } from "monaco-editor/esm/vs/basic-languages/html/html";
import { conf as jsConf, language as jsLanguage } from "monaco-editor/esm/vs/basic-languages/javascript/javascript";
import { conf as mdConf, language as mdLanguage } from "monaco-editor/esm/vs/basic-languages/markdown/markdown";
import { conf as pyConf, language as pyLanguage } from "monaco-editor/esm/vs/basic-languages/python/python";
import { conf as shConf, language as shLanguage } from "monaco-editor/esm/vs/basic-languages/shell/shell";
import { conf as sqlConf, language as sqlLanguage } from "monaco-editor/esm/vs/basic-languages/sql/sql";
import { conf as tsConf, language as tsLanguage } from "monaco-editor/esm/vs/basic-languages/typescript/typescript";
import { conf as yamlConf, language as yamlLanguage } from "monaco-editor/esm/vs/basic-languages/yaml/yaml";
import editorWorkerSource from "virtual:codebat-worker:editor";

export const THEME_NAME = "codebat";

export interface EditorPreferences {
	fontSize: number;
	wordWrap: boolean;
	tabSize: number;
}

class SilentWorker {
	onmessage: ((event: MessageEvent) => void) | null = null;
	onerror: ((event: ErrorEvent) => void) | null = null;
	onmessageerror: ((event: MessageEvent) => void) | null = null;

	postMessage(): void {
		// Monaco degrades gracefully when its background worker never answers.
	}

	terminate(): void {
		// nothing to stop
	}

	addEventListener(): void {
		// no events
	}

	removeEventListener(): void {
		// no events
	}

	dispatchEvent(): boolean {
		return false;
	}
}

let environmentInstalled = false;
let languagesRegistered = false;

function createEditorWorker(): Worker {
	try {
		const blob = new Blob([editorWorkerSource], { type: "text/javascript" });
		const url = URL.createObjectURL(blob);
		try {
			return new Worker(url);
		} finally {
			URL.revokeObjectURL(url);
		}
	} catch (error) {
		console.warn("[codebat] Monaco worker could not be created; continuing without it.", error);
		return new SilentWorker() as unknown as Worker;
	}
}

function installEnvironment(): void {
	if (environmentInstalled) return;
	environmentInstalled = true;
	window.MonacoEnvironment = {
		getWorker: (): Worker => createEditorWorker(),
	};
}

function registerLanguages(): void {
	if (languagesRegistered) return;
	languagesRegistered = true;

		const inlineJson: monaco.languages.IMonarchLanguage = {
		brackets: [
			{ open: "{", close: "}", token: "delimiter.bracket" },
			{ open: "[", close: "]", token: "delimiter.array" },
		],
		tokenizer: {
			root: [
				[/"([^"\\]|\\.)*"(?=\s*:)/, "key"],
				[/"([^"\\]|\\.)*"/, "string"],
				[/-?\d+(\.\d+)?([eE][+-]?\d+)?/, "number"],
				[/\b(true|false|null)\b/, "keyword"],
				[/[{}\]]/, "@brackets"],
				[/[:,]/, "delimiter"],
				[/\s+/, "white"],
			],
		},
	};

	const definitions: Array<{
		id: string;
		extensions: string[];
		conf: monaco.languages.LanguageConfiguration;
		language: monaco.languages.IMonarchLanguage;
	}> = [
		{ id: "python", extensions: [".py", ".pyi", ".pyw"], conf: pyConf, language: pyLanguage },
		{ id: "markdown", extensions: [".md", ".markdown", ".mdx"], conf: mdConf, language: mdLanguage },
		{ id: "json", extensions: [".json", ".jsonc"], conf: {}, language: inlineJson },
		{ id: "javascript", extensions: [".js", ".mjs", ".cjs", ".jsx"], conf: jsConf, language: jsLanguage },
		{ id: "typescript", extensions: [".ts", ".tsx"], conf: tsConf, language: tsLanguage },
		{ id: "css", extensions: [".css", ".scss", ".less"], conf: cssConf, language: cssLanguage },
		{ id: "html", extensions: [".html", ".htm"], conf: htmlConf, language: htmlLanguage },
		{ id: "sql", extensions: [".sql"], conf: sqlConf, language: sqlLanguage },
		{ id: "yaml", extensions: [".yaml", ".yml"], conf: yamlConf, language: yamlLanguage },
		{ id: "shell", extensions: [".sh", ".bash", ".zsh"], conf: shConf, language: shLanguage },
	];

	for (const definition of definitions) {
		if (!monaco.languages.getLanguages().some((language) => language.id === definition.id)) {
			monaco.languages.register({ id: definition.id, extensions: definition.extensions });
		}
		monaco.languages.setLanguageConfiguration(definition.id, definition.conf);
		monaco.languages.setMonarchTokensProvider(definition.id, definition.language);
	}
}

function cssColor(name: string, fallback: string): string {
	const value = getComputedStyle(document.body).getPropertyValue(name).trim();
	return value || fallback;
}

let colorProbe: HTMLElement | null = null;

function probeElement(): HTMLElement {
	if (!colorProbe) {
		// The class holds layout only; the colour is the one value we must set.
		colorProbe = document.body.createSpan({ cls: "codebat-color-probe" });
	}
	return colorProbe;
}

function channel(value: number): string {
	return Math.max(0, Math.min(255, Math.round(value))).toString(16).padStart(2, "0");
}

/**
 * Obsidian themes use modern colour syntax (hsl with calc, colour-mix…), which
 * Monaco's parser rejects. Render the value through the browser to get an
 * sRGB hex, and fall back to the bundled default when even that fails.
 */
function toHexColor(value: string): string | null {
	const trimmed = value.trim();
	if (!trimmed) return null;
	if (/^#[0-9a-f]{6}$/i.test(trimmed)) return trimmed.toLowerCase();
	if (/^#[0-9a-f]{3}$/i.test(trimmed)) {
		const [r, g, b] = trimmed.slice(1).split("");
		return `#${r}${r}${g}${g}${b}${b}`.toLowerCase();
	}

	const probe = probeElement();
	probe.setCssProps({ color: "" });
	probe.setCssProps({ color: trimmed });
	if (!probe.style.color) return null;

	const computed = getComputedStyle(probe).color;
	const rgb = /^rgba?\(([^)]+)\)$/i.exec(computed);
	if (rgb) {
		const parts = rgb[1]
			.split(/[\s,/]+/)
			.filter(Boolean)
			.map((part) => Number.parseFloat(part));
		if (parts.length >= 3 && parts.slice(0, 3).every((part) => Number.isFinite(part))) {
			return `#${channel(parts[0])}${channel(parts[1])}${channel(parts[2])}`;
		}
	}

	const srgb = /^color\(srgb\s+([^)]+)\)$/i.exec(computed);
	if (srgb) {
		const parts = srgb[1].split(/\s+/).map((part) => Number.parseFloat(part) * 255);
		if (parts.length >= 3 && parts.every((part) => Number.isFinite(part))) {
			return `#${channel(parts[0])}${channel(parts[1])}${channel(parts[2])}`;
		}
	}

	return null;
}

function resolveColor(name: string, fallback: string): string {
	return toHexColor(getComputedStyle(document.body).getPropertyValue(name)) ?? fallback;
}

function withAlpha(color: string, alpha: string): string {
	if (/^#[0-9a-f]{6}$/i.test(color)) return `${color}${alpha}`;
	return color;
}

/** Colours come from Obsidian's CSS variables, so light and dark both match. */
export function applyCodeBatTheme(): void {
	const dark = document.body.classList.contains("theme-dark");
	const background = resolveColor("--background-primary", dark ? "#1e1e1e" : "#ffffff");
	const foreground = resolveColor("--text-normal", dark ? "#dcddde" : "#2e3338");
	const muted = resolveColor("--text-muted", dark ? "#999999" : "#666666");
	const faint = resolveColor("--text-faint", dark ? "#666666" : "#999999");
	const accent = resolveColor("--interactive-accent", dark ? "#7f6df2" : "#483699");
	const border = resolveColor("--background-modifier-border", dark ? "#333333" : "#dddddd");
	const secondary = resolveColor("--background-secondary", dark ? "#262626" : "#f5f5f5");
	const green = resolveColor("--color-green", dark ? "#8ec07c" : "#2e7d32");
	const orange = resolveColor("--color-orange", dark ? "#fe8019" : "#c05621");
	const red = resolveColor("--color-red", dark ? "#fb4934" : "#c53030");
	const blue = resolveColor("--color-blue", dark ? "#83a598" : "#2b6cb0");

	const definition: monaco.editor.IStandaloneThemeData = {
		base: dark ? "vs-dark" : "vs",
		inherit: true,
		rules: [
			{ token: "comment", foreground: muted.slice(1), fontStyle: "italic" },
			{ token: "keyword", foreground: accent.slice(1) },
			{ token: "string", foreground: green.slice(1) },
			{ token: "key", foreground: blue.slice(1) },
			{ token: "number", foreground: orange.slice(1) },
			{ token: "type", foreground: blue.slice(1) },
			{ token: "delimiter", foreground: foreground.slice(1) },
			{ token: "invalid", foreground: red.slice(1) },
		],
		colors: {
			"editor.background": background,
			"editor.foreground": foreground,
			"editorLineNumber.foreground": faint,
			"editorLineNumber.activeForeground": muted,
			"editorCursor.foreground": accent,
			"editor.selectionBackground": withAlpha(accent, "44"),
			"editor.inactiveSelectionBackground": withAlpha(accent, "22"),
			"editor.lineHighlightBackground": withAlpha(accent, "14"),
			"editorIndentGuide.background1": border,
			"editorIndentGuide.activeBackground1": faint,
			"editorGutter.background": background,
			"editorWidget.background": secondary,
			"editorWidget.border": border,
			"editorHoverWidget.background": secondary,
			"editorHoverWidget.border": border,
			"editorSuggestWidget.background": secondary,
			"editorSuggestWidget.border": border,
			"editorSuggestWidget.selectedBackground": withAlpha(accent, "33"),
			"editor.findMatchBackground": withAlpha(accent, "55"),
			"editor.findMatchHighlightBackground": withAlpha(accent, "33"),
			"scrollbarSlider.background": withAlpha(muted, "33"),
			"scrollbarSlider.hoverBackground": withAlpha(muted, "55"),
			"editorBracketMatch.background": withAlpha(accent, "22"),
			"editorBracketMatch.border": withAlpha(accent, "66"),
		},
	};

	try {
		monaco.editor.defineTheme(THEME_NAME, definition);
		monaco.editor.setTheme(THEME_NAME);
	} catch (error) {
		console.warn("[codebat] Could not apply the theme colours; using Monaco's built-in theme.", error);
		monaco.editor.setTheme(dark ? "vs-dark" : "vs");
	}
}

export function createCodeBatEditor(
	container: HTMLElement,
	preferences: EditorPreferences,
): monaco.editor.IStandaloneCodeEditor {
	installEnvironment();
	registerLanguages();
	applyCodeBatTheme();

	const editor = monaco.editor.create(container, {
		theme: THEME_NAME,
		automaticLayout: true,
		fontFamily: cssColor("--font-monospace", "ui-monospace, SFMono-Regular, Menlo, monospace"),
		fontSize: preferences.fontSize,
		lineHeight: Math.round(preferences.fontSize * 1.55),
		fontLigatures: false,
		lineNumbers: "on",
		glyphMargin: true,
		wordWrap: preferences.wordWrap ? "on" : "off",
		tabSize: preferences.tabSize,
		insertSpaces: true,
		detectIndentation: false,
		minimap: { enabled: false },
		scrollBeyondLastLine: false,
		renderLineHighlight: "line",
		renderWhitespace: "selection",
		padding: { top: 10, bottom: 10 },
		smoothScrolling: true,
		cursorBlinking: "smooth",
		quickSuggestions: true,
		suggestOnTriggerCharacters: true,
		tabCompletion: "on",
		contextmenu: true,
		fixedOverflowWidgets: true,
		bracketPairColorization: { enabled: true },
		guides: { indentation: true },
		overviewRulerLanes: 0,
		hideCursorInOverviewRuler: true,
		scrollbar: {
			verticalScrollbarSize: 10,
			horizontalScrollbarSize: 10,
			useShadows: false,
		},
	});

	// Breadcrumbs are in the editor options but not in the standalone
	// construction typings of this Monaco version.
	editor.updateOptions({ breadcrumbs: { enabled: true } } as unknown as monaco.editor.IEditorOptions);

	return editor;
}

export function applyEditorPreferences(
	editor: monaco.editor.IStandaloneCodeEditor,
	preferences: EditorPreferences,
): void {
	editor.updateOptions({
		fontSize: preferences.fontSize,
		lineHeight: Math.round(preferences.fontSize * 1.55),
		wordWrap: preferences.wordWrap ? "on" : "off",
		tabSize: preferences.tabSize,
	});
}

export { monaco };
