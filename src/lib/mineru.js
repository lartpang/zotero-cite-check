// Text of scanned PDFs from MinerU (pure). An agent runs MinerU on the PDF; Cite Check then reads MinerU's own parse
// result from its local library and turns it into the page/block shape of Zotero's structured document text (SDT),
// so the bibliography parser, the citation locator, the checks and the annotations work on it unchanged.
//
// Pinned to what was tested: MinerU 4.2.x (CLI `mineru`, used through the official `mineru` agent skill, which needs
// MinerU >=4.0,<5) and its parse result format "docvortex.middle" 2.x, stored in the MinerU library as
//   <MINERU_HOME>/doclib/parsed/<sha256[0:2]>/<sha256 of the PDF>/<tier>/<first>-<last>_<timestamp>.json
// one file per parsed page range ("mineru parse" does pages 1-10 unless given --pages all; the rest comes as further
// ranges). The ranges of one tier are merged and must cover every page. Anything else is refused with a message.
//
// Coordinates: MinerU gives one box per block, as fractions of the page, origin top-left. Line and character positions
// are estimated (lines of ~12pt, characters spread evenly), so highlights on OCR text are approximate.

export const MINERU_SUPPORTED = Object.freeze({
	versions: '4.2.x',
	versionRE: /^4\.2\.\d+/,
	schema: 'docvortex.middle',
	schemaMajor: 2,
	skill: 'mineru (official MinerU agent skill, MinerU >=4.0,<5)',
});

/** MinerU tiers, best first ("flash" reads only an existing text layer, so it does not help with scans). */
export const MINERU_TIERS = ['advanced', 'standard', 'basic'];

/** Path of a document's parse results in the MinerU library (one folder per tier). */
export function mineruDocDir(home, sha256) {
	return `${String(home).replace(/\/+$/, '')}/doclib/parsed/${sha256.slice(0, 2)}/${sha256}`;
}

/**
 * Checks a MinerU parse result before it is used.
 * @returns {{ ok: true, version: string, tier: string|null } | { ok: false, reason: string }}
 */
export function checkMinerU(doc) {
	if (!doc || typeof doc !== 'object') return { ok: false, reason: 'not a MinerU parse result' };
	if (doc.schema !== MINERU_SUPPORTED.schema) return { ok: false, reason: `format "${doc.schema}" is not ${MINERU_SUPPORTED.schema}` };
	const major = Number(String(doc.schema_version || '').split('.')[0]);
	if (major !== MINERU_SUPPORTED.schemaMajor) return { ok: false, reason: `format version ${doc.schema_version} is not ${MINERU_SUPPORTED.schemaMajor}.x` };
	const producer = doc.metadata?.producer || {};
	if (producer.name !== 'mineru' || !MINERU_SUPPORTED.versionRE.test(String(producer.version || ''))) {
		return { ok: false, reason: `made by ${producer.name || '?'} ${producer.version || '?'}; Cite Check reads MinerU ${MINERU_SUPPORTED.versions}` };
	}
	if (!Array.isArray(doc.pages)) return { ok: false, reason: 'no pages' };
	return { ok: true, version: producer.version, tier: doc.extensions?.mineru?.tier ?? null };
}

const HEADING = new Set(['doc_title', 'title', 'paragraph_title', 'section_title']);
const EXCLUDED = new Set(['header', 'footer', 'page_header', 'page_footer', 'page_number', 'aside_text']);
const SKIPPED = new Set(['image', 'image_body', 'table', 'table_body', 'equation', 'interline_equation', 'code', 'algorithm', 'chart', 'seal']);
const CAPTION = /caption|footnote_table|table_footnote|image_footnote/;
const LINE_HEIGHT = 12;

/** Text items of a block, in order, with whether each is superscript. */
function items(content, out = []) {
	for (const c of content || []) {
		if (!c || typeof c !== 'object') continue;
		if (c.type === 'equation_inline' && typeof c.content === 'string') {
			// MinerU writes superscripts (citation numbers, footnote marks) as inline LaTeX: "^{1,2}".
			const sup = /^\s*\^\{([^{}]*)\}\s*$/.exec(c.content);
			out.push(sup ? { text: sup[1], sup: true } : { text: c.content.replace(/^\$+|\$+$/g, ''), sup: false });
		}
		else if (typeof c.content === 'string') {
			out.push({ text: c.content, sup: Array.isArray(c.styles) && c.styles.includes('superscript') });
		}
		else if (Array.isArray(c.content)) items(c.content, out);
		if (Array.isArray(c.blocks)) for (const b of c.blocks) items(b.content, out);
	}
	return out;
}

const isSpace = c => /\s/.test(c);

/**
 * Runs with an estimated textMap: the block's characters spread over its estimated lines.
 * @param {{ text: string, sup: boolean }[]} parts
 * @param {number[]} rect [x1, y1, x2, y2] in PDF points (origin bottom-left)
 */
function layoutRuns(parts, pageIndex, rect) {
	const [x1, y1, x2, y2] = rect;
	const height = Math.max(1, y2 - y1);
	const lines = Math.max(1, Math.round(height / LINE_HEIGHT));
	const lineHeight = height / lines;
	const glyphs = parts.reduce((n, p) => n + [...p.text].filter(c => !isSpace(c)).length, 0);
	const perLine = Math.max(1, Math.ceil(glyphs / lines));
	const width = (x2 - x1) / perLine;
	const round = v => Math.round(v * 100) / 100;
	let g = 0;
	return parts.map((p) => {
		const segments = [];
		let current = null;
		for (const c of p.text) {
			if (isSpace(c)) continue;
			const line = Math.min(lines - 1, Math.floor(g / perLine));
			const col = g - line * perLine;
			if (!current || current.line !== line) {
				const top = y2 - line * lineHeight;
				current = { line, seg: [0, pageIndex, round(x1 + col * width), round(top - lineHeight), round(x2), round(top)] };
				segments.push(current);
			}
			current.seg.push(round(width));
			g++;
		}
		const run = { text: p.text, anchor: { pageRects: [[pageIndex, ...rect.map(round)]], textMap: JSON.stringify(segments.map(s => s.seg)) } };
		if (p.sup) run.style = { sup: true };
		return run;
	});
}

/**
 * MinerU parse result → pages of SDT-like blocks, plus each page's height.
 * @param {object} doc checked with checkMinerU
 * @param {{ pageSizes?: number[][] }} [options] [width, height] per page in points when MinerU has none
 * @returns {{ pages: object[][], heights: number[] }}
 */
export function pagesFromMinerU(doc, { pageSizes = [] } = {}) {
	const sizes = new Map((doc.extensions?.docvortex_layout?.pages || []).map(p => [p.page_idx, [p.width_pt, p.height_pt]]));
	const pages = [];
	const heights = [];
	let lastRef = null;
	for (const page of [...doc.pages].sort((a, b) => (a.page_idx ?? 0) - (b.page_idx ?? 0))) {
		const index = page.page_idx ?? pages.length;
		const [w, h] = sizes.get(index) || pageSizes[index] || [595, 842];
		const blocks = [];
		for (const b of page.blocks || []) {
			const type = String(b.type || 'text');
			if (SKIPPED.has(type)) continue;
			const parts = items(b.content).filter(p => p.text.trim());
			if (!parts.length || !Array.isArray(b.bbox) || b.bbox.length !== 4) continue;
			const [bx0, by0, bx1, by1] = b.bbox;
			const rect = [bx0 * w, (1 - by1) * h, bx1 * w, (1 - by0) * h];
			const block = {
				type: HEADING.has(type) ? 'heading' : CAPTION.test(type) ? 'caption' : 'paragraph',
				anchor: { pageRects: [[index, ...rect.map(v => Math.round(v * 100) / 100)]] },
				content: layoutRuns(parts, index, rect),
				ocr: true,
			};
			if (EXCLUDED.has(type)) block.flowClass = 'excluded';
			// A reference continued from the previous column or page joins its entry (as SDT does with pageRects).
			if (type === 'ref_text' && b.continues_prev && lastRef) {
				lastRef.content.push({ text: ' ' }, ...block.content);
				lastRef.anchor.pageRects.push(...block.anchor.pageRects);
				continue;
			}
			if (type === 'ref_text') lastRef = block;
			blocks.push(block);
		}
		pages[index] = blocks;
		heights[index] = h;
	}
	for (let i = 0; i < pages.length; i++) {
		if (!pages[i]) {
			pages[i] = [];
			heights[i] = heights[i] || 842;
		}
	}
	return { pages, heights };
}

/**
 * Merges the page-range files of one tier into one result covering the whole document.
 * @param {object[]} docs parse results of one tier (checked), any order
 * @returns {{ ok: true, doc: object } | { ok: false, reason: string }}
 */
export function mergeRanges(docs) {
	if (!docs.length) return { ok: false, reason: 'no parse result' };
	const total = Number(docs[0].metadata?.document?.page_count) || 0;
	const byPage = new Map();
	const sizes = new Map();
	for (const d of docs) {
		for (const p of d.pages || []) byPage.set(p.page_idx, p);
		for (const p of d.extensions?.docvortex_layout?.pages || []) sizes.set(p.page_idx, p);
	}
	const missing = [];
	for (let i = 0; i < total; i++) if (!byPage.has(i)) missing.push(i + 1);
	if (!total || missing.length) {
		return { ok: false, reason: `MinerU parsed only part of the document${missing.length ? ` (pages ${missing.slice(0, 8).join(', ')}${missing.length > 8 ? ', …' : ''} missing)` : ''}: run mineru parse with --pages all` };
	}
	const first = docs[0];
	return {
		ok: true,
		doc: {
			...first,
			is_full_document: true,
			pages: [...byPage.values()].sort((a, b) => a.page_idx - b.page_idx),
			extensions: { ...first.extensions, docvortex_layout: { version: 1, pages: [...sizes.values()].sort((a, b) => a.page_idx - b.page_idx) } },
		},
	};
}

/**
 * Picks the result to use from a document's parse files: the best tier whose ranges cover every page.
 * @param {{ tier: string, name: string, doc: object }[]} files every parse file of the document, read
 * @returns {{ ok: true, doc: object, tier: string, version: string } | { ok: false, reason: string }}
 */
export function chooseParse(files) {
	const reasons = [];
	for (const tier of MINERU_TIERS) {
		const docs = [];
		for (const f of files.filter(x => x.tier === tier)) {
			const check = checkMinerU(f.doc);
			if (check.ok) docs.push(f.doc);
			else reasons.push(`${tier}/${f.name}: ${check.reason}`);
		}
		if (!docs.length) continue;
		// Newest first, so a page parsed twice keeps its latest version.
		const stamp = d => Number(d.__stamp || 0);
		const merged = mergeRanges(docs.sort((a, b) => stamp(a) - stamp(b)));
		if (merged.ok) return { ok: true, doc: merged.doc, tier, version: merged.doc.metadata.producer.version };
		reasons.push(`${tier}: ${merged.reason}`);
	}
	if (!reasons.length) reasons.push(files.some(f => f.tier === 'flash') ? 'only a flash parse (no OCR) exists: run mineru parse with --tier standard (or basic / advanced) and --pages all' : 'no MinerU parse result for this PDF');
	return { ok: false, reason: reasons.join('; ') };
}
