// "Add by URL" for a reference no database knows (e.g. https://ceur-ws.org/Vol-4112/xpreface.pdf).
// A web page goes through Zotero's own web translators, the way Zotero's "Find Available PDF" does
// (Zotero.HTTP.processDocuments + Zotero.Translate.Web: xpcom/attachments.js, xpcom/utilities_internal.js).
// A PDF, or a page whose translation does not match the reference, gives an item built from the reference text with
// this URL; a PDF is attached right away.
import { isConvincingMatch } from '../lib/match.js';
import { itemDataFromReference } from '../lib/reference-item.js';
import { createFromMetadata } from './resolve.js';
import { isPrivateURL, publicURL, redactURLs } from '../lib/security.js';
import { randomHex } from './crypto.js';

const MAX_PDF_BYTES = 300 * 1024 * 1024;

/**
 * Downloads a PDF from a link that carries credentials (a signed or shared link) and attaches it from the file. The
 * link is never handed to Zotero's downloaders, whose debug output records addresses, is never stored, and does not
 * appear in errors. No cookies are sent: such links work without them.
 * @returns {Promise<Zotero.Item>} the attachment
 */
export async function attachPDFFromPrivateURL(url, { libraryID, parentItemID }) {
	const win = Zotero.getMainWindow();
	if (!win || typeof win.fetch !== 'function') throw new Error('Zotero has no window to download with');
	let res;
	try {
		res = await win.fetch(url, { credentials: 'omit', redirect: 'follow', cache: 'no-store', referrerPolicy: 'no-referrer' });
	}
	catch {
		throw new Error('the private link could not be opened');
	}
	if (!res.ok) throw new Error(`the private link answered ${res.status}`);
	if (Number(res.headers.get('content-length')) > MAX_PDF_BYTES) throw new Error('the file behind the private link is too large');
	const bytes = new Uint8Array(await res.arrayBuffer());
	if (bytes.length > MAX_PDF_BYTES) throw new Error('the file behind the private link is too large');
	if (String.fromCharCode(...bytes.subarray(0, 5)) !== '%PDF-') throw new Error('the private link did not give a PDF');
	const dir = PathUtils.join(PathUtils.tempDir, `cite-check-${randomHex(8)}`);
	await IOUtils.makeDirectory(dir, { ignoreExisting: true });
	const file = PathUtils.join(dir, 'Full Text.pdf');
	try {
		await IOUtils.write(file, bytes);
		return await Zotero.Attachments.importFromFile({ file, libraryID, parentItemID, title: 'Full Text PDF', contentType: 'application/pdf' });
	}
	finally {
		await IOUtils.remove(dir, { recursive: true, ignoreAbsent: true });
	}
}

/**
 * Keeps only the public form of an item's URL field (attachments imported from a signed or token link store that
 * link; items sync). Returns the item.
 */
export async function scrubURLField(item) {
	if (!item) return item;
	const url = item.getField('url');
	if (!url) return item;
	const clean = publicURL(url).url;
	if (clean !== url) {
		item.setField('url', clean);
		await item.saveTx({ skipSelect: true });
	}
	return item;
}

async function translatePage(url, { libraryID, collectionID }) {
	let items = [];
	await Zotero.HTTP.processDocuments([url], async (doc) => {
		const translate = new Zotero.Translate.Web();
		translate.setDocument(doc);
		const translators = await translate.getTranslators();
		if (!translators || !translators.length) return;
		translate.setTranslator(translators[0]);
		items = await translate.translate({
			libraryID,
			collections: collectionID ? [collectionID] : undefined,
			saveAttachments: false,
		}) || [];
	});
	return items[0] || null;
}

function matchesReference(entry, item) {
	const year = (String(item.getField('date') || '').match(/\b(?:1[89]|20)\d{2}\b/) || [])[0];
	return isConvincingMatch(entry, {
		title: item.getField('title'),
		year: year ? Number(year) : null,
		authors: item.getCreators().map(c => c.lastName).filter(Boolean),
	});
}

/**
 * @param {{ text: string, year?: number|null, firstAuthor?: string|null }} entry
 * @param {string} url
 * @returns {Promise<{ item: Zotero.Item, via: 'translator'|'reference', pdf: boolean, note: string }>}
 */
export async function importFromURL(entry, url, { libraryID, collectionID }) {
	url = String(url || '').trim();
	if (!/^https?:\/\/\S+$/i.test(url)) throw new Error('not a web address');
	const notes = [];

	// A link with credentials: only ever downloaded as a PDF here, never probed, translated or stored.
	if (isPrivateURL(url)) {
		const data = itemDataFromReference(entry, { url: null });
		if (!data) throw new Error('no title could be read from the reference');
		const item = await createFromMetadata(data, { libraryID, collectionID });
		let pdf = false;
		try {
			await attachPDFFromPrivateURL(url, { libraryID, parentItemID: item.id });
			pdf = true;
		}
		catch (e) {
			notes.push(`PDF not attached: ${redactURLs(e?.message || e)}`);
		}
		return { item, via: 'reference', pdf, note: ['created from the reference text; the link carries access credentials, so it was only used to download and is not kept', ...notes].join('; ') };
	}

	let mimeType = null;
	let webPage = false;
	try {
		[mimeType, webPage] = await Zotero.MIME.getMIMETypeFromURL(url);
	}
	catch (e) {
		notes.push(`could not open the address: ${redactURLs(e?.message || e)}`);
	}
	const isPDF = mimeType === 'application/pdf' || /\.pdf(?:[?#]|$)/i.test(url);

	if (webPage && !isPDF) {
		try {
			const item = await translatePage(url, { libraryID, collectionID });
			if (item) {
				const verdict = matchesReference(entry, item);
				if (verdict.ok) return { item: await scrubURLField(item), via: 'translator', pdf: false, note: `translated from the page (${verdict.reason})` };
				// The page is about something else (e.g. a volume's table of contents): do not keep it.
				notes.push(`the page's item "${item.getField('title')}" does not match the reference (${verdict.reason})`);
				await item.eraseTx();
			}
			else notes.push('no translator for this page');
		}
		catch (e) {
			notes.push(`translation failed: ${redactURLs(e?.message || e)}`);
		}
	}

	const data = itemDataFromReference(entry, { url });
	if (!data) throw new Error(['no title could be read from the reference', ...notes].join('; '));
	const item = await createFromMetadata(data, { libraryID, collectionID });
	let pdf = false;
	if (isPDF) {
		try {
			await scrubURLField(await Zotero.Attachments.importFromURL({ libraryID, url, parentItemID: item.id, contentType: 'application/pdf', title: 'Full Text PDF' }));
			pdf = true;
		}
		catch (e) {
			notes.push(`PDF not attached: ${redactURLs(e?.message || e)}`);
		}
	}
	const kept = item.getField('url') ? 'with this URL' : 'without the URL (it carried access credentials)';
	return { item, via: 'reference', pdf, note: [`created from the reference text ${kept}`, ...notes].join('; ') };
}
