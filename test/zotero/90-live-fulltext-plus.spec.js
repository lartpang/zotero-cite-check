// Live check with the real Fulltext Plus and the real network. Skipped unless CITE_CHECK_LIVE=1 and the Fulltext Plus
// build exists next to this project (../zotero-fulltext-plus/build/addon):
//   CITE_CHECK_LIVE=1 npx zotero-plugin test --exit-on-finish
// Fulltext Plus is installed as a temporary add-on in the test profile and removed afterwards.
import { checkReadable, fetchFulltext, fulltextFinder } from '../../src/zotero/fulltext.js';

describe('live: Get Full Text through the real Fulltext Plus', function () {
	this.timeout(300000);
	const live = Services.env.get('CITE_CHECK_LIVE') === '1';
	const items = [];
	let addon = null;

	before(async function () {
		if (!live) this.skip();
		const here = Services.env.get('PWD') || '';
		const dir = PathUtils.join(PathUtils.parent(here), 'zotero-fulltext-plus', 'build', 'addon');
		if (!(await IOUtils.exists(dir))) this.skip();
		const { AddonManager } = ChromeUtils.importESModule('resource://gre/modules/AddonManager.sys.mjs');
		addon = await AddonManager.installTemporaryAddon(Zotero.File.pathToFile(dir));
		for (let i = 0; i < 40 && !Zotero.FulltextPlus; i++) await Zotero.Promise.delay(250);
	});

	after(async function () {
		for (const item of items) await item.eraseTx();
		if (addon) await addon.uninstall();
	});

	async function paper(type, fields) {
		const item = new Zotero.Item(type);
		for (const [k, v] of Object.entries(fields)) item.setField(k, v);
		await item.saveTx();
		items.push(item);
		return item;
	}

	it('finds open-access PDFs in parallel, checks them, and reports the rest', async function () {
		assert.isOk(Zotero.FulltextPlus, 'Fulltext Plus registered its API');
		assert.isAtLeast(Zotero.FulltextPlus.apiVersion, 1);
		assert.equal(fulltextFinder().name, 'fulltext-plus');
		const sbert = await paper('conferencePaper', { title: 'Sentence-BERT: Sentence Embeddings using Siamese BERT-Networks', DOI: '10.18653/v1/D19-1410', date: '2019' });
		const attention = await paper('preprint', { title: 'Attention Is All You Need', DOI: '10.48550/arXiv.1706.03762', date: '2017' });
		const ghost = await paper('journalArticle', { title: `A paper that does not exist ${Date.now()}`, DOI: `10.9999/none.${Date.now()}` });
		const started = Date.now();
		const r = await fetchFulltext([sbert, attention, ghost], { showWindow: false });
		const seconds = Math.round((Date.now() - started) / 1000);
		Zotero.debug(`Cite Check live: finder ${r.finder}, found ${r.found.map(i => i.getField('title')).join(' | ')}, missing ${r.missing.length}, manual ${r.needsManual}, ${seconds}s`);
		assert.equal(r.finder, 'fulltext-plus');
		assert.includeMembers(r.found.map(i => i.key), [sbert.key, attention.key]);
		assert.deepEqual(r.missing.map(i => i.key), [ghost.key]);
		const pdfs = [];
		for (const item of r.found) {
			const att = await item.getBestAttachment();
			pdfs.push({ item, attachmentID: att.id });
		}
		const checked = await checkReadable(pdfs);
		for (const { item } of pdfs) assert.equal(checked.get(item.id).status, 'ok', `${item.getField('title')}: ${checked.get(item.id).reason || ''}`);
	});
});
