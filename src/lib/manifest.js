// The files handed to the analyzer (pure; written by src/zotero/export.js):
//   manifest.json     project, references (ref → Zotero item, PDF, text file), counts
//   citations.jsonl   one line per (citation place, reference): marker, page, rects, sentence, context, input_hash
//   text/<key>.json   page texts of the citing paper ("citing") and of every readable cited PDF (attachment key)
// The analyzer writes results.jsonl next to them; cite_id + input_hash let it skip what has not changed.
import { blockLayout } from './sdt-text.js';
import { publicReferenceText } from './match.js';

export const MANIFEST_VERSION = 1;
export const CITATIONS_FILE = 'citations.jsonl';
export const RESULTS_FILE = 'results.jsonl';
export const TEXT_DIR = 'text';

/** Plain text of every page: blocks in reading order, one per line; running headers/footers left out. */
export function pageTexts(pages) {
	return (pages || []).map(blocks => (blocks || [])
		.filter(b => b && b.flowClass !== 'excluded')
		.map(b => blockLayout(b).text)
		.filter(Boolean)
		.join('\n'));
}

/** 64-bit FNV-1a of a string, as 16 hex digits (two 32-bit halves; no crypto in the bootstrap sandbox). */
export function hashString(s) {
	let h1 = 0x811c9dc5;
	let h2 = 0xcbf29ce4;
	const str = String(s);
	for (let i = 0; i < str.length; i++) {
		const c = str.charCodeAt(i);
		h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
		h2 = Math.imul(h2 ^ c ^ (h1 >>> 7), 0x01000193) >>> 0;
	}
	return h1.toString(16).padStart(8, '0') + h2.toString(16).padStart(8, '0');
}

/** File name (inside TEXT_DIR) for a text. */
export function textFile(key) {
	return `${TEXT_DIR}/${String(key).replace(/[^\w.-]+/g, '_')}.json`;
}

/**
 * @param {object} project project.json record (references with item_key, attachment_key, pdf, fulltext_status)
 * @param {{ located: ReturnType<import('./citations.js').locateCitations>,
 *           texts: Map<string, string> }} input texts: attachment key → text hash, for the readable cited PDFs
 * @returns {{ manifest: object, citations: object[] }}
 */
/**
 * @param {{ located: object, texts: Map<string, string>, citingText?: boolean, now?: Date }} input citingText: whether
 *   the citing paper's text is in the folder (citing_text is then its file, else null; citing_pdf likewise)
 */
export function buildManifest(project, { located, texts, citingText = true, now = new Date() }) {
	const refs = project.references || [];
	const byRef = new Map(refs.map(r => [String(r.ref), r]));
	const readable = r => !!(r && r.attachment_key && texts.has(r.attachment_key));

	const citations = located.citations.map((c) => {
		const r = byRef.get(String(c.ref)) || null;
		const checkable = readable(r);
		const line = {
			cite_id: c.cite_id,
			seq: c.seq ?? null,
			group: c.group,
			ref: c.ref,
			item_key: r?.item_key ?? null,
			attachment_key: checkable ? r.attachment_key : null,
			marker: c.marker,
			page: c.page,
			page_index: c.page_index,
			rects: c.rects,
			bbox: c.bbox,
			sentence: c.sentence,
			context: c.context,
			ambiguous: c.ambiguous,
			highlight: c.highlight ?? null,
			// Not checkable: the reference is not in Zotero, or has no readable full text → verdict "无法核查".
			checkable,
		};
		line.input_hash = hashString(JSON.stringify([line.ref, line.item_key, line.attachment_key, line.marker,
			line.sentence, line.context, checkable ? texts.get(r.attachment_key) : null]));
		return line;
	});

	const citedRefs = new Set(citations.map(c => String(c.ref)));
	const manifest = {
		version: MANIFEST_VERSION,
		project_id: project.project_id,
		library_id: project.library_id,
		citing_item: project.citing_item,
		citing_attachment: project.citing_attachment,
		citing_pdf: citingText ? project.citing_pdf ?? null : null,
		citing_text: citingText ? textFile('citing') : null,
		citation_style: project.citation_style,
		citation_mode: located.stats.mode,
		citing_text_source: project.citing_text_source || 'pdf',
		exported_at: now.toISOString(),
		citations_file: CITATIONS_FILE,
		results_file: RESULTS_FILE,
		counts: {
			references: refs.length,
			cited: citedRefs.size,
			citations: citations.length,
			places: located.stats.places,
			checkable: citations.filter(c => c.checkable).length,
			not_checkable: citations.filter(c => !c.checkable).length,
		},
		uncited: located.uncited,
		unknown_labels: located.unknownLabels,
		references: refs.map(r => ({
			ref: r.ref,
			label: r.label ?? null,
			item_key: r.item_key ?? null,
			attachment_key: r.attachment_key ?? null,
			status: r.status,
			doi: r.doi ?? null,
			arxiv: r.arxiv ?? null,
			title: r.title ?? null,
			first_author: r.first_author ?? null,
			year: r.year ?? null,
			// The entry as agents see it (and the annotation note shows it): links with access credentials removed.
			text: r.text == null ? null : publicReferenceText(r.text),
			pdf: r.pdf ?? null,
			fulltext: readable(r),
			fulltext_status: r.fulltext_status ?? (r.item_key ? 'missing' : 'not-in-library'),
			fulltext_source: r.fulltext_source ?? null,
			ocr_needed: r.ocr_needed ?? null,
			fulltext_file: readable(r) ? textFile(r.attachment_key) : null,
			cited: citedRefs.has(String(r.ref)),
		})),
	};
	return { manifest, citations };
}
