/** Bookmarks survive a restart in the plugin data. */
import type { Bookmark } from "./state";
import { basenameOf } from "../core/paths";

export type { Bookmark };

export function bookmarkKey(bookmark: Bookmark): string {
	return `${bookmark.path}:${bookmark.line}`;
}

export function addBookmark(list: readonly Bookmark[], bookmark: Bookmark): Bookmark[] {
	const clean: Bookmark = {
		path: bookmark.path,
		line: Math.max(1, Math.round(bookmark.line)),
		label: bookmark.label.trim(),
	};
	const without = list.filter((item) => bookmarkKey(item) !== bookmarkKey(clean));
	return [...without, clean].sort((a, b) => (a.path === b.path ? a.line - b.line : a.path.localeCompare(b.path)));
}

export function toggleBookmark(list: readonly Bookmark[], bookmark: Bookmark): Bookmark[] {
	const key = bookmarkKey(bookmark);
	return list.some((item) => bookmarkKey(item) === key)
		? list.filter((item) => bookmarkKey(item) !== key)
		: addBookmark(list, bookmark);
}

export function removeBookmark(list: readonly Bookmark[], bookmark: Bookmark): Bookmark[] {
	const key = bookmarkKey(bookmark);
	return list.filter((item) => bookmarkKey(item) !== key);
}

export function bookmarkLabel(bookmark: Bookmark, lineText: string): string {
	if (bookmark.label) return bookmark.label;
	const text = lineText.trim().slice(0, 80);
	return text || `${basenameOf(bookmark.path)} line ${bookmark.line}`;
}

export function bookmarksForPath(list: readonly Bookmark[], path: string): Bookmark[] {
	return list.filter((bookmark) => bookmark.path === path);
}
