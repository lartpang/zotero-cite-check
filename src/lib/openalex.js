// OpenAlex as the second lookup after Crossref (pure, no Zotero). OpenAlex also covers works without a DOI
// (CEUR-WS proceedings, institutional repositories), which Zotero's "Add by identifier" cannot find.
//
// Searching OpenAlex with the whole reference text matches papers that *cite* the work (full-text search), so we
// guess the title from the reference and search titles only (filter=title.search). Every hit still has to pass
// isConvincingMatch in match.js before it is used.

export const OPENALEX_WORKS = 'https://api.openalex.org/works';
const SELECT = 'id,doi,title,publication_year,type,authorships,primary_location,biblio';

const PARTICLES = new Set(['van', 'von', 'der', 'den', 'de', 'del', 'della', 'di', 'da', 'du', 'dos', 'das', 'le', 'la', 'ter', 'ten', 'bin', 'al']);
// Name parts of an author list. Letters may carry combining marks (PDF text is often decomposed: "z\u030C").
const L = "[\\p{L}\\p{M}'’-]";
export const INITIALS_NAME = new RegExp(`^(?:\\p{Lu}\\.\\s?-?)+(?:\\s?\\p{Lu}\\.)*\\s*\\p{Lu}${L}+(?:\\s+\\p{Lu}${L}+)?$`, 'u'); // "C. Bosco", "S.-F. Chang"
export const FULL_NAME = new RegExp(`^\\p{Lu}${L}+(?:\\s+\\p{Lu}\\.?)?(?:\\s+(?:van|von|de|der|del|da|di|le)?\\s*\\p{Lu}${L}+){1,2}$`, 'u'); // "Pinkesh Badjatiya", "Matthew L Williams"
export const INITIALS_ONLY = /^(?:\p{Lu}\.\s?-?)+$/u; // "J." in "Smith, J."
export const SURNAME_ONLY = new RegExp(`^\\p{Lu}${L}+$`, 'u');
const VENUE_START = /^(?:in[:\s]|proceedings|association|arxiv|springer|ieee|acm|pp\.|vol\.?|volume|ceur|journal|transactions|lecture notes|url|available|retrieved|accessed)/i;

export function cleanReference(text) {
	return String(text || '')
		.normalize('NFC')
		.replace(/https?:\/\/\S+/g, ' ')
		.replace(/\bdoi:\s*\S+/gi, ' ')
		.replace(/\s+/g, ' ')
		.trim();
}

function wordCount(s) {
	return s.split(/\s+/).filter(w => /\p{L}/u.test(w)).length;
}

function isName(part) {
	const p = part.replace(/^(?:and|&)\s+/i, '').trim();
	return !p || INITIALS_NAME.test(p) || FULL_NAME.test(p) || INITIALS_ONLY.test(p) || SURNAME_ONLY.test(p) || /^et al\.?$/i.test(p);
}

/** True when the whole segment is an author list ("A B, C D, and E F", "Smith, J., & Doe, A."). */
function isAuthorList(segment) {
	const parts = segment.split(/,\s*|\s+and\s+|\s*&\s*|;\s*/).filter(p => p.trim());
	if (!parts.length || !parts.every(isName)) return false;
	// Author lists use one style. "A. Rossi, Deep Invented Learning" mixes initials with a Title-Case phrase:
	// that phrase is the title.
	const bare = p => p.replace(/^(?:and|&)\s+/i, '').trim();
	const initials = parts.some(p => INITIALS_NAME.test(bare(p)));
	const full = parts.some(p => FULL_NAME.test(bare(p)) && !/\p{Lu}\./u.test(p));
	if (initials && full) return false;
	// One Title-Case phrase ("Deep Residual Learning") is a title, not a lone author, unless it has initials.
	return parts.length > 1 || /\p{Lu}\./u.test(segment);
}

/** Drops a leading author list ("C. Bosco, E. Ježek, …, et al., Title …") from a comma-separated segment. */
function dropAuthors(segment) {
	const parts = segment.split(/,\s+/);
	let i = 0;
	while (i < parts.length - 1 && (INITIALS_NAME.test(parts[i].replace(/^and\s+/i, '').trim()) || /^et al\.?$/i.test(parts[i].trim()))) i++;
	return parts.slice(i).join(', ');
}

/**
 * Likely titles of a reference, best first (at most 3). Handles
 *   "A. Author, B. Author, Title, in: Venue, 2020."            (numeric, CEUR/Springer style)
 *   "Author A, Author B. 2020. Title. In Proceedings …"          (ACL style)
 *   "Author, A. (2020). Title. Journal …"                        (APA style)
 * @param {string} text
 * @returns {string[]}
 */
export function guessTitles(text) {
	const t = cleanReference(text);
	const segments = t
		.split(/(?<=[\p{Ll}\d)”"’?!])\.\s+|,\s+in:\s+|,\s+In:?\s+|\.\s+In\s+|\(\s*\d{4}[a-z]?\s*\)\.?|(?<=^|\s)\d{4}[a-z]?\.\s*(?=\p{Lu})/u)
		.map(s => s && s.trim())
		.filter(Boolean);
	const out = [];
	const add = (s) => {
		s = s.replace(/^[“"‘']|[”"’']$/g, '').replace(/[.,;:\s]+$/, '').trim();
		if (wordCount(s) >= 3 && !out.includes(s)) out.push(s);
	};
	for (const raw of segments) {
		if (isAuthorList(raw)) continue;
		const s = dropAuthors(raw);
		if (wordCount(s) < 3 || VENUE_START.test(s) || /\(Eds?\.\)/.test(s)) continue;
		add(s);
		// "Title, Journal Name 1 (2007) 77–89": also try the part before a trailing venue after the last comma.
		const comma = s.split(/,\s+/);
		if (comma.length > 1) {
			for (let k = comma.length - 1; k >= 1; k--) {
				const head = comma.slice(0, k).join(', ');
				if (wordCount(head) >= 3) {
					add(head);
					break;
				}
			}
		}
		if (out.length >= 3) break;
	}
	return out.slice(0, 3);
}

/** OpenAlex title search URL. Characters with a meaning in OpenAlex filters (",", ":", "|") are removed. */
export function titleSearchURL(title, { apiKey = '' } = {}) {
	const q = String(title).replace(/[,:;|!()[\]"“”]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 200);
	const url = `${OPENALEX_WORKS}?filter=title.search:${encodeURIComponent(q)}&per-page=5&select=${SELECT}`;
	// Without a key, OpenAlex shares a small free daily budget among everyone on the same IP address. The key goes
	// last: Zotero.HTTP strips "key=…" from the URLs it writes to the debug log.
	const key = String(apiKey || '').trim();
	return key ? `${url}&api_key=${encodeURIComponent(key)}` : url;
}

/** "Giulia Rizzi" → { firstName: 'Giulia', lastName: 'Rizzi' }; keeps particles with the surname ("van der Maaten"). */
export function splitName(display) {
	const words = String(display || '').trim().split(/\s+/).filter(Boolean);
	if (words.length <= 1) return { firstName: '', lastName: words[0] || '' };
	// "Cascione A." / "Rossi A. B.": surname first, initials last.
	let k = words.length;
	while (k > 1 && /^(?:\p{Lu}\.)+-?(?:\p{Lu}\.)*$/u.test(words[k - 1])) k--;
	if (k < words.length) return { firstName: words.slice(k).join(' '), lastName: words.slice(0, k).join(' ') };
	let i = words.length - 1;
	while (i > 1 && PARTICLES.has(words[i - 1].toLowerCase())) i--;
	return { firstName: words.slice(0, i).join(' '), lastName: words.slice(i).join(' ') };
}

function bareDOI(doi) {
	return doi ? String(doi).replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, '').toLowerCase() : null;
}

/** Candidates from an OpenAlex /works response (same shape as Crossref candidates, plus what is needed to create an item). */
export function parseOpenAlexWorks(json) {
	const results = (json && Array.isArray(json.results)) ? json.results : [];
	return results
		.filter(w => w && w.title)
		.map((w) => {
			const names = (w.authorships || []).map(a => a && a.author && a.author.display_name).filter(Boolean);
			const loc = w.primary_location || {};
			const source = loc.source || {};
			const biblio = w.biblio || {};
			return {
				openalexId: String(w.id || '').replace(/^https?:\/\/openalex\.org\//, '') || null,
				doi: bareDOI(w.doi),
				title: String(w.title).replace(/<[^>]+>/g, '').trim(),
				year: w.publication_year || null,
				authors: names.map(n => splitName(n).lastName),
				authorNames: names,
				type: w.type || null,
				venue: source.display_name || null,
				venueType: source.type || null,
				url: loc.landing_page_url || null,
				pdfUrl: loc.pdf_url || null,
				volume: biblio.volume || null,
				issue: biblio.issue || null,
				pages: biblio.first_page ? (biblio.last_page && biblio.last_page !== biblio.first_page ? `${biblio.first_page}-${biblio.last_page}` : biblio.first_page) : null,
			};
		});
}

/**
 * Zotero item data for an OpenAlex work without a usable DOI: item type, fields and creators.
 * Fields that the chosen type does not have are dropped by the caller (Zotero.ItemFields.isValidForType).
 */
export function itemDataFromOpenAlex(c) {
	const venue = c.venue || '';
	const conferenceLike = c.venueType === 'conference' || /proceedings|conference|workshop|symposium|ceur|evalita|clic-it/i.test(venue);
	let itemType;
	const fields = { title: c.title };
	if (c.type === 'preprint') itemType = 'preprint';
	else if (c.type === 'book-chapter') itemType = 'bookSection';
	else if (c.type === 'book') itemType = 'book';
	else if (c.venueType === 'journal' && !conferenceLike) itemType = 'journalArticle';
	else if (conferenceLike) itemType = 'conferencePaper';
	else itemType = 'document';

	if (venue) {
		if (itemType === 'conferencePaper') fields.proceedingsTitle = venue;
		else if (itemType === 'journalArticle') fields.publicationTitle = venue;
		else if (itemType === 'bookSection') fields.bookTitle = venue;
		else if (itemType === 'preprint') fields.repository = venue;
		else fields.publisher = venue;
	}
	if (c.year) fields.date = String(c.year);
	if (c.doi) fields.DOI = c.doi;
	// The PDF link first: "Get full text" can then download it directly (CEUR-WS landing pages are the PDF).
	const url = c.pdfUrl || c.url;
	if (url) fields.url = url;
	if (c.volume) fields.volume = String(c.volume);
	if (c.issue) fields.issue = String(c.issue);
	if (c.pages) fields.pages = String(c.pages);
	if (c.openalexId) fields.extra = `OpenAlex: ${c.openalexId}`;

	const creators = (c.authorNames || []).map(n => ({ ...splitName(n), creatorType: 'author' }));
	return { itemType, fields, creators };
}
