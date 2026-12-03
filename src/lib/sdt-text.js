// Text of SDT blocks with the position of every character. Pure, no Zotero globals.
//
// A run's `anchor.textMap` (Zotero 10, structured-document-text) is a JSON array of line segments:
//   [flags, pageIndex, x1, y1, x2, y2, glyph, glyph, ...]
// one glyph per non-whitespace character of the run's text, in order. A glyph is its width (a number) or
// [gap, width]: the gap is the distance from the end of the previous glyph (or from x1 for the first one). A segment
// without glyphs is one glyph that fills the segment. flags & 1: the segment ends with a soft hyphen glyph that is not
// in the text. Coordinates are PDF user space (origin bottom-left), like annotation rects.

const SOFT_HYPHEN = 1;

/**
 * Glyph boxes of one run, in text order (soft hyphens left out).
 * @param {{ text: string, anchor?: { textMap?: string, pageRects?: number[][] } }} run
 * @returns {{ page: number, rect: number[] }[]}
 */
export function runGlyphs(run) {
	let segments = [];
	try {
		segments = JSON.parse(run?.anchor?.textMap || '[]');
	}
	catch {
		segments = [];
	}
	const out = [];
	for (const seg of Array.isArray(segments) ? segments : []) {
		if (!Array.isArray(seg) || seg.length < 6) continue;
		const [flags, page, x1, y1, x2, y2] = seg;
		const glyphs = seg.slice(6);
		if (!glyphs.length) {
			out.push({ page, rect: [x1, y1, x2, y2] });
			continue;
		}
		const keep = flags & SOFT_HYPHEN ? glyphs.length - 1 : glyphs.length;
		let x = x1;
		for (let i = 0; i < keep; i++) {
			const g = glyphs[i];
			const gap = Array.isArray(g) ? Number(g[0]) || 0 : 0;
			const width = Array.isArray(g) ? Number(g[1]) || 0 : Number(g) || 0;
			const start = x + gap;
			out.push({ page, rect: [start, y1, start + width, y2] });
			x = start + width;
		}
	}
	return out;
}

const SPACE_RE = /[\s  -​　]/;

/**
 * Plain text of a block (child blocks separated by a space, whitespace collapsed, trimmed) and, for every character,
 * its glyph box (null for spaces, and for runs whose glyphs do not line up with their text) and whether it is
 * superscript.
 * @param {any} block
 * @returns {{ text: string, boxes: ({ page: number, rect: number[] }|null)[], sup: boolean[] }}
 */
export function blockLayout(block) {
	const chars = [];
	const push = (c, box, sup) => {
		if (SPACE_RE.test(c)) {
			if (chars.length && chars[chars.length - 1].c !== ' ') chars.push({ c: ' ', box: null, sup: false });
		}
		else chars.push({ c, box, sup });
	};
	const walk = (node) => {
		if (!node) return;
		if (typeof node.text === 'string') {
			const glyphs = runGlyphs(node);
			const letters = [...node.text];
			const count = letters.filter(c => !SPACE_RE.test(c)).length;
			// Fall back to the run's own rectangle when the glyphs do not match the text.
			const fallback = glyphs.length === count ? null : (node.anchor?.pageRects?.[0] ?? null);
			const sup = !!node.style?.sup;
			let g = 0;
			for (const c of letters) {
				if (SPACE_RE.test(c)) push(c, null, false);
				else {
					const box = fallback ? { page: fallback[0], rect: fallback.slice(1, 5) } : (glyphs[g] ?? null);
					g++;
					push(c, box, sup);
				}
			}
			return;
		}
		const content = node.content || [];
		const nested = content.some(c => typeof c.text !== 'string');
		for (const c of content) {
			if (nested) push(' ', null, false);
			walk(c);
		}
		if (nested) push(' ', null, false);
	};
	walk(block);
	while (chars.length && chars[0].c === ' ') chars.shift();
	while (chars.length && chars[chars.length - 1].c === ' ') chars.pop();
	return { text: chars.map(x => x.c).join(''), boxes: chars.map(x => x.box), sup: chars.map(x => x.sup) };
}

/**
 * Line rectangles covering characters [start, end) of a layout: boxes on the same page and line are merged.
 * @returns {{ page: number, rects: number[][] }[]} grouped by page, in text order
 */
export function rangeRects(layout, start, end) {
	const pages = [];
	let current = null;
	let line = null;
	for (let i = start; i < end; i++) {
		const box = layout.boxes[i];
		if (!box) continue;
		if (!current || current.page !== box.page) {
			current = { page: box.page, rects: [] };
			pages.push(current);
			line = null;
		}
		const r = box.rect;
		const sameLine = line && Math.abs((line[1] + line[3]) / 2 - (r[1] + r[3]) / 2) < Math.max(2, (line[3] - line[1]) / 2)
			&& r[0] >= line[0] - 2;
		if (sameLine) {
			line[0] = Math.min(line[0], r[0]);
			line[1] = Math.min(line[1], r[1]);
			line[2] = Math.max(line[2], r[2]);
			line[3] = Math.max(line[3], r[3]);
		}
		else {
			line = [...r];
			current.rects.push(line);
		}
	}
	for (const p of pages) p.rects = p.rects.map(r => r.map(v => Math.round(v * 10) / 10));
	return pages;
}
