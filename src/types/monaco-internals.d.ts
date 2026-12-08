declare module "monaco-editor/esm/vs/editor/editor.all.js";

declare module "monaco-editor/esm/vs/basic-languages/*" {
	import type { languages } from "monaco-editor/esm/vs/editor/editor.api";
	export const conf: languages.LanguageConfiguration;
	export const language: languages.IMonarchLanguage;
}
