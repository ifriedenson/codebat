/**
 * Find pytest tests without starting Python. The tree is built from the source
 * so the Tests panel can open before the runtime is ready.
 */

export interface DiscoveredTest {
	name: string;
	nodeId: string;
	line: number;
}

export interface DiscoveredClass {
	name: string;
	line: number;
	tests: DiscoveredTest[];
}

export interface DiscoveredFile {
	path: string;
	tests: DiscoveredTest[];
	classes: DiscoveredClass[];
	total: number;
}

export function isTestPath(path: string): boolean {
	const name = path.split("/").pop() ?? path;
	return /^test_.*\.py$/.test(name) || /_test\.py$/.test(name);
}

const CLASS = /^(\s*)class\s+([A-Za-z_]\w*)/;
const TEST = /^(\s*)(?:async\s+)?def\s+(test[A-Za-z0-9_]*)\s*\(/;

export function discoverTestsInText(path: string, text: string): DiscoveredFile {
	const tests: DiscoveredTest[] = [];
	const classes: DiscoveredClass[] = [];
	let current: DiscoveredClass | null = null;

	for (const [index, line] of text.split(/\r?\n/).entries()) {
		const trimmed = line.trim();
		if (!trimmed || trimmed.startsWith("#") || trimmed.startsWith("@")) continue;
		const indent = line.length - line.trimStart().length;

		const klass = CLASS.exec(line);
		if (klass) {
			if (indent === 0) {
				current = { name: klass[2], line: index + 1, tests: [] };
				classes.push(current);
			}
			continue;
		}

		const test = TEST.exec(line);
		if (test) {
			const name = test[2];
			if (indent === 0) {
				current = null;
				tests.push({ name, nodeId: `${path}::${name}`, line: index + 1 });
			} else if (current && indent <= 8) {
				current.tests.push({
					name,
					nodeId: `${path}::${current.name}::${name}`,
					line: index + 1,
				});
			}
			continue;
		}

		// A non-decorated top-level statement ends the previous class.
		if (indent === 0) current = null;
	}

	const populated = classes.filter((item) => item.tests.length > 0);
	return {
		path,
		tests,
		classes: populated,
		total: tests.length + populated.reduce((sum, item) => sum + item.tests.length, 0),
	};
}

export function discoverTestFiles(files: readonly { path: string; text: string }[]): DiscoveredFile[] {
	return files
		.filter((file) => isTestPath(file.path))
		.map((file) => discoverTestsInText(file.path, file.text))
		.filter((file) => file.total > 0)
		.sort((a, b) => a.path.localeCompare(b.path));
}
