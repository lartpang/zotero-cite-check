// Reads a PDF's structured document text (Zotero 10, internal API Zotero.SDT; regression-checked by
// test/zotero/10-internal-apis.spec.js). The text is cached by Zotero next to the attachment (.zotero-sdt-cache).
// A scanned PDF (no text layer) is read from MinerU's OCR result instead when there is one (src/zotero/ocr.js).
import { looksScanned } from '../lib/bibliography.js';
import { ocrPages } from './ocr.js';

export class SdtError extends Error {
	/** @param {string} reason 'unavailable' | 'password-required' | 'failed' | … (Zotero's reason codes) */
	constructor(reason) {
		super('Structured document text unavailable: ' + reason);
		this.name = 'SdtError';
		this.reason = reason;
	}
}

/**
 * All pages of the attachment as SDT blocks, and each page's height (for annotation sort keys). `source` says where
 * the text comes from ("pdf" or "mineru"); a scanned PDF without an OCR result has `ocr.needed` and the reason.
 * @param {number} attachmentID
 * @returns {Promise<{ pages: object[][], heights: number[], source: string, ocr?: object }>}
 */
export async function readDocument(attachmentID) {
	if (!Zotero.SDT || typeof Zotero.SDT.getPack !== 'function') throw new SdtError('unavailable');
	const pack = await Zotero.SDT.getPack(attachmentID, { isPriority: true });
	if (!pack || !pack.ok) throw new SdtError((pack && pack.reason) || 'failed');
	const reader = await Zotero.SDT.getReader(attachmentID, { isPriority: true });
	if (!reader) throw new SdtError('failed');
	const catalog = await reader.getCatalog();
	const pages = [];
	for (let i = 0; i < catalog.pages.length; i++) pages.push(await reader.getPageBlocks(i));
	const sizes = catalog.pages.map(p => (Array.isArray(p.viewRect) ? [p.viewRect[2] - p.viewRect[0], p.viewRect[3] - p.viewRect[1]] : [595, 842]));
	const heights = sizes.map(sz => sz[1]);
	if (!looksScanned(pages)) return { pages, heights, source: 'pdf' };
	// No text layer: MinerU's OCR, when an agent (or the user) has run it on this file.
	const attachment = Zotero.Items.get(attachmentID);
	const path = attachment && await attachment.getFilePathAsync();
	if (!path) return { pages, heights, source: 'pdf' };
	const ocr = await ocrPages(path, sizes);
	if (!ocr.ok) return { pages, heights, source: 'pdf', ocr: { needed: true, reason: ocr.reason, sha256: ocr.sha256 ?? null, path } };
	return { pages: ocr.pages, heights: ocr.heights.map((h, i) => h || heights[i] || 842), source: 'mineru', ocr: { tier: ocr.tier, version: ocr.version, sha256: ocr.sha256, path } };
}

/**
 * All pages of the attachment as SDT blocks: Array<Block[]>, one entry per page.
 * @param {number} attachmentID
 * @returns {Promise<object[][]>}
 */
export async function readPages(attachmentID) {
	return (await readDocument(attachmentID)).pages;
}
