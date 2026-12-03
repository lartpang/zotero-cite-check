// F7 write-back, pure parts: colours, evidence positions in a cited PDF, annotation comments and the annotation note.
// The Zotero side (creating items) is src/zotero/writeback.js.
import { blockLayout, rangeRects } from './sdt-text.js';
import { outputLabels } from './labels.js';
import { findQuote, VERDICTS } from './quote.js';

/** Zotero's annotation palette (lower-case #rrggbb is required). */
export const VERDICT_COLORS = {
	支持: '#5fb236',
	部分支持: '#ffd400',
	不支持: '#ff6666',
	未找到证据: '#a28ae5',
	'无法核查（缺全文）': '#aaaaaa',
};
// Which verdict a citation place with several references shows: the most worrying one.
const SEVERITY = ['不支持', '未找到证据', '部分支持', '支持', '无法核查（缺全文）'];

export function effectiveVerdict(result) {
	return (result && (result.human_verdict || result.verdict)) || null;
}

export function groupVerdict(verdicts) {
	const list = verdicts.filter(Boolean);
	for (const v of SEVERITY) if (list.includes(v)) return v;
	return list[0] || null;
}

export function verdictColor(verdict) {
	return VERDICT_COLORS[verdict] || '#aaaaaa';
}

/**
 * Text and character boxes of one page, built exactly like pageTexts() in manifest.js (so offsets into the exported
 * page text are offsets into this layout).
 */
export function pageLayout(blocks) {
	const text = [];
	const boxes = [];
	for (const b of blocks || []) {
		if (!b || b.flowClass === 'excluded') continue;
		const l = blockLayout(b);
		if (!l.text) continue;
		if (text.length) {
			text.push('\n');
			boxes.push(null);
		}
		text.push(l.text);
		boxes.push(...l.boxes);
	}
	return { text: text.join(''), boxes };
}

/**
 * Where an evidence quote is in a cited PDF.
 * @param {object[][]} pages SDT pages
 * @returns {{ page_index: number, rects: number[][], next_rects: number[][]|null, text: string }|null}
 */
export function evidenceHighlight(pages, quote, hintPage = null) {
	const layouts = pages.map(pageLayout);
	const hit = findQuote(layouts.map(l => l.text), quote, hintPage);
	if (!hit) return null;
	const first = layouts[hit.page - 1];
	const pieces = [];
	const endOnFirst = Math.min(hit.end, first.text.length);
	pieces.push(...rangeRects(first, hit.start, endOnFirst));
	if (hit.end > first.text.length && layouts[hit.page]) {
		pieces.push(...rangeRects(layouts[hit.page], 0, hit.end - first.text.length - 1));
	}
	const byPage = pieces.filter(p => p.rects.length);
	if (!byPage.length) return null;
	return {
		page_index: byPage[0].page,
		rects: byPage[0].rects,
		next_rects: byPage[1] && byPage[1].page !== byPage[0].page ? byPage[1].rects : null,
		text: hit.text.replace(/\s+/g, ' ').trim(),
	};
}

const pad = (n, w) => String(Math.max(0, Math.floor(n))).padStart(w, '0');

/** Zotero's annotation sort key: page | character offset | distance from the top of the page. */
export function sortIndex(pageIndex, rects, pageHeight = 842) {
	const top = Math.max(...rects.map(r => r[3]));
	return `${pad(pageIndex, 5)}|${pad(0, 6)}|${pad(pageHeight - top, 5)}`;
}

function verdictLabel(result, L) {
	const v = L.verdictName(effectiveVerdict(result));
	return result.human_verdict ? L.human(v, L.verdictName(result.verdict)) : v;
}

/**
 * Comment of the highlight in the citing paper (one per citation place; several refs for "[8, 9]").
 * @param {ReturnType<typeof outputLabels>} [L] the result language's labels
 */
export function citingComment(entries, L = outputLabels('zh')) {
	const lines = ['Cite Check'];
	for (const { ref, result } of entries) {
		lines.push('', `[${ref}] ${verdictLabel(result, L)}`);
		if (result.wrong_reference) lines.push(`⚠ ${L.wrongReference}${L.colon}${result.wrong_reference_note || ''}`);
		if (result.injection_suspect) lines.push(`⚠ ${L.injection}`);
		if (result.claim) lines.push(result.claim);
		if (result.reason) lines.push(`${L.reason}${L.colon}${result.reason}`);
		if (result.human_note) lines.push(`${L.humanNote}${L.colon}${result.human_note}`);
	}
	return lines.join('\n');
}

/**
 * Comment of an evidence highlight in a cited PDF: how many places of the checked paper use this passage, and the
 * verdict, but no text of the paper (no title, sentences, claims or reasons). The cited PDF may be shared, exported
 * with its annotations or reused by other projects; what the paper says stays with the paper (its annotation note and
 * check record), and a click on the highlight in Zotero lists the places with their analysis.
 * @param {{ result: object }[]} uses
 * @param {ReturnType<typeof outputLabels>} [L]
 */
export function evidenceComment(uses, L = outputLabels('zh')) {
	const verdict = groupVerdict(uses.map(u => effectiveVerdict(u.result)));
	return L.evidenceHead(uses.length, verdict ? L.verdictName(verdict) : '');
}

/** The line added to comments of highlights on OCR text. */
export function ocrNote(L = outputLabels('zh')) {
	return L.lang === 'zh' ? `\n\n（${L.ocr}）` : `\n\n(${L.ocr})`;
}

const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

/**
 * The annotation note (child note of the citing paper): every citation place in reading order, with the highlighted
 * text in the paper, and for each reference its verdict, claim, reason and evidence highlights. Highlights and
 * citations are Zotero note markup made by `fmt` (src/zotero/writeback.js), so the note editor links them to the PDFs
 * and to the cited items.
 * @param {{ title: string, places: { page: number, refs: string[], citing: any,
 *   entries: { ref: string, result: object|null, item: any, evidence: any[], label: string }[] }[] }} model
 * @param {{ highlight: (ann: any) => string, citation: (item: any, locator?: string) => string }} fmt
 * @param {ReturnType<typeof outputLabels>} [L]
 * @returns {string} note HTML without the outer metadata container
 */
export function noteBody(model, fmt, L = outputLabels('zh')) {
	const counts = Object.fromEntries(VERDICTS.map(v => [v, 0]));
	const attention = [];
	let total = 0;
	for (const place of model.places) {
		for (const e of place.entries) {
			if (!e.result) continue;
			total++;
			const v = effectiveVerdict(e.result);
			counts[v] = (counts[v] || 0) + 1;
			if (e.result.wrong_reference) attention.push(L.wrongReferenceAt(e.ref, place.page));
			else if (e.result.injection_suspect) attention.push(L.injectionAt(e.ref, place.page));
			else if (v === '部分支持' || v === '不支持' || v === '未找到证据') attention.push(L.attentionItem(e.ref, L.verdictName(v), place.page));
		}
	}
	const parts = [];
	parts.push(`<h1>${esc(L.noteTitle(model.title))}</h1>`);
	const countText = Object.entries(counts).filter(([, n]) => n).map(([v, n]) => `${L.verdictName(v)} ${n}`).join(' · ');
	parts.push(`<p>${esc(L.noteSummary(model.places.length, total, countText))}</p>`);
	if (attention.length) parts.push(`<p><strong>${esc(L.attention)}${esc(L.colon)}</strong>${esc(attention.join(L.listSep))}</p>`);
	for (const place of model.places) {
		const verdict = groupVerdict(place.entries.map(e => effectiveVerdict(e.result)));
		parts.push(`<h2>${esc(L.placeHeading(place.page, place.refs.join(', ')))}${verdict ? ` · ${esc(L.verdictName(verdict))}` : ''}</h2>`);
		if (place.citing) parts.push(`<p>${fmt.highlight(place.citing)}</p>`);
		for (const e of place.entries) {
			const r = e.result;
			const kind = r ? [L.contentName(r.content_type), L.intentName(r.intent)].filter(Boolean).map(x => ` · ${esc(x)}`).join('') : '';
			const head = r ? `<strong>[${esc(e.ref)}] ${esc(verdictLabel(r, L))}</strong>${kind}` : `<strong>[${esc(e.ref)}] ${esc(L.notChecked)}</strong>`;
			parts.push(`<p>${head} ${e.item ? fmt.citation(e.item) : esc(e.label || '')}</p>`);
			if (r?.wrong_reference) parts.push(`<p><strong>⚠ ${esc(L.wrongReference)}${esc(L.colon)}</strong>${esc(r.wrong_reference_note || '')}</p>`);
			if (r?.claim) parts.push(`<p>${esc(L.claim)}${esc(L.colon)}${esc(r.claim)}</p>`);
			if (r?.reason) parts.push(`<p>${esc(L.reason)}${esc(L.colon)}${esc(r.reason)}</p>`);
			if (r?.human_note) parts.push(`<p>${esc(L.humanNote)}${esc(L.colon)}${esc(r.human_note)}</p>`);
			for (const ann of e.evidence) parts.push(`<blockquote><p>${fmt.highlight(ann)} ${fmt.citation(e.item, ann.pageLabel)}</p></blockquote>`);
		}
	}
	return parts.join('\n');
}

const EVIDENCE_PREFIX = /^Cite Check · (?:证据|Evidence)(?![A-Za-z])/;
const CURRENT_EVIDENCE = /^Cite Check · (?:证据(?: · \d+ 处引用用到这段原文(?: · [^\n]+)?)?|Evidence(?: · \d+ citations? uses? this passage(?: · [^\n]+)?)?)(?:\n\n[（(][^\n]*MinerU OCR[^\n]*[)）])?$/;

/**
 * An evidence comment written before 0.16 (it carried the paper's title, sentences, claims, reasons and notes), and
 * what it becomes: the number of citations and the verdict, nothing of the paper; an OCR line stays. null when the
 * comment is not one of those (already current, or not an evidence comment at all).
 * @param {string} comment
 * @param {string} color the highlight's colour (it encodes the verdict)
 * @param {ReturnType<typeof outputLabels>} [L]
 */
export function currentEvidenceComment(comment, color, L = outputLabels('zh')) {
	const c = String(comment || '');
	if (!EVIDENCE_PREFIX.test(c) || CURRENT_EVIDENCE.test(c)) return null;
	const count = Number((/中 (\d+) 处引用/.exec(c) || /· (\d+) citations? in /.exec(c) || [])[1]) || 0;
	const verdict = Object.keys(VERDICT_COLORS).find(v => VERDICT_COLORS[v] === String(color || '').toLowerCase()) || null;
	const ocr = /\n\n[（(][^\n]*MinerU OCR[^\n]*[)）]$/.exec(c);
	return (count ? L.evidenceHead(count, verdict ? L.verdictName(verdict) : '') : L.evidenceBare) + (ocr ? ocr[0] : '');
}
