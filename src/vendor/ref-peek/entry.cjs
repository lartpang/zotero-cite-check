// Vendored from zotero-ref-peek 0.8.11 (a249c6b) by scripts/sync-ref-peek.mjs. Do not edit here.
/* Ref Peek: finds the bounding box of one bibliography entry on a PDF page. Pure geometry, no Zotero/Gecko
 * dependencies (tested with `node --test`). In Zotero it is loaded into the bootstrap scope as `RefPeekEntry`.
 *
 * Zotero's hover preview of an internal link marks the link target with a small dot (the PDF destination is a point).
 * Given that point, the page's text items and the page's named destinations, `findEntryRect` returns the rectangle
 * of the reference entry that starts there, so the preview can highlight the whole entry instead.
 *
 * All coordinates are PDF user space (origin bottom-left, y grows upwards), as used by pdf.js text content and by
 * Zotero's `position.rects`. Returns null whenever the target does not look like a bibliography entry; the caller
 * then keeps Zotero's own preview. */
(function (root, factory) {
	if (typeof module === 'object' && module.exports) {
		module.exports = factory();
	}
	else {
		root.RefPeekEntry = factory();
	}
})(this, function () {
	'use strict';

	const MAX_LINES = 15;
	// "[12]", "12.", "(12)", "12)" at the start of a line: a numbered bibliography label ("2.1" section numbers are
	// not). Also BibTeX "alpha" labels: "[Smi20]", "[KLM+19]", "[vdM08a]".
	const LABEL_RE = /^\s*(\[\s*\d{1,4}\s*\]|\(\s*\d{1,4}\s*\)|\d{1,4}\s*[.)](?!\d)|\[[A-Za-z][A-Za-z+\-']{0,8}\d{2,4}[a-z]?\])/;
	// Destination names that LaTeX (hyperref/natbib/biblatex) and common generators give to bibliography entries.
	const CITE_NAME_RE = /^(cite\.|bib\.|bib-|bibitem|ref-|b\d|CR\d|R\d)/i;
	// LaTeX (hyperref) names of targets that are never bibliography entries, even when they start with a number:
	// "4. METHODOLOGY" (section.4), "1. Original ..." (Item.1), captions, footnotes, equations.
	const NON_CITE_NAME_RE = /^(section|subsection|subsubsection|paragraph|subparagraph|chapter|appendix|part|Item|figure|subfigure|table|subtable|equation|AMS|Hfootnote|footnote|page|Doc-Start|lstlisting|lstnumber|algorithm|algocf|theorem|lemma|corollary|proposition|definition|remark|example|hypothesis|assumption|claim|proof|enumi|enumii|section\*|chapter\*)[.*]/;

	function median(values) {
		if (!values.length) return 0;
		let s = values.slice().sort((a, b) => a - b);
		return s[Math.floor(s.length / 2)];
	}

	/**
	 * Groups text items into lines.
	 * @param {{str: string, x: number, y: number, w: number, h: number}[]} items  y = baseline
	 */
	function buildLines(items) {
		let sorted = items.slice().sort((a, b) => b.y - a.y || a.x - b.x);
		let lines = [];
		for (let it of sorted) {
			let h = it.h > 0 ? it.h : 8;
			let line = lines.length ? lines[lines.length - 1] : null;
			if (line && Math.abs(line.y - it.y) <= Math.max(1, 0.4 * Math.min(line.h, h))) {
				line.items.push(it);
				line.h = Math.max(line.h, h);
			}
			else {
				lines.push({ y: it.y, h, items: [it] });
			}
		}
		for (let line of lines) {
			line.items.sort((a, b) => a.x - b.x);
			line.left = line.items[0].x;
			line.right = Math.max(...line.items.map(i => i.x + Math.max(0, i.w)));
			line.top = line.y + line.h * 0.8;
			line.bottom = line.y - line.h * 0.25;
			line.text = line.items.map(i => i.str).join(' ').replace(/\s+/g, ' ').trim();
		}
		return lines;
	}

	/**
	 * @param {{ x: number, y: number,
	 *           items: {str: string, x: number, y: number, w: number, h: number}[],
	 *           dests?: {name: string, x: number, y: number}[],
	 *           pageBox?: number[], cache?: Map }} input  cache: one Map per page, reused across its targets
	 * @returns {number[]|null} [x1, y1, x2, y2] in PDF user space
	 */
	function findEntryRect(input) {
		let { x, y } = input;
		if (!Number.isFinite(x) || !Number.isFinite(y) || !Array.isArray(input.items)) {
			return null;
		}
		let dests = (input.dests || []).filter(d => Number.isFinite(d.x) && Number.isFinite(d.y));
		let pageBox = input.pageBox || [0, 0, 1e6, 1e6];
		// Some publishers point every target at the page's left edge (x = 0) instead of the entry. Use the start of the
		// first text line below the target then; targets are still compared at their own x (`tx`).
		let tx = x;
		let below = input.items.filter(it => it && typeof it.str === 'string' && it.str.trim()
			&& Number.isFinite(it.x) && Number.isFinite(it.y) && it.y < y - 1 && it.y > y - 30);
		if (below.length && Math.min(...below.map(it => it.x)) > x + 20) {
			let top = Math.max(...below.map(it => it.y));
			x = Math.min(...below.filter(it => Math.abs(it.y - top) < 2).map(it => it.x));
		}

		// The column the entry is in: from just left of the target to just left of the next column's entries.
		let colLeft = x - 12;
		let colRight = pageBox[2];
		for (let d of dests) {
			if (d.x > x + 60 && d.x - 4 < colRight) colRight = d.x - 4;
		}
		// Many targets on a page share a column: the lines of a column are built once per page when the caller
		// passes the same `cache` Map for all targets of that page.
		let cache = input.cache;
		let colKey = Math.round(colLeft) + '|' + Math.round(colRight);
		let col = cache && cache.get(colKey);
		if (!col) {
			let valid = cache && cache.get('items');
			if (!valid) {
				valid = input.items.filter(it => it && typeof it.str === 'string' && it.str.trim()
					&& Number.isFinite(it.x) && Number.isFinite(it.y));
				if (cache) cache.set('items', valid);
			}
			let items = valid.filter(it => it.x >= colLeft && it.x < colRight);
			let colLines = items.length ? buildLines(items) : [];
			col = { lines: colLines, lineH: median(colLines.map(l => l.h)) || 8 };
			if (cache) cache.set(colKey, col);
		}
		let lines = col.lines;
		let lineH = col.lineH;
		if (!lines.length) {
			return null;
		}

		// First line of the entry: the first line whose baseline is below the target point, not far below it.
		// The destination sits at the top of the entry's first line (LaTeX: ~8 pt above its baseline, InDesign: ~10 pt),
		// so the previous entry's last baseline can be level with it. Require the baseline clearly below the point.
		let start = lines.findIndex(l => l.y < y - 0.25 * lineH);
		if (start < 0 || lines[start].top < y - 2.5 * lineH) {
			return null;
		}
		let first = lines[start];

		// Only bibliography entries: a named destination that looks like one, or a numbered label.
		let owners = dests.filter(d => Math.abs(d.x - tx) < 1 && Math.abs(d.y - y) < 1);
		let own = owners.find(d => CITE_NAME_RE.test(d.name)) || owners[0];
		if (owners.length && owners.every(d => NON_CITE_NAME_RE.test(d.name))) {
			return null; // a section heading, list item, caption, ... that happens to start with a number
		}
		let numbered = LABEL_RE.test(first.text);
		let citeNamed = !!(own && CITE_NAME_RE.test(own.name));

		// The next entry in the same column starts at the next destination below this one. A destination above the
		// first line's baseline is this entry's own (the target point may be given from a little higher up).
		let nextY = null;
		for (let d of dests) {
			if (Math.abs(d.x - tx) < 40 && d.y < Math.min(y - 1, first.y) && (nextY === null || d.y > nextY)
				&& !NON_CITE_NAME_RE.test(d.name || '')) nextY = d.y; // list items, sections, ... never start an entry
		}
		// Author-year lists use a hanging indent: continuation lines are indented, the next entry is not.
		let second = lines[start + 1];
		let hanging = !!second && first.bottom - second.top <= 1.2 * lineH
			&& second.left > first.left + 3 && second.left < first.left + 30
			&& (nextY === null || second.y > nextY - 3);

		let picked = [first];
		let endedAtNext = false;
		for (let i = start + 1; i < lines.length && picked.length < MAX_LINES; i++) {
			let line = lines[i];
			let prev = picked[picked.length - 1];
			if (prev.bottom - line.top > 1.2 * lineH) break; // paragraph gap
			if (nextY !== null && line.y < nextY - 3) { // next cited entry
				endedAtNext = true;
				break;
			}
			// The next entry may have no destination of its own (never cited): its label or indent also ends this one.
			if (numbered && LABEL_RE.test(line.text) && line.left <= first.left + 1.5) break;
			if (!numbered && line.left <= first.left + 1.5 && (hanging || nextY === null)) break;
			if (line.left < first.left - 1.5) break;
			picked.push(line);
		}

		// Only bibliography entries: a numbered label, a cite-like destination name, or (for unnamed author-year
		// lists, e.g. ACL proceedings' "PAX@..." links) an entry starting at the target with a hanging indent, or a
		// one-line entry that ends exactly where the next of several targets in this column starts.
		if (!numbered && !citeNamed) {
			let startsAtTarget = first.left >= x - 2 && first.left <= x + 12;
			let columnTargets = new Set(dests.filter(d => Math.abs(d.x - tx) < 1).map(d => Math.round(d.y))).size;
			// Headings ("B  Details of ..." wrapping under its title) are set larger than the page's usual text.
			let bodySized = first.h <= lineH * 1.05;
			if (!startsAtTarget || !bodySized || !(hanging || (endedAtNext && picked.length === 1 && columnTargets >= 3))) {
				return null;
			}
		}

		let x1 = Math.min(...picked.map(l => l.left)) - 1.5;
		let x2 = Math.max(...picked.map(l => l.right)) + 1.5;
		let y1 = Math.min(...picked.map(l => l.bottom)) - 0.5;
		let y2 = Math.max(...picked.map(l => l.top)) + 1;
		if (x2 - x1 < 5 || y2 - y1 < 5) {
			return null;
		}
		return [x1, y1, x2, y2];
	}

	return { findEntryRect, buildLines, LABEL_RE, CITE_NAME_RE, NON_CITE_NAME_RE };
});
