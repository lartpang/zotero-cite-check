// References that no database knows: created from the reference text (setting) or added by URL. No network: lookups
// are fakes, and the URL test uses an unreachable address so the reference-text route is taken.
import { REVIEW_TAG } from '../../src/lib/reference-item.js';
import { resolveAndImport } from '../../src/zotero/resolve.js';
import { importFromURL } from '../../src/zotero/web.js';

describe('items from the reference text', function () {
	this.timeout(60000);
	const stamp = Date.now();
	const libraryID = Zotero.Libraries.userLibraryID;
	const created = [];
	let collection;

	const title = `Preface to the Twelfth Invented Conference on Examples ${stamp}`;
	const entry = {
		key: '1',
		text: `A. Rossi, B. Ježek, C. D. Verdi, ${title}, in: Proceedings of the Twelfth Invented Conference on Examples (IC-Ex 2026), 2026, pp. 1–3.`,
		year: 2026,
		firstAuthor: 'Rossi',
	};
	const nothingFound = async url => (url.startsWith('https://api.crossref.org/') ? { message: { items: [] } } : { results: [] });
	const noImport = async () => {
		throw new Error('no identifier to import');
	};

	before(async function () {
		collection = new Zotero.Collection();
		collection.libraryID = libraryID;
		collection.name = `CiteCheck from reference ${stamp}`;
		await collection.saveTx();
	});

	afterEach(async function () {
		for (const item of created.splice(0)) await item.eraseTx();
	});

	after(async function () {
		if (collection) await collection.eraseTx();
	});

	it('is off by default behaviour: nothing found stays "not found"', async function () {
		const [r] = await resolveAndImport([entry], { libraryID, collectionID: collection.id, fetchJSON: nothingFound, importer: noImport, createFromReference: false });
		assert.equal(r.status, 'unresolved');
	});

	it('when switched on, creates a conference paper from the reference, tagged 待核对, in the collection', async function () {
		const [r] = await resolveAndImport([entry], { libraryID, collectionID: collection.id, fetchJSON: nothingFound, importer: noImport, createFromReference: true });
		assert.equal(r.status, 'new', r.reason);
		assert.equal(r.source, 'reference');
		const item = Zotero.Items.getByLibraryAndKey(libraryID, r.itemKey);
		created.push(item);
		assert.equal(item.itemType, 'conferencePaper');
		assert.equal(item.getField('title'), title);
		assert.equal(item.getField('proceedingsTitle'), 'Proceedings of the Twelfth Invented Conference on Examples (IC-Ex 2026)');
		assert.equal(item.getField('date'), '2026');
		assert.equal(item.getField('pages'), '1-3');
		assert.deepEqual(item.getCreators().map(c => c.lastName), ['Rossi', 'Ježek', 'Verdi']);
		assert.isTrue(item.hasTag(REVIEW_TAG));
		assert.isTrue(item.inCollection(collection.id));
	});

	it('is not used when the lookup failed (network): that is retried, not papered over', async function () {
		const offline = async () => {
			throw new Error('offline');
		};
		const [r] = await resolveAndImport([entry], { libraryID, collectionID: collection.id, fetchJSON: offline, importer: noImport, createFromReference: true });
		assert.equal(r.status, 'unresolved');
		assert.equal(r.reasonCode, 'lookup-failed');
	});

	it('add by URL: an unreachable PDF address still gives an item from the reference, with the URL', async function () {
		const url = `https://cite-check-${stamp}.invalid/Vol-1/xpreface.pdf`;
		const { item, via, pdf, note } = await importFromURL(entry, url, { libraryID, collectionID: collection.id });
		created.push(item);
		assert.equal(via, 'reference');
		assert.isFalse(pdf);
		assert.include(note, 'PDF not attached');
		assert.equal(item.getField('title'), title);
		assert.equal(item.getField('url'), url);
		assert.isTrue(item.hasTag(REVIEW_TAG));
	});

	it('add by URL refuses something that is not a web address', async function () {
		let error = null;
		try {
			await importFromURL(entry, 'ceur-ws.org/Vol-1', { libraryID, collectionID: collection.id });
		}
		catch (e) {
			error = e;
		}
		assert.match(String(error && error.message), /not a web address/);
	});
});
