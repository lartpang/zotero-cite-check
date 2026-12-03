// Find each bibliography entry's identity (DOI / arXiv id / Crossref) and get it into the library and a collection
// without duplicates. Uses Zotero globals; the matching rules live in ../lib/match.js.
//
// Internal APIs relied on (verified in Zotero 10's omni.ja):
//   - Zotero.Search conditions 'libraryID', 'noChildren', 'field' (any field name, e.g. DOI, url, extra, title), 'collection'
//     (xpcom/data/searchConditions.js); search.search() resolves to item IDs.
//   - Zotero.Translate.Search: setIdentifier({ DOI } | { arXiv }), getTranslators(), setTranslator(), and
//     translate({ libraryID, collections, saveAttachments }) -> Promise of the saved items
//     (xpcom/translate/src/translation/translate.js).
import { extractIdentifiers, isConvincingMatch, normalizeTitle, parseCrossrefWorks } from '../lib/match.js';
import { attemptIdentity, describeAttempt, importAttempts } from '../lib/attempts.js';
import { guessTitles, itemDataFromOpenAlex, parseOpenAlexWorks, titleSearchURL } from '../lib/openalex.js';
import { REVIEW_TAG, itemDataFromReference } from '../lib/reference-item.js';
import { withoutLinks } from '../lib/security.js';

const USER_AGENT = 'CiteCheck/0.1 (Zotero plugin)';
const CROSSREF = 'https://api.crossref.org/works';
const MAX_QUERY_CHARS = 600;
const RETRIES = 3;

// The plugin runs in the bootstrap sandbox, which has no setTimeout or AbortController (see test/unit/sandbox-globals.test.js).
const sleep = ms => Zotero.Promise.delay(ms);

/**
 * GET a JSON document. Retries 429 and 5xx responses with a short backoff. Sends only a generic User-Agent.
 * @param {string} url
 * @param {{ retries?: number, baseDelay?: number, timeout?: number }} [options]
 */
export async function fetchJSON(url, { retries = RETRIES, baseDelay = 1000, timeout = 30000 } = {}) {
	for (let attempt = 0; ; attempt++) {
		try {
			const xhr = await Zotero.HTTP.request('GET', url, {
				responseType: 'json',
				headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
				timeout,
				// No cookies: the lookups carry nothing that identifies the user.
				anon: true,
			});
			if (xhr.response && typeof xhr.response === 'object') return xhr.response;
			return JSON.parse(xhr.responseText);
		}
		catch (e) {
			const status = e?.status;
			const retryable = status === 429 || (status >= 500 && status < 600);
			if (!retryable || attempt >= retries) throw e;
			await sleep(baseDelay * 2 ** attempt);
		}
	}
}

function doiOf(item) {
	let doi = item.getField('DOI') || '';
	if (!doi) {
		const m = (item.getField('extra') || '').match(/^DOI:\s*(\S+)/im);
		if (m) doi = m[1];
	}
	return doi.trim().replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, '').toLowerCase();
}

function arxivMatches(item, id) {
	const re = new RegExp(`(?:arxiv(?:\\.org\\/(?:abs|pdf)\\/|\\.|:\\s*)|^)${id.replace(/[.\/]/g, '\\$&')}(?:v\\d+)?(?![\\d])`, 'im');
	const haystacks = [item.getField('url'), item.getField('extra'), item.getField('DOI')];
	return haystacks.some(h => h && re.test(h));
}

/** False for empty titles and the "[No title found]" placeholder of some translators. */
function hasRealTitle(item) {
	const t = String(item.getField('title') || '').trim();
	return !!t && !/^\[no title found\]$/i.test(t);
}

function yearOf(item) {
	const m = (item.getField('date') || '').match(/\b(1[5-9]\d\d|20\d\d)\b/);
	return m ? Number(m[1]) : null;
}

/** Regular, non-deleted items of the library whose field contains a string (Zotero's search is a substring match). */
async function itemsWhereField(libraryID, field, value) {
	const s = new Zotero.Search();
	s.libraryID = libraryID;
	s.addCondition('noChildren', 'true');
	s.addCondition(field, 'contains', value);
	const ids = await s.search();
	if (!ids.length) return [];
	const items = await Zotero.Items.getAsync(ids);
	// Title-less items (e.g. a volume imported by mistake) are never "the same paper".
	return items.filter(i => i.isRegularItem() && !i.deleted && hasRealTitle(i));
}

/**
 * Look for a library item with this identity: DOI, arXiv id, or normalized title (+ year when both are known).
 * @param {number} libraryID
 * @param {{ doi?: string|null, arxiv?: string|null, title?: string|null, year?: number|null }} query
 * @returns {Promise<Zotero.Item|null>}
 */
export async function findExisting(libraryID, { doi, arxiv, title, year } = {}) {
	if (doi) {
		const want = doi.toLowerCase();
		for (const item of await itemsWhereField(libraryID, 'DOI', want)) {
			if (doiOf(item) === want) return item;
		}
	}
	if (arxiv) {
		const seen = new Set();
		const candidates = [
			...await itemsWhereField(libraryID, 'url', arxiv),
			...await itemsWhereField(libraryID, 'extra', arxiv),
			...await itemsWhereField(libraryID, 'DOI', arxiv),
		];
		for (const item of candidates) {
			if (seen.has(item.id)) continue;
			seen.add(item.id);
			if (arxivMatches(item, arxiv)) return item;
		}
	}
	const wanted = normalizeTitle(title);
	if (wanted) {
		// Search by the longest plain word (substring match), then compare whole normalized titles.
		const word = (String(title).match(/[A-Za-z]{5,}/g) || []).sort((a, b) => b.length - a.length)[0];
		const pool = word
			? await itemsWhereField(libraryID, 'title', word)
			: (await Zotero.Items.getAll(libraryID)).filter(i => i.isRegularItem() && !i.deleted && hasRealTitle(i));
		for (const item of pool) {
			if (normalizeTitle(item.getField('title')) !== wanted) continue;
			const y = yearOf(item);
			if (year && y && Math.abs(year - y) > 1) continue;
			return item;
		}
	}
	return null;
}

/**
 * Work out what an entry is, without writing anything.
 * @param {{ text: string, year?: number|string|null, firstAuthor?: string|null }} entry
 * @param {{ libraryID: number, fetchJSON?: (url: string) => Promise<any> }} options
 * @returns {Promise<{ status: 'existing'|'new'|'unresolved', item?: Zotero.Item, doi?: string|null, arxiv?: string|null, title?: string|null, reason: string }>}
 */
export async function resolveEntry(entry, { libraryID, fetchJSON: fetcher = fetchJSON, skipIdentifiers = false }) {
	const text = String(entry?.text ?? '').trim();
	if (!text) return { status: 'unresolved', reasonCode: 'empty', reason: 'empty reference' };
	const ids = skipIdentifiers ? { doi: null, arxiv: null } : extractIdentifiers(text);
	if (ids.doi || ids.arxiv) {
		const source = ids.doi ? 'doi' : 'arxiv';
		const item = await findExisting(libraryID, ids);
		if (item) return { status: 'existing', source, item, ...ids, title: item.getField('title'), reason: `already in library (${ids.doi ? 'DOI' : 'arXiv'})` };
		if (ids.doi) return { status: 'new', source, ...ids, title: null, lookedUp: false, reason: 'DOI in reference' };
		// Only an arXiv id: cite the published version when Crossref / OpenAlex know it ("…, in: Proceedings of
		// EMNLP 2019 … URL: arxiv.org/abs/1908.10084"); the arXiv id stays as the next route.
		const published = await lookup(entry, text, { libraryID, fetcher });
		if (published.status === 'existing') return { ...published, arxiv: ids.arxiv };
		if (published.status === 'new') {
			return { ...published, arxiv: ids.arxiv, lookedUp: true, reason: `${published.reason} (arXiv ${ids.arxiv} in reference)` };
		}
		return { status: 'new', source, ...ids, title: null, lookedUp: true, reason: 'arXiv id in reference' };
	}
	return lookup(entry, text, { libraryID, fetcher });
}

/** Crossref, then OpenAlex. */
async function lookup(entry, text, { libraryID, fetcher }) {
	// What leaves this computer carries no web addresses: a reference may link private data or a shared copy, with
	// the access token in the link. Identifiers (DOI, arXiv) were taken out of the full text before.
	text = withoutLinks(text);
	const crossref = await lookupCrossref(entry, text, { libraryID, fetcher });
	if (crossref.status !== 'unresolved') return crossref;
	// Second source: OpenAlex by guessed title. It also knows works without a DOI (CEUR-WS, repositories).
	const openalex = await lookupOpenAlex(entry, text, { libraryID, fetcher });
	if (openalex.status !== 'unresolved') return openalex;

	// Neither: report the more telling of the two failures (a rejected candidate beats "nothing found").
	const rank = { 'weak-match': 3, 'lookup-failed': 2, 'no-candidates': 1 };
	const best = (rank[openalex.reasonCode] || 0) > (rank[crossref.reasonCode] || 0) ? openalex : crossref;
	return {
		status: 'unresolved',
		reasonCode: best.reasonCode,
		candidateTitle: crossref.candidateTitle || openalex.candidateTitle || null,
		reason: `Crossref: ${crossref.reason}; OpenAlex: ${openalex.reason}`,
	};
}

async function lookupCrossref(entry, text, { libraryID, fetcher }) {
	const url = `${CROSSREF}?query.bibliographic=${encodeURIComponent(withoutLinks(text, MAX_QUERY_CHARS))}&rows=3&select=DOI,title,author,issued,type,score`;
	let candidates;
	try {
		candidates = parseCrossrefWorks(await fetcher(url));
	}
	catch (e) {
		return { status: 'unresolved', reasonCode: 'lookup-failed', reason: `lookup failed: ${e?.message || e}` };
	}
	if (!candidates.length) return { status: 'unresolved', reasonCode: 'no-candidates', reason: 'no candidates' };
	let lastReason = '';
	for (const c of candidates) {
		const verdict = isConvincingMatch(entry, c);
		if (!verdict.ok) {
			lastReason ||= verdict.reason;
			continue;
		}
		const year = Number.parseInt(c.year, 10) || null;
		const item = await findExisting(libraryID, { doi: c.doi, title: c.title, year });
		if (item) return { status: 'existing', source: 'library', item, doi: c.doi, title: item.getField('title'), reason: 'already in library (Crossref match)' };
		return { status: 'new', source: 'crossref', doi: c.doi, title: c.title, reason: `Crossref match: ${verdict.reason}` };
	}
	return {
		status: 'unresolved',
		reasonCode: 'weak-match',
		candidateTitle: candidates[0].title || null,
		reason: `no convincing match (${lastReason})`,
	};
}

/** "Create items from the reference text when nothing is found" (Settings → Cite Check). */
function createFromReferenceEnabled() {
	try {
		return !!Zotero.Prefs.get('extensions.cite-check.createFromReference', true);
	}
	catch {
		return false;
	}
}

/** The user's OpenAlex API key (Settings → Cite Check), or ''. */
function openAlexKey() {
	try {
		return String(Zotero.Prefs.get('extensions.cite-check.openalexApiKey', true) || '').trim();
	}
	catch {
		return '';
	}
}

async function lookupOpenAlex(entry, text, { libraryID, fetcher }) {
	const apiKey = openAlexKey();
	const titles = guessTitles(text);
	if (!titles.length) return { status: 'unresolved', reasonCode: 'no-candidates', reason: 'no title found in the reference' };
	let rejected = null;
	let lastReason = 'no candidates';
	let failed = null;
	// At most two queries: the best title guess, then the next one only if the first found nothing usable.
	for (const title of titles.slice(0, 2)) {
		let candidates;
		try {
			candidates = parseOpenAlexWorks(await fetcher(titleSearchURL(title, { apiKey })));
		}
		catch (e) {
			failed = `lookup failed: ${e?.message || e}`;
			continue;
		}
		for (const c of candidates) {
			const verdict = isConvincingMatch(entry, c);
			if (!verdict.ok) {
				rejected ||= c;
				lastReason = `no convincing match (${verdict.reason})`;
				continue;
			}
			const item = await findExisting(libraryID, { doi: c.doi, title: c.title, year: c.year });
			if (item) return { status: 'existing', source: 'library', item, doi: c.doi, title: item.getField('title'), reason: 'already in library (OpenAlex match)' };
			return {
				status: 'new',
				source: 'openalex',
				doi: c.doi,
				title: c.title,
				// Without a DOI the item is created from this record; with one it is the fallback if the translator fails.
				metadata: itemDataFromOpenAlex(c),
				reason: `OpenAlex match ${c.openalexId}: ${verdict.reason}`,
			};
		}
	}
	if (rejected) return { status: 'unresolved', reasonCode: 'weak-match', candidateTitle: rejected.title, reason: lastReason };
	if (failed) return { status: 'unresolved', reasonCode: 'lookup-failed', reason: failed };
	return { status: 'unresolved', reasonCode: 'no-candidates', reason: 'no candidates' };
}

/**
 * Creates a regular item from item data ({ itemType, fields, creators }), e.g. an OpenAlex record without a DOI.
 * Fields the item type does not have are skipped.
 * @returns {Promise<Zotero.Item>}
 */
export async function createFromMetadata(data, { libraryID, collectionID }) {
	const item = new Zotero.Item(data.itemType);
	item.libraryID = libraryID;
	const itemTypeID = Zotero.ItemTypes.getID(data.itemType);
	for (const [field, value] of Object.entries(data.fields || {})) {
		const fieldID = Zotero.ItemFields.getID(field);
		if (value && fieldID && Zotero.ItemFields.isValidForType(fieldID, itemTypeID)) item.setField(field, value);
	}
	if (data.creators && data.creators.length) item.setCreators(data.creators);
	for (const tag of data.tags || []) item.addTag(tag);
	if (collectionID) item.setCollections([collectionID]);
	await item.saveTx();
	return item;
}

/**
 * Import one item through Zotero's translators, into a library and (optionally) a collection.
 * @param {{ doi?: string }|{ arxiv?: string }} identifier
 * @param {{ libraryID: number, collectionID?: number }} options
 * @returns {Promise<Zotero.Item>}
 */
export async function importIdentifier(identifier, { libraryID, collectionID }) {
	const translate = new Zotero.Translate.Search();
	translate.setIdentifier(identifier.doi ? { DOI: identifier.doi } : { arXiv: identifier.arxiv });
	const translators = await translate.getTranslators();
	if (!translators || !translators.length) throw new Error('no translator for this identifier');
	translate.setTranslator(translators);
	const items = await translate.translate({
		libraryID,
		collections: collectionID ? [collectionID] : undefined,
		saveAttachments: false,
	});
	if (!items || !items.length) throw new Error('translator returned no items');
	return items[0];
}

async function addToCollection(item, collectionID) {
	if (!collectionID || item.inCollection(collectionID)) return;
	item.addToCollection(collectionID);
	await item.saveTx();
}

/**
 * Resolve every entry and put it into the library and collection. Results keep the entry order.
 * @param {Array<{ key: string, text: string, year?: number|string|null, firstAuthor?: string|null }>} entries
 * @param {{ libraryID: number, collectionID?: number, concurrency?: number, onProgress?: (p: { done: number, total: number }) => void,
 *   fetchJSON?: Function, importer?: Function, signal?: AbortSignal }} options
 * @returns {Promise<Array<{ key: string, status: 'existing'|'new'|'unresolved', itemKey: string|null, doi: string|null, title: string|null, reason: string }>>}
 */
export async function resolveAndImport(entries, { libraryID, collectionID, concurrency = 3, onProgress, onEntry, fetchJSON: fetcher = fetchJSON, importer = importIdentifier, creator = createFromMetadata, signal, resolver = resolveEntry, createFromReference = createFromReferenceEnabled() } = {}) {
	const results = new Array(entries.length);
	const entriesIndex = new Map(entries.map((e, i) => [e, i]));
	const inFlight = new Map(); // identity -> Promise<Zotero.Item>, so two entries citing one paper import it once
	let next = 0;
	let done = 0;
	const emit = (i, event) => {
		try {
			onEntry?.(i, event);
		}
		catch (e) {
			// UI callbacks must not break the batch
		}
	};

	/** Runs one import route after the other; one that fails (arXiv 403, no translator) hands over to the next. */
	async function tryAttempts(attempts, failures) {
		for (const a of attempts) {
			try {
				const item = a.metadata
					? await creator(a.metadata, { libraryID, collectionID })
					: await importer(a.doi ? { doi: a.doi } : { arxiv: a.arxiv }, { libraryID, collectionID });
				// A DOI of a whole volume yields an item without a title ("[No title found]"): never keep that.
				if (!hasRealTitle(item)) {
					await item.eraseTx();
					throw new Error('the imported item has no title');
				}
				return { item, used: a };
			}
			catch (e) {
				failures.push(`${describeAttempt(a)}: ${e?.message || e}`);
			}
		}
		return null;
	}

	async function importFirstWorking(entry, r, attempts) {
		const failures = [];
		const ok = await tryAttempts(attempts, failures);
		if (ok) return { ...ok, notes: failures.length ? [`fell back after ${failures.join('; ')}`] : [] };
		// Every route from the identifier in the text failed: look the reference up by its text instead.
		if (r.lookedUp === false && !signal?.aborted) {
			const again = await resolver(entry, { libraryID, fetchJSON: fetcher, skipIdentifiers: true });
			if (again.status === 'existing') return { existing: true, item: again.item, reason: again.reason };
			if (again.status === 'new') {
				const tried = new Set(attempts.map(a => JSON.stringify(a)));
				const more = importAttempts(again).filter(a => !tried.has(JSON.stringify(a)));
				const ok2 = await tryAttempts(more, failures);
				if (ok2) return { ...ok2, notes: [`fell back after ${failures.join('; ')}`, again.reason] };
			}
		}
		throw new Error(failures.join('; ') || 'nothing to import');
	}

	async function fromReference(entry, r) {
		const data = itemDataFromReference(entry);
		if (!data) return null;
		emit(entriesIndex.get(entry), { phase: 'import' });
		const existing = await findExisting(libraryID, { title: data.fields.title, year: entry.year || null });
		if (existing) {
			await addToCollection(existing, collectionID);
			return { status: 'existing', source: 'library', itemKey: existing.key, title: existing.getField('title'), reason: 'already in library (title of the reference)' };
		}
		const item = await creator(data, { libraryID, collectionID });
		return {
			status: 'new', source: 'reference', itemKey: item.key, title: item.getField('title'),
			candidateTitle: r.candidateTitle || null,
			reason: `created from the reference text, tagged ${REVIEW_TAG} (${r.reason})`,
		};
	}

	async function handle(entry, i) {
		const base = {
			key: entry.key, itemKey: null, doi: null, arxiv: null, title: null,
			source: null, reasonCode: null, candidateTitle: null,
		};
		if (signal?.aborted) return { ...base, status: 'cancelled', reasonCode: 'aborted', reason: 'aborted' };
		try {
			emit(i, { phase: 'lookup' });
			const r = await resolver(entry, { libraryID, fetchJSON: fetcher });
			const found = { source: r.source || null, doi: r.doi || null, arxiv: r.arxiv || null };
			if (r.status === 'existing') {
				await addToCollection(r.item, collectionID);
				return { ...base, ...found, status: 'existing', itemKey: r.item.key, title: r.title || null, reason: r.reason };
			}
			if (r.status === 'unresolved') {
				// Optional: no database knows it, so build the item from the reference itself (tagged 待核对).
				// Not after a failed lookup (network): that should be retried, not papered over.
				if (createFromReference && (r.reasonCode === 'no-candidates' || r.reasonCode === 'weak-match')) {
					const made = await fromReference(entry, r);
					if (made) return { ...base, ...made };
				}
				return { ...base, status: 'unresolved', reasonCode: r.reasonCode || 'error', candidateTitle: r.candidateTitle || null, reason: r.reason };
			}
			if (signal?.aborted) return { ...base, ...found, status: 'cancelled', title: r.title || null, reasonCode: 'aborted', reason: 'aborted' };

			emit(i, { phase: 'import' });
			const attempts = importAttempts(r);
			const identity = attemptIdentity(attempts, normalizeTitle(r.title || entry.text));
			let pending = inFlight.get(identity);
			const duplicate = !!pending;
			if (!pending) {
				pending = importFirstWorking(entry, r, attempts);
				inFlight.set(identity, pending);
			}
			let outcome;
			try {
				outcome = await pending;
			}
			catch (e) {
				return { ...base, ...found, status: 'unresolved', title: r.title || null, reasonCode: 'import-failed', reason: `import failed: ${e?.message || e}` };
			}
			if (outcome.existing) {
				await addToCollection(outcome.item, collectionID);
				return { ...base, ...found, status: 'existing', itemKey: outcome.item.key, title: outcome.item.getField('title'), reason: outcome.reason };
			}
			const item = outcome.item;
			await addToCollection(item, collectionID);
			const title = item.getField('title') || r.title || null;
			const used = outcome.used;
			return {
				...base, ...found,
				// What actually worked: e.g. the published DOI found for an arXiv-only reference.
				doi: used.doi || found.doi, arxiv: used.arxiv || found.arxiv,
				status: duplicate ? 'existing' : 'new', itemKey: item.key, title,
				reasonCode: duplicate ? 'duplicate' : null,
				reason: duplicate ? 'same paper as an earlier entry' : [r.reason, ...outcome.notes].filter(Boolean).join('; '),
			};
		}
		catch (e) {
			return { ...base, status: 'unresolved', reasonCode: 'error', reason: `error: ${e?.message || e}` };
		}
	}

	async function worker() {
		while (next < entries.length) {
			const i = next++;
			const t0 = Date.now();
			emit(i, { phase: 'start' });
			const result = await handle(entries[i], i);
			result.ms = Date.now() - t0;
			results[i] = result;
			emit(i, { phase: 'done', result });
			onProgress?.({ done: ++done, total: entries.length });
		}
	}

	const n = Math.max(1, Math.min(concurrency | 0 || 1, entries.length || 1));
	await Promise.all(Array.from({ length: n }, worker));
	return results;
}
