import { isIgnoredPath, normalizeVaultPath } from "./paths";

export interface TreeNode {
	name: string;
	path: string;
	kind: "folder" | "file";
	children: TreeNode[];
}

export function compareNodes(a: TreeNode, b: TreeNode): number {
	if (a.kind !== b.kind) return a.kind === "folder" ? -1 : 1;
	return a.name.localeCompare(b.name, undefined, { sensitivity: "base", numeric: true });
}

function sortRecursively(node: TreeNode): void {
	node.children.sort(compareNodes);
	for (const child of node.children) sortRecursively(child);
}

/** Builds folders implied by the file paths; files are the leaves. */
export function buildTree(paths: string[]): TreeNode[] {
	const root: TreeNode = { name: "", path: "", kind: "folder", children: [] };
	const nodes = new Map<string, TreeNode>([["", root]]);

	for (const raw of paths) {
		const path = normalizeVaultPath(raw);
		if (!path || isIgnoredPath(path)) continue;

		const segments = path.split("/");
		let parent = root;
		let parentPath = "";

		for (let i = 0; i < segments.length; i++) {
			const name = segments[i];
			const currentPath = parentPath ? `${parentPath}/${name}` : name;
			const isLeaf = i === segments.length - 1;
			let node = nodes.get(currentPath);

			if (!node) {
				node = { name, path: currentPath, kind: isLeaf ? "file" : "folder", children: [] };
				nodes.set(currentPath, node);
				parent.children.push(node);
			} else if (!isLeaf) {
				node.kind = "folder";
			}

			parent = node;
			parentPath = currentPath;
		}
	}

	sortRecursively(root);
	return root.children;
}

/**
 * Case-insensitive substring filter. A matching folder keeps its whole subtree;
 * a matching file keeps only itself, and ancestors are kept so the path stays
 * visible in the tree.
 */
export function filterTree(nodes: TreeNode[], query: string): TreeNode[] {
	const needle = query.trim().toLowerCase();
	if (!needle) return nodes;

	const walk = (list: TreeNode[]): TreeNode[] => {
		const out: TreeNode[] = [];
		for (const node of list) {
			const matches =
				node.name.toLowerCase().includes(needle) || node.path.toLowerCase().includes(needle);
			if (matches) {
				out.push(node);
				continue;
			}
			if (node.kind === "file") continue;
			const children = walk(node.children);
			if (children.length > 0) out.push({ ...node, children });
		}
		return out;
	};

	return walk(nodes);
}

export function countFiles(nodes: TreeNode[]): number {
	let total = 0;
	for (const node of nodes) {
		total += node.kind === "file" ? 1 : countFiles(node.children);
	}
	return total;
}

/** Flattened, depth-first list of the files currently visible in the tree. */
export function visibleFiles(nodes: TreeNode[]): TreeNode[] {
	const out: TreeNode[] = [];
	const walk = (list: TreeNode[]) => {
		for (const node of list) {
			if (node.kind === "file") out.push(node);
			else walk(node.children);
		}
	};
	walk(nodes);
	return out;
}
