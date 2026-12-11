/**
 * Per-file run settings: arguments, working directory and environment.
 * Python gets them through a small prelude, written as literals so a value can
 * never become code.
 */
import { dirnameOf, normalizeVaultPath } from "../core/paths";

export interface RunConfig {
	args: string[];
	/** Vault-relative working directory. Empty means the file's folder. */
	cwd: string;
	env: Record<string, string>;
}

export const EMPTY_RUN_CONFIG: RunConfig = { args: [], cwd: "", env: {} };

export function normalizeRunConfig(raw: unknown): RunConfig {
	if (!raw || typeof raw !== "object") return { ...EMPTY_RUN_CONFIG };
	const value = raw as Partial<RunConfig>;
	const args = Array.isArray(value.args)
		? value.args.filter((item): item is string => typeof item === "string").slice(0, 64)
		: [];
	const cwd =
		typeof value.cwd === "string" && !value.cwd.split("/").includes("..")
			? normalizeVaultPath(value.cwd)
			: "";
	const env: Record<string, string> = {};
	if (value.env && typeof value.env === "object") {
		for (const [key, item] of Object.entries(value.env)) {
			if (typeof item !== "string") continue;
			if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;
			env[key] = item.slice(0, 8192);
		}
	}
	return { args, cwd, env };
}

export function normalizeRunConfigs(raw: unknown): Record<string, RunConfig> {
	if (!raw || typeof raw !== "object") return {};
	const out: Record<string, RunConfig> = {};
	for (const [path, value] of Object.entries(raw as Record<string, unknown>)) {
		const segments = path.replace(/\\/g, "/").split("/");
		if (segments.includes("..") || path.startsWith("/")) continue;
		const clean = normalizeVaultPath(path);
		if (!clean) continue;
		out[clean] = normalizeRunConfig(value);
	}
	return out;
}

/** Split a command line the way a shell would, without expanding anything. */
export function parseArguments(text: string): string[] {
	const out: string[] = [];
	let current = "";
	let quote: '"' | "'" | null = null;
	let started = false;

	for (let i = 0; i < text.length; i++) {
		const char = text[i];
		if (quote) {
			if (char === quote) {
				quote = null;
			} else if (char === "\\" && quote === '"' && i + 1 < text.length) {
				current += text[++i];
			} else {
				current += char;
			}
			continue;
		}
		if (char === '"' || char === "'") {
			quote = char;
			started = true;
			continue;
		}
		if (char === "\\" && i + 1 < text.length) {
			current += text[++i];
			started = true;
			continue;
		}
		if (/\s/.test(char)) {
			if (started) out.push(current);
			current = "";
			started = false;
			continue;
		}
		current += char;
		started = true;
	}
	if (started) out.push(current);
	return out;
}

export function formatArguments(args: readonly string[]): string {
	return args
		.map((arg) => (/^[A-Za-z0-9_./:=@+-]+$/.test(arg) ? arg : `"${arg.replace(/(["\\])/g, "\\$1")}"`))
		.join(" ");
}

function pythonLiteral(value: unknown): string {
	return JSON.stringify(value)
		.replace(/\u2028/g, "\\u2028")
		.replace(/\u2029/g, "\\u2029");
}

/** Vault paths appear in Python as /vault/<path>. */
export function vaultMountPath(path: string): string {
	const clean = normalizeVaultPath(path);
	return clean ? `/vault/${clean}` : "/vault";
}

export function workingDirectoryFor(config: RunConfig, scriptPath: string): string {
	return config.cwd || dirnameOf(scriptPath);
}

/**
 * A prelude is prepended to the file run. Cell runs use the same values so a
 * cell sees the arguments the file would. Empty when nothing is configured.
 */
export function configPrelude(config: RunConfig, scriptPath: string): string {
	const lines: string[] = [];
	const directory = workingDirectoryFor(config, scriptPath);
	const env = Object.entries(config.env);

	if (config.args.length > 0) {
		lines.push(`_codebat_sys.argv = ${pythonLiteral([vaultMountPath(scriptPath), ...config.args])}`);
	}
	if (env.length > 0) {
		lines.push(`_codebat_os.environ.update(${pythonLiteral(Object.fromEntries(env))})`);
	}
	if (directory) {
		lines.push(`_codebat_os.makedirs(${pythonLiteral(vaultMountPath(directory))}, exist_ok=True)`);
		lines.push(`_codebat_os.chdir(${pythonLiteral(vaultMountPath(directory))})`);
	}
	if (lines.length === 0) return "";
	return `import os as _codebat_os, sys as _codebat_sys\n${lines.join("\n")}\n`;
}
