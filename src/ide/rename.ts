/** Plan one vault-wide rename and keep the edit counts for the preview. */
import { PYTHON_KEYWORDS } from "./vocabulary";
import { renameOccurrences, replaceInText, type SearchFile, type SearchMatch } from "./search";

export class RenameError extends Error {}

export interface RenameFile {
	path: string;
	before: string;
	after: string;
	matches: SearchMatch[];
}

export interface RenamePlan {
	name: string;
	newName: string;
	files: RenameFile[];
	total: number;
}

function validName(name: string): string {
	const clean = name.trim();
	if (!/^[A-Za-z_]\w*$/.test(clean)) throw new RenameError("Enter a valid Python name.");
	if (PYTHON_KEYWORDS.includes(clean)) throw new RenameError(`${clean} is a Python keyword.`);
	return clean;
}

export function planRename(
	files: readonly SearchFile[],
	name: string,
	newName: string,
): RenamePlan {
	const clean = validName(newName);
	const oldName = name.trim();
	if (!/^[A-Za-z_]\w*$/.test(oldName)) throw new RenameError("Put the cursor on a name first.");
	if (oldName === clean) throw new RenameError("The new name is the same as the old name.");

	const changed: RenameFile[] = [];
	for (const file of files) {
		if (!/\.pyi?$/.test(file.path)) continue;
		const matches = renameOccurrences(file.path, file.text, oldName);
		if (matches.length === 0) continue;
		const after = replaceInText(file.text, matches, clean);
		if (after !== file.text) changed.push({ path: file.path, before: file.text, after, matches });
	}
	if (changed.length === 0) throw new RenameError(`No Python code uses ${oldName}.`);
	return {
		name: oldName,
		newName: clean,
		files: changed,
		total: changed.reduce((sum, file) => sum + file.matches.length, 0),
	};
}
