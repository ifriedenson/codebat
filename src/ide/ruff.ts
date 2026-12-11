import type { Diagnostic } from "./inspections";

export interface RuffAssets {
	glue: string;
	wasm: ArrayBuffer;
}

interface RuffLocation {
	row: number;
	column: number;
}

interface RuffMessage {
	code?: string;
	message?: string;
	start_location?: RuffLocation;
	end_location?: RuffLocation;
}

interface RuffModule {
	default(options: { module_or_path: ArrayBuffer }): Promise<unknown>;
	Workspace: new (
		options: Record<string, unknown>,
		encoding: number,
	) => {
		check(source: string): RuffMessage[];
		free(): void;
	};
	PositionEncoding: { UTF16: number };
}

/**
 * Ruff runs as WebAssembly on the UI thread. The glue module and the wasm
 * bytes come from the offline runtime cache, never from the network.
 */
export class RuffChecker {
	private module: Promise<RuffModule> | null = null;

	constructor(private readonly assets: () => Promise<RuffAssets>) {}

	private load(): Promise<RuffModule> {
		if (!this.module) {
			this.module = (async () => {
				const { glue, wasm } = await this.assets();
				const url = URL.createObjectURL(new Blob([glue], { type: "text/javascript" }));
				try {
					const importer = new Function("url", "return import(url)") as (
						url: string,
					) => Promise<RuffModule>;
					const mod = await importer(url);
					await mod.default({ module_or_path: wasm });
					return mod;
				} finally {
					URL.revokeObjectURL(url);
				}
			})().catch((error: unknown) => {
				this.module = null;
				throw error;
			});
		}
		return this.module;
	}

	async check(source: string, lineLength: number): Promise<Diagnostic[]> {
		const mod = await this.load();
		const workspace = new mod.Workspace(
			{
				"line-length": lineLength,
				"indent-width": 4,
				lint: { select: ["E4", "E7", "E9", "F"] },
			},
			mod.PositionEncoding.UTF16,
		);
		try {
			return mapRuffMessages(workspace.check(source));
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			const row = Number(/row:\s*(\d+)/.exec(message)?.[1] ?? 1);
			return [
				{
					line: row,
					column: 1,
					endLine: row,
					endColumn: 2,
					severity: "error",
					code: "ruff",
					message: message.split("\n")[0],
				},
			];
		} finally {
			workspace.free();
		}
	}
}

/** Ruff reports 1-based UTF-16 rows and columns, the same as Monaco. */
export function mapRuffMessages(messages: readonly RuffMessage[]): Diagnostic[] {
	const out: Diagnostic[] = [];
	for (const item of messages) {
		const line = Math.max(1, Math.trunc(item.start_location?.row ?? 1));
		const column = Math.max(1, Math.trunc(item.start_location?.column ?? 1));
		const endLine = Math.max(line, Math.trunc(item.end_location?.row ?? line));
		const endColumn = Math.max(column + 1, Math.trunc(item.end_location?.column ?? column + 1));
		out.push({
			line,
			column,
			endLine,
			endColumn,
			severity: "warning",
			code: item.code ? `ruff ${item.code}` : "ruff",
			message: item.message ?? "Ruff found a problem.",
		});
	}
	return out.sort((left, right) => left.line - right.line || left.column - right.column);
}
