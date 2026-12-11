/**
 * Vault paths are always normalised to forward slashes with no leading slash,
 * e.g. `projects/notes.md`. Nothing here touches the filesystem: these are pure
 * helpers so the rules can be tested.
 */

const TEXT_EXTENSIONS = new Set([
	"md",
	"markdown",
	"mdx",
	"txt",
	"text",
	"rst",
	"org",
	"py",
	"pyi",
	"pyw",
	"ipynb",
	"json",
	"jsonc",
	"json5",
	"yaml",
	"yml",
	"toml",
	"ini",
	"cfg",
	"conf",
	"js",
	"mjs",
	"cjs",
	"jsx",
	"ts",
	"tsx",
	"css",
	"scss",
	"sass",
	"less",
	"html",
	"htm",
	"xml",
	"svg",
	"sh",
	"bash",
	"zsh",
	"fish",
	"ps1",
	"bat",
	"sql",
	"r",
	"lua",
	"go",
	"rs",
	"java",
	"kt",
	"swift",
	"c",
	"h",
	"cc",
	"cpp",
	"cxx",
	"hpp",
	"cs",
	"rb",
	"php",
	"pl",
	"jl",
	"csv",
	"tsv",
	"log",
	"tex",
	"bib",
	"diff",
	"patch",
]);

const LANGUAGE_BY_EXTENSION: Record<string, string> = {
	py: "python",
	pyi: "python",
	pyw: "python",
	ipynb: "python",
	md: "markdown",
	markdown: "markdown",
	mdx: "markdown",
	json: "json",
	jsonc: "json",
	json5: "json",
	js: "javascript",
	mjs: "javascript",
	cjs: "javascript",
	jsx: "javascript",
	ts: "typescript",
	tsx: "typescript",
	css: "css",
	scss: "scss",
	sass: "scss",
	less: "less",
	html: "html",
	htm: "html",
	xml: "xml",
	svg: "xml",
	sh: "shell",
	bash: "shell",
	zsh: "shell",
	sql: "sql",
	yaml: "yaml",
	yml: "yaml",
	toml: "ini",
	ini: "ini",
	cfg: "ini",
	conf: "ini",
};

export function normalizeVaultPath(input: string): string {
	const parts: string[] = [];
	for (const segment of input.replace(/\\/g, "/").split("/")) {
		if (segment === "" || segment === ".") continue;
		if (segment === "..") {
			parts.pop();
			continue;
		}
		parts.push(segment);
	}
	return parts.join("/");
}

export function basenameOf(path: string): string {
	const normalized = normalizeVaultPath(path);
	const index = normalized.lastIndexOf("/");
	return index === -1 ? normalized : normalized.slice(index + 1);
}

export function dirnameOf(path: string): string {
	const normalized = normalizeVaultPath(path);
	const index = normalized.lastIndexOf("/");
	return index === -1 ? "" : normalized.slice(0, index);
}

export function extensionOf(path: string): string {
	const base = basenameOf(path);
	const index = base.lastIndexOf(".");
	return index <= 0 ? "" : base.slice(index + 1).toLowerCase();
}

export function joinVaultPath(directory: string, name: string): string {
	if (!directory) return normalizeVaultPath(name);
	if (!name) return normalizeVaultPath(directory);
	return normalizeVaultPath(`${directory}/${name}`);
}

/** Dot-folders (`.obsidian`, `.git`, …) and dependency dumps never appear. */
export function isIgnoredPath(path: string): boolean {
	return normalizeVaultPath(path)
		.split("/")
		.some((segment) => segment.startsWith(".") || segment === "node_modules");
}

export function isTextLikePath(path: string): boolean {
	if (!path || isIgnoredPath(path)) return false;
	const extension = extensionOf(path);
	if (TEXT_EXTENSIONS.has(extension)) return true;
	const base = basenameOf(path).toLowerCase();
	return base === "makefile" || base === "dockerfile" || base === "procfile";
}

export type NewPathCheck = { ok: true; path: string } | { ok: false; reason: string };

export function validateNewFilePath(raw: string): NewPathCheck {
	const cleaned = raw.trim().replace(/\\/g, "/");
	if (!cleaned) return { ok: false, reason: "Enter a name for the new file." };
	if (cleaned.startsWith("/") || /^[a-z]:/i.test(cleaned)) {
		return { ok: false, reason: "Use a path inside the vault, not an absolute path." };
	}
	if (cleaned.split("/").some((segment) => segment === "..")) {
		return { ok: false, reason: "A file cannot live outside the vault." };
	}
	if (cleaned.endsWith("/")) return { ok: false, reason: "That is a folder, not a file." };

	const path = normalizeVaultPath(cleaned);
	if (!path) return { ok: false, reason: "Enter a name for the new file." };
	if (isIgnoredPath(path)) {
		return { ok: false, reason: "Hidden folders and node_modules are not shown by CodeBat." };
	}
	if (!isTextLikePath(path)) {
		return { ok: false, reason: "CodeBat only opens text and code files." };
	}
	return { ok: true, path };
}

export function languageIdForPath(path: string): string {
	return LANGUAGE_BY_EXTENSION[extensionOf(path)] ?? "plaintext";
}

export const TEXT_FILE_EXTENSIONS: ReadonlySet<string> = TEXT_EXTENSIONS;
