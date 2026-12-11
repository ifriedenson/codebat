import { RUNTIME_CACHE_DB, RUNTIME_CACHE_STORE } from "../constants";

export interface CacheMeta {
	files: number;
	bytes: number;
	updatedAt: number;
	/** Which runtime bundle produced these files. Older entries lack it. */
	runtimeBuild?: string;
}

const META_KEY = "__codebat_meta__";

/**
 * The runtime is ~30 MB. It is downloaded once, with the user's consent, kept
 * here and reused offline. Every cache operation is best-effort: a browser that
 * refuses IndexedDB still gets a working (if online-only) runtime.
 */
export class RuntimeCache {
	private dbPromise: Promise<IDBDatabase> | null = null;

	private open(): Promise<IDBDatabase> {
		if (!this.dbPromise) {
			this.dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
				const request = indexedDB.open(RUNTIME_CACHE_DB, 1);
				request.onupgradeneeded = () => {
					const db = request.result;
					if (!db.objectStoreNames.contains(RUNTIME_CACHE_STORE)) {
						db.createObjectStore(RUNTIME_CACHE_STORE);
					}
				};
				request.onsuccess = () => resolve(request.result);
				request.onerror = () =>
					reject(request.error ?? new Error("Could not open the CodeBat runtime cache."));
			});
		}
		return this.dbPromise;
	}

	private async request<T>(
		mode: IDBTransactionMode,
		action: (store: IDBObjectStore) => IDBRequest<T>,
	): Promise<T> {
		const db = await this.open();
		return new Promise<T>((resolve, reject) => {
			const transaction = db.transaction(RUNTIME_CACHE_STORE, mode);
			const request = action(transaction.objectStore(RUNTIME_CACHE_STORE));
			request.onsuccess = () => resolve(request.result);
			request.onerror = () =>
				reject(request.error ?? new Error("The CodeBat runtime cache rejected a request."));
		});
	}

	async get(key: string): Promise<ArrayBuffer | null> {
		try {
			const value = await this.request<unknown>("readonly", (store) => store.get(key));
			return value instanceof ArrayBuffer ? value : null;
		} catch {
			return null;
		}
	}

	async put(key: string, bytes: ArrayBuffer): Promise<void> {
		try {
			await this.request("readwrite", (store) => store.put(bytes, key));
		} catch {
			// Cache is an optimisation; running Python must not depend on it.
		}
	}

	async getMeta(): Promise<CacheMeta | null> {
		try {
			const value = await this.request<unknown>("readonly", (store) => store.get(META_KEY));
			if (value && typeof value === "object" && "bytes" in value && "files" in value) {
				return value as CacheMeta;
			}
			return null;
		} catch {
			return null;
		}
	}

	async setMeta(meta: CacheMeta): Promise<void> {
		try {
			await this.request("readwrite", (store) => store.put(meta, META_KEY));
		} catch {
			// ignore
		}
	}

	async clear(): Promise<void> {
		try {
			await this.request("readwrite", (store) => store.clear());
		} catch {
			// ignore
		}
	}
}
