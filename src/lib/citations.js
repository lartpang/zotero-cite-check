// F4: finds the citations in the body text of a paper and maps them to bibliography entries. Pure, no Zotero globals.
//
// Input: SDT pages (Block[][]) and the result of parseBibliography. Output: one record per (place, reference); a
// combined citation such as "[3–7]" or "(Smith 2020; Lee 2021)" gives one record per reference, with a shared group.
//   numeric:     [12]  [3, 5]  [3–7]  [2; 9-11]  and superscript 12 / 3,5 / 3–7 (only when brackets are not used)
//   alpha:       [Smi20]  [KLM+19, Smi20]
//   author-year: (Smith et al., 2020)  Smith and Lee (2020a)  (Smith 2020, 2021; Lee 2019)  Smith et al.'s (2020)
import { subtractRects } from './geometry.js';
import { hashString } from './manifest.js';
import { blockLayout, rangeRects } from './sdt-text.js';

const DASH = '[-‐‑‒–—−]';
const MAX_RANGE = 30;
const SKIP_TYPES = new Set(['heading', 'image', 'figure', 'formula', 'code', 'preformatted']);

/** Body blocks in reading order (bibliography entries, running headers and headings left out). */
function bodyBlocks(pages, bibliography) {
	const bibRects = new Set();
	for (const e of bibliography?.entries || []) for (const r of e.pageRects || []) bibRects.add(r.join(','));
	const isBib = b => (b.anchor?.pageRects || []).some(r => bibRects.has(r.join(',')));
	const out = [];
	const visit = (blocks, pageIndex) => {
		for (const b of blocks || []) {
			if (!b || b.flowClass === 'excluded' || SKIP_TYPES.has(b.type)) continue;
			if (b.type === 'list') {
				visit(b.content, pageIndex);
				continue;
			}
			if (typeof b.text === 'string') continue;
			if (isBib(b)) continue;
			out.push({ block: b, pageIndex });
		}
	};
	(pages || []).forEach((blocks, i) => visit(blocks, i));
	return out;
}

// ---------- sentences ----------

const ABBREV = /(?:\bet al|\be\.g|\bi\.e|\bcf|\bvs|\betc|\bFigs?|\bEqs?|\bSecs?|\bTab|\bRefs?|\bNo|\bVol|\bpp?|\bApp|\bCh|\bDr|\bProf|\bSt|\b\p{Lu})\.$/u;

/** Sentence boundaries of a text: [start, end) pairs. */
export function splitSentences(text) {
	const out = [];
	let start = 0;
	const re = /[.!?](?:["”’')\]]*)(?=\s+["“‘(\[]?\p{Lu}|\s*$)/gu;
	let m;
	while ((m = re.exec(text))) {
		const end = m.index + m[0].length;
		if (m[0][0] === '.' && ABBREV.test(text.slice(Math.max(0, m.index - 8), m.index + 1))) continue;
		if (m[0][0] === '.' && /\d$/.test(text.slice(0, m.index)) && /^\d/.test(text.slice(end))) continue;
		out.push([start, end]);
		start = end;
		while (start < text.length && text[start] === ' ') start++;
	}
	if (start < text.length) out.push([start, text.length]);
	return out;
}

function sentenceAt(text, sentences, index) {
	const i = Math.max(0, sentences.findIndex(([s, e]) => index >= s && index < e));
	const [s, e] = sentences[i] || [0, text.length];
	const prev = sentences[i - 1];
	const next = sentences[i + 1];
	return {
		sentence: text.slice(s, e).trim(),
		context: text.slice(prev ? prev[0] : s, next ? next[1] : e).trim(),
	};
}

// ---------- numeric / alpha ----------

/** "3, 5", "3–7", "2; 9-11" → numbers, or null when a part is not a number or a range. */
export function parseNumberList(inner) {
	const parts = inner.split(/\s*[,;]\s*/);
	const out = [];
	for (const part of parts) {
		const p = part.trim();
		if (!p) return null;
		let m = new RegExp(`^(\\d{1,4})\\s*${DASH}\\s*(\\d{1,4})$`).exec(p);
		if (m) {
			const a = Number(m[1]);
			const b = Number(m[2]);
			if (b <= a || b - a > MAX_RANGE) return null;
			for (let n = a; n <= b; n++) out.push(n);
			continue;
		}
		m = /^(\d{1,4})$/.exec(p);
		if (!m) return null;
		out.push(Number(m[1]));
	}
	return out.length ? out : null;
}

function findBracketed(text, entries, open = '[') {
	const byLabel = new Map(entries.filter(e => e.label != null).map(e => [String(e.label), e]));
	const found = [];
	const re = open === '(' ? /\(([^()]{1,120})\)/g : /\[([^\[\]]{1,120})\]/g;
	let m;
	while ((m = re.exec(text))) {
		const inner = m[1];
		const numbers = parseNumberList(inner);
		let refs = null;
		if (numbers) {
			// "[0, 1]" is an interval, not a citation.
			if (numbers.includes(0)) continue;
			refs = numbers.map(n => byLabel.get(String(n)));
			if (refs.some(r => !r)) {
				found.push({ start: m.index, end: m.index + m[0].length, refs: refs.filter(Boolean), unknown: numbers.filter(n => !byLabel.has(String(n))).map(String) });
				continue;
			}
		}
		else if (open === '(') continue;
		else {
			const keys = inner.split(/\s*[,;]\s*/);
			refs = keys.map(k => byLabel.get(k.trim()));
			if (!refs.length || refs.some(r => !r)) continue;
		}
		found.push({ start: m.index, end: m.index + m[0].length, refs, unknown: [] });
	}
	return found;
}

function findSuperscript(layout, entries) {
	const byLabel = new Map(entries.filter(e => e.label != null).map(e => [String(e.label), e]));
	const found = [];
	const { text, sup } = layout;
	let i = 0;
	while (i < text.length) {
		if (!sup[i]) {
			i++;
			continue;
		}
		let j = i;
		while (j < text.length && (sup[j] || (text[j] === ' ' && sup[j + 1]))) j++;
		const inner = text.slice(i, j);
		const numbers = /^[\d\s,;\-‐‑‒–—−]+$/.test(inner) ? parseNumberList(inner.replace(/[,;]\s*$/, '')) : null;
		// A superscript right after a letter or a closing mark; "x^2" and footnote marks on names are kept out by
		// requiring every number to be a label.
		if (numbers && i > 0 && /[\p{L}.,;:)\]”’"]/u.test(text[i - 1]) && numbers.every(n => byLabel.has(String(n)))) {
			found.push({ start: i, end: j, refs: numbers.map(n => byLabel.get(String(n))), unknown: [] });
		}
		i = j;
	}
	return found;
}

// ---------- author-year ----------

const fold = s => String(s || '').normalize('NFD').replace(/\p{M}/gu, '').normalize('NFC');

/** fold() of a text, plus for every folded character the index of the original one (diacritics may be separate code
 * points in PDF text: "Roẗtger"). */
function foldWithMap(text) {
	let out = '';
	const map = [];
	for (let i = 0; i < text.length; i++) {
		const f = fold(text[i]);
		for (let k = 0; k < f.length; k++) {
			out += f[k];
			map.push(i);
		}
	}
	map.push(text.length);
	return { text: out, map };
}
const escapeRE = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const PARTICLE_START = /^(?:van|von|de|der|den|di|da|du|la|le|del|della|dos|das|ter|ten|al|el|bin|ibn|zu|af)\b/i;
// What may stand between a first author's name and the year: co-authors, "et al.", "and", commas, brackets, "'s".
const GAP_RE = /^(?:[\s,.()\[\]]|et al|and|&|['’]s\b|\p{Lu}[\p{L}'’\-]+|(?:van|von|de|der|den|di|da|du|la|le|del)\b)*$/u;
const YEAR_RE = /(?<!\d)((?:19|20)\d{2})([a-z])?(?![\p{L}\d])/gu;

function authorYearIndex(entries) {
	const byYear = new Map();
	for (const e of entries) {
		if (!e.firstAuthor || !e.year) continue;
		const list = byYear.get(e.year) || [];
		const names = [fold(e.firstAuthor)];
		// "William Yang Wang" (the parser could not tell given names from the surname): also the last word.
		const words = names[0].split(/\s+/);
		if (words.length >= 3 && !PARTICLE_START.test(words[words.length - 2]) && !/^(?:Team|Labs?|Group|AI|Inc)$/i.test(words[words.length - 1])) {
			names.push(words[words.length - 1]);
		}
		// "van den Oord" is often cited as "Oord et al.".
		const bare = names[0].replace(/^(?:(?:van|von|de|der|den|di|da|du|la|le|del|della|dos|das|ter|ten)\s+)+/i, '');
		if (bare && bare !== names[0]) names.push(bare);
		const pattern = names.map(n => escapeRE(n).replace(/\s+/g, '\\s*')).join('|');
		list.push({ entry: e, name: new RegExp(`(?:${pattern})(?![\\p{L}])`, 'giu') });
		byYear.set(e.year, list);
	}
	return byYear;
}

/** The author part of an entry: its text before the year. */
function authorHead(entry) {
	const text = fold(entry.text || '');
	const y = text.search(/(?:19|20)\d{2}/);
	return y > 0 ? text.slice(0, y) : text.slice(0, 200);
}

/**
 * Same first author and year ("Suhr and Artzi, 2019" / "Suhr et al., 2019"): keep the entries whose author list fits
 * what the citation names: the co-author it names, "et al." (three or more), or the author alone.
 */
function byCoauthors(entries, cited) {
	const words = cited.match(/\p{Lu}[\p{L}'’\-]+/gu) || [];
	const others = words.slice(1);
	let keep;
	const two = (head) => (head.match(/\band\b|&/g) || []).length === 1 && !/,\s*(?:and\b|&)/.test(head)
		&& (head.match(/,/g) || []).length <= 2;
	if (others.length === 1 && !/et al/.test(cited)) keep = entries.filter(e => two(authorHead(e)) && authorHead(e).includes(others[0]));
	else if (others.length) keep = entries.filter(e => others.every(w => authorHead(e).includes(w)));
	else if (/et al/.test(cited)) keep = entries.filter(e => (authorHead(e).match(/,|;|\band\b|&/g) || []).length >= 2);
	else keep = entries.filter(e => !/\band\b|&|et al/.test(authorHead(e)));
	return keep.length ? keep : entries;
}

function findAuthorYear(text, byYear) {
	const { text: folded, map } = foldWithMap(text);
	const found = [];
	let last = null; // previous citation: "Smith (2020, 2021)" reuses its name
	YEAR_RE.lastIndex = 0;
	let m;
	while ((m = YEAR_RE.exec(folded))) {
		const year = Number(m[1]);
		const suffix = m[2] || null;
		const yearEnd = m.index + m[0].length;
		const candidates = (byYear.get(year) || []).filter(c => !suffix || !c.entry.yearSuffix || c.entry.yearSuffix === suffix);
		let best = null;
		const from = Math.max(0, m.index - 160);
		const span = folded.slice(from, m.index);
		for (const c of candidates) {
			c.name.lastIndex = 0;
			let n;
			let pos = -1;
			let len = 0;
			while ((n = c.name.exec(span))) {
				pos = n.index;
				len = n[0].length;
			}
			if (pos < 0) continue;
			const start = from + pos;
			const first = folded[start];
			const before = folded[start - 1] || ' ';
			const upper = first !== first.toLowerCase();
			if (!upper && !PARTICLE_START.test(folded.slice(start))) continue;
			// Inside a word only when the PDF lost a space: "toLandis and Koch(1977)".
			if (/\p{L}/u.test(before) && !(upper && before === before.toLowerCase())) continue;
			if (!GAP_RE.test(folded.slice(start + len, m.index))) continue;
			if (!best || start > best.start) best = { start, entries: [c.entry] };
			else if (start === best.start) best.entries.push(c.entry);
		}
		if (!best && last && /^[\s,;]*$/.test(folded.slice(last.end, m.index)) && m.index - last.end < 6) {
			const same = candidates.filter(c => last.names.has(fold(c.entry.firstAuthor)));
			if (same.length) best = { start: m.index, entries: same.map(c => c.entry) };
		}
		if (!best) continue;
		// Several entries of one author and year without a suffix in the text: "a"/"b" given by the parser.
		const refs = suffix ? best.entries.filter(e => e.yearSuffix === suffix) : best.entries;
		let chosen = refs.length ? refs : best.entries;
		if (chosen.length > 1) chosen = byCoauthors(chosen, folded.slice(best.start, m.index));
		found.push({ start: map[best.start], end: map[yearEnd], refs: chosen, unknown: [], ambiguous: chosen.length > 1 });
		let end = yearEnd;
		// "Abdul-Mageed et al., 2020b,a": a bare suffix is the same author and year.
		if (suffix) {
			const more = /^(\s*,\s*([a-z]))(?![\p{L}\d])/u;
			let x;
			while ((x = more.exec(folded.slice(end)))) {
				const letterStart = end + x[0].length - 1;
				end += x[0].length;
				const same = best.entries.length ? (byYear.get(year) || []).filter(c => c.entry.yearSuffix === x[2]
					&& best.entries.some(b => fold(b.firstAuthor) === fold(c.entry.firstAuthor))) : [];
				if (same.length) found.push({ start: map[letterStart], end: map[end], refs: same.map(c => c.entry), unknown: [], ambiguous: false });
			}
			YEAR_RE.lastIndex = end;
		}
		last = { end, names: new Set(chosen.map(e => fold(e.firstAuthor))) };
	}
	return found;
}

// ---------- highlight of a citation place ----------

const meaningful = s => s.replace(/[\s,;:.()\[\]–—-]+/g, '').length;

/**
 * The text a citation place stands for, to highlight in the citing PDF: the whole sentence when it has one citation;
 * with several ("HATEVAL [4] focused on English, BAJER [5] for Danish"), the clause around each marker, from the last
 * , ; : before it to the first one after it, never reaching into a neighbour's clause. The markers themselves are cut
 * out: clicking a marker stays Zotero's / Ref Peek's (jump to the reference).
 * @returns {{ page_index: number, rects: number[][], next_rects: number[][]|null, text: string }|null}
 */
function highlightFor(layout, sentences, f, found) {
	const text = layout.text;
	const [s, e] = sentences.find(([a, b]) => f.start >= a && f.start < b) || [0, text.length];
	const inSentence = found.filter(g => g.refs.length && g.start >= s && g.start < e).sort((a, b) => a.start - b.start);
	let start = s;
	let end = e;
	if (inSentence.length > 1) {
		let prevEnd = s;
		for (let i = 0; i < inSentence.length; i++) {
			const g = inSentence[i];
			const limit = inSentence[i + 1] ? inSentence[i + 1].start : e;
			const before = text.slice(prevEnd, g.start);
			const cut = Math.max(before.lastIndexOf(','), before.lastIndexOf(';'), before.lastIndexOf(':'));
			const from = cut >= 0 ? prevEnd + cut + 1 : prevEnd;
			const after = text.slice(g.end, limit);
			let stop = after.search(/[,;:]/);
			// "AMI [10] and PejorativITy [13]": no punctuation before the next marker, so its clause starts at "and".
			if (stop < 0 && inSentence[i + 1]) {
				const conj = Math.max(after.lastIndexOf(' and '), after.lastIndexOf(' or '));
				if (conj >= 0) stop = conj;
			}
			const to = stop >= 0 ? g.end + stop : limit;
			if (g === f) {
				start = from;
				end = to;
				break;
			}
			prevEnd = to;
		}
		if (meaningful(text.slice(start, f.start) + text.slice(f.end, end)) < 3) {
			start = s;
			end = e;
		}
	}
	const holes = inSentence.flatMap(g => rangeRects(layout, g.start, g.end));
	const pages = rangeRects(layout, start, end)
		.map(p => ({ page: p.page, rects: subtractRects(p.rects, holes.filter(h => h.page === p.page).flatMap(h => h.rects)) }))
		.filter(p => p.rects.length);
	if (!pages.length) return null;
	let span = text.slice(start, end);
	for (const g of [...inSentence].reverse()) {
		if (g.start >= start && g.end <= end) span = span.slice(0, g.start - start) + span.slice(g.end - start);
	}
	return {
		page_index: pages[0].page,
		rects: pages[0].rects,
		next_rects: pages[1] ? pages[1].rects : null,
		text: span.replace(/\s+/g, ' ').replace(/\s+([,.;:])/g, '$1').trim(),
	};
}

// ---------- main ----------

/**
 * @param {any[][]} pages SDT pages
 * @param {{ style: string, entries: object[] }} bibliography result of parseBibliography
 * @returns {{ citations: object[], uncited: string[], unknownLabels: string[], stats: object }}
 */
export function locateCitations(pages, bibliography) {
	const entries = bibliography?.entries || [];
	const style = bibliography?.style || 'unknown';
	const blocks = bodyBlocks(pages, bibliography);
	const layouts = blocks.map(b => ({ ...b, layout: blockLayout(b.block) }));
	const byYear = style === 'numeric' ? null : authorYearIndex(entries);
	// BibTeX alpha keys ("Smi20", "KLM+19"); natbib labels such as "[Allport and Postman, 1965]" are author-year.
	const alpha = entries.filter(e => e.label != null && /^[\p{L}+\-'’]{1,10}\d{2,4}[a-z]?$/u.test(String(e.label))).length;
	const hasAlpha = style !== 'numeric' && entries.length > 0 && alpha / entries.length >= 0.6;

	const perBlock = layouts.map(({ layout }) => {
		if (style === 'numeric' || hasAlpha) return findBracketed(layout.text, entries);
		return findAuthorYear(layout.text, byYear);
	});
	let mode = style === 'numeric' ? 'bracket' : hasAlpha ? 'alpha' : 'author-year';
	// Numbers in parentheses (Science: "(1, 2)") or superscript (Nature: "democracy34,35"): used only when the text has
	// (almost) no bracketed citations, since "(2)" and superscripts are common for other things.
	const hits = list => list.flat().filter(f => f.refs.length).length;
	if (style === 'numeric' && hits(perBlock) < 3) {
		const alternatives = [
			['parenthesis', layouts.map(({ layout }) => findBracketed(layout.text, entries, '('))],
			['superscript', layouts.map(({ layout }) => findSuperscript(layout, entries))],
		];
		for (const [name, list] of alternatives) {
			if (hits(list) > hits(perBlock)) {
				mode = name;
				perBlock.splice(0, perBlock.length, ...list);
			}
		}
	}

	const citations = [];
	const unknownLabels = new Set();
	let group = 0;
	layouts.forEach(({ layout, pageIndex }, bi) => {
		const found = perBlock[bi];
		if (!found.length) return;
		const sentences = splitSentences(layout.text);
		for (const f of found) {
			for (const u of f.unknown) unknownLabels.add(u);
			if (!f.refs.length) continue;
			group++;
			const marker = layout.text.slice(f.start, f.end);
			const where = rangeRects(layout, f.start, f.end);
			const page = where[0]?.page ?? pageIndex;
			const rects = where[0]?.rects ?? [];
			const { sentence, context } = sentenceAt(layout.text, sentences, f.start);
			const highlight = highlightFor(layout, sentences, f, found);
			for (const e of f.refs) {
				citations.push({
					cite_id: '',
					group: `g_${String(group).padStart(4, '0')}`,
					ref: e.key,
					marker,
					page_index: page,
					page: page + 1,
					rects,
					bbox: rects.length ? [Math.min(...rects.map(r => r[0])), Math.min(...rects.map(r => r[1])),
						Math.max(...rects.map(r => r[2])), Math.max(...rects.map(r => r[3]))] : null,
					sentence,
					context,
					ambiguous: !!f.ambiguous,
					highlight,
				});
			}
		}
	});
	// Stable ids from the content (reference, marker, sentence), not the position: re-parsing a paper that gained or lost
	// a citation elsewhere keeps every other id, so results and human verdicts stay with their citation. The same
	// citation twice in one sentence gets -2, -3 ...
	const seen = new Map();
	citations.forEach((c, i) => {
		const base = `c_${hashString(`${c.ref}|${c.marker}|${c.sentence}`).slice(0, 10)}`;
		const n = (seen.get(base) || 0) + 1;
		seen.set(base, n);
		c.cite_id = n > 1 ? `${base}-${n}` : base;
		c.seq = i + 1;
	});
	const cited = new Set(citations.map(c => c.ref));
	return {
		citations,
		uncited: entries.map(e => e.key).filter(k => !cited.has(k)),
		unknownLabels: [...unknownLabels],
		stats: { mode, places: group, citations: citations.length, refs: entries.length, cited: cited.size },
	};
}
