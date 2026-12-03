// F7 write-back on invented PDFs: highlights in both PDFs (markers left out), the annotation note linking them, a
// re-run that replaces only Cite Check's own objects, and a human verdict that survives.
import { PREF_PREFIX, OWN_TAG } from '../../src/constants.js';
import { toJSONL } from '../../src/lib/analysis.js';
import { clickTarget, evidencePlaces } from '../../src/lib/click.js';
import { newProject } from '../../src/lib/project-model.js';
import { exportProject, loadAnalysis } from '../../src/zotero/export.js';
import { projectDir } from '../../src/zotero/project.js';
import { clearAnnotations, setHumanVerdict, writeBack } from '../../src/zotero/writeback.js';
import { cleanLegacyEvidenceComments, migrateProjects, projectResults, readRecord, recordItem, tidyProjectFolders, tidyRecords } from '../../src/zotero/record.js';
import { outputLabels } from '../../src/lib/labels.js';
import { createItemWithPdfPages } from './fixtures.js';

describe('write-back: annotations and the annotation note', function () {
	this.timeout(120000);
	const PREF = `${PREF_PREFIX}.projectsDir`;
	const stamp = Date.now();
	const items = [];
	let oldPref;
	let tmpRoot;
	let citing;
	let cited;
	let project;

	const prose = n => Array.from({ length: n }, (_, i) => `Line ${i + 1} of an invented paper about sleeping cats, with enough words to read.`);
	const refs = Array.from({ length: 9 }, (_, i) => `[${i + 1}] A. Author${i + 1}, An invented reference title number ${i + 1}, Journal of Tests, 20${10 + i}.`);
	const quote = 'Line 3 of an invented paper about sleeping cats, with enough words to read.';

	before(async function () {
		oldPref = Zotero.Prefs.get(PREF, true);
		// The labels these tests read are the Chinese ones (the test Zotero's own interface is English).
		Zotero.Prefs.set(`${PREF_PREFIX}.resultLanguage`, 'zh', true);
		tmpRoot = PathUtils.join(PathUtils.tempDir, `cite-check-writeback-${stamp}`);
		Zotero.Prefs.set(PREF, tmpRoot, true);
		citing = await createItemWithPdfPages(`Citing paper ${stamp}`, [
			[{ text: 'An Invented Citing Paper', size: 18, bold: true }, 'Earlier work [1] showed that cats sleep a lot.', 'Two studies [2, 3] disagreed with this finding.', ...prose(12)],
			[{ text: 'References', size: 14, bold: true }, ...refs],
		]);
		cited = await createItemWithPdfPages(`Cited readable ${stamp}`, [[{ text: `Cited readable ${stamp}`, size: 16, bold: true }, ...prose(20)]]);
		items.push(citing.parent, cited.parent);
		project = newProject({
			libraryID: citing.parent.libraryID, citingItem: citing.parent.key, citingAttachment: citing.attachment.key,
			shortTitle: 'Citing', citationStyle: 'numeric', status: 'fulltext',
			references: refs.map((text, i) => ({ ref: String(i + 1), label: String(i + 1), text, status: i === 0 ? 'existing' : 'unresolved', item_key: i === 0 ? cited.parent.key : null })),
		});
		const { citations } = await exportProject(project);
		const now = new Date().toISOString();
		const lines = [
			{ cite_id: citations[0].cite_id, ref: '1', input_hash: citations[0].input_hash, verdict: '支持', content_type: '结论或发现', intent: '支持论点', claim: '本文声称原文说猫睡得多。', reason: '原文写了。', evidence: [{ attachment_key: cited.attachment.key, page: 1, quote, matched: true }], human_verdict: null, human_note: null, created_at: now },
			{ cite_id: citations[1].cite_id, ref: '2', input_hash: citations[1].input_hash, verdict: '无法核查（缺全文）', claim: 'c', reason: '缺全文', evidence: [], human_verdict: null, human_note: null, created_at: now },
			{ cite_id: citations[2].cite_id, ref: '3', input_hash: citations[2].input_hash, verdict: '无法核查（缺全文）', claim: 'c', reason: '缺全文', evidence: [], human_verdict: null, human_note: null, created_at: now },
		];
		await IOUtils.writeUTF8(PathUtils.join(projectDir(project.project_id), 'results.jsonl'), toJSONL(lines));
	});

	after(async function () {
		Zotero.Prefs.set(PREF, oldPref ?? '', true);
		Zotero.Prefs.set(`${PREF_PREFIX}.resultLanguage`, 'auto', true);
		await IOUtils.remove(tmpRoot, { recursive: true, ignoreAbsent: true });
		for (const item of items) await item.eraseTx();
	});

	const own = att => att.getAnnotations().filter(a => a.hasTag(OWN_TAG));

	it('creates coloured highlights in both PDFs, without the markers, and the note linking them', async function () {
		const r = await writeBack(project);
		assert.equal(r.citing, 2, 'one highlight per citation place');
		assert.equal(r.evidence, 1);
		assert.equal(r.missingEvidence, 0);
		const [first, second] = own(citing.attachment).sort((a, b) => a.annotationSortIndex.localeCompare(b.annotationSortIndex));
		assert.equal(first.annotationText, 'Earlier work showed that cats sleep a lot.');
		assert.equal(first.annotationColor, '#5fb236');
		assert.lengthOf(JSON.parse(first.annotationPosition).rects, 2, 'the marker [1] is cut out');
		assert.include(first.annotationComment, '[1] 支持');
		assert.equal(second.annotationColor, '#aaaaaa');
		const [evidence] = own(cited.attachment);
		assert.equal(evidence.annotationText, quote);
		assert.equal(evidence.annotationPageLabel, '1');

		const note = r.note;
		assert.equal(note.parentID, citing.parent.id);
		assert.isTrue(note.hasTag(OWN_TAG));
		const html = note.getNote();
		assert.include(html, 'data-schema-version');
		assert.include(html, encodeURIComponent(`"annotationKey":"${first.key}"`));
		assert.include(html, encodeURIComponent(`"annotationKey":"${evidence.key}"`));
		assert.include(html, 'class="citation"');
		assert.include(html, '引用核查：Citing');

		// Nothing of the paper on the cited PDF: the places are in the record, listed on a click.
		assert.equal(evidence.annotationComment, 'Cite Check · 证据 · 1 处引用用到这段原文 · 支持');
		const map = r.record.annotations.map;
		assert.deepEqual(clickTarget(first.key, map), { attachment_key: cited.attachment.key, annotation: evidence.key });
		assert.equal(clickTarget(evidence.key, map), null, 'no jump back from the evidence');
		const [place] = evidencePlaces(evidence.key, { map, results: r.record.results });
		assert.deepInclude(place, { ref: '1', page: 1, text: 'Earlier work showed that cats sleep a lot.', verdict: '支持', reason: '原文写了。', citing: first.key });
		// The record: an attachment under the paper with the results and what this write-back created.
		const item = recordItem(citing.parent);
		assert.isOk(item);
		assert.equal(item.parentItemID, citing.parent.id);
		const { record } = await readRecord(citing.parent);
		assert.equal(record.annotations.note, note.key);
		assert.lengthOf(record.results, 3);
		assert.isFalse(await IOUtils.exists(PathUtils.join(projectDir(project.project_id), 'annotations.json')), 'nothing about the annotations in the folder');
	});

	it('a second run replaces its own annotations and note, and keeps the user’s', async function () {
		const mine = new Zotero.Item('annotation');
		mine.libraryID = citing.attachment.libraryID;
		mine.parentID = citing.attachment.id;
		mine.annotationType = 'highlight';
		mine.annotationText = 'mine';
		mine.annotationColor = '#2ea8e5';
		mine.annotationPageLabel = '1';
		mine.annotationSortIndex = '00000|000000|00100';
		mine.annotationPosition = JSON.stringify({ pageIndex: 0, rects: [[72, 600, 200, 612]] });
		await mine.saveTx();

		const firstRun = await writeBack(project);
		const firstCite = Object.values(firstRun.record.annotations.map.citing).find(c => c.cite_ids.length === 1).cite_ids[0];
		await setHumanVerdict(project, firstCite, '部分支持', '只说了部分');
		assert.equal((await readRecord(citing.parent)).record.human[firstCite].verdict, '部分支持', 'the verdict is kept in the record');
		const r = await writeBack(project);
		assert.lengthOf(own(citing.attachment), 2);
		assert.lengthOf(own(cited.attachment), 1);
		assert.isOk(Zotero.Items.get(mine.id), 'the user’s annotation stays');
		assert.lengthOf(citing.parent.getNotes().map(id => Zotero.Items.get(id)).filter(n => n.hasTag(OWN_TAG)), 1);
		const first = own(citing.attachment).find(a => a.annotationText.startsWith('Earlier'));
		assert.equal(first.annotationColor, '#ffd400', 'the human verdict decides the colour');
		assert.include(first.annotationComment, '部分支持（人工；模型：支持）');
		assert.include(r.note.getNote(), '人工备注：只说了部分');
	});

	it('writes the annotations in the result language (English here)', async function () {
		const PREF = `${PREF_PREFIX}.resultLanguage`;
		Zotero.Prefs.set(PREF, 'en', true);
		try {
			const r = await writeBack(project);
			const first = own(citing.attachment).find(a => a.annotationText.startsWith('Earlier'));
			assert.include(first.annotationComment, '[1] Partly supported (human; model: Supported)');
			assert.notMatch(first.annotationComment.replace(/本文声称原文说猫睡得多。|原文写了。|只说了部分/g, ''), /[\u4e00-\u9fff]/, 'only the agent\u2019s own text is Chinese');
			const [evidence] = own(cited.attachment);
			assert.include(evidence.annotationComment, 'Cite Check · Evidence');
			const html = r.note.getNote();
			assert.include(html, 'Citation check: Citing');
			assert.include(html, 'Note: ');
		}
		finally {
			Zotero.Prefs.set(PREF, 'zh', true);
		}
	});

	// A highlight tagged cite-check that this project did not make: another project's evidence (A cites B and B is
	// checked too), or the user's own use of the tag.
	const foreign = async (attachment, text) => {
		const a = new Zotero.Item('annotation');
		a.libraryID = attachment.libraryID;
		a.parentID = attachment.id;
		a.annotationType = 'highlight';
		a.annotationText = text;
		a.annotationComment = 'Cite Check · 证据 · 《Another paper》中 1 处引用用到这段原文';
		a.annotationColor = '#5fb236';
		a.annotationPageLabel = '1';
		a.annotationSortIndex = '00000|000000|00200';
		a.annotationPosition = JSON.stringify({ pageIndex: 0, rects: [[72, 500, 200, 512]] });
		a.addTag(OWN_TAG);
		await a.saveTx();
		return a;
	};

	it('never deletes cite-check items it did not create in this project (other projects, the user’s)', async function () {
		const otherProject = await foreign(citing.attachment, 'another project’s evidence on this PDF');
		const userNote = new Zotero.Item('note');
		userNote.libraryID = citing.parent.libraryID;
		userNote.parentID = citing.parent.id;
		userNote.setNote('<p>my own note, tagged cite-check</p>');
		userNote.addTag(OWN_TAG);
		await userNote.saveTx();
		const before = own(citing.attachment).length;
		await writeBack(project);
		assert.isOk(Zotero.Items.get(otherProject.id), 'another project’s highlight stays');
		assert.isOk(Zotero.Items.get(userNote.id), 'the user’s tagged note stays');
		assert.lengthOf(own(citing.attachment), before, 'this project’s own highlights were replaced, not added');
		await clearAnnotations(project);
		assert.isOk(Zotero.Items.get(otherProject.id));
		assert.isOk(Zotero.Items.get(userNote.id));
		assert.deepEqual(own(citing.attachment).map(a => a.id), [otherProject.id], 'clearing removes only this project’s');
		await Zotero.Items.erase([otherProject.id, userNote.id]);
	});

	it('nothing in the project folder decides what is deleted', async function () {
		const r = await writeBack(project);
		const victim = await foreign(cited.attachment, 'someone else’s highlight');
		// What versions before 0.16 trusted: a map in the folder, and the note key in project.json.
		const dir = projectDir(project.project_id);
		await IOUtils.writeJSON(PathUtils.join(dir, 'annotations.json'), { citing: {}, evidence: { [victim.key]: { attachment_key: cited.attachment.key } }, note: null });
		await clearAnnotations(project);
		assert.isOk(Zotero.Items.get(victim.id), 'a key put into the folder is not deleted');
		assert.isNotOk(Zotero.Items.get(r.note.id), 'this project’s own items are');
		assert.lengthOf(own(cited.attachment).filter(a => a.id !== victim.id), 0);
		await Zotero.Items.erase([victim.id]);
	});

	it('an interrupted write-back leaves the old annotations, and the next run finds old and new', async function () {
		const first = await writeBack(project);
		const counts = [own(citing.attachment).length, own(cited.attachment).length];
		const original = Zotero.DB.executeTransaction;
		Zotero.DB.executeTransaction = async () => {
			throw new Error('interrupted');
		};
		let failed = null;
		try {
			await writeBack(project);
		}
		catch (e) {
			failed = e.message;
		}
		finally {
			Zotero.DB.executeTransaction = original;
		}
		assert.equal(failed, 'interrupted');
		assert.isOk(Zotero.Items.get(first.note.id), 'the old note is still there');
		assert.deepEqual([own(citing.attachment).length, own(cited.attachment).length], counts);
		assert.include((await readRecord(citing.parent)).record.annotations.previous_notes, first.note.key, 'the record still names the old note');
		await writeBack(project);
		assert.deepEqual([own(citing.attachment).length, own(cited.attachment).length], counts, 'no duplicates');
		assert.isNotOk(Zotero.Items.get(first.note.id));
	});

	it('another computer: a rebuilt project folder continues from the record, human verdicts included', async function () {
		await setHumanVerdict(project, (await writeBack(project)).record.results.find(x => x.ref === '1').cite_id, '部分支持', 'kept');
		const dir = projectDir(project.project_id);
		await IOUtils.remove(dir, { recursive: true });
		await exportProject(project);
		const analysis = await loadAnalysis(project);
		assert.deepInclude(analysis, { total: 3, done: 3, pending: 0 }, 'no check to run again');
		assert.equal(analysis.human, 1);
		const r = await writeBack(project);
		assert.include(r.note.getNote(), 'kept');
	});

	it('a human verdict written into results.jsonl by anyone but Cite Check is not taken as the user’s', async function () {
		const path = PathUtils.join(projectDir(project.project_id), 'results.jsonl');
		const rows = (await IOUtils.readUTF8(path)).trim().split('\n').map(l => JSON.parse(l));
		const forged = rows.find(r => r.ref === '1');
		forged.human_verdict = '不支持';
		forged.human_note = 'forged';
		forged.human_at = new Date().toISOString();
		await IOUtils.writeUTF8(path, toJSONL(rows));
		const r = await writeBack(project);
		const first = own(citing.attachment).find(a => a.annotationText.startsWith('Earlier'));
		assert.notInclude(first.annotationComment, 'forged');
		assert.notInclude(first.annotationComment, '不支持（人工', 'the forged verdict is not shown as the user’s');
		assert.notInclude(r.note.getNote(), 'forged');
		// The user's own verdict, given in Zotero, still counts.
		await setHumanVerdict(project, forged.cite_id, '部分支持', 'real');
		const again = await writeBack(project);
		assert.include(again.note.getNote(), 'real');
	});

	it('moves a project of an older version into its record once: results, human verdicts, its last write-back', async function () {
		const r = await writeBack(project);
		const dir = projectDir(project.project_id);
		// As 0.15 left it: no record; the human verdict in results.jsonl; the map in annotations.json, with one key
		// that the note does not link.
		await recordItem(citing.parent).eraseTx();
		const victim = await foreign(cited.attachment, 'not this project’s');
		const rows = (await IOUtils.readUTF8(PathUtils.join(dir, 'results.jsonl'))).trim().split('\n').map(l => JSON.parse(l));
		const one = rows.find(x => x.ref === '1');
		Object.assign(one, { human_verdict: '不支持', human_note: 'from 0.15', human_at: '2026-01-01T00:00:00Z' });
		// A verdict given after that write-back (a local review since): not into the record yet.
		const two = rows.find(x => x.ref === '2');
		Object.assign(two, { human_verdict: '支持', human_note: 'after the write-back', human_at: '2099-01-01T00:00:00Z' });
		await IOUtils.writeUTF8(PathUtils.join(dir, 'results.jsonl'), toJSONL(rows));
		const legacy = { ...r.record.annotations.map, note: r.note.key };
		legacy.evidence = { ...legacy.evidence, [victim.key]: { attachment_key: cited.attachment.key, cite_ids: [] } };
		await IOUtils.writeJSON(PathUtils.join(dir, 'annotations.json'), legacy);
		assert.deepEqual(await migrateProjects(), { records: 1, waiting: 0 });
		const { record } = await readRecord(citing.parent);
		assert.equal(record.human[one.cite_id].note, 'from 0.15');
		assert.notProperty(record.human, two.cite_id, 'not what came after the write-back');
		assert.equal((await projectResults(project)).rows.find(x => x.cite_id === two.cite_id).human_note, 'after the write-back', 'still shown here');
		await tidyProjectFolders();
		assert.notInclude(await IOUtils.readUTF8(PathUtils.join(dir, 'results.jsonl')), 'human_verdict', 'no copies left in the folder');
		assert.equal(record.annotations.note, r.note.key);
		assert.notProperty(record.annotations.map.evidence, victim.key, 'only what the note links');
		assert.isFalse(await IOUtils.exists(PathUtils.join(dir, 'annotations.json')));
		assert.deepEqual(await migrateProjects(), { records: 0, waiting: 0 }, 'once');
		const counts = own(cited.attachment).length;
		const again = await writeBack(project);
		assert.isOk(Zotero.Items.get(victim.id), 'not deleted');
		assert.lengthOf(own(cited.attachment), counts, 'the project’s own replaced');
		assert.include(again.note.getNote(), 'from 0.15');
		await Zotero.Items.erase([victim.id]);
	});

	it('an older evidence comment loses the paper’s text, keeping the OCR line', async function () {
		const r = await writeBack(project);
		const [evidence] = own(cited.attachment);
		evidence.annotationComment = 'Cite Check · 证据 · 《Citing》中 1 处引用用到这段原文\n\n第 1 页 [1]：“Earlier work showed that cats sleep a lot.”\n理由：原文写了。\n\n（扫描版：文字来自 MinerU OCR，高亮位置为估算）';
		await evidence.saveTx();
		const L = outputLabels('zh');
		// Found in the whole database, not through the project folders.
		assert.deepEqual(await cleanLegacyEvidenceComments(L), { changed: 1, skipped: 0 });
		assert.match(evidence.annotationComment, /^Cite Check · 证据 · 1 处引用用到这段原文 · /);
		assert.notInclude(evidence.annotationComment, 'Earlier work');
		assert.notInclude(evidence.annotationComment, 'Citing');
		assert.include(evidence.annotationComment, 'MinerU OCR');
		assert.deepEqual(await cleanLegacyEvidenceComments(L), { changed: 0, skipped: 0 }, 'once');
		assert.isOk(Zotero.Items.get(r.note.id));
	});

	it('a project of an older version never written back puts nothing into the library; its verdicts wait locally', async function () {
		await clearAnnotations(project);
		await recordItem(citing.parent).eraseTx();
		project.annotations = null;
		const dir = projectDir(project.project_id);
		await IOUtils.remove(PathUtils.join(dir, 'project.json'));
		await exportProject(project);
		const rows = (await IOUtils.readUTF8(PathUtils.join(dir, 'results.jsonl'))).trim().split('\n').map(l => JSON.parse(l));
		const one = rows.find(x => x.ref === '1');
		Object.assign(one, { human_verdict: '不支持', human_note: 'waiting', human_at: '2026-01-01T00:00:00Z' });
		await IOUtils.writeUTF8(PathUtils.join(dir, 'results.jsonl'), toJSONL(rows));
		assert.deepEqual(await migrateProjects(), { records: 0, waiting: 1 });
		assert.isNull(recordItem(citing.parent), 'no record: nothing synced');
		const shown = (await projectResults(project)).rows.find(x => x.cite_id === one.cite_id);
		assert.equal(shown.human_note, 'waiting', 'shown on this computer');
		const r = await writeBack(project);
		assert.isOk(recordItem(citing.parent), 'the write-back creates the record');
		assert.equal((await readRecord(citing.parent)).record.human[one.cite_id].note, 'waiting');
		assert.include(r.note.getNote(), 'waiting');
		assert.notOk(JSON.parse(Zotero.Prefs.get(`${PREF_PREFIX}.legacyHumanVerdicts`, true) || '{}')[project.project_id], 'no longer waiting');
	});

	it('records and project files of older versions are tidied: only kept fields, no private links', async function () {
		await writeBack(project);
		const item = recordItem(citing.parent);
		const path = await item.getFilePathAsync();
		const raw = await IOUtils.readJSON(path);
		raw.results[0].local_path = '/Users/someone/paper.pdf';
		raw.results[0].debug = { headers: { authorization: 'Bearer x' } };
		await IOUtils.writeJSON(path, raw);
		assert.equal(await tidyRecords(), 1);
		const text = await IOUtils.readUTF8(path);
		assert.notInclude(text, 'local_path');
		assert.notInclude(text, 'Bearer');
		assert.equal(await tidyRecords(), 0, 'once');
		const projectPath = PathUtils.join(projectDir(project.project_id), 'project.json');
		const pj = await IOUtils.readJSON(projectPath);
		pj.references[0].text += ' Data: https://data.example.org/get?token=SECRETtoken123 doi.org/10.9999/x?token=FAKE';
		await IOUtils.writeJSON(projectPath, pj);
		await tidyProjectFolders();
		const tidied = await IOUtils.readUTF8(projectPath);
		assert.notInclude(tidied, 'SECRETtoken123');
		assert.include(tidied, '<link removed>');
	});
});
