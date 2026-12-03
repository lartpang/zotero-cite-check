// Import routes fall back to one another (no network: fake fetchJSON and importer). Reproduces the case where the
// arXiv API answers 403 for "Sentence-BERT … in: Proceedings of EMNLP 2019 … URL: arxiv.org/abs/1908.10084".
import { resolveAndImport } from '../../src/zotero/resolve.js';

describe('import fallbacks', function () {
	const stamp = Date.now();
	const libraryID = Zotero.Libraries.userLibraryID;
	const created = [];
	let collection;

	const title = `Invented sentence embeddings using siamese networks ${stamp}`;
	const arxivId = `2399.${String(stamp).slice(-5)}`;
	const text = `N. Writer, I. Coauthor, ${title}, in: Proceedings of the 2019 Conference on Examples, 2019. URL: http: //arxiv.org/abs/${arxivId}.`;
	const publishedDOI = `10.9999/published.${stamp}`;

	function crossrefWith(items) {
		return async (url) => {
			if (url.startsWith('https://api.crossref.org/')) return { message: { items } };
			return { results: [] };
		};
	}
	const published = { DOI: publishedDOI, title: [title], author: [{ family: 'Writer' }], issued: { 'date-parts': [[2019]] }, score: 90 };

	/** Fake translator import: refuses what is listed in `fail`, otherwise creates a minimal item. */
	function importer(fail, calls) {
		return async (id) => {
			calls.push(id);
			const key = id.doi ? `doi:${id.doi}` : `arxiv:${id.arxiv}`;
			if (fail.some(f => key.startsWith(f))) throw new Error(`HTTP 403 for ${key}`);
			const item = new Zotero.Item('journalArticle');
			item.libraryID = libraryID;
			item.setField('title', title);
			if (id.doi) item.setField('DOI', id.doi);
			await item.saveTx();
			created.push(item);
			return item;
		};
	}

	before(async function () {
		collection = new Zotero.Collection();
		collection.libraryID = libraryID;
		collection.name = `CiteCheck fallbacks ${stamp}`;
		await collection.saveTx();
	});

	afterEach(async function () {
		for (const item of created.splice(0)) await item.eraseTx();
	});

	after(async function () {
		if (collection) await collection.eraseTx();
	});

	it('an arXiv-only reference is imported by the published DOI that Crossref knows', async function () {
		const calls = [];
		const [r] = await resolveAndImport([{ key: '29', text, year: 2019, firstAuthor: 'Writer' }], {
			libraryID, collectionID: collection.id, fetchJSON: crossrefWith([published]), importer: importer([], calls),
		});
		assert.equal(r.status, 'new');
		assert.equal(r.doi, publishedDOI);
		assert.deepEqual(calls, [{ doi: publishedDOI }]);
	});

	it('arXiv API 403 and nothing on Crossref: falls back to arXiv\'s DataCite DOI', async function () {
		const calls = [];
		const [r] = await resolveAndImport([{ key: '29', text, year: 2019, firstAuthor: 'Writer' }], {
			libraryID, collectionID: collection.id, fetchJSON: crossrefWith([]), importer: importer(['arxiv:'], calls),
		});
		assert.equal(r.status, 'new', r.reason);
		assert.deepEqual(calls, [{ arxiv: arxivId }, { doi: `10.48550/arxiv.${arxivId}` }]);
		assert.include(r.reason, '403');
	});

	it('a DOI in the text that no translator can import: the reference is looked up by its text instead', async function () {
		const calls = [];
		const withDoi = `N. Writer, I. Coauthor, ${title}, in: Proceedings of the 2019 Conference on Examples, 2019. doi:10.9999/broken.${stamp}`;
		const [r] = await resolveAndImport([{ key: '7', text: withDoi, year: 2019, firstAuthor: 'Writer' }], {
			libraryID, collectionID: collection.id, fetchJSON: crossrefWith([published]), importer: importer([`doi:10.9999/broken.${stamp}`], calls),
		});
		assert.equal(r.status, 'new', r.reason);
		assert.equal(r.doi, publishedDOI);
		assert.deepEqual(calls.map(c => c.doi), [`10.9999/broken.${stamp}`, publishedDOI]);
	});

	it('an imported item without a title ("[No title found]") is deleted and the next route is used', async function () {
		const calls = [];
		let blank = null;
		const imp = async (id) => {
			calls.push(id);
			const item = new Zotero.Item('conferencePaper');
			item.libraryID = libraryID;
			if (id.arxiv) item.setField('title', title);
			else item.setField('title', '[No title found]');
			await item.saveTx();
			if (id.arxiv) created.push(item);
			else blank = item;
			return item;
		};
		const [r] = await resolveAndImport([{ key: '29', text, year: 2019, firstAuthor: 'Writer' }], {
			libraryID, collectionID: collection.id, fetchJSON: crossrefWith([published]), importer: imp,
		});
		assert.equal(r.status, 'new', r.reason);
		assert.deepEqual(calls.map(c => c.doi || c.arxiv), [publishedDOI, arxivId]);
		assert.isFalse(!!Zotero.Items.get(blank.id), 'the title-less item is gone');
		assert.include(r.reason, 'no title');
	});

	it('a Crossref record of the whole proceedings volume is not taken for the paper', async function () {
		const volume = { DOI: `10.9999/volume.${stamp}`, type: 'proceedings', title: ['Proceedings of the 2019 Conference on Examples'], issued: { 'date-parts': [[2019]] }, score: 99 };
		const calls = [];
		const plain = `N. Writer, I. Coauthor, ${title}, in: Proceedings of the 2019 Conference on Examples, 2019.`;
		const [r] = await resolveAndImport([{ key: '30', text: plain, year: 2019, firstAuthor: 'Writer' }], {
			libraryID, collectionID: collection.id, fetchJSON: crossrefWith([volume]), importer: importer([], calls), createFromReference: false,
		});
		assert.equal(r.status, 'unresolved');
		assert.deepEqual(calls, []);
	});

	it('every route failing gives "import failed" with each route\'s error', async function () {
		const calls = [];
		const [r] = await resolveAndImport([{ key: '29', text, year: 2019, firstAuthor: 'Writer' }], {
			libraryID, collectionID: collection.id, fetchJSON: crossrefWith([]), importer: importer(['arxiv:', 'doi:'], calls),
		});
		assert.equal(r.status, 'unresolved');
		assert.equal(r.reasonCode, 'import-failed');
		assert.include(r.reason, `arXiv ${arxivId}`);
		assert.include(r.reason, `DOI 10.48550/arxiv.${arxivId}`);
	});
});
