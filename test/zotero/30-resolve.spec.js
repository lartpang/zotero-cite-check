// Resolving bibliography entries against the library (no network: fetchJSON and the importer are fakes).
import { findExisting, resolveAndImport, resolveEntry } from '../../src/zotero/resolve.js';

describe('resolve and import references', function () {
	const stamp = Date.now();
	const libraryID = Zotero.Libraries.userLibraryID;
	let collection;
	let doiItem;
	let titleItem;
	let arxivItem;
	const importedItems = [];

	async function newItem(type, fields) {
		const item = new Zotero.Item(type);
		for (const [k, v] of Object.entries(fields)) item.setField(k, v);
		await item.saveTx();
		return item;
	}

	function crossref(items) {
		return { message: { items } };
	}

	before(async function () {
		collection = new Zotero.Collection();
		collection.libraryID = libraryID;
		collection.name = `CiteCheck resolve ${stamp}`;
		await collection.saveTx();

		doiItem = await newItem('journalArticle', { title: `Resolve fixture alpha ${stamp}`, DOI: `10.9999/CiteCheck.${stamp}`, date: '2020' });
		titleItem = await newItem('journalArticle', { title: `Quantum zebra migration patterns ${stamp}`, date: '2019-05-01' });
		arxivItem = await newItem('preprint', { title: `Arxiv fixture ${stamp}`, url: 'https://arxiv.org/abs/2399.00001v2', date: '2023' });
	});

	after(async function () {
		for (const item of [doiItem, titleItem, arxivItem, ...importedItems]) {
			if (item) await item.eraseTx();
		}
		if (collection) await collection.eraseTx();
	});

	it('findExisting matches DOI case-insensitively, arXiv id, and normalized title', async function () {
		assert.equal((await findExisting(libraryID, { doi: `10.9999/citecheck.${stamp}` }))?.id, doiItem.id);
		assert.equal((await findExisting(libraryID, { arxiv: '2399.00001' }))?.id, arxivItem.id);
		assert.isNull(await findExisting(libraryID, { arxiv: '2399.0000' }));
		assert.equal((await findExisting(libraryID, { title: `quantum ZEBRA migration, patterns ${stamp}!`, year: 2019 }))?.id, titleItem.id);
		assert.equal((await findExisting(libraryID, { title: `Quantum zebra migration patterns ${stamp}`, year: 2005 })), null);
		assert.isNull(await findExisting(libraryID, { doi: '10.9999/does-not-exist' }));
	});

	it('resolveEntry reports an existing item for a DOI in the text, without writing', async function () {
		const r = await resolveEntry({ text: `A. Author. 2020. Something. doi:10.9999/CiteCheck.${stamp}.` }, { libraryID });
		assert.equal(r.status, 'existing');
		assert.equal(r.item.id, doiItem.id);
		assert.isFalse(doiItem.inCollection(collection.id));
	});

	it('resolveEntry marks an identifier that is not in the library as new', async function () {
		// arXiv-only references are first looked up for a published version: offline here, nothing is found.
		const r = await resolveEntry({ text: 'OpenAI. 2023. Technical report. arXiv:2399.99999v1' }, {
			libraryID,
			fetchJSON: async url => (url.startsWith('https://api.crossref.org/') ? crossref([]) : { results: [] }),
		});
		assert.equal(r.status, 'new');
		assert.equal(r.arxiv, '2399.99999');
	});

	it('resolveEntry uses Crossref for plain text and refuses unconvincing candidates', async function () {
		const text = 'B. Writer, C. Other. 2021. A thoroughly unique study of benchmark leakage. Journal of Tests, 3(2).';
		const good = { DOI: '10.9999/fake.good', title: ['A thoroughly unique study of benchmark leakage'], author: [{ family: 'Writer' }], issued: { 'date-parts': [[2021]] }, score: 60 };
		const wrongYear = { ...good, issued: { 'date-parts': [[2012]] } };
		let seen;
		const ok = await resolveEntry({ text, year: 2021, firstAuthor: 'Writer' }, {
			libraryID,
			fetchJSON: async (url) => {
				seen = url;
				return crossref([good]);
			},
		});
		assert.equal(ok.status, 'new');
		assert.equal(ok.doi, '10.9999/fake.good');
		assert.include(seen, 'api.crossref.org/works?query.bibliographic=');
		const bad = await resolveEntry({ text, year: 2021, firstAuthor: 'Writer' }, { libraryID, fetchJSON: async () => crossref([wrongYear]) });
		assert.equal(bad.status, 'unresolved');
		const failing = await resolveEntry({ text }, { libraryID, fetchJSON: async () => { throw new Error('offline'); } });
		assert.equal(failing.status, 'unresolved');
		assert.include(failing.reason, 'offline');
	});

	it('resolveAndImport dedupes, imports, reports unresolved and keeps entry order', async function () {
		const titleText = `C. Zebra. 2019. Quantum zebra migration patterns ${stamp}. Journal of Stripes.`;
		const newText = 'D. Newauthor. 2022. A completely new paper about imaginary widgets and gadgets. Proc. Widgets.';
		const entries = [
			{ key: 'a', text: `X. Y. 2020. Fixture. https://doi.org/10.9999/CiteCheck.${stamp}`, year: 2020 },
			{ key: 'b', text: newText, year: 2022, firstAuthor: 'Newauthor' },
			{ key: 'c', text: 'Z. Nobody. 2018. Unfindable gibberish reference without a match.', year: 2018 },
			{ key: 'd', text: titleText, year: 2019, firstAuthor: 'Zebra' },
			{ key: 'e', text: `E. Again. 2022. Duplicate citation. doi:10.9999/fake.imported`, year: 2022 },
			{ key: 'f', text: `F. Again. 2022. Duplicate citation. doi:10.9999/FAKE.imported`, year: 2022 },
			{ key: 'g', text: 'G. Broken. 2022. DOI that the translator cannot import. doi:10.9999/fake.broken', year: 2022 },
		];
		const fetchJSON = async (url) => {
			if (url.includes(encodeURIComponent('imaginary widgets'))) {
				return crossref([{ DOI: '10.9999/fake.widgets', title: ['A completely new paper about imaginary widgets and gadgets'], author: [{ family: 'Newauthor' }], issued: { 'date-parts': [[2022]] }, score: 90 }]);
			}
			if (url.includes(encodeURIComponent(`Quantum zebra`))) {
				return crossref([{ DOI: '10.9999/fake.zebra', title: [`Quantum zebra migration patterns ${stamp}`], author: [{ family: 'Zebra' }], issued: { 'date-parts': [[2019]] }, score: 90 }]);
			}
			return crossref([{ DOI: '10.9999/fake.other', title: ['Totally different title about something else'], author: [{ family: 'Else' }], issued: { 'date-parts': [[2018]] }, score: 99 }]);
		};
		const imports = [];
		const importer = async (identifier, { libraryID: lib, collectionID }) => {
			imports.push(identifier.doi);
			if (identifier.doi.endsWith('broken')) throw new Error('translator failed');
			const item = await newItem('journalArticle', { title: `Imported ${identifier.doi} ${stamp}`, DOI: identifier.doi });
			assert.equal(lib, libraryID);
			item.addToCollection(collectionID);
			await item.saveTx();
			importedItems.push(item);
			return item;
		};
		const progress = [];
		const results = await resolveAndImport(entries, {
			libraryID,
			collectionID: collection.id,
			concurrency: 2,
			fetchJSON,
			importer,
			onProgress: p => progress.push(p),
		});

		assert.deepEqual(results.map(r => r.key), ['a', 'b', 'c', 'd', 'e', 'f', 'g']);
		assert.deepEqual(results.map(r => r.status), ['existing', 'new', 'unresolved', 'existing', 'new', 'existing', 'unresolved']);
		assert.equal(results[0].itemKey, doiItem.key);
		assert.equal(results[3].itemKey, titleItem.key);
		assert.isNull(results[2].itemKey);
		assert.isString(results[2].reason);
		assert.include(results[6].reason, 'translator failed');
		assert.equal(results[4].itemKey, results[5].itemKey, 'the same DOI is imported once');
		assert.sameMembers(imports, ['10.9999/fake.widgets', '10.9999/fake.imported', '10.9999/fake.broken']);

		// existing items were added to the collection; imported ones are in it too
		assert.isTrue(doiItem.inCollection(collection.id));
		assert.isTrue(titleItem.inCollection(collection.id));
		assert.isFalse(arxivItem.inCollection(collection.id));
		const imported = Zotero.Items.getByLibraryAndKey(libraryID, results[1].itemKey);
		assert.isTrue(imported.inCollection(collection.id));

		assert.equal(progress.length, entries.length);
		assert.deepEqual(progress.at(-1), { done: entries.length, total: entries.length });
	});

	it('resolveAndImport stops when the signal is aborted', async function () {
		const controller = new AbortController();
		controller.abort();
		let fetched = 0;
		const results = await resolveAndImport([{ key: 'z', text: 'Some reference text with no identifier at all.' }], {
			libraryID,
			collectionID: collection.id,
			signal: controller.signal,
			fetchJSON: async () => {
				fetched++;
				return crossref([]);
			},
		});
		assert.equal(fetched, 0);
		assert.equal(results[0].status, 'cancelled');
		assert.equal(results[0].reasonCode, 'aborted');
		assert.equal(results[0].reason, 'aborted');
	});
});
