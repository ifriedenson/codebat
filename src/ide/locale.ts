/** The rename panel's words. Spanish is complete: no key falls back to English. */
import messages from "./rename_messages.json";
import type { RenameRefusal } from "./rename";

export type Language = "en" | "es";
type Catalog = Record<string, string>;

interface Words {
	panel: Catalog;
	kinds: Catalog;
	refusals: Catalog;
}

const WORDS: Record<Language, Words> = {
	en: messages.en as Words,
	es: messages.es as Words,
};

export function detectLanguage(value: string | null | undefined): Language {
	return (value ?? "").toLowerCase().startsWith("es") ? "es" : "en";
}

export function uiLanguage(): Language {
	try {
		if (typeof window === "undefined") return "en";
		const stored = window.localStorage.getItem("language");
		if (stored) return detectLanguage(stored);
		return detectLanguage(window.navigator.language);
	} catch {
		return "en";
	}
}

export function fill(template: string, data: Record<string, unknown>): string {
	return template.replace(/\{(\w+)\}/g, (whole, key: string) => {
		const value = data[key];
		return value === undefined || value === null ? whole : String(value);
	});
}

export function panelText(language: Language, key: string): string {
	return WORDS[language].panel[key] ?? WORDS.en.panel[key] ?? key;
}

export function refusalText(language: Language, refusal: RenameRefusal): string {
	const catalog = WORDS[language].refusals;
	const template = catalog[refusal.code] ?? catalog.refused_unknown ?? "{code}";
	return fill(template, { ...refusal.data, code: refusal.code });
}

export function kindText(language: Language, kind: string, owner: string): string {
	const template = WORDS[language].kinds[kind] ?? WORDS[language].kinds.local;
	return fill(template, { owner: owner === "<module>" ? "" : owner }).trim();
}

export function summaryText(language: Language, edits: number, files: number): string {
	if (language === "es") {
		return `${edits} ${edits === 1 ? "cambio" : "cambios"} en ${files} ${files === 1 ? "archivo" : "archivos"}`;
	}
	return `${edits} ${edits === 1 ? "change" : "changes"} in ${files} ${files === 1 ? "file" : "files"}`;
}

export function fileHeading(language: Language, path: string, edits: number): string {
	if (language === "es") {
		return `${path} · ${edits} ${edits === 1 ? "cambio" : "cambios"}`;
	}
	return `${path} · ${edits} ${edits === 1 ? "change" : "changes"}`;
}

export function appliedText(language: Language, name: string, newName: string, files: number): string {
	const fileWord = language === "es" ? (files === 1 ? "archivo" : "archivos") : files === 1 ? "file" : "files";
	return fill(panelText(language, "applied"), { name, newName, files, fileWord });
}

export function undoneText(language: Language, name: string): string {
	return fill(panelText(language, "undone"), { name });
}

export function noUndoText(language: Language): string {
	return panelText(language, "noUndo");
}
