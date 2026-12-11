/**
 * Monaco language features for Python: completion, hover, signature help,
 * definitions, references, rename, document symbols, code actions and Black
 * formatting. The providers are registered once; each model is bound to the
 * pane that owns it, so two CodeBat panes do not see each other's files.
 */
import type { Diagnostic } from "../ide/inspections";
import {
	documentSymbols,
	findDefinition,
	findUsages,
	hoverMarkdown,
	localCompletions,
	outlineRows,
	signatureOf,
} from "../ide/intelligence";
import { monaco } from "./monaco";

export interface FeatureView {
	vocabulary(): string[];
	hoverDoc(name: string): Promise<string | null>;
	formatPython(source: string): Promise<string | null>;
}

interface BoundDocument {
	path: string;
	view: FeatureView;
}

const bound = new WeakMap<monaco.editor.ITextModel, BoundDocument>();

export function bindModel(model: monaco.editor.ITextModel, path: string, view: FeatureView): void {
	bound.set(model, { path, view });
}

export function unbindModel(model: monaco.editor.ITextModel): void {
	bound.delete(model);
}

function infoOf(model: monaco.editor.ITextModel): BoundDocument | null {
	return bound.get(model) ?? null;
}

function wordAt(model: monaco.editor.ITextModel, position: monaco.Position): string {
	return model.getWordAtPosition(position)?.word ?? "";
}

function lineOf(text: string, line: number): string {
	return text.split(/\r?\n/)[line - 1] ?? "";
}

const KIND_MAP: Record<string, monaco.languages.CompletionItemKind> = {
	keyword: monaco.languages.CompletionItemKind.Keyword,
	builtin: monaco.languages.CompletionItemKind.Function,
	module: monaco.languages.CompletionItemKind.Module,
	local: monaco.languages.CompletionItemKind.Variable,
	function: monaco.languages.CompletionItemKind.Function,
	class: monaco.languages.CompletionItemKind.Class,
	parameter: monaco.languages.CompletionItemKind.Variable,
};

const SYMBOL_MAP: Record<string, monaco.languages.SymbolKind> = {
	function: monaco.languages.SymbolKind.Function,
	method: monaco.languages.SymbolKind.Method,
	class: monaco.languages.SymbolKind.Class,
	variable: monaco.languages.SymbolKind.Variable,
	import: monaco.languages.SymbolKind.Module,
};

let registered: monaco.IDisposable[] | null = null;

export function registerEditorFeatures(): void {
	if (registered) return;

	const disposables: monaco.IDisposable[] = [];

	disposables.push(
		monaco.languages.registerCompletionItemProvider("python", {
			triggerCharacters: [".", "_"],
			provideCompletionItems: (model, position) => {
				const info = infoOf(model);
				if (!info) return { suggestions: [] };
				const word = model.getWordUntilPosition(position);
				const range = new monaco.Range(
					position.lineNumber,
					word.startColumn,
					position.lineNumber,
					word.endColumn,
				);
				const entries = localCompletions(model.getValue(), position.lineNumber, info.view.vocabulary());
				return {
					suggestions: entries.map((entry) => ({
						label: entry.label,
						kind: KIND_MAP[entry.kind] ?? monaco.languages.CompletionItemKind.Text,
						detail: entry.detail,
						insertText: entry.label,
						range,
					})),
				};
			},
		}),
	);

	disposables.push(
		monaco.languages.registerHoverProvider("python", {
			provideHover: async (model, position) => {
				const info = infoOf(model);
				const name = wordAt(model, position);
				if (!info || !name) return null;
				const local = hoverMarkdown(model.getValue(), name);
				if (local) {
					return { contents: [{ value: local }] };
				}
				const remote = await info.view.hoverDoc(name);
				return remote ? { contents: [{ value: remote }] } : null;
			},
		}),
	);

	disposables.push(
		monaco.languages.registerDefinitionProvider("python", {
			provideDefinition: (model, position) => {
				const info = infoOf(model);
				const name = wordAt(model, position);
				if (!info || !name) return null;
				const found = findDefinition(model.getValue(), name);
				if (!found) return null;
				return {
					uri: model.uri,
					range: new monaco.Range(found.line, found.column, found.line, found.column + name.length),
				};
			},
		}),
	);

	disposables.push(
		monaco.languages.registerReferenceProvider("python", {
			provideReferences: (model, position) => {
				const info = infoOf(model);
				const name = wordAt(model, position);
				if (!info || !name) return [];
				return findUsages(model.getValue(), name).map((edit) => ({
					uri: model.uri,
					range: new monaco.Range(
						edit.start.line,
						edit.start.column,
						edit.end.line,
						edit.end.column,
					),
				}));
			},
		}),
	);

	disposables.push(
		monaco.languages.registerRenameProvider("python", {
			provideRenameEdits: (model, position, newName) => {
				const info = infoOf(model);
				const name = wordAt(model, position);
				if (!info || !name) return { edits: [] };
				if (!/^[A-Za-z_]\w*$/.test(newName)) return { edits: [], rejectReason: "That is not a Python name." };
				const edits = findUsages(model.getValue(), name).map((edit) => ({
					resource: model.uri,
					versionId: undefined,
					textEdit: {
						range: new monaco.Range(edit.start.line, edit.start.column, edit.end.line, edit.end.column),
						text: newName,
					},
				}));
				return { edits };
			},
		}),
	);

	disposables.push(
		monaco.languages.registerSignatureHelpProvider("python", {
			signatureHelpTriggerCharacters: ["(", ","],
			provideSignatureHelp: (model, position) => {
				const info = infoOf(model);
				if (!info) return null;
				const text = model.getValue();
				const line = lineOf(text, position.lineNumber);
				const before = line.slice(0, position.column - 1);
				const call = /([A-Za-z_]\w*)\s*\(([^()]*)$/.exec(before);
				if (!call) return null;
				const signature = signatureOf(text, call[1]);
				if (!signature) return null;
				const active = Math.min(
					signature.parameters.length - 1,
					Math.max(0, (call[2].match(/,/g) ?? []).length),
				);
				return {
					value: {
						signatures: [
							{
								label: signature.label,
								parameters: signature.parameters.map((parameter) => ({ label: parameter.label })),
							},
						],
						activeSignature: 0,
						activeParameter: signature.parameters.length > 0 ? active : 0,
					},
					dispose: () => undefined,
				};
			},
		}),
	);

	disposables.push(
		monaco.languages.registerDocumentSymbolProvider("python", {
			provideDocumentSymbols: (model) => {
				const rows = outlineRows(model.getValue());
				const lines = model.getValue().split(/\r?\n/);
				return rows.map(
					(row) =>
						({
							name: row.label,
							detail: row.detail,
							kind: SYMBOL_MAP[row.kind] ?? monaco.languages.SymbolKind.Variable,
							range: new monaco.Range(row.line, 1, row.line, (lines[row.line - 1]?.length ?? 0) + 1),
							selectionRange: new monaco.Range(row.line, 1, row.line, (lines[row.line - 1]?.length ?? 0) + 1),
							tags: [],
						}) as monaco.languages.DocumentSymbol,
				);
			},
		}),
	);

	disposables.push(
		monaco.languages.registerCodeActionProvider("python", {
			provideCodeActions: (model, range) => {
				const info = infoOf(model);
				if (!info) return { actions: [], dispose: () => undefined };
				const diagnostics: Diagnostic[] = (model as unknown as { codebatDiagnostics?: Diagnostic[] })
					.codebatDiagnostics ?? [];
				const actions: monaco.languages.CodeAction[] = [];
				for (const diagnostic of diagnostics) {
					if (!diagnostic.fix) continue;
					if (diagnostic.line < range.startLineNumber || diagnostic.line > range.endLineNumber) continue;
					actions.push({
						title: diagnostic.fix.title,
						kind: "quickfix" as unknown as monaco.languages.CodeAction["kind"],
						diagnostics: [
							{
								message: diagnostic.message,
								severity:
									diagnostic.severity === "error"
										? monaco.MarkerSeverity.Error
										: diagnostic.severity === "warning"
											? monaco.MarkerSeverity.Warning
											: monaco.MarkerSeverity.Info,
								startLineNumber: diagnostic.line,
								startColumn: diagnostic.column,
								endLineNumber: diagnostic.endLine,
								endColumn: diagnostic.endColumn,
							},
						],
						edit: {
							edits: diagnostic.fix.edits.map((edit) => ({
								resource: model.uri,
								textEdit: {
									range: new monaco.Range(edit.line, edit.startColumn, edit.line, edit.endColumn),
									text: edit.text,
								},
								versionId: undefined,
							})),
						},
					});
				}
				return { actions, dispose: () => undefined };
			},
		}),
	);

	disposables.push(
		monaco.languages.registerDocumentFormattingEditProvider("python", {
			provideDocumentFormattingEdits: async (model) => {
				const info = infoOf(model);
				if (!info) return [];
				const formatted = await info.view.formatPython(model.getValue());
				if (formatted === null || formatted === model.getValue()) return [];
				return [{ range: model.getFullModelRange(), text: formatted }];
			},
		}),
	);

	registered = disposables;
}

export function storeDiagnostics(model: monaco.editor.ITextModel, diagnostics: Diagnostic[]): void {
	(model as unknown as { codebatDiagnostics?: Diagnostic[] }).codebatDiagnostics = diagnostics;
}

/** Test hook: symbols stay in one place so the outline and breadcrumbs agree. */
export function symbolsOf(source: string): string[] {
	return documentSymbols(source).map((symbol) => symbol.name);
}
