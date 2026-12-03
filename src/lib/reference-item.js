// Zotero item data built from the reference text itself (pure, no Zotero). Used when no database knows the work
// (e.g. a CEUR-WS preface) and the user either turned on "create from the reference" or added it by URL.
// Items made this way carry the "待核对" tag: they are only as good as the parse.
import { FULL_NAME, INITIALS_NAME, INITIALS_ONLY, SURNAME_ONLY, cleanReference, guessTitles, splitName } from './openalex.js';
import { publicURL } from './security.js';

export const REVIEW_TAG = '待核对';

const CONFERENCE = /proceedings|conference|workshop|symposium|findings of|congress|clic-it|evalita|semeval|neurips|icml|iclr|acl|emnlp|naacl|coling|lrec|aaai|ijcai|cvpr|iccv|eccv|sigir|kdd|www/i;

/** First URL in the reference ("URL: http: //arxiv.org/abs/1908.10084" has a stray space after the scheme). */
export function referenceURL(text) {
	const m = String(text || '').replace(/\b(https?):\s+\/\//gi, '$1://').match(/https?:\/\/[^\s<>"]+/i);
	return m ? m[0].replace(/[.,;)\]]+$/, '') : null;
}

/**
 * Authors of a reference: "C. Bosco, E. Ježek", "Mario Rossi, Anna Bianchi, and Luca Verdi",
 * "Rossi, M., & Bianchi, A.", or a corporate author ("The Council of Europe").
 * @returns {Array<{ firstName: string, lastName: string, creatorType: 'author', fieldMode?: 1 }>}
 */
export function parseAuthors(segment) {
	// Keep a final "." (it belongs to the initials in "Bianchi, A."); drop "et al." and trailing separators.
	const s = String(segment || '').normalize('NFC').replace(/,?\s*\bet al\.?/gi, '').replace(/[,;\s]+$/, '').trim();
	if (!s) return [];
	const parts = s.split(/\s*;\s*|,\s+(?:and\s+|&\s*)?|\s+and\s+|\s*&\s*/)
		.map(p => p.trim().replace(/(?<!(?:^|[\s.-])\p{Lu})\.$/u, '')) // "Verdi." → "Verdi", but "A." stays
		.filter(Boolean);
	const out = [];
	for (let i = 0; i < parts.length; i++) {
		const p = parts[i];
		const initialsFirst = p.match(/^((?:\p{Lu}\.\s?-?)+(?:\s?\p{Lu}\.)*)\s*(\p{Lu}.*)$/u);
		if (initialsFirst && INITIALS_NAME.test(p)) {
			out.push({ firstName: initialsFirst[1].trim(), lastName: initialsFirst[2].trim(), creatorType: 'author' });
		}
		else if (SURNAME_ONLY.test(p) && (INITIALS_ONLY.test(parts[i + 1] || '') || /^\p{Lu}$/u.test(parts[i + 1] || ''))) {
			out.push({ firstName: parts[i + 1].trim(), lastName: p, creatorType: 'author' });
			i++;
		}
		else if (FULL_NAME.test(p)) {
			out.push({ ...splitName(p), creatorType: 'author' });
		}
		else {
			// An organisation, or something we cannot split: one single-field creator.
			out.push({ firstName: '', lastName: p.replace(/^the\s+/i, 'The '), creatorType: 'author', fieldMode: 1 });
		}
	}
	return out;
}

function venueOf(after) {
	let v = after.replace(/^[\s.,:;]+/, '').replace(/^in:?\s+/i, '').trim();
	// "J. May, E. Shutova (Eds.), Proceedings of …": drop the editors.
	const eds = v.search(/\(Eds?\.\),?\s*/);
	if (eds >= 0) v = v.slice(eds).replace(/^\(Eds?\.\),?\s*/, '');
	const cut = v.search(/,\s*(?:19|20)\d{2}\b|\s\(\s*(?:19|20)\d{2}\s*\)|,\s*pp?\.|,\s*pages\b|\.\s+(?:URL|doi|Available)\b|,\s*(?:Association for|ACM|IEEE|Springer|ELRA|Curran|CEUR-WS|PMLR)\b|\.\s*$/i);
	if (cut > 0) v = v.slice(0, cut);
	v = v.replace(/[\s.,;:]+$/, '').trim();
	if (!v || /^(?:19|20)\d{2}\b/.test(v)) return null; // only a year left
	return v;
}

/** "Annu. Rev. Psychol., 58: 47–73", "Policy & Internet 7(2):223–242", "Communication methods and measures 1". */
function journalParts(venue) {
	const m = venue.match(/^(.*?)[,\s]+(\d+)\s*(?:\((\d+)\))?\s*(?:[:,]\s*(\d+)\s*[–-]+\s*(\d+))?$/);
	if (!m || !m[1]) return { name: venue };
	return { name: m[1].replace(/[,\s]+$/, ''), volume: m[2], issue: m[3] || null, pages: m[4] ? `${m[4]}-${m[5]}` : null };
}

function pagesOf(text) {
	const m = text.match(/\bpp?\.\s*(\d+)\s*[–-]+\s*(\d+)|\bpages\s+(\d+)\s*[–-]+\s*(\d+)|\)\s*(\d+)\s*[–-]+\s*(\d+)/i);
	if (!m) return null;
	const [a, b] = m.slice(1).filter(Boolean);
	return `${a}-${b}`;
}

/**
 * @param {{ text: string, year?: number|null }} entry
 * @param {{ url?: string|null }} [extra] a URL given by the user wins over one found in the text
 * @returns {{ itemType: string, fields: object, creators: object[], tags: string[] }|null} null without a usable title
 */
export function itemDataFromReference(entry, { url = null } = {}) {
	const raw = String(entry?.text || '');
	const text = cleanReference(raw);
	const title = guessTitles(raw)[0];
	if (!title) return null;
	const at = text.indexOf(title);
	const before = at >= 0 ? text.slice(0, at) : '';
	const after = at >= 0 ? text.slice(at + title.length) : '';
	// "Authors. 2017. Title" / "Authors (2017). Title": the year is not part of the author list.
	const authors = before.replace(/\(?\s*(?:19|20)\d{2}[a-z]?\s*\)?[.,]?\s*$/, '');

	const venue = venueOf(after);
	let itemType;
	if (venue && /\b(?:press|publishers?|publishing|verlag)\b/i.test(venue)) itemType = 'book';
	else if (venue && CONFERENCE.test(venue)) itemType = 'conferencePaper';
	else if (/arxiv/i.test(raw) && (!venue || /arxiv/i.test(venue))) itemType = 'preprint';
	else if (venue) itemType = 'journalArticle';
	else itemType = 'document';

	const fields = { title };
	if (venue && !/arxiv/i.test(venue)) {
		if (itemType === 'conferencePaper') fields.proceedingsTitle = venue;
		else if (itemType === 'book') fields.publisher = venue;
		else if (itemType === 'journalArticle') {
			const j = journalParts(venue);
			fields.publicationTitle = j.name;
			if (j.volume) fields.volume = j.volume;
			if (j.issue) fields.issue = j.issue;
			if (j.pages) fields.pages = j.pages;
		}
	}
	if (entry.year) fields.date = String(entry.year);
	const pages = pagesOf(after);
	if (pages && !fields.pages) fields.pages = pages;
	// Only a public form of the link is kept (no credentials, no signed or token query): items sync.
	const link = publicURL(url || referenceURL(raw)).url;
	if (link) fields.url = link;
	fields.extra = 'Cite Check: created from the reference text; check the details.';

	return { itemType, fields, creators: parseAuthors(authors), tags: [REVIEW_TAG] };
}
