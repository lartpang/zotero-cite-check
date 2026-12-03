// Project storage, collection paths and the "get full text" tagging logic (no network: the PDF finder is stubbed).
import { PREF_PREFIX } from '../../src/constants.js';
import { ensureCollectionPath, citingAttachment, loadProject, projectForItem, projectsRoot, saveProject } from '../../src/zotero/project.js';
import { fetchFulltext, MISSING_FULLTEXT_TAG, pdfOf } from '../../src/zotero/fulltext.js';
import { newProject } from '../../src/lib/project-model.js';
import { createPaperWithPdf, makePdf } from './fixtures.js';

describe('project storage and full text', function () {
	const PREF = `${PREF_PREFIX}.projectsDir`;
	const stamp = Date.now();
	const created = [];
	let oldPref;
	let tmpRoot;
	let paper;

	async function newItem(title) {
		const item = new Zotero.Item('journalArticle');
		item.setField('title', title);
		await item.saveTx();
		created.push(item);
		return item;
	}

	before(async function () {
		oldPref = Zotero.Prefs.get(PREF, true);
		tmpRoot = PathUtils.join(PathUtils.tempDir, `cite-check-projects-${stamp}`);
		Zotero.Prefs.set(PREF, tmpRoot, true);
		paper = await createPaperWithPdf();
	});

	after(async function () {
		Zotero.Prefs.set(PREF, oldPref ?? '', true);
		await IOUtils.remove(tmpRoot, { recursive: true, ignoreAbsent: true });
		for (const item of created) await item.eraseTx();
		if (paper) await paper.parent.eraseTx();
		const root = Zotero.Collections.getByLibrary(Zotero.Libraries.userLibraryID).find(c => c.name === `核查-${stamp}`);
		if (root) await root.eraseTx();
	});

	it('ensureCollectionPath creates nested collections once, then reuses them', async function () {
		const lib = Zotero.Libraries.userLibraryID;
		const names = [`核查-${stamp}`, 'MAMITA', '参考文献'];
		const first = await ensureCollectionPath(lib, names);
		assert.equal(first.name, '参考文献');
		const mid = Zotero.Collections.get(first.parentID);
		assert.equal(mid.name, 'MAMITA');
		assert.equal(Zotero.Collections.get(mid.parentID).name, names[0]);
		assert.isNotOk(Zotero.Collections.get(mid.parentID).parentID, 'top level is the library root');
		const again = await ensureCollectionPath(lib, names);
		assert.equal(again.id, first.id);
		const sibling = await ensureCollectionPath(lib, [names[0], 'Other']);
		assert.equal(sibling.parentID, mid.parentID);
		assert.notEqual(sibling.id, mid.id);
	});

	it('save / load round trip in the configured projects dir', async function () {
		assert.equal(projectsRoot(), tmpRoot);
		const p = newProject({
			libraryID: paper.parent.libraryID, citingItem: paper.parent.key, citingAttachment: paper.attachment.key,
			shortTitle: 'Fixture',
		});
		p.references.push({ ref: '1', item_key: 'AAAAAAAA', pdf: null, fulltext: false });
		const before = p.updated_at;
		await new Promise(r => setTimeout(r, 5));
		await saveProject(p);
		assert.notEqual(p.updated_at, before);
		assert.isTrue(await IOUtils.exists(PathUtils.join(tmpRoot, p.project_id, 'project.json')));
		assert.isFalse(await IOUtils.exists(PathUtils.join(tmpRoot, p.project_id, 'project.json.tmp')));
		const loaded = await loadProject(paper.parent.libraryID, paper.parent.key);
		assert.deepEqual(loaded, p);
		assert.isNull(await loadProject(paper.parent.libraryID, 'ZZZZZZZZ'));
		assert.equal((await projectForItem(paper.parent)).project_id, p.project_id);
		assert.equal((await projectForItem(paper.attachment)).project_id, p.project_id);
	});

	it('citingAttachment accepts the PDF itself or its parent, nothing else', async function () {
		assert.equal((await citingAttachment(paper.attachment)).id, paper.attachment.id);
		assert.equal((await citingAttachment(paper.parent)).id, paper.attachment.id);
		const bare = await newItem(`bare ${stamp}`);
		assert.isNull(await citingAttachment(bare));
		const pdf = await pdfOf(paper.parent);
		assert.equal(pdf.attachmentKey, paper.attachment.key);
		assert.isString(pdf.path);
	});

	it('fetchFulltext tags items still without a PDF and untags the ones that got one', async function () {
		const gets = await newItem(`will get pdf ${stamp}`);
		const stays = await newItem(`stays missing ${stamp}`);
		const already = paper.parent;
		// A stale tag on `gets` and on `already` must be removed; `stays` must gain it.
		for (const it of [gets, already]) {
			it.addTag(MISSING_FULLTEXT_TAG);
			await it.saveTx();
		}
		const seen = [];
		const stub = async items => {
			seen.push(...items.map(i => i.id));
			for (const it of items) {
				if (it.id !== gets.id) continue;
				const path = PathUtils.join(PathUtils.tempDir, `cite-check-found-${stamp}.pdf`);
				await IOUtils.writeUTF8(path, makePdf('found by stub'));
				await Zotero.Attachments.importFromFile({ file: path, parentItemID: it.id });
				await IOUtils.remove(path);
			}
		};
		const names = ['addAvailableFiles', 'addAvailablePDFs'];
		const orig = names.map(n => Zotero.Attachments[n]);
		names.forEach(n => { Zotero.Attachments[n] = stub; });
		let progress = [];
		let res;
		try {
			res = await fetchFulltext([gets, stays, already], { onProgress: p => progress.push(p) });
		}
		finally {
			names.forEach((n, i) => { Zotero.Attachments[n] = orig[i]; });
		}
		assert.sameMembers(seen, [gets.id, stays.id], 'only items without a PDF are searched');
		assert.sameMembers(res.found.map(i => i.id), [gets.id, already.id]);
		assert.sameMembers(res.missing.map(i => i.id), [stays.id]);
		assert.isFalse(gets.hasTag(MISSING_FULLTEXT_TAG));
		assert.isFalse(already.hasTag(MISSING_FULLTEXT_TAG));
		assert.isTrue(stays.hasTag(MISSING_FULLTEXT_TAG));
		assert.isAbove(progress.length, 0);
		assert.deepEqual(progress.at(-1), { done: 2, total: 3 });
		// The tag change is persisted, not only in memory.
		const reloaded = await Zotero.Items.getAsync(stays.id);
		assert.isTrue(reloaded.hasTag(MISSING_FULLTEXT_TAG));
	});
});
