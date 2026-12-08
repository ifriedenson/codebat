/**
 * Pyodide publishes a lock file listing every package and its dependencies.
 * From it we derive the exact set of files the plugin must cache: the loader,
 * the wasm module, the stdlib and the wheels for the requested packages (plus
 * their dependencies, e.g. pandas -> numpy, python-dateutil, pytz).
 */

export const LOCK_FILE = "pyodide-lock.json";

export const CORE_FILES = ["pyodide.js", "pyodide.asm.js", "pyodide.asm.wasm", "python_stdlib.zip"];

export interface PyodideLockPackage {
	file_name: string;
	depends?: string[];
	version?: string;
	package_type?: string;
}

export interface PyodideLock {
	info?: { version?: string; python?: string; pyodide_abi_version?: string };
	packages: Record<string, PyodideLockPackage>;
}

export class RuntimePlanError extends Error {}

export function isSafeRuntimeFileName(name: string): boolean {
	return (
		typeof name === "string" &&
		name.length > 0 &&
		!/[/\\]/.test(name) &&
		!name.includes("..") &&
		!name.startsWith(".")
	);
}

/** Dependencies first, so a package is never loaded before what it needs. */
export function resolvePackageOrder(lock: PyodideLock, roots: readonly string[]): string[] {
	const order: string[] = [];
	const state = new Map<string, "visiting" | "done">();

	const visit = (name: string): void => {
		const pkg = lock.packages[name];
		if (!pkg) throw new RuntimePlanError(`"${name}" is not in this runtime's ${LOCK_FILE}.`);
		const status = state.get(name);
		if (status === "done" || status === "visiting") return;
		state.set(name, "visiting");
		for (const dependency of pkg.depends ?? []) visit(dependency);
		state.set(name, "done");
		order.push(name);
	};

	for (const root of roots) visit(root);
	return order;
}

export function runtimeFileNames(lock: PyodideLock, roots: readonly string[]): string[] {
	const files = [LOCK_FILE, ...CORE_FILES];
	for (const name of resolvePackageOrder(lock, roots)) {
		const file = lock.packages[name].file_name;
		if (!isSafeRuntimeFileName(file)) {
			throw new RuntimePlanError(`Package "${name}" has an unsafe file name: ${file}`);
		}
		if (!files.includes(file)) files.push(file);
	}
	return files;
}

export function pythonVersionOf(lock: PyodideLock): string | null {
	const python = lock.info?.python;
	return python ? `Python ${python}` : null;
}

export function totalBytes(sizes: Iterable<number>): number {
	let total = 0;
	for (const size of sizes) total += size;
	return total;
}

export function formatMissingRuntimeHelp(roots: readonly string[]): string {
	return `The runtime folder is missing files for: ${roots.join(", ")}.`;
}
