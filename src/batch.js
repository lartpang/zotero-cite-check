// The "import references" batch of one project: runs the lookups in parallel, feeds the progress window, supports
// cancel / retry / a DOI typed by the user, and writes the outcome into project.json after every run.
import { createBatchState, rowFromEntry, rowFromReference } from './lib/batch-state.js';
import { extractIdentifiers, isConvincingMatch, publicReferenceText } from './lib/match.js';
import { REVIEW_TAG } from './lib/reference-item.js';
import { guessTitles } from './lib/openalex.js';
import { mergeReferences } from './lib/project-model.js';
import { openImportWindow } from './ui/import-window.js';
import { loadProject, saveProject } from './zotero/project.js';
import { importFromURL } from './zotero/web.js';
import { publicURL, redactURLs } from './lib/security.js';
import { createFromMetadata, findExisting, importIdentifier, resolveAndImport } from './zotero/resolve.js';

/** Minimal AbortController stand-in: the bootstrap sandbox has no AbortController, and the batch only needs `signal.aborted`. */
function createAbort() {
	const signal = { aborted: false };
	return { signal, abort: () => { signal.aborted = true; } };
}

/** Project references from the window rows (keeps per-reference fields of later steps via mergeReferences). */
export function referencesFromRows(rows, entriesByKey, previous = []) {
	const refs = rows.map((row) => {
		const entry = entriesByKey.get(row.key) || {};
		return {
			ref: row.key,
			label: row.label,
			index: row.index,
			// project.json is in the folder agents read: the entry without links that carry credentials.
			text: publicReferenceText(row.text),
			title_guess: row.titleGuess ?? null,
			status: row.status,
			item_key: row.itemKey,
			doi: row.doi,
			arxiv: row.arxiv,
			title: row.title,
			source: row.source,
			reason: row.reason,
			reason_code: row.reasonCode,
			candidate_title: row.candidateTitle,
			first_author: entry.firstAuthor ?? null,
			year: entry.year ?? null,
			attachment_key: null,
			pdf: null,
			fulltext: false,
		};
	});
	return mergeReferences(previous, refs);
}

/** Entries (as produced by the bibliography parser) rebuilt from stored references, for retries. */
function entryFromReference(ref) {
	return { key: ref.ref, label: ref.label, index: ref.index, text: ref.text, firstAuthor: ref.first_author, year: ref.year };
}

/**
 * @param {object} addon
 * @param {object} project       project record (saved after each run)
 * @param {object[]|null} entries parsed entries for a fresh run; null to reopen a finished project
 * @param {{ collectionID: number }} target
 */
export function createImportBatch(addon, project, entries, { collectionID, title }) {
	const libraryID = project.library_id;
	const fresh = Array.isArray(entries);
	// The title read from each reference is shown in the window, so a wrong parse is visible at once.
	const withGuess = e => ({ ...e, titleGuess: e.titleGuess ?? guessTitles(e.text || '')[0] ?? null });
	const source = (fresh ? entries : (project.references || []).map(entryFromReference)).map(withGuess);
	const entriesByKey = new Map(source.map(e => [e.key, e]));
	const rows = fresh
		? source.map(rowFromEntry)
		: (project.references || []).map(ref => ({ ...rowFromReference(ref), titleGuess: entriesByKey.get(ref.ref)?.titleGuess ?? null }));
	const state = createBatchState(rows);
	let abort = null;
	let running = null;

	// Other steps (full text, export, annotations; possibly started by an agent) save the project too: start from the
	// copy on disk so their fields are not overwritten with this batch's older copy.
	async function persist() {
		const latest = (await loadProject(project.library_id, project.citing_item)) || project;
		latest.references = referencesFromRows(state.rows, entriesByKey, latest.references || []);
		if (!latest.status || latest.status === 'created' || latest.status === 'parsed') latest.status = 'imported';
		await saveProject(latest);
		Object.assign(project, latest);
		addon.projectChanged(project);
	}

	async function run(keys) {
		const list = keys.map(k => entriesByKey.get(k)).filter(Boolean);
		if (!list.length) return;
		abort = createAbort();
		state.requeue(list.map(e => e.key));
		state.setPhase('resolving');
		try {
			await resolveAndImport(list, {
				libraryID,
				collectionID,
				signal: abort.signal,
				onEntry: (i, event) => {
					const key = list[i].key;
					if (event.phase === 'start') state.update(key, { status: 'running', step: 'lookup' });
					else if (event.phase === 'import') state.update(key, { step: 'import' });
					else if (event.phase === 'done') state.result(key, event.result);
				},
			});
		}
		catch (e) {
			// Never leave rows "queued" behind a failed run: show the error on each of them.
			Zotero.logError(e);
			for (const entry of list) {
				const row = state.row(entry.key);
				if (row && (row.status === 'queued' || row.status === 'running')) {
					state.result(entry.key, { status: 'unresolved', reasonCode: 'error', reason: `error: ${e?.message || e}` });
				}
			}
		}
		finally {
			const cancelled = !!abort?.signal.aborted;
			if (cancelled) state.cancelRemaining();
			abort = null;
			state.setPhase('done', { isRunning: false, isCancelled: cancelled });
			await persist();
		}
	}

	const controller = {
		cancel() {
			abort?.abort();
		},
		retry(keys) {
			if (running) return running;
			running = run(keys).finally(() => {
				running = null;
			});
			return running;
		},
		/** A web address typed by the user: DOI / arXiv links go through setIdentifier, anything else through importFromURL. */
		async addFromURL(key, value) {
			const row = state.row(key);
			const entry = entriesByKey.get(key);
			if (!row || !entry) return { ok: false, message: 'unknown reference' };
			if (row.status === 'queued' || row.status === 'running') return { ok: false, message: addon.str('cite-check-error-row-busy') };
			const url = String(value || '').trim();
			if (!/^https?:\/\/\S+$/i.test(url)) return { ok: false, message: addon.str('cite-check-error-url') };
			const ids = extractIdentifiers(url);
			if (ids.doi || ids.arxiv) return controller.setIdentifier(key, url);
			state.update(key, { status: 'running', step: 'import' });
			try {
				const { item, via, note } = await importFromURL(entry, url, { libraryID, collectionID });
				state.result(key, {
					status: 'new', source: via === 'translator' ? 'url' : 'reference', title: item.getField('title'), itemKey: item.key,
					reasonCode: null, reason: `${note} (${publicURL(url).url || 'link not kept'})`,
				});
				await persist();
				return { ok: true };
			}
			catch (e) {
				state.result(key, { ...row, status: 'unresolved', reasonCode: 'import-failed', reason: redactURLs(`import from ${url} failed: ${e?.message || e}`) });
				return { ok: false, message: redactURLs(e?.message || e) };
			}
		},
		/**
		 * An item built from metadata an agent found (e.g. on the publisher's page): kept only when it matches the
		 * reference (title, year, first author, as for database hits), and tagged 待核对.
		 * @param {{ itemType: string, fields: object, creators: object[] }} data
		 */
		async addFromMetadata(key, data) {
			const row = state.row(key);
			const entry = entriesByKey.get(key);
			if (!row || !entry) return { ok: false, message: 'unknown reference' };
			if (row.status === 'queued' || row.status === 'running') return { ok: false, message: 'this reference is still being processed' };
			const year = (String(data.fields?.date || '').match(/\b(?:1[89]|20)\d{2}\b/) || [])[0];
			const verdict = isConvincingMatch(entry, {
				title: data.fields?.title,
				year: year ? Number(year) : null,
				authors: (data.creators || []).map(c => c.lastName || c.name).filter(Boolean),
			});
			if (!verdict.ok) return { ok: false, message: `the metadata does not match the reference: ${verdict.reason}` };
			state.update(key, { status: 'running', step: 'import' });
			try {
				const item = await createFromMetadata({ ...data, tags: [...(data.tags || []), REVIEW_TAG] }, { libraryID, collectionID });
				state.result(key, {
					status: 'new', source: 'agent', title: item.getField('title'), itemKey: item.key,
					reasonCode: null, reason: `created from metadata an agent supplied (${verdict.reason}); tagged ${REVIEW_TAG}`,
				});
				await persist();
				return { ok: true, itemKey: item.key };
			}
			catch (e) {
				state.result(key, { ...row, status: 'unresolved', reasonCode: 'import-failed', reason: `creating the item failed: ${e?.message || e}` });
				return { ok: false, message: String(e?.message || e) };
			}
		},
		async setIdentifier(key, value) {
			const row = state.row(key);
			if (!row) return { ok: false, message: 'unknown reference' };
			if (row.status === 'queued' || row.status === 'running') return { ok: false, message: addon.str('cite-check-error-row-busy') };
			const ids = extractIdentifiers(String(value || ''));
			if (!ids.doi && !ids.arxiv) return { ok: false, message: addon.str('cite-check-error-identifier') };
			state.update(key, { status: 'running', step: 'import' });
			try {
				let item = await findExisting(libraryID, ids);
				let status = 'existing';
				if (!item) {
					item = await importIdentifier(ids.doi ? { doi: ids.doi } : { arxiv: ids.arxiv }, { libraryID, collectionID });
					status = 'new';
				}
				if (collectionID && !item.inCollection(collectionID)) {
					item.addToCollection(collectionID);
					await item.saveTx();
				}
				state.result(key, {
					status, source: 'manual', doi: ids.doi, arxiv: ids.arxiv, title: item.getField('title'), itemKey: item.key,
					reasonCode: null, reason: 'identifier entered by the user',
				});
				await persist();
				return { ok: true };
			}
			catch (e) {
				state.result(key, { ...row, status: 'unresolved', reasonCode: 'import-failed', reason: `import failed: ${e?.message || e}` });
				return { ok: false, message: String(e?.message || e) };
			}
		},
		showItem(itemKey) {
			const item = Zotero.Items.getByLibraryAndKey(libraryID, itemKey);
			const win = Zotero.getMainWindow();
			if (!item || !win) return;
			win.Zotero_Tabs?.select('zotero-pane');
			win.ZoteroPane.selectItem(item.id);
			win.focus();
		},
	};

	const batch = {
		title: title || project.short_title || '',
		state,
		controller,
		window: null,
		/** Runs every entry (fresh batch). */
		start: () => controller.retry(source.map(e => e.key)),
		open: (filter = 'all') => openImportWindow(batch, filter),
		get running() {
			return !!running;
		},
	};
	if (!fresh) state.setPhase('done', { isRunning: false });
	return batch;
}
