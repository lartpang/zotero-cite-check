// Vendored from zotero-ref-peek 0.8.11 (a249c6b) by scripts/sync-ref-peek.mjs. Do not edit here.
/* Ref Peek: compressed numeric citation ranges such as "[3–7]" or a superscript "3–7". Pure text/geometry helpers,
 * no Zotero/Gecko dependencies (tested with `node --test`). In Zotero it is loaded as `RefPeekRange`.
 *
 * In such a range the PDF usually links only the two ends ("3" and "7"), so hovering or clicking either one would show
 * a single entry. `findRange` looks at the characters around a link and reports the range it belongs to; the caller
 * then finds the entries in between in the bibliography and checks them against their labels.
 *
 * `chars` are Zotero's structured page characters (pdfDocument.getPageData: { c, rect, fontSize, lineBreakAfter }),
 * rectangles in PDF user space. */
(function (root, factory) {
	if (typeof module === 'object' && module.exports) {
		module.exports = factory();
	}
	else {
		root.RefPeekRange = factory();
	}
})(this, function () {
	'use strict';

	const MAX_RANGE = 30; // entries in one range
	const MAX_SCAN = 48; // characters to look at on each side of the link
	const DASH_RE = /[-‐‑‒–—−]/;
	const GROUP_CHAR_RE = /[0-9,;\s\-‐‑‒–—−]/;
	const OPEN = '[(';
	const CLOSE = '])';
	// "[12]", "(12)", "12." or "12)" at the start of an entry.
	const ENTRY_LABEL_RE = /^\s*(?:\[\s*(\d{1,4})\s*\]|\(\s*(\d{1,4})\s*\)|(\d{1,4})\s*[.)](?!\d))/;

	function center(r) {
		return [(r[0] + r[2]) / 2, (r[1] + r[3]) / 2];
	}

	function inside(pt, r, pad) {
		return pt[0] >= Math.min(r[0], r[2]) - pad && pt[0] <= Math.max(r[0], r[2]) + pad
			&& pt[1] >= Math.min(r[1], r[3]) - pad && pt[1] <= Math.max(r[1], r[3]) + pad;
	}

	function sizeOf(ch) {
		if (Number.isFinite(ch.fontSize) && ch.fontSize > 0) return ch.fontSize;
		let r = ch.rect;
		return r ? Math.abs(r[3] - r[1]) : 0;
	}

	/** Same text run as the link: similar font size (superscripts are smaller than body text). */
	function similar(a, b) {
		let sa = sizeOf(a), sb = sizeOf(b);
		return !sa || !sb || Math.abs(sa - sb) <= 0.15 * Math.max(sa, sb);
	}

	/**
	 * The range a link belongs to, or null.
	 * @param {{c: string, rect: number[], fontSize?: number, lineBreakAfter?: boolean}[]} chars  one page
	 * @param {number[][]} linkRects  the link's own rectangles on that page
	 * @returns {{from: number, to: number, fromSpan: number[], toSpan: number[], linked: string}|null}
	 *   fromSpan/toSpan: [first, last] char indices of the two numbers; linked: 'from', 'to' or 'both'
	 */
	function findRange(chars, linkRects) {
		if (!chars || !chars.length || !linkRects || !linkRects.length) return null;
		let lo = -1, hi = -1;
		for (let i = 0; i < chars.length; i++) {
			let ch = chars[i];
			if (!ch || !ch.rect || !/\S/.test(ch.c || '')) continue;
			let pt = center(ch.rect);
			if (linkRects.some(r => inside(pt, r, 0.5))) {
				if (lo < 0) lo = i;
				hi = i;
			}
		}
		if (lo < 0 || hi - lo > MAX_SCAN) return null;
		let base = chars[lo];

		// Grow to the brackets (or, for superscripts, to the first character that is not part of the group).
		let start = lo, end = hi;
		for (let k = lo - 1; k >= 0 && lo - k <= MAX_SCAN; k--) {
			let ch = chars[k];
			if (!ch || ch.lineBreakAfter) break;
			let c = ch.c || '';
			if (OPEN.includes(c)) break;
			if (!GROUP_CHAR_RE.test(c) || !similar(ch, base)) break;
			start = k;
		}
		for (let k = hi + 1; k < chars.length && k - hi <= MAX_SCAN; k++) {
			let prev = chars[k - 1];
			if (prev && prev.lineBreakAfter) break;
			let ch = chars[k];
			if (!ch) break;
			let c = ch.c || '';
			if (CLOSE.includes(c)) break;
			if (!GROUP_CHAR_RE.test(c) || !similar(ch, base)) break;
			end = k;
		}

		// Split the group into tokens at "," and ";" and find the "a–b" token the link is in.
		let tokens = [];
		let cur = [];
		for (let i = start; i <= end; i++) {
			let c = chars[i].c || '';
			if (c === ',' || c === ';') {
				tokens.push(cur);
				cur = [];
			}
			else if (/\S/.test(c)) {
				cur.push(i);
			}
		}
		tokens.push(cur);
		let found = null;
		for (let tok of tokens) {
			if (!tok.length || tok[tok.length - 1] < lo || tok[0] > hi) continue;
			let text = tok.map(i => chars[i].c).join('');
			let m = /^(\d{1,4})([-‐‑‒–—−])(\d{1,4})$/.exec(text);
			if (!m) continue;
			if (found) return null; // the link covers two ranges: ambiguous
			let a = Number(m[1]), b = Number(m[3]);
			if (!(b > a) || b - a + 1 > MAX_RANGE) return null;
			let fromSpan = [tok[0], tok[m[1].length - 1]];
			let toSpan = [tok[m[1].length + 1], tok[tok.length - 1]];
			let hitsFrom = fromSpan[1] >= lo && fromSpan[0] <= hi;
			let hitsTo = toSpan[1] >= lo && toSpan[0] <= hi;
			if (!hitsFrom && !hitsTo) continue; // only the dash is inside the link
			found = { from: a, to: b, fromSpan, toSpan, linked: hitsFrom && hitsTo ? 'both' : hitsFrom ? 'from' : 'to' };
		}
		return found || bracketedRange(chars, start, end, tokens, lo, hi);
	}

	/** IEEE style: "[3]–[7]", each end in its own brackets. The link is on one of the two numbers. */
	function bracketedRange(chars, start, end, tokens, lo, hi) {
		let own = tokens.filter(t => t.length);
		if (own.length !== 1) return null;
		let tok = own[0];
		let text = tok.map(i => chars[i].c).join('');
		if (!/^\d{1,4}$/.test(text) || tok[0] < lo - 1 || tok[tok.length - 1] > hi + 1) return null;
		let c = i => (chars[i] && chars[i].c) || '';
		let breakAt = i => !!(chars[i] && chars[i].lineBreakAfter);
		let skip = (i, step) => {
			while (chars[i] && /\s/.test(c(i))) i += step;
			return i;
		};
		// Number before or after: "[a]" <dash> "[b]".
		let readNumber = (i, step) => { // from a bracket inwards
			let idx = [];
			for (let k = i; chars[k] && /\d/.test(c(k)) && idx.length < 4; k += step) idx.push(k);
			return idx.length ? (step > 0 ? idx : idx.reverse()) : null;
		};
		let span = n => [n[0], n[n.length - 1]];
		let num = n => Number(n.map(i => c(i)).join(''));
		let finish = (a, b, linked) => {
			let from = num(a), to = num(b);
			if (!(to > from) || to - from + 1 > MAX_RANGE) return null;
			return { from, to, fromSpan: span(a), toSpan: span(b), linked };
		};
		// This number is the start: "[a]–[b]"
		if (c(end + 1) === ']' && !breakAt(end + 1)) {
			let d = skip(end + 2, 1);
			if (DASH_RE.test(c(d)) && !breakAt(d)) {
				let o = skip(d + 1, 1);
				let b = c(o) === '[' ? readNumber(o + 1, 1) : null;
				if (b && c(b[b.length - 1] + 1) === ']') return finish(tok, b, 'from');
			}
		}
		// This number is the end
		if (c(start - 1) === '[' && !breakAt(start - 2)) {
			let d = skip(start - 2, -1);
			if (DASH_RE.test(c(d)) && !breakAt(d - 1)) {
				let cl = skip(d - 1, -1);
				let a = c(cl) === ']' ? readNumber(cl - 1, -1) : null;
				if (a && c(a[0] - 1) === '[') return finish(a, tok, 'to');
			}
		}
		return null;
	}

	/** The number of an entry's label ("[12]", "12.") from the page characters inside its rectangle, or null. */
	function labelIn(chars, rect) {
		let text = '';
		for (let i = 0; i < chars.length && text.length < 12; i++) {
			let ch = chars[i];
			if (!ch || !ch.rect) continue;
			if (!inside(center(ch.rect), rect, 0)) {
				if (text) break; // the label is at the start of the entry, in one run
				continue;
			}
			text += ch.c || '';
			if (ch.spaceAfter) text += ' ';
		}
		let m = ENTRY_LABEL_RE.exec(text);
		if (!m) return null;
		return Number(m[1] || m[2] || m[3]);
	}

	/**
	 * Entry rectangles of one page in reading order: columns left to right (entries whose left edges are within
	 * 30 pt share a column), top to bottom within a column.
	 */
	function orderEntries(rects) {
		let cols = [];
		for (let r of rects) {
			let col = cols.find(c => Math.abs(c.x - r[0]) < 30);
			if (!col) {
				col = { x: r[0], rects: [] };
				cols.push(col);
			}
			col.rects.push(r);
		}
		cols.sort((a, b) => a.x - b.x);
		let out = [];
		for (let c of cols) {
			c.rects.sort((a, b) => b[3] - a[3]);
			out.push(...c.rects);
		}
		return out;
	}

	/** Columns of a bibliography page from its targets' x positions: [{ x }] left to right. */
	function columnsOf(dests) {
		let cols = [];
		for (let d of dests || []) {
			if (!Number.isFinite(d.x)) continue;
			let col = cols.find(c => Math.abs(c.x - d.x) < 30);
			if (!col) cols.push({ x: d.x });
			else col.x = Math.min(col.x, d.x);
		}
		return cols.sort((a, b) => a.x - b.x);
	}

	/**
	 * The entries of a numbered range, read from the bibliography text: from the first entry down its column, then
	 * the next column, then the next page. Entries in between often have no link target of their own, so they are
	 * found as text; every one must carry the expected label. Returns [{ pageIndex, rect }] or null.
	 * @param {{ from: number, to: number, start: { pageIndex: number, rect: number[], x: number }, lastPage: number,
	 *           page: (pageIndex: number) => Promise<{ items, dests, pageBox, chars, cache }|null>,
	 *           findEntry: (input: object) => number[]|null }} input  findEntry: RefPeekEntry.findEntryRect
	 */
	async function collectRange(input) {
		let { from, to, start, page, findEntry } = input;
		let n = to - from + 1;
		let pageIndex = start.pageIndex;
		let pg = await page(pageIndex);
		if (!pg || labelIn(pg.chars, start.rect) !== from) return null;
		let list = [{ pageIndex, rect: start.rect.slice() }];
		let x = start.x;
		let cur = start.rect;
		let find = (y) => findEntry({ x, y, items: pg.items, dests: pg.dests, pageBox: pg.pageBox, cache: pg.cache });
		while (list.length < n) {
			let expected = from + list.length;
			// Next entry below the current one in the same column.
			let r = find(cur[1]);
			if (r && labelIn(pg.chars, r) === expected) {
				list.push({ pageIndex, rect: r });
				cur = r;
				continue;
			}
			// Otherwise it starts a column further right (the page may also hold targets of figures or sections, so
			// each candidate column is tried), or a column of the next page.
			let scan = (colX) => {
				let fx = (y) => findEntry({ x: colX, y, items: pg.items, dests: pg.dests, pageBox: pg.pageBox, cache: pg.cache });
				let y = pg.pageBox[3];
				for (let i = 0; i < 80 && y > pg.pageBox[1]; i++) {
					let e = fx(y);
					let label = e ? labelIn(pg.chars, e) : null;
					if (label === expected) return e;
					if (label !== null && label > expected) return null;
					y = e ? Math.min(e[1], y - 2) : y - 6;
				}
				return null;
			};
			let got = null;
			for (let col of columnsOf(pg.dests).filter(c => c.x > x + 60).slice(0, 6)) {
				if ((got = scan(col.x))) {
					x = col.x;
					break;
				}
			}
			if (!got) {
				if (++pageIndex > input.lastPage) return null;
				pg = await page(pageIndex);
				for (let col of pg ? columnsOf(pg.dests).slice(0, 6) : []) {
					if ((got = scan(col.x))) {
						x = col.x;
						break;
					}
				}
			}
			if (!got) return null;
			list.push({ pageIndex, rect: got });
			cur = got;
		}
		return list;
	}

	// Text allowed between two parts of one author-year citation: "Fisch, 2002", "Fisch (2002", "Zhang et al., 2010",
	// "Dai and Lin", "Smith & Lee", "Qwen Team, 2026" (parts are joined only while they still share a target).
	// Up to three words ("et al.", "and Lin", "Team"), never a digit, ";" or ")": those separate two citations.
	const JOIN_RE = /^[\s,(]*(?:[A-Za-z\u00C0-\u024F.&'’\-]+[\s,(]*){0,3}$/;
	const MAX_JOIN_GAP = 24; // characters: "Eulau and Zlomke’s (1999"

	/**
	 * Author-year citations often come in two parts that point to the same entry: natbib/hyperref and ACL link the
	 * name and the year separately, and Zotero's own citation detection may also split "Zhang et al., 2010" into
	 * "Zhang" (any Zhang) and "2010". Finds parts that follow each other in the text with only ", ", " (" or
	 * " et al., " between and that still share a target.
	 * @param {{c: string, rect: number[], lineBreakAfter?: boolean}[]} chars  one page
	 * @param {{ keys: string[], rects: number[][] }[]} parts  keys: the targets (one for a link, the candidate
	 *   references for a citation); parts of different kinds must not share keys
	 * @returns {{ members: number[], keys: string[], rects: number[][] }[]}  groups of 2+ part indices in text order,
	 *   the targets they all share, and one rectangle per line covering the whole citation
	 */
	function joinLinks(chars, parts) {
		if (!chars || !chars.length || !parts || parts.length < 2) return [];
		parts = parts.map(p => (p.keys ? p : { keys: [p.key], rects: p.rects }));
		// Only parts that share a target with another part can join.
		let count = new Map();
		for (let p of parts) for (let k of new Set(p.keys)) count.set(k, (count.get(k) || 0) + 1);
		let check = parts.map((p, i) => i).filter(i => parts[i].keys.some(k => count.get(k) > 1));
		if (check.length < 2) return [];
		// Character span of each such part.
		let spans = new Map();
		for (let k = 0; k < chars.length; k++) {
			let ch = chars[k];
			if (!ch || !ch.rect || !/\S/.test(ch.c || '')) continue;
			let pt = center(ch.rect);
			for (let i of check) {
				if (!parts[i].rects.some(r => inside(pt, r, 0.5))) continue;
				let s = spans.get(i);
				if (!s) spans.set(i, [k, k]);
				else s[1] = k;
			}
		}
		// Text with digits that is neither a year nor a number ("Qwen3", "6-35B-A3B": a model name that matched a
		// reference title) is no part of a citation.
		let order = check.filter((i) => {
			let s = spans.get(i);
			return s && !strayDigits(chars.slice(s[0], s[1] + 1).map(c => (c && c.c) || '').join(''));
		}).sort((a, b) => spans.get(a)[0] - spans.get(b)[0]);
		let groups = [];
		let run = [], shared = null;
		let flush = () => {
			if (run.length > 1) {
				groups.push({ members: run.slice(), keys: [...shared],
					rects: lineRects(chars, spans.get(run[0])[0], spans.get(run[run.length - 1])[1]) });
			}
		};
		for (let i of order) {
			let keys = new Set(parts[i].keys);
			if (run.length) {
				let a = spans.get(run[run.length - 1]), b = spans.get(i);
				let between = '';
				for (let k = a[1] + 1; k < b[0] && between.length <= MAX_JOIN_GAP + 4; k++) {
					between += (chars[k] && chars[k].c) || '';
					if (chars[k] && chars[k].spaceAfter) between += ' ';
				}
				// On one line, or wrapped onto the next one (not a footnote further down the page).
				let ra = chars[a[1]].rect, rb = chars[b[0]].rect;
				let h = Math.max(ra[3] - ra[1], rb[3] - rb[1], 1);
				let near = rb[3] >= ra[1] - 2 * h && rb[1] <= ra[3];
				let common = [...shared].filter(k => keys.has(k));
				// "(" only stands before a year: "Fisch (2002". Not "6-35B-A3B model (Qwen".
				let paren = !between.includes('(') || /^\d/.test((chars[b[0]] && chars[b[0]].c) || '');
				if (b[0] > a[1] && b[0] - a[1] <= MAX_JOIN_GAP && JOIN_RE.test(between) && paren && near && common.length) {
					run.push(i);
					shared = new Set(common);
					continue;
				}
				flush();
			}
			run = [i];
			shared = keys;
		}
		flush();
		return groups;
	}

	/** Characters of a citation: first and last index, and its own text. */
	function spanOf(chars, rects) {
		let lo = -1, hi = -1, own = '';
		for (let k = 0; k < chars.length; k++) {
			let ch = chars[k];
			if (!ch || !ch.rect || !/\S/.test(ch.c || '')) continue;
			if (rects.some(r => inside(center(ch.rect), r, 0.5))) {
				if (lo < 0) lo = k;
				hi = k;
				own += ch.c;
			}
		}
		return { lo, hi, own };
	}

	/** Up to `max` characters of text after index `hi`, with the char index of each text position. */
	function textAfter(chars, hi, max) {
		let text = '';
		let at = [];
		for (let k = hi + 1; k < chars.length && text.length < max; k++) {
			for (let x of (chars[k] && chars[k].c) || '') {
				text += x;
				at.push(k);
			}
			if (chars[k] && (chars[k].spaceAfter || chars[k].lineBreakAfter)) {
				text += ' ';
				at.push(k);
			}
		}
		return { text, at };
	}

	const YEAR_SRC = '(?:19|20)\\d\\d[a-z]?|n\\.\\s?d\\.?|in\\s+press|forthcoming';
	// The rest of the name ("et al.", "and Lin"), an optional "(", then the year(s): "2018", "2018, 2020", "2020a, b",
	// "n.d.", "in press". Never past the end of this citation (";", ")" or a bracket).
	const YEARS_RE = new RegExp('^[^;()\\[\\]]{0,30}?\\(?\\s*\\b((?:' + YEAR_SRC + ')(?:\\s*,\\s*(?:' + YEAR_SRC + '|[a-z]\\b))*)', 'i');
	const ANY_YEAR_RE = /\b(?:19|20)\d\d[a-z]?\b|\bn\.\s?d\.|\bin\s+press\b|\bforthcoming\b/i;

	/** The years written right after a citation: { tests: RegExp[], end } (end: text index after them) or null. */
	function yearsAfter(text) {
		let m = YEARS_RE.exec(text);
		if (!m) return null;
		let tests = [];
		let lastYear = null;
		for (let part of m[1].split(',')) {
			let p = part.trim();
			let y = /^((?:19|20)\d\d)([a-z]?)$/i.exec(p);
			if (y) {
				lastYear = y[1];
				tests.push(new RegExp('\\b' + y[1] + (y[2] ? y[2] : '[a-z]?') + '\\b'));
			}
			else if (/^[a-z]$/i.test(p) && lastYear) { // "2020a, b"
				tests.push(new RegExp('\\b' + lastYear + p + '\\b'));
			}
			else if (/^n\.\s?d/i.test(p)) {
				tests.push(/\bn\.\s?d\./i);
			}
			else if (/^in\s+press/i.test(p)) {
				tests.push(/\bin\s+press\b/i);
			}
			else if (/^forthcoming/i.test(p)) {
				tests.push(/\bforthcoming\b/i);
			}
			else {
				break; // "2018, a study": not a year list any more
			}
		}
		if (!tests.length) return null;
		return { tests, end: m.index + m[0].length, before: m[0].slice(0, m[0].length - m[1].length) };
	}

	/**
	 * A citation that matched several references by name only ("Zhang" -> every Zhang): the year(s) written right after
	 * the name ("Zhang et al., 2018", "Xu et al., 2019a", "Smith (2018, 2020)", "Lee, n.d.") pick the ones that fit.
	 * @param {{c: string, rect: number[]}[]} chars  one page
	 * @param {number[][]} rects  the citation's rectangles
	 * @param {string[]} refTexts  text of each candidate reference
	 * @returns {{ keep: number[], rects: number[][] }|null}  indices of the references to keep (fewer than before,
	 *   at least one) and rectangles that now include the year; null when the year does not narrow them down
	 */
	function narrowByYear(chars, rects, refTexts) {
		if (!chars || !refTexts || !refTexts.length) return null;
		let { lo, hi, own } = spanOf(chars, rects);
		if (lo < 0) return null;
		// A numbered citation ("[15]", "(15)") is complete: "Demarty et al. [15] in 2011" is not "[15] 2011".
		if (!/[A-Za-z\u00C0-\u024F]/.test(own)) return null;
		let { text, at } = textAfter(chars, hi, 48);
		let years = yearsAfter(text);
		if (!years) return null;
		// Drop only references that clearly carry another year; a reference whose text was cut before its year
		// (an entry split over two columns) stays a candidate.
		let exact = refTexts.map(t => years.tests.some(re => re.test(t || '')));
		let keep = [];
		refTexts.forEach((t, i) => {
			if (exact[i] || !ANY_YEAR_RE.test(t || '')) keep.push(i);
		});
		if (!exact.some(Boolean) && !(keep.length && keep.length < refTexts.length)) {
			// No reference has that year. "Westley & Maclean, 1985" for a 1957 entry (a reprint, or a typo in the
			// paper) is still one citation when the co-authors written before the year are in its only reference.
			let names = years.before.match(/\p{Lu}[\p{L}'’\-]+/gu) || [];
			let ref = refTexts.length === 1 ? String(refTexts[0] || '').toLowerCase() : '';
			if (!names.length || !ref || !names.every(n => ref.includes(n.replace(/['’]s$/, '').toLowerCase()))) return null;
			keep = [0];
		}
		let end = at[years.end - 1];
		let first = chars[lo].rect, last = chars[end].rect;
		let h = Math.max(first[3] - first[1], 1);
		// Only when the year is on the same line or wrapped onto the next one.
		if (!(last[3] >= first[1] - 2 * h && last[1] <= first[3])) return null;
		return { keep, rects: lineRects(chars, lo, end) };
	}

	/**
	 * A citation Zotero recognised where there is none, or a name standing on its own. A citation names its year
	 * ("Zhang et al., 2018", "Zhang (2018)", "Lee, n.d.") or, in MLA, its page ("(Smith 12)"). Not citations:
	 *  - a name mentioned in the text without a year ("Lasswell created a graphic ..."), an author under the
	 *    paper's title ("Hamdane¹"), an e-mail line;
	 *  - text with digits that is neither a year nor a number: a model name ("Qwen3", "6-35B-A3B") or chart text.
	 * Kept: "(Bowles and" at the end of a column and "Kiritchenko et al." at the foot of a page (the year follows).
	 * @returns {boolean}  true for such a false citation
	 */
	function nameOnly(chars, rects) {
		if (!chars || !rects || !rects.length) return false;
		let { lo, hi, own } = spanOf(chars, rects);
		if (lo < 0) return false;
		let { text, at } = textAfter(chars, hi, 48);
		if (yearsAfter(text)) return false;
		// With digits: a numeric citation or a year is real; anything else ("Qwen3") is not.
		if (/\d/.test(own)) return strayDigits(own);
		// "(Bowles and" at the end of a column: the rest of the citation (and its year) is elsewhere.
		let k = lo - 1;
		while (k >= 0 && chars[k] && /^\s*$/.test(chars[k].c || '')) k--;
		if (k >= 0 && chars[k] && chars[k].c === '(' && /^\s*(?:and\b|&)/i.test(text)) return false;
		// "Kiritchenko et al." at the foot of a page: "et al." is citation wording, the year comes later.
		if (/^\s*et\s*al\b/i.test(text)) return false;
		// MLA "(Smith 12)", "(Smith 12-15)": a page number in the text's own size, on its baseline. Affiliation marks
		// ("Hamdane¹", "Xu¹,²") are smaller and raised.
		let page = /^[\s,]*(\d{1,4})(?:\s*[-–]\s*\d{1,4})?\s*[);,]/.exec(text);
		if (page) {
			let digit = chars[at[page[0].indexOf(page[1])]];
			let name = chars[hi];
			let size = c => (Number.isFinite(c.fontSize) && c.fontSize > 0 ? c.fontSize : c.rect[3] - c.rect[1]);
			if (digit && digit.rect && size(digit) >= 0.85 * size(name)
				&& digit.rect[1] <= name.rect[1] + 0.25 * (name.rect[3] - name.rect[1])) return false;
		}
		return true;
	}

	/**
	 * The first author's surname and the year(s) of an author-year citation at `rects`: from its own text
	 * ("Tuchman, 1980") or, for a link on the year alone, from the text before it ("Tuchman’s (1980)",
	 * "(Smith & Lee, 1980)"). Returns { name, tests } or null.
	 */
	function nameYearOf(chars, rects) {
		if (!chars || !rects || !rects.length) return null;
		let { lo, hi, own } = spanOf(chars, rects);
		if (lo < 0) return null;
		let inOwn = own.match(/(?:19|20)\d\d[a-z]?/g);
		let years = inOwn
			? { tests: inOwn.map(y => new RegExp('\\b' + y.slice(0, 4) + (y.length > 4 ? y.slice(4) : '[a-z]?') + '\\b')) }
			: yearsAfter(textAfter(chars, hi, 48).text);
		if (!years) return null;
		let cap = /\p{Lu}[\p{L}'’\-]+/gu;
		let words = (own.match(cap) || []).filter(w => !/^(?:And|Et)$/.test(w));
		let name = words[0] || null;
		if (!name) {
			let before = '';
			let bounded = false; // stopped at ";": "(McQuail, 1985; Smith & Lee, 1980)"
			for (let k = lo - 1; k >= 0 && before.length < 40; k--) {
				let c = (chars[k] && chars[k].c) || '';
				if (c === ';' || c === '[' || c === ']') {
					bounded = true;
					break;
				}
				before = c + (chars[k] && (chars[k].spaceAfter || chars[k].lineBreakAfter) ? ' ' : '') + before;
			}
			// Inside the parentheses (or after ";"): the first name. Before them ("Tuchman’s (1980)"): the last one.
			// Never from parentheses that are closed already: "(Lasswell, 1968, p. 62). In 1952".
			let close = before.lastIndexOf(')');
			if (close >= 0) {
				before = before.slice(close + 1);
				bounded = false;
			}
			let open = before.lastIndexOf('(');
			let inside = open >= 0 ? before.slice(open + 1).match(cap) : bounded ? before.match(cap) : null;
			let outside = open >= 0 ? before.slice(0, open).match(cap) : bounded ? null : before.match(cap);
			name = inside && inside.length ? inside[0] : outside && outside.length ? outside[outside.length - 1] : null;
		}
		if (!name) return null;
		return { name: name.replace(/['’]s$/, ''), tests: years.tests };
	}

	/** True when a reference starts with that surname (among its first words) and carries one of the years. */
	function refMatches(text, name, tests) {
		let t = String(text || '');
		let head = t.slice(0, 60).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
		let n = String(name || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
		if (!n || !new RegExp('(^|[^a-z])' + n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '([^a-z]|$)').test(head)) return false;
		return tests.some(re => re.test(t));
	}

	/**
	 * A year standing alone, with no name before it: "construction in 1940 (not 1948)". Zotero (or the publisher's
	 * links) took it for a citation of the reference of that year. A real citation names its authors first
	 * ("Lasswell (1948)", "(McQuail, 1985; Schramm, 1983)", "Meriläinen, 2026, 2024").
	 */
	function orphanYear(chars, rects) {
		if (!chars || !rects || !rects.length) return false;
		let { lo, own } = spanOf(chars, rects);
		if (lo < 0 || !/^\(?(?:19|20)\d\d[a-z]?\)?[,;.]?$/.test(own.replace(/\s+/g, ''))) return false;
		let before = '';
		for (let k = lo - 1; k >= 0 && before.length < 40; k--) {
			let c = (chars[k] && chars[k].c) || '';
			if (c === ';' || c === '[' || c === ']') break;
			let sep = chars[k] && (chars[k].spaceAfter || chars[k].lineBreakAfter) ? ' ' : '';
			before = c + sep + before;
		}
		// At the top of a page (or column) the names may be on the previous one: "… Smith et al." / "(2020)". Unknown.
		if (before.replace(/[\s(]/g, '').length < 6) return false;
		return !/\p{Lu}[\p{L}'’\-]+|et\s*al/u.test(before);
	}

	/** Top of the "Abstract" heading (a line that starts with it) on a page, or null. Above it: title and authors. */
	function abstractTop(chars) {
		if (!chars) return null;
		for (let k = 0; k < chars.length; k++) {
			if (k > 0 && !(chars[k - 1] && chars[k - 1].lineBreakAfter)) continue;
			let w = '';
			for (let j = k; j < chars.length && w.length < 8; j++) w += (chars[j] && chars[j].c) || '';
			if (/^abstract/i.test(w) && chars[k].rect) return chars[k].rect[3];
		}
		return null;
	}

	/** Text with digits that is neither a year ("2018") nor a numeric citation ("12", "3–5", "[12]"): "Qwen3". */
	function strayDigits(own) {
		let t = String(own || '').replace(/\s+/g, '');
		if (!/\d/.test(t)) return false;
		if (/(?:^|[^\d])(?:19|20)\d\d[a-z]?(?:[^\d]|$)/.test(t)) return false;
		// A number in up to two brackets, with the punctuation after it: "[2]", "[2])" ("(Blake and Shiffrar [2])"), "([3]".
		return !/^[\[(]{0,2}\d{1,4}(?:[,\-–—]\d{1,4})*[\])]{0,2}[.,;:]?$/.test(t);
	}

	/** A reference text that stops mid-entry ("..., Jack Urbanek, Arthur"): it does not end like an entry ends. */
	function isCutOff(text) {
		let t = String(text || '').trim();
		return t.length > 0 && !/[.)\]]$/.test(t);
	}

	/** True when `full` is the same entry as `cut`, with more text after it (spaces and hyphens are ignored). */
	function extendsText(cut, full) {
		let norm = s => String(s || '').replace(/[\s\-\u00ad‐]/g, '');
		let a = norm(cut), b = norm(full);
		return a.length > 0 && b.length > a.length + 3 && b.startsWith(a);
	}

	/** One rectangle per text line for the characters from..to. */
	function lineRects(chars, from, to) {
		let out = [];
		let cur = null;
		for (let k = from; k <= to; k++) {
			let r = chars[k] && chars[k].rect;
			if (r) {
				if (cur && (r[1] > cur[3] || r[3] < cur[1])) { // not on the current line
					out.push(cur);
					cur = null;
				}
				cur = cur ? [Math.min(cur[0], r[0]), Math.min(cur[1], r[1]), Math.max(cur[2], r[2]), Math.max(cur[3], r[3])] : r.slice();
			}
			if (chars[k] && chars[k].lineBreakAfter && cur) {
				out.push(cur);
				cur = null;
			}
		}
		if (cur) out.push(cur);
		return out;
	}

	return { findRange, labelIn, orderEntries, columnsOf, collectRange, joinLinks, narrowByYear, nameOnly, nameYearOf, refMatches, orphanYear, abstractTop, isCutOff, extendsText, MAX_RANGE, DASH_RE };
});
