// Pure matching logic (no Zotero globals), unit-tested with node --test.
// Precision over recall: a reference is only accepted when title, year and first author all agree.
import { guessTitles } from './openalex.js';

/**
 * @typedef {object} Candidate
 * @property {string} [doi]
 * @property {string} title
 * @property {number|null} [year]
 * @property {string[]} [authors] family names, first author first
 * @property {number} [score]
 */

import { redactURLs } from './security.js';

const DOI_RE = /\b10\.\d{4,9}\/[^\s"<>]+/i;
const ARXIV_NEW = String.raw`\d{4}\.\d{4,5}`;
const ARXIV_OLD = String.raw`[a-z][a-z-]*(?:\.[A-Z]{2})?\/\d{7}`;
const ARXIV_PREFIX_RE = new RegExp(String.raw`arxiv\s*:\s*((?:${ARXIV_NEW})|(?:${ARXIV_OLD}))(?:v\d+)?`, 'i');
const ARXIV_URL_RE = new RegExp(String.raw`arxiv\.org\/(?:abs|pdf)\/((?:${ARXIV_NEW})|(?:${ARXIV_OLD}))(?:v\d+)?`, 'i');
const ARXIV_DOI_RE = new RegExp(String.raw`^10\.48550\/arxiv\.((?:${ARXIV_NEW})|(?:${ARXIV_OLD}))$`, 'i');

/** Remove punctuation that ends a sentence rather than a DOI, and what a link adds after it (?query, #fragment). */
function cleanDoi(raw) {
	// "doi.org/10.1/x?token=…" without a protocol, "10.1/x#page=2": a query or fragment is the link's, not the DOI's.
	let doi = raw.replace(/[?#].*$/, '');
	for (;;) {
		const before = doi;
		doi = doi.replace(/[.,;:'"”’>\]}]+$/u, '');
		// A closing bracket only belongs to the DOI when it is balanced inside it.
		if (doi.endsWith(')') && (doi.match(/\(/g) || []).length < (doi.match(/\)/g) || []).length) doi = doi.slice(0, -1);
		if (doi === before) return doi;
	}
}

/**
 * Pull a DOI and/or arXiv id out of a reference string. A DOI of the form 10.48550/arXiv.<id> is reported as the
 * arXiv id only (so that library lookups and imports use one identity for it).
 * @param {string} text
 * @returns {{ doi: string|null, arxiv: string|null }}
 */
export function extractIdentifiers(text) {
	// In a web address only the path can hold an identifier: its query and fragment may hold an access token or a
	// signature ("…/doi/10.1145/123?token=…"), which must not become part of a DOI that is looked up and stored.
	const s = String(text ?? '').replace(/\b(https?):\s+\/\//gi, '$1://').replace(/https?:\/\/[^\s<>"]+/gi, (u) => {
		try {
			const url = new URL(u);
			let path = url.pathname;
			try {
				path = decodeURIComponent(path);
			}
			catch {
				// keep it encoded
			}
			return `${url.origin}${path}`;
		}
		catch {
			return u.replace(/[?#].*$/, '');
		}
	});
	let doi = null;
	let arxiv = null;
	const m = s.match(DOI_RE);
	if (m) {
		doi = cleanDoi(m[0]);
		const viaArxiv = doi.match(ARXIV_DOI_RE);
		if (viaArxiv) {
			arxiv = viaArxiv[1];
			doi = null;
		}
		else if (!/^10\.\d{4,9}\/\S+/.test(doi)) {
			doi = null;
		}
	}
	if (!arxiv) {
		const a = s.match(ARXIV_URL_RE) || s.match(ARXIV_PREFIX_RE);
		if (a) arxiv = a[1];
	}
	return { doi, arxiv };
}

const EXTRA_FOLD = { 'æ': 'ae', 'œ': 'oe', 'ß': 'ss', 'ø': 'o', 'đ': 'd', 'ð': 'd', 'þ': 'th', 'ł': 'l', 'ı': 'i' };

/**
 * Lowercase, strip diacritics and punctuation, expand ligatures, collapse whitespace.
 * @param {string} s
 * @returns {string}
 */
export function normalizeTitle(s) {
	return String(s ?? '')
		.normalize('NFKD')
		.replace(/\p{M}+/gu, '')
		.toLowerCase()
		.replace(/[æœßøđðþłı]/g, c => EXTRA_FOLD[c])
		.replace(/[^\p{L}\p{N}]+/gu, ' ')
		.trim();
}

/** Hyphenated compounds of up to this many words are matched with or without their hyphens. */
const MAX_JOIN = 4;

function tokens(s) {
	const n = normalizeTitle(s);
	return n ? n.split(' ') : [];
}

/** Token set of a reference string, also including words re-joined across line-break hyphens ("detec- tion"). */
function textTokenSet(text) {
	const list = tokens(text);
	const set = new Set(list);
	for (const t of tokens(String(text).replace(/(\p{L})-\s+(\p{L})/gu, '$1$2'))) set.add(t);
	// Up to MAX_JOIN adjacent words joined: the reference wrote "VLM-based" / "state-of-the-art" (several tokens)
	// where the title has "VLMbased" / "stateoftheart".
	for (let i = 0; i < list.length; i++) {
		let joined = list[i];
		for (let k = 1; k < MAX_JOIN && i + k < list.length; k++) {
			joined += list[i + k];
			set.add(joined);
		}
	}
	return set;
}

/**
 * How much of the title is found in the reference text: the fraction of title tokens present in the text. Titles
 * shorter than 3 tokens must appear as an exact phrase (coverage 1 or 0).
 * @param {string} title
 * @param {string} text
 * @returns {number} 0..1
 */
export function titleCoverage(title, text) {
	const t = tokens(title);
	if (!t.length) return 0;
	if (t.length < 3) {
		const hay = ` ${normalizeTitle(text)} `;
		return hay.includes(` ${t.join(' ')} `) ? 1 : 0;
	}
	const set = textTokenSet(text);
	let found = 0;
	for (let i = 0; i < t.length; i++) {
		if (set.has(t[i])) {
			found++;
			continue;
		}
		// The title has "VLM-based" / "State-of-the-Art" (2–4 tokens) where the reference lost the hyphens:
		// "VLMbased" / "stateoftheart". The longest join that the reference contains wins.
		let joined = t[i];
		let match = 0;
		for (let k = 1; k < MAX_JOIN && i + k < t.length; k++) {
			joined += t[i + k];
			if (set.has(joined)) match = k + 1;
		}
		if (match) {
			found += match;
			i += match - 1;
		}
	}
	return found / t.length;
}

function hasAuthor(family, textSet) {
	const parts = tokens(family);
	return parts.length > 0 && parts.every(p => textSet.has(p));
}

/**
 * Decide whether a Crossref candidate is the paper the reference string describes.
 * @param {{ text: string, year?: number|string|null, firstAuthor?: string|null }} entry
 * @param {Candidate} candidate
 * @returns {{ ok: boolean, reason: string }}
 */
// Records of whole volumes, series and journals. Their titles often appear in a reference as its *venue*
// ("in: Proceedings of the 62nd Annual Meeting …"), which must not make them a match for the paper.
const CONTAINER_TYPES = new Set([
	'proceedings', 'proceedings-series', 'book-series', 'book-set', 'journal', 'journal-issue', 'journal-volume',
	'report-series', 'component', 'paratext',
]);

export function isConvincingMatch(entry, candidate) {
	if (!candidate || !candidate.title) return { ok: false, reason: 'no candidate title' };
	if (candidate.type && CONTAINER_TYPES.has(String(candidate.type).toLowerCase())) {
		return { ok: false, reason: `candidate is a ${candidate.type} record, not a paper` };
	}
	const text = String(entry?.text ?? '');
	const cov = titleCoverage(candidate.title, text);
	const nTokens = tokens(candidate.title).length;
	if (nTokens < 3 ? cov < 1 : cov < 0.9) {
		return { ok: false, reason: `title not found in reference (coverage ${cov.toFixed(2)})` };
	}
	// The candidate's title must also be the reference's *title*, not just some part of the reference (its venue,
	// or the second half of a longer title): it has to cover the title read from the reference.
	const guesses = guessTitles(text);
	if (guesses.length) {
		const back = Math.max(...guesses.map(g => titleCoverage(g, candidate.title)));
		if (back < 0.8) {
			return { ok: false, reason: `candidate covers only part of the reference's title (${back.toFixed(2)} of "${guesses[0].slice(0, 80)}")` };
		}
	}
	const ey = Number.parseInt(entry?.year, 10);
	const cy = Number.parseInt(candidate.year, 10);
	if (Number.isFinite(ey) && Number.isFinite(cy) && Math.abs(ey - cy) > 1) {
		return { ok: false, reason: `year mismatch (${ey} vs ${cy})` };
	}
	const authors = (candidate.authors || []).filter(Boolean);
	if (authors.length) {
		const set = textTokenSet(text);
		const firstOk = hasAuthor(authors[0], set);
		const entryFirst = entry?.firstAuthor ? normalizeTitle(entry.firstAuthor) : '';
		const sameAsEntry = entryFirst && authors.some(a => normalizeTitle(a) === entryFirst);
		if (!firstOk && !sameAsEntry) return { ok: false, reason: `first author "${authors[0]}" not found in reference` };
	}
	return { ok: true, reason: `title coverage ${cov.toFixed(2)}` };
}

function stripMarkup(s) {
	return String(s ?? '')
		.replace(/<[^>]+>/g, '')
		.replace(/&amp;/g, '&')
		.replace(/&lt;/g, '<')
		.replace(/&gt;/g, '>')
		.replace(/&quot;/g, '"')
		.replace(/&#0?39;/g, "'")
		.replace(/\s+/g, ' ')
		.trim();
}

/**
 * Turn a Crossref /works response into candidates (best score first as returned).
 * @param {any} json
 * @returns {Candidate[]}
 */
export function parseCrossrefWorks(json) {
	const items = json?.message?.items;
	if (!Array.isArray(items)) return [];
	const out = [];
	for (const it of items) {
		const title = stripMarkup(Array.isArray(it?.title) ? it.title[0] : it?.title);
		if (!it?.DOI || !title) continue;
		const issued = it.issued?.['date-parts']?.[0]?.[0];
		out.push({
			doi: String(it.DOI).trim(),
			title,
			year: Number.isFinite(issued) ? issued : null,
			authors: (it.author || []).map(a => stripMarkup(a.family || a.name || '')).filter(Boolean),
			score: typeof it.score === 'number' ? it.score : 0,
			type: it.type || null,
		});
	}
	return out;
}

/**
 * A reference entry as it may be stored and shown (project files agents read, the annotation note, MCP answers):
 * links that carry access credentials are removed, and a DOI or arXiv id that was in such a link is kept on its own
 * ("doi:10.1/x"), so the entry can still be looked up.
 */
export function publicReferenceText(text) {
	return redactURLs(text, (url) => {
		const ids = extractIdentifiers(url);
		if (ids.doi) return `doi:${ids.doi}`;
		if (ids.arxiv) return `arXiv:${ids.arxiv}`;
		return '<link removed>';
	});
}
