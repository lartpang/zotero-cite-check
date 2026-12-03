// Vendored from zotero-ref-peek 0.8.11 (a249c6b) by scripts/sync-ref-peek.mjs. Do not edit here.
/* Ref Peek: back-references. Pure geometry and text helpers (no Zotero/Gecko dependencies, tested with `node --test`).
 * In Zotero it is loaded into the bootstrap scope as `RefPeekBackref`.
 *
 * For every bibliography entry, the places in the text that cite it ("sites") are collected from the PDF links and
 * from the citations Zotero recognised. These helpers group the sites by entry, leave out entries (or whole papers) that
 * already link back on their own (biblatex/hyperref "backref": "Cited on page 3", "↑"), and lay out the badge next to an
 * entry.
 *
 * Coordinates are PDF user space (origin bottom-left, y grows upwards): rect = [x0, y0, x1, y1]. */
(function (root, factory) {
	if (typeof module === 'object' && module.exports) {
		module.exports = factory();
	}
	else {
		root.RefPeekBackref = factory();
	}
})(this, function () {
	'use strict';

	// A paper links back on its own when at least this many entries (or this share of them) do.
	const OWN_MIN = 2;
	const OWN_SHARE = 0.2;

	function area(r) {
		return Math.max(0, r[2] - r[0]) * Math.max(0, r[3] - r[1]);
	}

	function intersection(a, b) {
		return Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0])) * Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]));
	}

	function union(rects) {
		return [Math.min(...rects.map(r => r[0])), Math.min(...rects.map(r => r[1])),
			Math.max(...rects.map(r => r[2])), Math.max(...rects.map(r => r[3]))];
	}

	/**
	 * The rectangle of an entry from the line rectangles of its text: the first line and the lines right below it in
	 * the same column. A reference that continues in the next column (or page) must not cover the whole column.
	 */
	function entryRect(rects) {
		if (!rects.length) return null;
		let out = rects[0].slice();
		for (let k = 1; k < rects.length; k++) {
			let r = rects[k];
			let overlapX = Math.min(out[2], r[2]) - Math.max(out[0], r[0]);
			if (overlapX < 0.5 * Math.min(out[2] - out[0], r[2] - r[0]) || r[3] > out[1] + 2 || out[1] - r[3] > 20) break;
			out = union([out, r]);
		}
		return out;
	}

	function center(r) {
		return [(r[0] + r[2]) / 2, (r[1] + r[3]) / 2];
	}

	function inside(p, r, pad) {
		pad = pad || 0;
		return p[0] >= r[0] - pad && p[0] <= r[2] + pad && p[1] >= r[1] - pad && p[1] <= r[3] + pad;
	}

	/**
	 * The same bibliography entry found twice (from a PDF link: the whole entry with its label; from Zotero: the lines
	 * of the reference text): mostly overlapping, or starting on the same first line.
	 */
	function sameEntry(a, b) {
		if (a.pageIndex !== b.pageIndex) return false;
		let small = Math.min(area(a.rect), area(b.rect));
		if (small > 0 && intersection(a.rect, b.rect) > 0.5 * small) return true;
		return Math.abs(a.rect[3] - b.rect[3]) < 3 && Math.abs(a.rect[0] - b.rect[0]) < 25;
	}

	/** Two sites that are one citation ("Fisch" + "2002", two links of one line): same page, same line, close by. */
	function sameSite(a, b) {
		if (a.pageIndex !== b.pageIndex) return false;
		for (let r of a.rects) {
			for (let q of b.rects) {
				let overlapY = Math.min(r[3], q[3]) - Math.max(r[1], q[1]);
				let gap = Math.max(q[0] - r[2], r[0] - q[2]);
				if (overlapY > 0.5 * Math.min(r[3] - r[1], q[3] - q[1]) && gap < 30) return true;
				// "Mi-" at the end of a line, "crosoft" at the start of the next: one citation.
				let [up, down] = r[3] > q[3] ? [r, q] : [q, r];
				let lh = Math.max(up[3] - up[1], down[3] - down[1]);
				if (up[1] - down[3] > -0.5 * lh && up[1] - down[3] < 0.8 * lh && down[0] < up[0] - 40) return true;
			}
		}
		return false;
	}

	/**
	 * Groups sites by entry. `found`: [{ entry: { pageIndex, rect }, site: { pageIndex, rects, column? } }] (column: 0 for
	 * the left half of the page, 1 for the right half; orders two-column pages).
	 * Returns [{ pageIndex, rect, sites: [{ pageIndex, rects }] }], sites in reading order. A site inside the
	 * bibliography itself ("see also [3]" in another entry) is no place to jump back to and is left out.
	 */
	function groupSites(found) {
		let entries = [];
		for (let f of found) {
			let e = entries.find(x => sameEntry(x, f.entry));
			if (!e) {
				e = { pageIndex: f.entry.pageIndex, rect: f.entry.rect.slice(), sites: [] };
				entries.push(e);
			}
			else if (area(f.entry.rect) > area(e.rect) && intersection(e.rect, f.entry.rect) > 0.5 * area(e.rect)) {
				e.rect = f.entry.rect.slice(); // the larger find of the same entry (the label is part of it)
			}
			let s = e.sites.find(x => sameSite(x, f.site));
			if (s) s.rects = mergeRects(s.rects, f.site.rects);
			else e.sites.push({ pageIndex: f.site.pageIndex, rects: f.site.rects.map(r => r.slice()), column: f.site.column || 0 });
		}
		let inBib = (s) => entries.some(e => e.pageIndex === s.pageIndex && s.rects.some(r => inside(center(r), e.rect, 1)));
		for (let e of entries) {
			e.sites = e.sites.filter(s => !inBib(s));
			e.sites.sort(readingOrder);
		}
		return entries.filter(e => e.sites.length);
	}

	function mergeRects(a, b) {
		let out = a.map(r => r.slice());
		for (let q of b) {
			let line = out.find(r => Math.min(r[3], q[3]) - Math.max(r[1], q[1]) > 0.5 * Math.min(r[3] - r[1], q[3] - q[1]));
			if (line) Object.assign(line, union([line, q]));
			else out.push(q.slice());
		}
		return out;
	}

	/** Page, then column (left half first), then top to bottom. */
	function readingOrder(a, b) {
		if (a.pageIndex !== b.pageIndex) return a.pageIndex - b.pageIndex;
		let ra = a.rects[0], rb = b.rects[0];
		let ca = a.column || 0, cb = b.column || 0;
		if (ca !== cb) return ca - cb;
		return rb[3] - ra[3] || ra[0] - rb[0];
	}

	/**
	 * Entries that link back on their own: a PDF link inside the entry that goes to an earlier page ("Cited on
	 * page 3", "↑", "pp. 2, 5"). `links`: [{ pageIndex, rects, destPageIndex }], the internal links of the entry pages.
	 */
	function ownBackref(entry, links) {
		return links.some(l => l.pageIndex === entry.pageIndex && l.destPageIndex < entry.pageIndex
			&& l.rects.some(r => inside(center(r), entry.rect, 1)));
	}

	/** True when the paper has back-references of its own: then none are added at all. */
	function paperLinksBack(entries, links) {
		let own = entries.filter(e => ownBackref(e, links)).length;
		return own >= OWN_MIN && own >= OWN_SHARE * entries.length;
	}

	/** Visual lines of the characters inside a rectangle: [{ left, right, top, bottom }], top to bottom. */
	function linesIn(chars, rect) {
		let lines = [];
		for (let ch of chars || []) {
			let r = ch && ch.rect;
			if (!r || !/\S/.test(ch.c || '') || !inside(center(r), rect)) continue;
			let line = lines.find(l => Math.min(l.top, r[3]) - Math.max(l.bottom, r[1]) > 0.5 * Math.min(l.top - l.bottom, r[3] - r[1]));
			if (line) {
				line.left = Math.min(line.left, r[0]);
				line.right = Math.max(line.right, r[2]);
				line.top = Math.max(line.top, r[3]);
				line.bottom = Math.min(line.bottom, r[1]);
			}
			else {
				lines.push({ left: r[0], right: r[2], top: r[3], bottom: r[1] });
			}
		}
		return lines.sort((a, b) => b.top - a.top);
	}

	/**
	 * Line rectangles of a run of characters in reading order (a reference that starts at the bottom of one column and
	 * goes on at the top of the next keeps its first line first): [x0, y0, x1, y1] per line.
	 */
	function charLines(chars) {
		let out = [];
		let cur = null;
		for (let ch of chars || []) {
			let r = ch && ch.rect;
			if (!r || !/\S/.test(ch.c || '')) continue;
			let sameLine = cur && Math.min(cur[3], r[3]) - Math.max(cur[1], r[1]) > 0.5 * Math.min(cur[3] - cur[1], r[3] - r[1])
				&& r[0] >= cur[0] - 1;
			if (sameLine) cur = union([cur, r]);
			else {
				if (cur) out.push(cur);
				cur = r.slice();
			}
		}
		if (cur) out.push(cur);
		return out;
	}

	/**
	 * Which margin an entry's badge goes in: 'l' or 'r'. An entry wider than half the page is in a single-column list
	 * (left); otherwise the half of the page its middle is in.
	 */
	function sideOf(rect, pageBox) {
		let w = pageBox[2] - pageBox[0];
		if (rect[2] - rect[0] > 0.5 * w) return 'l';
		return (rect[0] + rect[2]) / 2 < (pageBox[0] + pageBox[2]) / 2 ? 'l' : 'r';
	}

	const MAX_BRACKET_RANGE = 30;

	/**
	 * Numbered citations written in the text ("[3]", "[8, 9]", "[4–6]", "[2,10-14]") whose numbers are all entries of a
	 * reference list labelled "[n]" (`labels`: the numbers it has). For the citations neither the PDF links nor
	 * Zotero recognised. Returns [{ nums, rects }] (rects: one per line of the citation).
	 */
	function bracketCitations(chars, labels) {
		let text = '';
		let at = [];
		for (let k = 0; k < (chars || []).length; k++) {
			let ch = chars[k];
			if (!ch) continue;
			for (let x of ch.c || '') {
				text += x;
				at.push(k);
			}
			if (ch.spaceAfter || ch.lineBreakAfter) {
				text += ' ';
				at.push(k);
			}
		}
		let out = [];
		let re = /\[\s*(\d{1,4}(?:\s*[,;\u2013\u2014-]\s*\d{1,4})*)\s*\]/g;
		let m;
		while ((m = re.exec(text))) {
			let nums = [];
			let ok = true;
			for (let part of m[1].split(/\s*[,;]\s*/)) {
				let r = /^(\d+)\s*[\u2013\u2014-]\s*(\d+)$/.exec(part);
				if (r) {
					let a = Number(r[1]), b = Number(r[2]);
					if (b < a || b - a > MAX_BRACKET_RANGE) {
						ok = false;
						break;
					}
					for (let n = a; n <= b; n++) nums.push(n);
				}
				else nums.push(Number(part));
			}
			if (!ok || !nums.length || !nums.every(n => labels.has(n))) continue;
			let from = at[m.index], to = at[m.index + m[0].length - 1];
			let rects = charLines(chars.slice(from, to + 1));
			if (rects.length) out.push({ nums: [...new Set(nums)], rects });
		}
		return out;
	}

	/**
	 * Entries of a "[n]" list found by their labels at the start of a line, for the numbers in `wanted`: each runs from its
	 * label line to the line before the next label (in reading order). Returns Map(n → rect).
	 */
	function labelledEntries(chars, wanted) {
		let out = new Map();
		let starts = [];
		let lineStart = true;
		for (let k = 0; k < (chars || []).length; k++) {
			let ch = chars[k];
			if (!ch) continue;
			if (lineStart && ch.c === '[') {
				let t = '';
				for (let j = k; j < chars.length && j < k + 7 && chars[j]; j++) {
					t += chars[j].c || '';
					if (chars[j].c === ']' || chars[j].lineBreakAfter) break;
				}
				let m = /^\[(\d{1,4})\]$/.exec(t);
				if (m) starts.push({ k, n: Number(m[1]) });
			}
			lineStart = !!ch.lineBreakAfter;
		}
		starts.forEach((st, i) => {
			if (!wanted.has(st.n) || out.has(st.n)) return;
			let end = i + 1 < starts.length ? starts[i + 1].k : chars.length;
			let rect = entryRect(charLines(chars.slice(st.k, end)));
			if (rect) out.set(st.n, rect);
		});
		return out;
	}

	/**
	 * Lays out the badge of an entry cited at `n` places (PDF units): one chip per place, numbered 1 to n, with a gap
	 * between chips so that a click never lands on the wrong one. Returns { rows: [{ x, top, w, h }] (the extent of
	 * each row of chips), parts: [{ label, index, x0, x1, top, h }] (one per chip; index: the place it jumps to), fs }. Each chip leaves room on its left for the return arrow.
	 *
	 * Always in the same place: the outer margin, level with the entry's first line (left of an entry in the left half of
	 * the page or in a single-column list, right of one in the right half), so the badges of a column line up like
	 * margin notes. `column` ({ left, right }, optional) is the edge of the whole column of entries on this page, which
	 * they line up against. Too many chips for one row: several rows in the margin, going down along the entry. Only
	 * when the margin cannot take even one chip does the badge go after the entry's last line.
	 */
	function layoutBadge(chars, rect, pageBox, n, column) {
		let lines = linesIn(chars, rect);
		let first = lines[0] || { left: rect[0], right: rect[2], top: rect[3], bottom: rect[3] - 9 };
		let last = lines[lines.length - 1] || first;
		let lh = Math.min(11, Math.max(6, first.top - first.bottom));
		let h = lh * 0.86;
		let fs = h * 0.64;
		let gap = h * 0.42;
		let chips = [];
		for (let k = 0; k < Math.max(1, n); k++) {
			let digits = String(k + 1).length;
			chips.push({ label: String(k + 1), index: k, w: Math.max(h * 1.25, h * (0.76 + 0.4 * digits)) }); // room for the arrow on the left
		}
		let widthOf = list => list.reduce((a, q) => a + q.w, 0) + gap * Math.max(0, list.length - 1);
		let one = widthOf(chips);
		let right = Math.max(rect[2], ...lines.map(l => l.right));
		let left = Math.min(rect[0], first.left);
		let leftHalf = sideOf([left, rect[1], right, rect[3]], pageBox) === 'l';
		if (column && leftHalf && column.left < left) left = column.left;
		if (column && !leftHalf && column.right > right) right = column.right;
		let margin = (leftHalf ? left - pageBox[0] : pageBox[2] - right) - 4 - 10; // 4 from the text, 10 from the page edge
		// Chips sit centred on the first line.
		let lineTop = (l) => l.top - (Math.min(11, Math.max(6, l.top - l.bottom)) - h) / 2;
		let rowsOf = (lists, x, top, alignRight) => {
			let rows = [], parts = [];
			lists.forEach((list, r) => {
				let w = widthOf(list);
				let rx = alignRight ? x - w : x;
				let rt = top - r * h * 1.3;
				rows.push({ x: rx, top: rt, w, h });
				let px = rx;
				for (let q of list) {
					parts.push({ label: q.label, index: q.index, x0: px, x1: px + q.w, top: rt, h });
					px += q.w + gap;
				}
			});
			return { rows, parts, fs };
		};
		let mx = leftHalf ? left - 4 : right + 4; // the edge next to the text
		if (one <= margin) return rowsOf([chips], mx, lineTop(first), leftHalf);
		if (margin >= chips[0].w) {
			let lists = [[]];
			let used = 0;
			for (let q of chips) {
				let need = (lists[lists.length - 1].length ? gap : 0) + q.w;
				if (lists[lists.length - 1].length && used + need > margin) {
					lists.push([]);
					used = 0;
					need = q.w;
				}
				lists[lists.length - 1].push(q);
				used += need;
			}
			return rowsOf(lists, mx, lineTop(first), leftHalf);
		}
		return rowsOf([chips], last.right + 4, lineTop(last), false);
	}

	/**
	 * The pages of the reference list: pages where Zotero found the entries of its reference list (`refPages`), pages
	 * with at least 3 entries, and a page right after such a page that has entries too (the list goes on). Entries
	 * elsewhere are a section heading, a footnote or a caption that a link happens to point at ("Section 2" → "2.
	 * Related Work"). Null when there is no such page (then nothing is left out).
	 */
	function bibliographyPages(entries, refPages) {
		let count = new Map();
		for (let e of entries) count.set(e.pageIndex, (count.get(e.pageIndex) || 0) + 1);
		let pages = new Set(refPages || []);
		for (let [p, n] of count) if (n >= 3) pages.add(p);
		if (!pages.size) return null;
		for (let p of [...pages].sort((a, b) => a - b)) {
			for (let q = p + 1; count.has(q) && !pages.has(q); q++) pages.add(q);
		}
		return pages;
	}

	// A link right after one of these words is a cross-reference ("Section 2", "Fig. 3", "Appendix A"), not a citation.
	const CROSS_REF_RE = /(?:^|[^A-Za-z])(?:sections?|sec(?:s|t)?\.?|§|chapters?|ch\.|figures?|figs?\.|tables?|tabs?\.|appendi(?:x|ces)|app\.|equations?|eqs?\.|algorithms?|alg\.|theorems?|thm\.|lemmas?|definitions?|def\.|propositions?|corollar(?:y|ies)|examples?|listings?|lines?|steps?|footnotes?|parts?|panels?)[\s~\u00a0]*\(?$/i;

	/** True when the text right before the characters inside `rects` names a section, figure, table, .... */
	function isCrossRef(chars, rects) {
		let lo = -1;
		for (let k = 0; k < (chars || []).length; k++) {
			let r = chars[k] && chars[k].rect;
			if (r && /\S/.test(chars[k].c || '') && rects.some(q => inside(center(r), q, 0.5))) {
				lo = k;
				break;
			}
		}
		if (lo < 0) return false;
		let before = '';
		for (let k = Math.max(0, lo - 30); k < lo; k++) {
			let ch = chars[k];
			if (!ch) continue;
			before += (ch.c || '') + (ch.spaceAfter || ch.lineBreakAfter ? ' ' : '');
		}
		return CROSS_REF_RE.test(before);
	}

	/**
	 * Badges of one page that would overlap (an entry cited many times, its chips wrapped into rows reaching the next
	 * entry's badge): each one is moved down below the ones above it in the same margin. Changes `items` in place.
	 */
	function separateBadges(items) {
		let extent = (it) => {
			let xs = it.rows.map(r => [r.x, r.x + r.w]);
			return { x0: Math.min(...xs.map(x => x[0])), x1: Math.max(...xs.map(x => x[1])),
				top: Math.max(...it.rows.map(r => r.top)), bottom: Math.min(...it.rows.map(r => r.top - r.h)) };
		};
		let done = [];
		for (let it of items.slice().sort((a, b) => extent(b).top - extent(a).top)) {
			let e = extent(it);
			let gap = 0.3 * (it.rows[0] ? it.rows[0].h : 0);
			let limit = Infinity;
			for (let d of done) {
				let o = extent(d);
				if (Math.min(o.x1, e.x1) > Math.max(o.x0, e.x0)) limit = Math.min(limit, o.bottom - gap);
			}
			if (e.top > limit) {
				let shift = e.top - limit;
				for (let r of it.rows) r.top -= shift;
				for (let q of it.parts) q.top -= shift;
			}
			done.push(it);
		}
		return items;
	}

	return { separateBadges, sideOf, bracketCitations, labelledEntries, charLines, bibliographyPages, isCrossRef, entryRect, sameEntry, sameSite, groupSites, ownBackref, paperLinksBack, linesIn, layoutBadge, union, readingOrder };
});
