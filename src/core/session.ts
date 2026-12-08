/**
 * Editor session state: which buffers are open, their text and the text last
 * read from / written to disk. Everything that decides "is this dirty?" and
 * "does switching away need a confirmation?" lives here so it can be tested.
 */

export interface BufferSnapshot {
	path: string;
	text: string;
	savedText: string;
	dirty: boolean;
}

interface Buffer {
	text: string;
	savedText: string;
}

export class EditorSession {
	private buffers = new Map<string, Buffer>();
	private activePath: string | null = null;

	get active(): string | null {
		return this.activePath;
	}

	get activePathOrNull(): string | null {
		return this.activePath;
	}

	has(path: string): boolean {
		return this.buffers.has(path);
	}

	isActive(path: string): boolean {
		return this.activePath === path;
	}

	open(path: string, diskText: string): BufferSnapshot {
		let buffer = this.buffers.get(path);
		if (!buffer) {
			buffer = { text: diskText, savedText: diskText };
			this.buffers.set(path, buffer);
		}
		this.activePath = path;
		return this.snapshot(path) as BufferSnapshot;
	}

	close(path: string): void {
		this.buffers.delete(path);
		if (this.activePath === path) this.activePath = null;
	}

	text(path: string | null = this.activePath): string {
		if (!path) return "";
		return this.buffers.get(path)?.text ?? "";
	}

	setText(text: string, path: string | null = this.activePath): void {
		if (!path) return;
		const buffer = this.buffers.get(path);
		if (buffer) buffer.text = text;
	}

	savedText(path: string | null = this.activePath): string {
		if (!path) return "";
		return this.buffers.get(path)?.savedText ?? "";
	}

	/** Called after a successful write to the vault. */
	markSaved(path: string | null = this.activePath, text?: string): void {
		if (!path) return;
		const buffer = this.buffers.get(path);
		if (!buffer) return;
		buffer.savedText = text ?? buffer.text;
		buffer.text = buffer.savedText;
	}

	isDirty(path: string | null = this.activePath): boolean {
		if (!path) return false;
		const buffer = this.buffers.get(path);
		return buffer ? buffer.text !== buffer.savedText : false;
	}

	dirtyPaths(): string[] {
		return [...this.buffers.entries()]
			.filter(([, buffer]) => buffer.text !== buffer.savedText)
			.map(([path]) => path);
	}

	hasUnsaved(): boolean {
		return this.dirtyPaths().length > 0;
	}

	/** A switch away from this buffer must be confirmed. */
	requiresConfirm(path: string | null): boolean {
		return this.isDirty(path);
	}

	/** Throw away edits for one buffer (or all) and go back to the saved text. */
	discard(path?: string): void {
		if (path) {
			const buffer = this.buffers.get(path);
			if (buffer) buffer.text = buffer.savedText;
			return;
		}
		for (const buffer of this.buffers.values()) buffer.text = buffer.savedText;
	}

	/** The file changed on disk: keep unsaved edits, move the saved baseline. */
	reload(path: string, diskText: string): void {
		const buffer = this.buffers.get(path);
		if (!buffer) return;
		const dirty = buffer.text !== buffer.savedText;
		buffer.savedText = diskText;
		if (!dirty) buffer.text = diskText;
	}

	snapshot(path: string | null = this.activePath): BufferSnapshot | null {
		if (!path) return null;
		const buffer = this.buffers.get(path);
		if (!buffer) return null;
		return {
			path,
			text: buffer.text,
			savedText: buffer.savedText,
			dirty: buffer.text !== buffer.savedText,
		};
	}

	/** Drafts that should survive a plugin reload, keyed by path. */
	dirtyTexts(): Record<string, string> {
		const out: Record<string, string> = {};
		for (const [path, buffer] of this.buffers) {
			if (buffer.text !== buffer.savedText) out[path] = buffer.text;
		}
		return out;
	}

	restoreDraft(path: string, text: string, diskText: string): void {
		this.buffers.set(path, { text, savedText: diskText });
	}

	get openPaths(): string[] {
		return [...this.buffers.keys()];
	}
}
