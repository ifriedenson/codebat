/** TODO / FIXME tags in comments, for the task panel. */
export type TodoKind = "TODO" | "FIXME" | "HACK" | "XXX" | "NOTE";

export interface TodoItem {
	path: string;
	line: number;
	column: number;
	kind: TodoKind;
	text: string;
}

const TAG = /\b(TODO|FIXME|HACK|XXX|NOTE)\b[:\s-]*(.*)$/;

/** Blank quoted strings so a `#` inside one is not read as a comment. */
function maskStrings(text: string): string {
	const out = text.split("");
	let index = 0;
	while (index < text.length) {
		const char = text[index];
		if (char !== '"' && char !== "'") {
			index++;
			continue;
		}
		const triple = text[index + 1] === char && text[index + 2] === char;
		let end = index + (triple ? 3 : 1);
		while (end < text.length) {
			if (text[end] === "\\") {
				end += 2;
				continue;
			}
			if (triple && text[end] === char && text[end + 1] === char && text[end + 2] === char) {
				end += 3;
				break;
			}
			if (!triple && text[end] === char) {
				end++;
				break;
			}
			if (!triple && text[end] === "\n") break;
			end++;
		}
		for (let i = index; i < Math.min(end, text.length); i++) {
			if (out[i] !== "\n") out[i] = " ";
		}
		index = end;
	}
	return out.join("");
}

export function findTodos(path: string, text: string): TodoItem[] {
	const out: TodoItem[] = [];
	const lines = text.split(/\r?\n/);
	const masked = maskStrings(text).split(/\r?\n/);
	for (let i = 0; i < lines.length; i++) {
		const line = masked[i] ?? "";
		const hash = line.indexOf("#");
		const slash = line.indexOf("//");
		let start = -1;
		if (hash !== -1 && (slash === -1 || hash < slash)) start = hash + 1;
		else if (slash !== -1) start = slash + 2;
		if (start === -1) continue;
		const match = TAG.exec(lines[i].slice(start));
		if (!match) continue;
		out.push({
			path,
			line: i + 1,
			column: start + (match.index ?? 0) + 1,
			kind: match[1] as TodoKind,
			text: (match[2] ?? "").trim(),
		});
	}
	return out;
}

export function todoLabel(item: TodoItem): string {
	return item.text || item.kind.toLowerCase();
}
