/**
 * The live-variable model. Python sends a small JSON tree; the panel expands
 * it lazily and shows data frames as a table.
 */

export type VariableKind =
	| "scalar"
	| "sequence"
	| "mapping"
	| "dataframe"
	| "function"
	| "class"
	| "module"
	| "other";

export interface VariableNode {
	name: string;
	type: string;
	value: string;
	kind: VariableKind;
	length: number | null;
	children: VariableNode[];
}

export interface VariableTable {
	columns: string[];
	rows: string[][];
	shape: [number, number];
	truncated: boolean;
}

function normalizeKind(value: unknown): VariableKind {
	switch (value) {
		case "scalar":
		case "sequence":
		case "mapping":
		case "dataframe":
		case "function":
		case "class":
		case "module":
		case "other":
			return value;
		default:
			return "other";
	}
}

function normalizeNode(raw: unknown, fallbackName: string): VariableNode | null {
	if (!raw || typeof raw !== "object") return null;
	const value = raw as Partial<VariableNode> & { children?: unknown };
	const name = typeof value.name === "string" ? value.name : fallbackName;
	if (!name) return null;
	return {
		name,
		type: typeof value.type === "string" ? value.type : "object",
		value: typeof value.value === "string" ? value.value : "",
		kind: normalizeKind(value.kind),
		length: typeof value.length === "number" && Number.isFinite(value.length) ? value.length : null,
		children: Array.isArray(value.children)
			? value.children
					.map((child, index) => normalizeNode(child, `${name}[${index}]`))
					.filter((child): child is VariableNode => child !== null)
			: [],
	};
}

export function parseVariables(json: string): VariableNode[] {
	let raw: unknown;
	try {
		raw = JSON.parse(json);
	} catch {
		return [];
	}
	const list = Array.isArray(raw)
		? raw
		: raw && typeof raw === "object" && Array.isArray((raw as { variables?: unknown }).variables)
			? (raw as { variables: unknown[] }).variables
			: [];
	return list
		.map((item, index) => normalizeNode(item, `var${index}`))
		.filter((item): item is VariableNode => item !== null)
		.sort((a, b) => a.name.localeCompare(b.name));
}

export function parseVariableTable(json: string): VariableTable {
	let raw: unknown;
	try {
		raw = JSON.parse(json);
	} catch {
		return { columns: [], rows: [], shape: [0, 0], truncated: false };
	}
	if (!raw || typeof raw !== "object") return { columns: [], rows: [], shape: [0, 0], truncated: false };
	const value = raw as { columns?: unknown; rows?: unknown; shape?: unknown; truncated?: unknown };
	const columns = Array.isArray(value.columns) ? value.columns.map((column) => String(column)) : [];
	const rows = Array.isArray(value.rows)
		? value.rows
				.filter((row): row is unknown[] => Array.isArray(row))
				.map((row) => row.map((cell) => (cell === null ? "NaN" : String(cell))))
		: [];
	const shape =
		Array.isArray(value.shape) && value.shape.length === 2
			? ([Number(value.shape[0]) || 0, Number(value.shape[1]) || 0] as [number, number])
			: ([rows.length, columns.length] as [number, number]);
	return { columns, rows, shape, truncated: value.truncated === true };
}

export interface FlatVariable {
	depth: number;
	node: VariableNode;
}

export function flattenVariables(nodes: readonly VariableNode[], expanded: ReadonlySet<string>): FlatVariable[] {
	const out: FlatVariable[] = [];
	const walk = (list: readonly VariableNode[], depth: number, prefix: string): void => {
		for (const node of list) {
			const key = `${prefix}/${node.name}`;
			out.push({ depth, node });
			if (expanded.has(key) && node.children.length > 0) walk(node.children, depth + 1, key);
		}
	};
	walk(nodes, 0, "");
	return out;
}

export function variableRowText(node: VariableNode): string {
	if (node.length !== null && node.value === "") return `${node.type} (${node.length})`;
	return node.value || node.type;
}

export function findDataFrame(nodes: readonly VariableNode[], name: string): VariableNode | null {
	const stack = [...nodes];
	while (stack.length > 0) {
		const node = stack.pop() as VariableNode;
		if (node.name === name && node.kind === "dataframe") return node;
		stack.push(...node.children);
	}
	return null;
}

export function dataFrameNames(nodes: readonly VariableNode[]): string[] {
	const out: string[] = [];
	const walk = (list: readonly VariableNode[]): void => {
		for (const node of list) {
			if (node.kind === "dataframe" && !node.name.includes(".")) out.push(node.name);
			walk(node.children);
		}
	};
	walk(nodes);
	return out;
}
