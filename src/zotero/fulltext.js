// "Get full text": find PDFs for items with Zotero's own Find Available PDF, tag the ones still without, and check that
// every PDF has a text layer the checks can read (Zotero 10 structured document text).
import { blockText, looksScanned } from '../lib/bibliography.js';
import { titleCoverage } from '../lib/match.js';
import { readDocument, SdtError } from './sdt.js';

export const MISSING_FULLTEXT_TAG = '缺全文';
/** A PDF without a usable text layer (scanned, encrypted, broken): it cannot be checked. */
export const UNREADABLE_FULLTEXT_TAG = '全文不可读';
/** A PDF whose first pages do not carry the item's title: probably another paper (Find Available PDF can be wrong). */
export const MISMATCH_FULLTEXT_TAG = '全文待核对';
const MIN_TITLE_COVERAGE = 0.7;

/** Does the PDF look like the paper with this title (title words on its first two pages)? */
export function pdfMatchesTitle(pages, title) {
	if (!title || !String(title).trim()) return true;
	// Every block, running headers included: a title can be classified as one (and journals repeat it there).
	const text = pages.slice(0, 2).flatMap(blocks => (blocks || []).map(blockText)).join('\n');
	return titleCoverage(title, text) >= MIN_TITLE_COVERAGE;
}

/**
 * The text of a PDF attachment, or why there is none. With `title` (the Zotero item's), a PDF that does not show it on
 * its first pages is 'mismatch': probably another paper, so it is not used for checking. A scanned PDF is read from
 * MinerU's OCR when there is one (source "mineru"); without one it stays 'scanned' and `ocr` says how to get it.
 * @param {number} attachmentID
 * @returns {Promise<{ status: 'ok'|'scanned'|'unreadable'|'mismatch', pages: object[][]|null, source?: string,
 *   reason?: string, ocr?: object }>}
 */
export async function readFulltext(attachmentID, { title = null } = {}) {
	try {
		const doc = await readDocument(attachmentID);
		if (doc.ocr?.needed) return { status: 'scanned', pages: null, reason: `no text layer; ${doc.ocr.reason}`, ocr: doc.ocr };
		// The "too little text" rule is for a PDF's own text layer; OCR text is used as MinerU gives it.
		if (doc.source !== 'mineru' && looksScanned(doc.pages)) return { status: 'scanned', pages: null, reason: 'no text layer' };
		if (!pdfMatchesTitle(doc.pages, title)) return { status: 'mismatch', pages: null, source: doc.source, reason: 'the title is not on the first pages' };
		return { status: 'ok', pages: doc.pages, source: doc.source };
	}
	catch (e) {
		return { status: 'unreadable', pages: null, reason: e instanceof SdtError ? e.reason : String(e?.message || e) };
	}
}

/**
 * Reads every PDF once (Zotero caches the text) and tags the unreadable ones and those that look like another paper.
 * @param {{ item: Zotero.Item, attachmentID: number }[]} list
 * @param {{ onProgress?: (p: { done: number, total: number }) => void }} [options]
 * @returns {Promise<Map<number, { status: string, reason?: string }>>} item ID → result
 */
export async function checkReadable(list, { onProgress } = {}) {
	const out = new Map();
	let done = 0;
	const toSave = [];
	for (const { item, attachmentID } of list) {
		const { status, reason, source } = await readFulltext(attachmentID, { title: item.getField('title') });
		out.set(item.id, { status, reason, source });
		let changed = false;
		const unreadable = status === 'scanned' || status === 'unreadable';
		changed = (unreadable ? item.addTag(UNREADABLE_FULLTEXT_TAG) : item.removeTag(UNREADABLE_FULLTEXT_TAG)) || changed;
		changed = (status === 'mismatch' ? item.addTag(MISMATCH_FULLTEXT_TAG) : item.removeTag(MISMATCH_FULLTEXT_TAG)) || changed;
		if (changed) toSave.push(item);
		onProgress?.({ done: ++done, total: list.length });
	}
	if (toSave.length) {
		await Zotero.DB.executeTransaction(async () => {
			for (const item of toSave) await item.save();
		});
	}
	return out;
}

/** @returns {Promise<{ attachmentKey: string, attachmentID: number, path: string }|null>} the item's PDF (the item itself if it is one) */
export async function pdfOf(item) {
	if (!item) return null;
	let att = null;
	if (item.isAttachment()) att = item.isPDFAttachment() ? item : null;
	else if (item.isRegularItem()) {
		const best = await item.getBestAttachment();
		att = best && best.isPDFAttachment() ? best : null;
	}
	if (!att) return null;
	const path = await att.getFilePathAsync();
	return path ? { attachmentKey: att.key, attachmentID: att.id, path } : null;
}

export async function hasPDF(item) {
	return !!(await pdfOf(item));
}

/** Zotero.Attachments.addAvailableFiles (addAvailablePDFs is its deprecated alias). */
function findAvailable(items) {
	const fn = Zotero.Attachments.addAvailableFiles || Zotero.Attachments.addAvailablePDFs;
	return fn.call(Zotero.Attachments, items);
}

/**
 * Fulltext Plus (our full-text plugin) when it runs and the settings allow it: parallel lookups with per-request
 * timeouts, more sources (ACL Anthology, arXiv, OpenAlex, Unpaywall, citation_pdf_url), a title check before
 * attaching, and a manual-download queue for paywalls and bot checks. Without it, Zotero's own Find Available PDF,
 * which works through one queue for the whole application (one item at a time, the next one only while a site is
 * throttled).
 * @returns {{ name: 'fulltext-plus'|'zotero', version?: string, api?: object }}
 */
export function fulltextFinder() {
	const choice = String(Zotero.Prefs.get('extensions.cite-check.fulltextFinder', true) || 'auto');
	const api = Zotero.FulltextPlus;
	if (choice !== 'zotero' && api && api.apiVersion >= 1 && typeof api.findFulltext === 'function') {
		return { name: 'fulltext-plus', version: api.version, api };
	}
	return { name: 'zotero' };
}

/**
 * Try to get a PDF for every item that lacks one. Resolves after Zotero's find-PDF queue finishes (it shows
 * Zotero's own progress dialog). Items still without a PDF get MISSING_FULLTEXT_TAG; items that have one lose it.
 * @param {Zotero.Item[]} items
 * @param {{ onProgress?: (p: { done: number, total: number }) => void }} [options]
 * @param {{ onProgress?: Function, showWindow?: boolean, finder?: object }} [options] showWindow: Fulltext Plus's window
 * @returns {Promise<{ found: Zotero.Item[], missing: Zotero.Item[], finder: string, needsManual: number }>}
 */
export async function fetchFulltext(items, { onProgress, showWindow = true, finder = fulltextFinder() } = {}) {
	const manual = [];
	const found = [];
	const todo = [];
	for (const item of items) {
		if (await hasPDF(item)) found.push(item);
		else todo.push(item);
	}
	const total = items.length;
	const report = () => onProgress?.({ done: found.length, total });
	report();

	if (todo.length) {
		const ids = new Set(todo.map(i => i.id));
		let observer = null;
		if (onProgress && Zotero.Notifier?.registerObserver) {
			observer = Zotero.Notifier.registerObserver({
				notify: async (event, type, itemIDs) => {
					if (event !== 'add') return;
					for (const id of itemIDs) {
						const att = Zotero.Items.get(id);
						if (att?.isAttachment() && ids.has(att.parentItemID)) {
							ids.delete(att.parentItemID);
							onProgress({ done: found.length + (todo.length - ids.size), total });
						}
					}
				},
			}, ['item'], 'cite-check-fulltext');
		}
		try {
			if (finder.name === 'fulltext-plus') {
				// Fulltext Plus reports its own progress; its window shows the attempts and the manual-download queue.
				const r = await finder.api.findFulltext(todo, {
					showWindow,
					onProgress: p => onProgress?.({ done: found.length + p.done, total }),
				});
				manual.push(...r.results.filter(x => x.status === 'needs-manual').map(x => x.itemKey));
			}
			else await findAvailable(todo);
		}
		catch (e) {
			Zotero.logError(e);
		}
		finally {
			if (observer) Zotero.Notifier.unregisterObserver(observer);
		}
	}

	const missing = [];
	for (const item of todo) {
		if (await hasPDF(item)) found.push(item);
		else missing.push(item);
	}

	// One transaction for all tag changes.
	const toSave = [];
	for (const item of found) {
		if (item.removeTag(MISSING_FULLTEXT_TAG)) toSave.push(item);
	}
	for (const item of missing) {
		if (item.addTag(MISSING_FULLTEXT_TAG)) toSave.push(item);
	}
	if (toSave.length) {
		await Zotero.DB.executeTransaction(async () => {
			for (const item of toSave) await item.save();
		});
	}
	report();
	return { found, missing, finder: finder.name, needsManual: manual.length };
}
