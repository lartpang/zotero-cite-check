// The import window opens from the chrome package, shows one row per reference, makes "not found" visible and
// passes retries back to the batch controller. Uses a fake batch: no lookups, no network.
import { createBatchState, rowFromEntry } from '../../src/lib/batch-state.js';
import { closeImportWindows, openImportWindow } from '../../src/ui/import-window.js';

function waitFor(check, timeout = 10000) {
	const t0 = Date.now();
	return new Promise((resolve, reject) => {
		(function poll() {
			let v;
			try {
				v = check();
			}
			catch {
				v = null;
			}
			if (v) return resolve(v);
			if (Date.now() - t0 > timeout) return reject(new Error('timed out'));
			setTimeout(poll, 50);
		})();
	});
}

describe('import window', function () {
	let win;
	let retried = null;
	const entries = [
		{ key: '1', label: '1', index: 0, text: 'A. Author, A paper that is in the library, 2020.' },
		{ key: '2', label: '2', index: 1, text: 'B. Author, A paper that was imported, 2021.' },
		{ key: '3', label: '3', index: 2, text: 'C. Author, A paper nobody can find, 2022.' },
	];

	before(async function () {
		const state = createBatchState(entries.map(rowFromEntry));
		state.setPhase('resolving');
		state.result('1', { status: 'existing', source: 'library', title: 'A paper that is in the library', itemKey: 'AAAAAAAA', ms: 30 });
		state.result('2', { status: 'new', source: 'crossref', doi: '10.1234/x', title: 'A paper that was imported', itemKey: 'BBBBBBBB', ms: 400 });
		state.result('3', { status: 'unresolved', reasonCode: 'no-candidates', reason: 'no Crossref candidates', ms: 200 });
		state.setPhase('done', { isRunning: false });
		const batch = {
			title: 'Fixture paper',
			state,
			window: null,
			controller: {
				cancel() {},
				retry(keys) {
					retried = keys;
				},
				async setIdentifier() {
					return { ok: false, message: 'not in this test' };
				},
				showItem() {},
			},
		};
		win = openImportWindow(batch, 'all');
		await waitFor(() => win.document.readyState === 'complete' && win.document.querySelectorAll('#cc-rows tr').length === 3);
	});

	after(function () {
		closeImportWindows();
	});

	it('shows every reference, with the not-found one marked', async function () {
		const rows = Array.from(win.document.querySelectorAll('#cc-rows tr'));
		assert.deepEqual(rows.map(r => r.dataset.key), ['1', '2', '3']);
		const chip = await waitFor(() => win.document.querySelector('#cc-chips .cc-st-unresolved'));
		assert.include(chip.textContent, '1');
	});

	it('"Retry all not found" hands the unresolved keys to the controller', async function () {
		const button = win.document.getElementById('cc-retry-all');
		await waitFor(() => !button.disabled);
		button.click();
		assert.deepEqual(Array.from(retried || []), ['3']);
	});
});
