// Getting the full text through Fulltext Plus (Zotero.FulltextPlus, its public API) when it runs, with Zotero's own
// Find Available PDF as the fallback. Fulltext Plus is faked here: it "finds" a PDF for one item and sends the other
// to its manual-download queue.
import { PREF_PREFIX } from '../../src/constants.js';
import { fetchFulltext, fulltextFinder, MISSING_FULLTEXT_TAG } from '../../src/zotero/fulltext.js';
import { makePdfPages } from './fixtures.js';

describe('full text through Fulltext Plus', function () {
	this.timeout(60000);
	const PREF = `${PREF_PREFIX}.fulltextFinder`;
	const stamp = Date.now();
	const items = [];
	let calls;

	async function bareItem(title) {
		const item = new Zotero.Item('journalArticle');
		item.setField('title', title);
		await item.saveTx();
		items.push(item);
		return item;
	}

	before(function () {
		calls = [];
		Zotero.FulltextPlus = {
			apiVersion: 1,
			version: '0.2.0-test',
			async findFulltext(list, options) {
				calls.push({ keys: list.map(i => i.key), showWindow: options.showWindow });
				const results = [];
				for (const [i, item] of list.entries()) {
					if (i === 0) {
						const path = PathUtils.join(PathUtils.tempDir, `ftp-fake-${stamp}.pdf`);
						await IOUtils.writeUTF8(path, makePdfPages([[item.getField('title')]]));
						const att = await Zotero.Attachments.importFromFile({ file: path, parentItemID: item.id });
						await IOUtils.remove(path);
						results.push({ itemKey: item.key, status: 'success', attachmentID: att.id });
					}
					else results.push({ itemKey: item.key, status: 'needs-manual', attachmentID: null });
					options.onProgress?.({ done: i + 1, total: list.length, counts: {} });
				}
				return { results, counts: {} };
			},
		};
	});

	after(async function () {
		delete Zotero.FulltextPlus;
		Zotero.Prefs.set(PREF, 'auto', true);
		for (const item of items) await item.eraseTx();
	});

	it('is chosen when it runs, unless the settings say Zotero', function () {
		assert.equal(fulltextFinder().name, 'fulltext-plus');
		Zotero.Prefs.set(PREF, 'zotero', true);
		assert.equal(fulltextFinder().name, 'zotero');
		Zotero.Prefs.set(PREF, 'auto', true);
	});

	it('hands the items without a PDF to Fulltext Plus and reports its manual downloads', async function () {
		const a = await bareItem(`Paper found by Fulltext Plus ${stamp}`);
		const b = await bareItem(`Paper behind a paywall ${stamp}`);
		const progress = [];
		const r = await fetchFulltext([a, b], { showWindow: false, onProgress: p => progress.push(p.done) });
		assert.deepEqual(calls.at(-1), { keys: [a.key, b.key], showWindow: false });
		assert.equal(r.finder, 'fulltext-plus');
		assert.deepEqual(r.found.map(i => i.key), [a.key]);
		assert.deepEqual(r.missing.map(i => i.key), [b.key]);
		assert.equal(r.needsManual, 1);
		assert.isTrue(b.hasTag(MISSING_FULLTEXT_TAG));
		assert.isFalse(a.hasTag(MISSING_FULLTEXT_TAG));
		assert.include(progress, 2);
	});
});
