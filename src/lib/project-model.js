// Pure helpers for a check project's record (project.json). No Zotero globals.

export const PROJECT_VERSION = 1;
export const COLLECTION_ROOT = '核查';
export const COLLECTION_LEAF = '参考文献';

const MAX_SHORT_TITLE = 40;
const TRAILING = /[\s.,;:!?\-–—_'"“”‘’()[\]{}/\\]+$/u;

/** Collapse whitespace and drop characters that break collection paths ('/') or file names. */
function clean(s) {
	return String(s ?? '').replace(/[/\\]+/g, '-').replace(/\s+/g, ' ').trim();
}

function words(s) {
	return s.split(' ').filter(Boolean);
}

/**
 * A short, collection/filesystem-friendly name for a paper.
 * Short Title if set; else the title part before ':' when it has 1-4 words; else the first ~6 words (max 40 chars).
 * @param {{ shortTitle?: string, title?: string }} fields
 * @returns {string}
 */
export function shortTitleOf({ shortTitle, title } = {}) {
	const short = clean(shortTitle);
	if (short) return short;
	const full = clean(title);
	if (!full) return '';
	const colon = full.indexOf(':');
	if (colon > 0) {
		const head = full.slice(0, colon).trim();
		const n = words(head).length;
		if (n >= 1 && n <= 4 && head.length <= MAX_SHORT_TITLE) return head;
	}
	let out = '';
	for (const w of words(full).slice(0, 6)) {
		const next = out ? `${out} ${w}` : w;
		if (next.length > MAX_SHORT_TITLE) {
			if (!out) out = w.slice(0, MAX_SHORT_TITLE);
			break;
		}
		out = next;
	}
	return out.replace(TRAILING, '') || out;
}

/** @param {string} shortTitle @returns {string[]} */
export function defaultCollectionPath(shortTitle) {
	return [COLLECTION_ROOT, clean(shortTitle) || 'untitled', COLLECTION_LEAF];
}

/**
 * Split a user-edited "核查/MAMITA/参考文献" into names.
 * @param {string} str
 * @returns {string[]} non-empty list
 * @throws {Error} if nothing is left
 */
export function parseCollectionPath(str) {
	const parts = String(str ?? '').split('/').map(s => s.trim()).filter(Boolean);
	if (!parts.length) throw new Error('Collection path is empty');
	return parts;
}

/** One project per paper. */
export function projectIdOf(libraryID, itemKey) {
	return `p_${libraryID}_${itemKey}`;
}

/**
 * A fresh project record.
 * @param {object} p
 * @returns {object}
 */
export function newProject({
	libraryID, citingItem, citingAttachment = null, citingPdf = null, shortTitle,
	collectionPath = defaultCollectionPath(shortTitle), collectionKey = null,
	citationStyle = 'unknown', status = 'created', warnings = [], references = [], now = new Date(), citingTextSource = 'pdf',
}) {
	const ts = now.toISOString();
	return {
		version: PROJECT_VERSION,
		project_id: projectIdOf(libraryID, citingItem),
		library_id: libraryID,
		citing_item: citingItem,
		citing_attachment: citingAttachment,
		citing_pdf: citingPdf,
		short_title: shortTitle,
		collection_path: collectionPath,
		collection_key: collectionKey,
		citation_style: citationStyle,
		citing_text_source: citingTextSource,
		status,
		created_at: ts,
		updated_at: ts,
		warnings,
		references,
	};
}

/**
 * Re-parsing yields fresh references; keep what later steps stored (pdf, fulltext, fulltext_status, attachment_key)
 * when the same `ref` key still points at the same item.
 * @param {object[]} oldRefs
 * @param {object[]} newRefs
 * @returns {object[]}
 */
export function mergeReferences(oldRefs, newRefs) {
	const old = new Map((oldRefs || []).map(r => [String(r.ref), r]));
	return (newRefs || []).map(r => {
		const prev = old.get(String(r.ref));
		if (!prev || !prev.item_key || prev.item_key !== r.item_key) return r;
		return {
			...r,
			attachment_key: prev.attachment_key ?? r.attachment_key ?? null,
			pdf: prev.pdf ?? r.pdf ?? null,
			fulltext: prev.fulltext ?? r.fulltext ?? false,
			fulltext_status: prev.fulltext_status ?? r.fulltext_status ?? null,
			fulltext_source: prev.fulltext_source ?? r.fulltext_source ?? null,
		};
	});
}
