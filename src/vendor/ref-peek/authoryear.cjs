// Vendored from zotero-ref-peek 0.8.11 (a249c6b) by scripts/sync-ref-peek.mjs. Do not edit here.
/* Ref Peek: author-year citation matching for PDFs without links. Pure: no Zotero/Gecko dependencies (tested with
 * `node --test`). In Zotero it is loaded into the bootstrap scope as `RefPeekAuthorYear`.
 *
 * Scope (deliberately narrow): AAAI-style reference lists, i.e. entries like
 *     Aluru, S. S.; Mathew, B.; and Mukherjee, A. 2020. Title. Venue.
 *     PAI. 2021. https://...
 * under a "References" heading, each entry its own paragraph, cited in the text as "(Aluru et al. 2020)",
 * "Wei and Zou (2019)", "Gao, Yao, and Chen 2021". Other styles (numbered, APA "(2020).", ACL "First Last") are not
 * recognised; the function then returns no citations.
 *
 * Input: the pages' structured characters as Zotero's pdf.js extension returns them (pdfDocument.getPageData):
 * { c, rect: [x1, y1, x2, y2], fontSize, spaceAfter?, lineBreakAfter?, paragraphBreakAfter? }, in reading order.
 * Output: reference entries and citations as character ranges plus rectangles, for the caller to turn into Zotero
 * 'citation' overlays. */
(function (root, factory) {
	if (typeof module === 'object' && module.exports) {
		module.exports = factory();
	}
	else {
		root.RefPeekAuthorYear = factory();
	}
})(this, function () {
	'use strict';

	const HEADING_RE = /^(references|bibliography)$/i;
	const YEAR_RE = /\b((?:19|20)\d\d[a-z]?)\./;
	// "Surname, I." / "van der Berg, J." / "Ovesdotter Alm, C."
	const PERSON_START_RE = /^(?:\p{Lu}[\p{L}'’\-]*|van|von|de|der|den|da|del|di|la|le)(?: (?:\p{Lu}[\p{L}'’\-]*|van|von|de|der|den|da|del|di|la|le))*, (?:\p{Lu}\.|\p{Lu}\p{Ll}+)/u;
	// "PAI. 2021." / "Jigsaw. 2018."
	const ORG_START_RE = /^\p{Lu}[\p{L}&’'\-]*(?: \p{Lu}[\p{L}&’'\-]*){0,4}\. (?:19|20)\d\d[a-z]?\./u;
	const NAME = "\\p{Lu}[\\p{L}'’\\-]+(?: \\p{Lu}[\\p{L}'’\\-]+)?";
	const CITATION_RE = new RegExp(`((?:${NAME}, )*${NAME}(?:,? and ${NAME})?)( et al\\.)?,? \\(?((?:19|20)\\d\\d[a-z]?)\\)?`, 'gu');
	const MAX_ENTRIES = 600;
	const MAX_BAD_PARAGRAPHS = 3;

	function median(values) {
		if (!values.length) return 0;
		let s = values.slice().sort((a, b) => a - b);
		return s[Math.floor(s.length / 2)];
	}

	/** Lowercase, no accents: "Dı́az" and "Diaz" compare equal. */
	function norm(name) {
		return String(name).normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/ı/g, 'i').toLowerCase();
	}

	function lastWord(name) {
		let parts = String(name).trim().split(/\s+/);
		return parts[parts.length - 1] || '';
	}

	/** Text of a run of characters with an index map back to them; a hyphen at a line end joins the word. */
	function buildText(chars, from, to) {
		let text = '';
		let map = [];
		for (let i = from; i < to; i++) {
			let ch = chars[i];
			let c = String(ch.c || '');
			let breakAfter = ch.lineBreakAfter || ch.paragraphBreakAfter;
			let next = chars[i + 1];
			if (breakAfter && c === '-' && next && /^\p{Ll}/u.test(String(next.c || ''))) {
				continue; // "detec-" + "tion"
			}
			for (let k = 0; k < c.length; k++) {
				text += c[k];
				map.push(i);
			}
			if (ch.spaceAfter || breakAfter) {
				text += ' ';
				map.push(i);
			}
		}
		return { text, map };
	}

	/** Lines of one page: [{ from, to, fontSize, paraEnd, text }]. */
	function pageLines(chars) {
		let lines = [];
		let from = 0;
		for (let i = 0; i < chars.length; i++) {
			let ch = chars[i];
			if (ch.lineBreakAfter || ch.paragraphBreakAfter || i === chars.length - 1) {
				let sizes = [];
				for (let k = from; k <= i; k++) if (chars[k].fontSize > 0) sizes.push(chars[k].fontSize);
				lines.push({ from, to: i + 1, fontSize: median(sizes), paraEnd: !!ch.paragraphBreakAfter, text: buildText(chars, from, i + 1).text.trim() });
				from = i + 1;
			}
		}
		return lines;
	}

	/** One rectangle per line for the characters [from, to) of a page. */
	function rectsFor(chars, from, to) {
		let rects = [];
		let cur = null;
		for (let i = from; i < to; i++) {
			let r = chars[i].rect;
			if (!r) continue;
			if (!cur) cur = r.slice();
			else {
				cur[0] = Math.min(cur[0], r[0]); cur[1] = Math.min(cur[1], r[1]);
				cur[2] = Math.max(cur[2], r[2]); cur[3] = Math.max(cur[3], r[3]);
			}
			if (chars[i].lineBreakAfter || chars[i].paragraphBreakAfter || i === to - 1) {
				rects.push(cur);
				cur = null;
			}
		}
		if (cur) rects.push(cur);
		return rects;
	}

	/** First-author surname, all surnames and year of an AAAI entry, or null. */
	function parseEntry(text) {
		if (!PERSON_START_RE.test(text) && !ORG_START_RE.test(text)) return null;
		let m = YEAR_RE.exec(text);
		if (!m) return null;
		let head = text.slice(0, m.index).trim();
		let surnames;
		if (!head.includes(';') && !head.includes(',')) {
			surnames = [head.replace(/\.$/, '').trim()]; // organisation
		}
		else {
			surnames = head.split(';').map(p => p.trim().replace(/^and /, '')).filter(p => p && p !== 'et al.')
				.map(p => p.split(',')[0].trim());
		}
		if (!surnames.length || !surnames[0]) return null;
		return { year: m[1], surnames: surnames.map(s => norm(lastWord(s))), first: norm(surnames[0]), etAl: /et al\.\s*$/.test(head) };
	}

	/**
	 * @param {{ pageIndex: number, chars: object[] }[]} pages  in document order
	 * @returns {{ references: object[], citations: object[], reason?: string }}
	 */
	function findCitations(pages) {
		let all = pages.map(p => ({ pageIndex: p.pageIndex, chars: p.chars || [], lines: pageLines(p.chars || []) }));

		// The last "References" heading line.
		let head = null;
		for (let p = all.length - 1; p >= 0 && !head; p--) {
			for (let l = all[p].lines.length - 1; l >= 0; l--) {
				if (HEADING_RE.test(all[p].lines[l].text)) {
					head = { p, l };
					break;
				}
			}
		}
		if (!head) return { references: [], citations: [], reason: 'no References heading' };

		// Entries: one paragraph each, until a larger-font heading or too many paragraphs that are not entries.
		let following = [];
		for (let p = head.p; p < all.length; p++) {
			for (let l = (p === head.p ? head.l + 1 : 0); l < all[p].lines.length; l++) following.push({ p, l });
		}
		let refFont = median(following.slice(0, 20).map(x => all[x.p].lines[x.l].fontSize).filter(f => f > 0)) || 10;
		let references = [];
		let bad = 0;
		let para = [];
		let refRanges = new Map(); // page -> [from, to] spans that belong to the reference list
		let markRange = (p, from, to) => {
			let list = refRanges.get(p) || [];
			list.push([from, to]);
			refRanges.set(p, list);
		};
		markRange(head.p, all[head.p].lines[head.l].from, all[head.p].lines[head.l].to);
		// A paragraph ends an entry. Zotero's paragraph breaks are missing on some pages, so a line that opens like an
		// entry ("Surname, I." / "Org. 2021.") right after a line that ended a sentence also starts a new one.
		let flush = () => {
			if (!para.length) return true;
			let parts = para.map(y => ({ y, line: all[y.p].lines[y.l] }));
			let text = '';
			let byPage = [];
			for (let { y, line } of parts) {
				let last = byPage[byPage.length - 1];
				if (last && last.p === y.p && last.to === line.from) last.to = line.to;
				else byPage.push({ p: y.p, from: line.from, to: line.to });
			}
			for (let seg of byPage) text += buildText(all[seg.p].chars, seg.from, seg.to).text;
			text = text.replace(/\s+/g, ' ').trim();
			let parsed = parseEntry(text);
			let ok = !!parsed;
			if (parsed) {
				let first = byPage[0];
				let firstPage = all[first.p];
				for (let seg of byPage) markRange(seg.p, seg.from, seg.to);
				references.push({ ...parsed, text, pageIndex: firstPage.pageIndex, rects: rectsFor(firstPage.chars, first.from, first.to),
					parts: byPage.map(seg => ({ pageIndex: all[seg.p].pageIndex, from: seg.from, to: seg.to })) });
				bad = 0;
			}
			else if (references.length) {
				bad++;
			}
			para = [];
			return ok;
		};
		for (let x of following) {
			let line = all[x.p].lines[x.l];
			if (line.fontSize > refFont * 1.12 && line.text.length < 80) break; // next heading (appendix, ...)
			if (para.length) {
				let prev = all[para[para.length - 1].p].lines[para[para.length - 1].l].text;
				let opens = PERSON_START_RE.test(line.text) || ORG_START_RE.test(line.text);
				if (opens && /[.\/)\d]$/.test(prev) && !/(?:,|;| and)$/.test(prev)) flush();
			}
			para.push(x);
			if (line.paraEnd) flush();
			if (bad >= MAX_BAD_PARAGRAPHS || references.length >= MAX_ENTRIES) break;
		}
		if (bad < MAX_BAD_PARAGRAPHS) flush();
		if (!references.length) return { references, citations: [], reason: 'no AAAI-style entries' };

		let index = new Map();
		references.forEach((r, i) => {
			let key = r.surnames[0] + '|' + r.year;
			if (!index.has(key)) index.set(key, []);
			index.get(key).push(i);
		});

		// Citations in the text (everything except the reference list itself).
		let citations = [];
		for (let page of all) {
			let skip = refRanges.get(all.indexOf(page)) || [];
			let segments = [];
			let start = 0;
			for (let [a, b] of skip.sort((u, v) => u[0] - v[0])) {
				if (a > start) segments.push([start, a]);
				start = Math.max(start, b);
			}
			if (start < page.chars.length) segments.push([start, page.chars.length]);
			for (let [a, b] of segments) {
				let { text, map } = buildText(page.chars, a, b);
				CITATION_RE.lastIndex = 0;
				let m;
				while ((m = CITATION_RE.exec(text))) {
					let names = m[1].split(/,? and |, /).map(s => s.trim()).filter(Boolean);
					let etAl = !!m[2];
					let year = m[3];
					let offset = 0;
					let cands = index.get(norm(lastWord(names[0])) + '|' + year) || [];
					if (!cands.length && names.length > 1) {
						// A capitalised word before the first author was swallowed ("In Smith and Jones 2020").
						for (let k = 1; k < names.length && !cands.length; k++) {
							let c = index.get(norm(lastWord(names[k])) + '|' + year) || [];
							if (c.length) {
								cands = c;
								offset = m[0].indexOf(names[k]);
								names = names.slice(k);
							}
						}
					}
					if (cands.length > 1) {
						let n = names.length;
						let narrowed = etAl
							? cands.filter(i => references[i].surnames.length >= 3 || references[i].etAl)
							: cands.filter(i => references[i].surnames.length === n
								&& names.slice(1).every((nm, j) => references[i].surnames[j + 1] === norm(lastWord(nm))));
						if (narrowed.length === 1) cands = narrowed;
					}
					if (cands.length !== 1) continue; // unknown or ambiguous: no overlay rather than a wrong one
					// "The PAI 2021": a two-word name is kept only when it is the entry's surname ("Ovesdotter Alm").
					if (/\s/.test(names[0]) && norm(names[0]) !== references[cands[0]].first) {
						offset += m[0].slice(offset).indexOf(lastWord(names[0]));
					}
					let s = m.index + offset;
					let e = m.index + m[0].length;
					while (e > s && /\s/.test(text[e - 1])) e--;
					// Keep ")" only when its "(" is part of the citation: "Wei and Zou (2019)", not "(... Zou 2019)".
					if (text[e - 1] === ')' && !text.slice(s, e).includes('(')) e--;
					let from = map[s], to = map[e - 1] + 1;
					citations.push({ pageIndex: page.pageIndex, from, to, rects: rectsFor(page.chars, from, to), ref: cands[0], text: text.slice(s, e) });
				}
			}
		}
		return { references, citations };
	}

	return { findCitations, parseEntry, buildText, pageLines };
});
