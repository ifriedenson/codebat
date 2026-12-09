export {};

declare global {
	interface Window {
		/** Monaco reads this before it creates a worker. */
		MonacoEnvironment?: {
			getWorker: () => Worker;
		};
	}
}
