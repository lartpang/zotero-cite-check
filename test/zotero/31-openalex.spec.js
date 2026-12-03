// OpenAlex after Crossref: works without a DOI are created from the OpenAlex record (no network: fake fetchJSON).
import { resolveAndImport, resolveEntry } from '../../src/zotero/resolve.js';

describe('OpenAlex fallback', function () {
	const stamp = Date.now();
	const libraryID = Zotero.Libraries.userLibraryID;
	const created = [];
	let collection;

	const title = `Detecting invented irony in short texts ${stamp}`;
	const text = `A. Rossi, B. Bianchi, ${title}, in: Proceedings of the Tenth Workshop on Examples, CEUR-WS.org, 2024, pp. 1–9.`;
	const ceurWork = {
		id: `https://openalex.org/W${stamp}`,
		doi: null,
		title,
		publication_year: 2024,
		type: 'article',
		authorships: [{ author: { display_name: 'Anna Rossi' } }, { author: { display_name: 'Bruno Bianchi' } }],
		primary_location: { landing_page_url: `https://ceur-ws.org/Vol-9999/${stamp}.pdf`, source: { display_name: 'CEUR Workshop Proceedings', type: 'book series' } },
		biblio: { volume: '9999', first_page: '1', last_page: '9' },
	};

	/** Crossref finds nothing; OpenAlex answers title searches with `works`. */
	function fakeFetch(works) {
		const urls = [];
		const fn = async (url) => {
			urls.push(url);
			if (url.startsWith('https://api.crossref.org/')) return { message: { items: [] } };
			if (url.startsWith('https://api.openalex.org/')) return { results: works };
			throw new Error('unexpected URL ' + url);
		};
		fn.urls = urls;
		return fn;
	}

	before(async function () {
		collection = new Zotero.Collection();
		collection.libraryID = libraryID;
		collection.name = `CiteCheck OpenAlex ${stamp}`;
		await collection.saveTx();
	});

	after(async function () {
		for (const item of created) await item.eraseTx();
		if (collection) await collection.eraseTx();
	});

	it('searches OpenAlex by the guessed title after Crossref finds nothing', async function () {
		const fetch = fakeFetch([ceurWork]);
		const r = await resolveEntry({ text, year: 2024, firstAuthor: 'Rossi' }, { libraryID, fetchJSON: fetch });
		assert.equal(r.status, 'new');
		assert.equal(r.source, 'openalex');
		assert.isNull(r.doi);
		assert.equal(r.metadata.itemType, 'conferencePaper');
		const openalexURL = fetch.urls.find(u => u.startsWith('https://api.openalex.org/'));
		assert.include(decodeURIComponent(openalexURL), 'title.search:Detecting invented irony in short texts');
	});

	it('sends the OpenAlex API key from the settings, and none when it is empty', async function () {
		const PREF = 'extensions.cite-check.openalexApiKey';
		try {
			Zotero.Prefs.set(PREF, `test-key-${stamp}`, true);
			const withKey = fakeFetch([ceurWork]);
			await resolveEntry({ text, year: 2024, firstAuthor: 'Rossi' }, { libraryID, fetchJSON: withKey });
			const openalexURL = withKey.urls.find(u => u.startsWith('https://api.openalex.org/'));
			assert.isTrue(openalexURL.endsWith(`&api_key=test-key-${stamp}`));
			assert.notInclude(withKey.urls.find(u => u.startsWith('https://api.crossref.org/')), 'test-key');

			Zotero.Prefs.set(PREF, '', true);
			const without = fakeFetch([ceurWork]);
			await resolveEntry({ text, year: 2024, firstAuthor: 'Rossi' }, { libraryID, fetchJSON: without });
			assert.notInclude(without.urls.join(' '), 'api_key');
		}
		finally {
			Zotero.Prefs.clear(PREF, true);
		}
	});

	it('a wrong-year OpenAlex hit is rejected, and both sources are named in the reason', async function () {
		const r = await resolveEntry({ text, year: 2024, firstAuthor: 'Rossi' }, { libraryID, fetchJSON: fakeFetch([{ ...ceurWork, publication_year: 2015 }]) });
		assert.equal(r.status, 'unresolved');
		assert.equal(r.reasonCode, 'weak-match');
		assert.equal(r.candidateTitle, title);
		assert.include(r.reason, 'Crossref:');
		assert.include(r.reason, 'OpenAlex:');
	});

	it('creates a conference paper from the OpenAlex record, in the collection', async function () {
		const results = await resolveAndImport([{ key: '1', text, year: 2024, firstAuthor: 'Rossi' }], {
			libraryID,
			collectionID: collection.id,
			fetchJSON: fakeFetch([ceurWork]),
			importer: async () => {
				throw new Error('importer must not be called without a DOI');
			},
		});
		assert.equal(results[0].status, 'new');
		assert.equal(results[0].source, 'openalex');
		const item = Zotero.Items.getByLibraryAndKey(libraryID, results[0].itemKey);
		created.push(item);
		assert.equal(item.itemType, 'conferencePaper');
		assert.equal(item.getField('title'), title);
		assert.equal(item.getField('proceedingsTitle'), 'CEUR Workshop Proceedings');
		assert.equal(item.getField('url'), ceurWork.primary_location.landing_page_url);
		assert.equal(item.getField('date'), '2024');
		assert.include(item.getField('extra'), `OpenAlex: W${stamp}`);
		assert.deepEqual(item.getCreators().map(c => c.lastName), ['Rossi', 'Bianchi']);
		assert.isTrue(item.inCollection(collection.id));
	});

	it('falls back to the OpenAlex record when the DOI translator fails', async function () {
		const withDoi = { ...ceurWork, id: `https://openalex.org/W${stamp}x`, doi: `https://doi.org/10.9999/nowhere.${stamp}`, title: `${title} revisited` };
		const results = await resolveAndImport([{ key: '2', text: text.replace(title, `${title} revisited`), year: 2024, firstAuthor: 'Rossi' }], {
			libraryID,
			collectionID: collection.id,
			fetchJSON: fakeFetch([withDoi]),
			importer: async () => {
				throw new Error('no translator for this identifier');
			},
		});
		assert.equal(results[0].status, 'new');
		const item = Zotero.Items.getByLibraryAndKey(libraryID, results[0].itemKey);
		created.push(item);
		assert.equal(item.getField('DOI'), `10.9999/nowhere.${stamp}`);
		assert.equal(item.getField('title'), `${title} revisited`);
	});
});
