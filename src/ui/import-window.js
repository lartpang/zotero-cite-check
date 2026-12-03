// Opens the non-modal "import references" window (addon/content/import.xhtml), like Fulltext Plus' batch window:
// window.openDialog(url, name, features, io). The window reads `io` from window.arguments[0].
const URL = 'chrome://cite-check/content/import.xhtml';
const FEATURES = 'chrome,dialog=no,resizable,centerscreen';
const openWindows = new Set();

/**
 * @param {{ title: string, state: ReturnType<import('../lib/batch-state.js').createBatchState>,
 *           controller: { cancel(): void, retry(keys: string[]): void,
 *                         setIdentifier(key: string, value: string): Promise<{ ok: boolean, message?: string }>,
 *                         showItem(itemKey: string): void },
 *           initialFilter?: 'all'|'unresolved' }} batch
 * @returns {Window}
 */
export function openImportWindow(batch, initialFilter = 'all') {
	if (batch.window && !batch.window.closed) {
		batch.window.focus();
		return batch.window;
	}
	const io = {
		title: batch.title,
		initialFilter,
		getSnapshot: () => batch.state.snapshot(),
		subscribe: fn => batch.state.subscribe(fn),
		cancel: () => batch.controller.cancel(),
		retry: keys => batch.controller.retry(keys),
		setIdentifier: (key, value) => batch.controller.setIdentifier(key, value),
		addFromURL: (key, url) => batch.controller.addFromURL(key, url),
		showItem: itemKey => batch.controller.showItem(itemKey),
		registerWindow(win) {
			openWindows.add(win);
		},
		windowClosed(win) {
			openWindows.delete(win);
			if (batch.window === win) batch.window = null;
		},
	};
	io.wrappedJSObject = io;
	batch.window = Zotero.getMainWindow().openDialog(URL, '', FEATURES, io);
	return batch.window;
}

/** Closes every window this build opened (plugin shutdown or upgrade). */
export function closeImportWindows() {
	for (const win of Array.from(openWindows)) {
		try {
			win.close();
		}
		catch {
			// already closed
		}
	}
	openWindows.clear();
}
