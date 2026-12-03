// Extracts the bibliography of a paper from Zotero's structured document text (SDT) and parses the entries
// into { label, key, firstAuthor, year, yearSuffix }. Pure functions, no Zotero/browser globals (English papers).
//
// SDT: pages[] of Block[]; Block = { type, anchor: { pageRects }, content: [Block | Run], flowClass? };
// Run = { text, style?, anchor }. Coordinates are PDF user space.

/**
 * @typedef {{ index: number, label: string|null, key: string, text: string, firstAuthor: string|null,
 *   year: number|null, yearSuffix: string|null, pageRects: number[][] }} Entry
 * @typedef {{ style: 'numeric'|'author-year'|'unknown', headingPage: number|null, entries: Entry[], warnings: string[] }} Bibliography
 */

const HEADING_RE = /^\s*(?:(?:[A-Z]|\d+(?:\.\d+)*)[.:)]?\s*)?(?:references?(?:\s+list|\s+and\s+notes)?|bibliography|literature\s+cited|works\s+cited|reference\s+list)\s*[.:]?\s*$/i;
// Block types that are never bibliography entries (appendix figures, code...). 'table' is not listed: Zotero
// sometimes classifies a page-wide reference with a huge author list as a table.
const SKIP_TYPES = new Set(['image', 'caption', 'preformatted', 'figure', 'formula', 'code']);
const PARTICLES = new Set(['van', 'von', 'de', 'der', 'den', 'di', 'da', 'du', 'la', 'le', 'del', 'della', 'dos', 'das', 'ter', 'ten', 'al', 'el', 'bin', 'ibn', 'y', 'het', "'t", 'zu', 'af']);
const ORG_WORDS = /\b(?:Organi[sz]ation|Association|Institute|University|Council|Commission|Committee|Agency|Department|Ministry|Foundation|Company|Corporation|Corp|Inc|Group|Team|Laborator(?:y|ies)|Labs?|Cent(?:er|re)|Bank|Union|Nations|Parliament|Government|Office|Society|Consortium|Board|Administration|Authority)\b/;

/** Normalizes whitespace: single spaces, trimmed (everything else is kept). */
function norm(s) {
	return String(s).replace(/[\s  -​ 　]+/g, ' ').trim();
}

/**
 * Recursive text of a block: runs are concatenated as they are (they carry their own spaces),
 * child blocks are separated by a space. Whitespace is normalized.
 * @param {any} block
 * @returns {string}
 */
export function blockText(block) {
	if (!block) return '';
	if (typeof block.text === 'string') return norm(block.text);
	let out = '';
	for (const c of block.content || []) {
		if (typeof c.text === 'string') out += c.text;
		else out += ' ' + blockText(c) + ' ';
	}
	return norm(out);
}

/** True when the document has (almost) no text layer: < 200 characters per page on average. */
export function looksScanned(pages) {
	if (!pages || !pages.length) return true;
	let chars = 0;
	for (const page of pages) for (const b of page || []) chars += blockText(b).length;
	return chars / pages.length < 200;
}

// ---------- entry field parsing ----------

const LABEL_NUM_RE = /^\s*(?:\[(\d{1,4})\]|\((\d{1,4})\)|(\d{1,4})[.)](?=\s|\p{L}))\s*/u;
// "[Smi20]", "[Battu et al.2018]"
const LABEL_ALPHA_RE = /^\s*\[(\p{L}[^\[\]]{1,60}?\d{2,4}[a-z]?)\]\s*/u;

/**
 * Splits a printed label off the start of an entry: "[12] x", "12. x", "(12) x", "[Smi20] x", "[1]E. Acar".
 * @returns {{ label: string|null, kind: 'num'|'alpha'|null, rest: string }}
 */
function splitLabel(text) {
	let m = LABEL_NUM_RE.exec(text);
	if (m) return { label: String(Number(m[1] ?? m[2] ?? m[3])), kind: 'num', rest: text.slice(m[0].length) };
	m = LABEL_ALPHA_RE.exec(text);
	if (m) return { label: m[1], kind: 'alpha', rest: text.slice(m[0].length) };
	return { label: null, kind: null, rest: text };
}

// A year followed by an optional a/b/c suffix; not part of an id such as "arXiv:2020.1234" or "10.1145/2020".
const YEAR_RE = /(?<![\p{L}\d\-–\/:])((?:19|20)\d{2})([a-z])?(?![\p{L}\d\-–]|\.\d)/u;
const ND_RE = /\b(?:n\.\s?d\.|no date|forthcoming|in press)/i;

/** @returns {{ year: number|null, suffix: string|null, index: number }|null} */
function findYear(text) {
	const m = YEAR_RE.exec(text);
	const nd = ND_RE.exec(text);
	if (m && (!nd || m.index < nd.index)) return { year: Number(m[1]), suffix: m[2] || null, index: m.index };
	if (nd) return { year: null, suffix: null, index: nd.index };
	return null;
}

// "C.", "J.-P.", "M.-y.", "J.K." and bare capitals; with `loose`, also trailing Vancouver initials ("Smith JK").
const isInitial = (tok, loose = false) => /^(?:\p{L}\.-?){1,3}$|^\p{Lu}$/u.test(tok) || (loose && /^\p{Lu}{2,3}$/u.test(tok));

// A period ends a sentence after a word of 2+ letters ("Wikipedia. How", "Blog-FB. Facebook"), not after an initial.
const SENTENCE_END_RE = /(?<=\p{L}{2})(?<!\b(?:Jr|Sr|Dr|Prof|St|Mr|Mrs|Ms|vs|Inc|Ltd|Co))\.\s+(?=[\p{Lu}"“”'(]|https?|www)/u;

/**
 * Parses the author block at the start of an entry (already without label) and returns the first author's surname
 * (or the short corporate name).
 * @param {string} text
 * @param {number} yearIndex index of the year in text, or -1
 * @returns {string|null}
 */
function parseFirstAuthor(text, yearIndex) {
	let a = yearIndex > 0 ? text.slice(0, yearIndex) : text;
	// Cut at the first sentence end that is not an initial ("Wikipedia. How ..."), but keep "et al." intact.
	const cut = SENTENCE_END_RE.exec(a.replace(/\bet al\./g, 'et al\u0001'));
	if (cut) a = a.slice(0, cut.index);
	a = a.replace(/\u0001/g, '.').replace(/[\s(\[,;:.]+$/, '').replace(/^[\s“"'(\[]+/, '');
	if (!a) return null;

	const sep = /\s*[;,:]\s*|\s+and\s+|\s*&\s*|\s+et\s+al\b/.exec(a);
	const seg1 = (sep ? a.slice(0, sep.index) : a).trim();
	const hasSep = !!sep;
	let tokens = seg1.split(/\s+/).filter(Boolean);
	if (!tokens.length) return null;

	const hasInitials = tokens.length > 1 && tokens.some((t) => isInitial(t));
	const lowerWord = tokens.find((t) => /^\p{Ll}/u.test(t) && !PARTICLES.has(t.toLowerCase()));
	// Corporate author: contains organisation words / small words like "of", or several capitalised words and
	// nothing else in the author block ("World Health Organization. 2020.").
	if (!hasInitials && (ORG_WORDS.test(seg1) || lowerWord || (!hasSep && tokens.length >= 3))) {
		const name = seg1.replace(/^The\s+/i, '').split(/\s+/);
		return (name.length <= 5 ? name : name.slice(0, 3)).join(' ').replace(/[.,;:]+$/, '');
	}
	// "C. Bosco", "Smith JK": drop leading and trailing initials.
	while (tokens.length > 1 && isInitial(tokens[0])) tokens.shift();
	while (tokens.length > 1 && isInitial(tokens[tokens.length - 1], true)) tokens.pop();
	// "Pinkesh Badjatiya" / "Mary Ann Smith": the surname is the last word plus its particles.
	// "Smith" in "Smith, J." is a single token anyway.
	let i = tokens.length - 1;
	while (i > 0 && PARTICLES.has(tokens[i - 1].toLowerCase())) i--;
	const surname = tokens.slice(i).join(' ').replace(/[.,;]+$/, '');
	return surname || null;
}

/**
 * Parses one bibliography entry.
 * @param {string} text entry text, with or without the printed label
 * @returns {{ label: string|null, firstAuthor: string|null, year: number|null, yearSuffix: string|null }}
 */
export function parseEntryFields(text) {
	const { label, rest } = splitLabel(norm(text || ''));
	const y = findYear(rest);
	return {
		label,
		firstAuthor: parseFirstAuthor(rest, y ? y.index : -1),
		year: y ? y.year : null,
		yearSuffix: y ? y.suffix : null,
	};
}

// ---------- locating the bibliography ----------

/**
 * Flattens one page into bibliography items: list items and paragraphs. Headings end the item stream.
 * @returns {{ items: {text: string, pageRects: number[][]}[], heading: boolean }[]}
 */
function flattenBlocks(blocks, page, out) {
	for (const b of blocks || []) {
		if (b.flowClass === 'excluded') continue; // page numbers, running headers
		if (SKIP_TYPES.has(b.type)) {
			out.push({ kind: 'skip', page, block: b });
		}
		else if (b.type === 'heading') {
			out.push({ kind: 'heading', page, text: blockText(b), block: b });
		}
		else if (b.type === 'list') {
			flattenBlocks(b.content, page, out);
		}
		else {
			const text = blockText(b);
			if (text) out.push({ kind: 'item', page, text, pageRects: b.anchor?.pageRects || [], block: b });
		}
	}
	return out;
}

function flattenDocument(pages) {
	const out = [];
	pages.forEach((blocks, i) => flattenBlocks(blocks, i, out));
	return out;
}

/** Items between a heading and the next heading. */
function sectionAfter(flat, start) {
	const items = [];
	for (let i = start + 1; i < flat.length; i++) {
		if (flat[i].kind === 'heading') break;
		if (flat[i].kind === 'item') items.push(flat[i]);
	}
	return items;
}

const REF_LIKE_RE = /(?:19|20)\d{2}/;
function looksLikeReference(it) {
	return it.text.length >= 40 && it.text.length <= 900 && REF_LIKE_RE.test(it.text) && /[.,]/.test(it.text);
}

/** No heading: the last run of reference-looking items in the document (allowing small gaps). */
function guessSectionWithoutHeading(flat) {
	const items = flat.filter((f) => f.kind === 'item');
	let end = -1;
	for (let i = items.length - 1; i >= 0; i--) if (looksLikeReference(items[i])) { end = i; break; }
	if (end < 0) return [];
	let start = end, gap = 0, count = 1;
	for (let i = end - 1; i >= 0 && gap <= 2; i--) {
		if (looksLikeReference(items[i])) { start = i; gap = 0; count++; }
		else gap++;
	}
	return count >= 8 ? items.slice(start, end + 1) : [];
}

// ---------- entry segmentation ----------

const HARD_CONT_RE = /^(?:In\b|URL\b|Url\b|doi\b|DOI\b|arXiv\b|Available\b|Accessed\b|Retrieved\b|pp?\.|pages?\b|Vol\.|Volume\b|https?:|www\.|Proceedings\b|Association for Computational|ACM\b|\d)/;

/**
 * Leading "author block" of an entry: text up to the year or the first sentence end (a period after a lowercase
 * letter or ")" - periods after initials do not count).
 */
function leadingChunk(text) {
	const head = text.slice(0, 8000).replace(/\bet al\./g, 'et al\u0001');
	const y = findYear(head);
	let end = y ? y.index : head.length;
	const cut = SENTENCE_END_RE.exec(head);
	if (cut && cut.index < end) end = cut.index;
	return head.slice(0, end).replace(/\u0001/g, '.').replace(/[\s(\[,;:.]+$/, '');
}

/**
 * Does `text` look like the beginning of an author-year entry (as opposed to the tail of the previous one)?
 * Works for "Authors (2020). Title." and "Authors. Title. Venue, 2020." alike: the leading chunk must look like
 * a list of names, a title fragment ("Learning deep models for text") has many long lowercase words.
 */
function startsAuthorYearEntry(text) {
	if (/^\p{Ll}/u.test(text)) {
		const first = text.split(/\s+/)[0].toLowerCase();
		if (!PARTICLES.has(first)) return false;
	}
	else if (!/^[\p{Lu}"“'(\[]/u.test(text)) return false;
	if (HARD_CONT_RE.test(text)) return false;
	// No year: only an author list that runs on past a page/column break (long, many commas) can start an entry.
	if (!findYear(text) && !(text.length > 200 && (text.match(/,/g) || []).length >= 6)) return false;
	const a = leadingChunk(text).replace(/\band \d+ others\b/, 'and others');
	if (!a) return false;
	if (/[?:]/.test(a) || /\d/.test(a)) return false;
	const words = a.split(/\s+/).filter((w) => /^\p{Ll}{4,}[.,]?$/u.test(w) && !['others', 'et'].includes(w));
	if (words.length > 1) return false;
	return /\p{Lu}\.|,|;|\band\b|&/u.test(a) || a.split(/\s+/).length <= 5;
}

/** A previous entry that obviously is unfinished (no year yet and no terminal punctuation). */
function isOpen(text) {
	return !findYear(text) && !/[.?!)\]"”\d]$/.test(text);
}

/**
 * Groups items into entries: items that are continuations of the previous one are merged into it.
 * @returns {{ label: string|null, kind: string|null, text: string, pageRects: number[][] }[]}
 */
function segmentEntries(items) {
	const labelled = items.filter((it) => splitLabel(it.text).kind !== null).length;
	const labelMode = items.length > 0 && labelled / items.length >= 0.6;
	const numeric = items.length > 0 && items.filter((it) => splitLabel(it.text).kind === 'num').length / items.length >= 0.6;
	const raw = [];
	let prevNum = 0;
	let truncated = false;
	for (const it of items) {
		const { label, kind, rest } = splitLabel(it.text);
		let isStart;
		if (labelMode) {
			// A numeric label is only taken when it moves forward a little ("2024. URL: ..." is a continuation).
			isStart = kind === 'alpha' || (kind === 'num' && Number(label) > prevNum && Number(label) <= prevNum + 3);
		}
		else {
			const prev = raw[raw.length - 1];
			isStart = !prev || (!isOpen(prev.text) && (kind !== null || startsAuthorYearEntry(rest)));
			// A leading "In ..." etc. is a continuation only when we are after an entry; first item always starts.
		}
		if (isStart || !raw.length) {
			raw.push({ label, kind, text: rest, pageRects: [...it.pageRects] });
			if (kind === 'num') prevNum = Number(label);
		}
		else if (it.text.length > MAX_CONTINUATION && !isOpen(raw[raw.length - 1].text)) {
			// A long unlabelled paragraph is body text after the list (e.g. a missed appendix heading), not a tail.
			truncated = true;
			break;
		}
		else {
			const prev = raw[raw.length - 1];
			prev.text = joinPieces(prev.text, it.text);
			prev.pageRects.push(...it.pageRects);
		}
	}
	return { numeric, raw, truncated };
}

// Tails of entries split by a column/page break are short; a long one after a finished entry ends the list
// (a long tail is fine when the previous piece stopped inside its author list).
const MAX_CONTINUATION = 600;

function joinPieces(a, b) {
	return /[A-Za-z]-$/.test(a) && /^\p{Ll}/u.test(b) ? a + b : a + ' ' + b;
}

// ---------- main ----------

/**
 * Extracts and parses the bibliography.
 * @param {any[][]} pages SDT pages
 * @returns {Bibliography}
 */
export function parseBibliography(pages) {
	const warnings = [];
	const flat = flattenDocument(pages || []);
	let headingPage = null;
	let items = [];

	// Candidate headings; take the one whose section has the most items (TOC / appendix mentions lose).
	let best = null;
	flat.forEach((f, i) => {
		if (f.kind !== 'heading' || !HEADING_RE.test(f.text)) return;
		const sec = sectionAfter(flat, i);
		if (!best || sec.length > best.items.length) best = { items: sec, page: f.page };
	});
	if (best && best.items.length) {
		items = best.items;
		headingPage = best.page;
	}
	else {
		items = guessSectionWithoutHeading(flat);
		if (items.length) warnings.push('No References heading found; used the last run of reference-like items');
		else warnings.push(best ? 'References heading is followed by no text' : 'No References heading found');
	}

	const { numeric, raw, truncated } = segmentEntries(items);
	if (truncated) warnings.push('Bibliography cut at a long non-entry paragraph');
	const entries = raw.map((r, index) => {
		const f = parseEntryFields(r.text);
		return {
			index,
			label: r.label,
			key: '',
			text: r.text,
			firstAuthor: f.firstAuthor,
			year: f.year,
			yearSuffix: f.yearSuffix,
			pageRects: r.pageRects,
		};
	});

	let style = 'unknown';
	if (entries.length) {
		if (numeric) style = 'numeric';
		else if (entries.filter((e) => e.year !== null).length / entries.length >= 0.5) style = 'author-year';
	}

	if (style === 'numeric') {
		const seen = new Set();
		let prev = 0;
		for (const e of entries) {
			e.key = e.label ?? String(e.index + 1);
			if (e.label === null) warnings.push(`Entry ${e.index + 1} has no label`);
			else if (seen.has(e.label)) warnings.push(`Duplicate label ${e.label}`);
			else if (Number(e.label) !== prev + 1) warnings.push(`Label gap: ${prev} -> ${e.label}`);
			seen.add(e.label);
			prev = Number(e.label);
		}
	}
	else {
		assignAuthorYearKeys(entries, warnings);
	}
	return { style, headingPage, entries, warnings };
}

/** key = "<Surname> <year><suffix>"; unsuffixed duplicates get a, b, ... in bibliography order. */
function assignAuthorYearKeys(entries, warnings) {
	const groups = new Map();
	for (const e of entries) {
		const base = `${e.firstAuthor ?? '?'} ${e.year ?? 'n.d.'}`;
		if (!groups.has(base)) groups.set(base, []);
		groups.get(base).push(e);
		if (e.firstAuthor === null) warnings.push(`Entry ${e.index + 1}: no author found`);
		if (e.year === null) warnings.push(`Entry ${e.index + 1}: no year found`);
	}
	for (const [base, group] of groups) {
		if (group.length > 1) {
			const used = new Set(group.map((e) => e.yearSuffix).filter(Boolean));
			let next = 0;
			for (const e of group) {
				if (e.yearSuffix) continue;
				let letter;
				do letter = String.fromCharCode(97 + next++); while (used.has(letter));
				e.yearSuffix = letter;
				used.add(letter);
			}
		}
		for (const e of group) e.key = base + (e.yearSuffix || '');
	}
}
