// Scanned PDFs through MinerU OCR, end to end inside Zotero: PDFs without a text layer, a fake MinerU home with
// results named by the PDFs' SHA-256 (format docvortex.middle 2.0 from MinerU 4.2.3), then project creation, export
// and write-back on the OCR text. Nothing runs MinerU here.
import { PREF_PREFIX, OWN_TAG } from '../../src/constants.js';
import { toJSONL } from '../../src/lib/analysis.js';
import { prepareProject } from '../../src/services.js';
import { exportProject } from '../../src/zotero/export.js';
import { readFulltext } from '../../src/zotero/fulltext.js';
import { sha256File } from '../../src/zotero/ocr.js';
import { projectDir } from '../../src/zotero/project.js';
import { writeBack } from '../../src/zotero/writeback.js';
import { createItemWithPdfPages } from './fixtures.js';

describe('scanned PDFs through MinerU OCR', function () {
	this.timeout(120000);
	const stamp = Date.now();
	const P = key => `${PREF_PREFIX}.${key}`;
	const items = [];
	const collections = [];
	let home;
	let root;
	let citing;
	let cited;
	let scannedNoOcr;

	const text = content => ({ type: 'text', content });
	const block = (type, bbox, content) => ({ type, bbox, content });
	function mineruDoc(pages) {
		return {
			schema: 'docvortex.middle', schema_version: '2.0',
			metadata: { producer: { name: 'mineru', version: '4.2.3' }, document: { page_count: pages.length } },
			extensions: { mineru: { tier: 'standard', parse_mode: 'ocr' }, docvortex_layout: { version: 1, pages: pages.map((_, i) => ({ page_idx: i, width_pt: 612, height_pt: 792 })) } },
			is_full_document: false,
			pages: pages.map((blocks, i) => ({ page_idx: i, blocks })),
		};
	}
	async function storeOcr(attachment, doc) {
		const sha = await sha256File(await attachment.getFilePathAsync());
		const dir = PathUtils.join(home, 'doclib', 'parsed', sha.slice(0, 2), sha, 'standard');
		await IOUtils.makeDirectory(dir, { createAncestors: true });
		await IOUtils.writeJSON(PathUtils.join(dir, `1-${doc.pages.length}_${stamp}.json`), doc);
	}
	const blank = n => Array.from({ length: n }, () => []);

	before(async function () {
		home = PathUtils.join(PathUtils.tempDir, `cite-check-mineru-${stamp}`);
		root = PathUtils.join(PathUtils.tempDir, `cite-check-ocr-projects-${stamp}`);
		Zotero.Prefs.set(P('mineruHome'), home, true);
		Zotero.Prefs.set(P('projectsDir'), root, true);
		citing = await createItemWithPdfPages(`Scanned citing paper ${stamp}`, blank(2));
		cited = await createItemWithPdfPages(`Sleep of cats ${stamp}`, blank(1));
		// A different page count: identical blank PDFs would have the same SHA-256 and share an OCR result.
		scannedNoOcr = await createItemWithPdfPages(`Dogs awake ${stamp}`, blank(3));
		items.push(citing.parent, cited.parent, scannedNoOcr.parent);
		await storeOcr(citing.attachment, mineruDoc([
			[
				block('doc_title', [0.1, 0.05, 0.9, 0.1], [text(`Scanned citing paper ${stamp}`)]),
				block('text', [0.1, 0.2, 0.9, 0.3], [text('Earlier work [1] showed that cats sleep most of the day. Dogs stay awake [2].')]),
			],
			[
				block('paragraph_title', [0.1, 0.05, 0.4, 0.08], [text('References')]),
				...Array.from({ length: 9 }, (_, i) => block('ref_text', [0.1, 0.1 + i * 0.06, 0.9, 0.15 + i * 0.06],
					[text(`[${i + 1}] A. ${['Smith', 'Jones', 'Brown', 'Taylor', 'Wilson', 'Davies', 'Evans', 'Thomas', 'Roberts'][i]}. ${i === 0 ? `Sleep of cats ${stamp}` : i === 1 ? `Dogs awake ${stamp}` : `Invented title ${i + 1}`}. Journal of Tests, 20${10 + i}.`)])),
			],
		]));
		await storeOcr(cited.attachment, mineruDoc([[
			block('doc_title', [0.1, 0.05, 0.9, 0.1], [text(`Sleep of cats ${stamp}`)]),
			block('text', [0.1, 0.2, 0.9, 0.35], [text('We observed twelve cats for a month. On average the cats slept fifteen hours a day, most of it in the afternoon.')]),
		]]));
	});

	after(async function () {
		for (const key of ['mineruHome', 'projectsDir']) Zotero.Prefs.set(P(key), '', true);
		await IOUtils.remove(home, { recursive: true, ignoreAbsent: true });
		await IOUtils.remove(root, { recursive: true, ignoreAbsent: true });
		for (const item of items) await item.eraseTx();
		for (const c of collections) await c.eraseTx();
	});

	it('reads a scanned cited PDF from MinerU, and says how to OCR one that has no result', async function () {
		const ok = await readFulltext(cited.attachment.id, { title: cited.parent.getField('title') });
		assert.equal(ok.status, 'ok', ok.reason);
		assert.equal(ok.source, 'mineru');
		const none = await readFulltext(scannedNoOcr.attachment.id, { title: scannedNoOcr.parent.getField('title') });
		assert.equal(none.status, 'scanned');
		assert.isTrue(none.ocr.needed);
		assert.match(none.reason, /MinerU has not parsed this PDF/);
		Zotero.Prefs.set(P('useMinerU'), false, true);
		assert.equal((await readFulltext(cited.attachment.id)).status, 'scanned', 'MinerU can be turned off');
		Zotero.Prefs.set(P('useMinerU'), true, true);
	});

	it('a scanned paper without OCR cannot become a project, and the error carries the MinerU command', async function () {
		let error = null;
		try {
			await prepareProject(scannedNoOcr.parent, [`OCR-${stamp}`, 'none']);
		}
		catch (e) {
			error = e;
		}
		assert.equal(error?.code, 'scanned');
		assert.match(error.ocr.command, / parse ".+\.pdf" --pages all --tier standard/);
		const top = Zotero.Collections.getByLibrary(Zotero.Libraries.userLibraryID).find(c => c.name === `OCR-${stamp}`);
		if (top) collections.push(top);
	});

	it('a scanned paper with OCR: project, citations, export and annotations on the OCR text', async function () {
		const { project, entries } = await prepareProject(citing.parent, [`OCR-${stamp}`, 'refs']);
		assert.equal(project.citing_text_source, 'mineru');
		assert.lengthOf(entries, 9);
		project.references = entries.map((e, i) => ({
			ref: e.key, label: e.label, text: e.text, status: i < 2 ? 'existing' : 'unresolved',
			item_key: i === 0 ? cited.parent.key : i === 1 ? scannedNoOcr.parent.key : null,
		}));
		const { manifest, citations } = await exportProject(project);
		assert.equal(manifest.citing_text_source, 'mineru');
		assert.deepEqual(citations.map(c => [c.ref, c.checkable]), [['1', true], ['2', false]]);
		const [r1, r2] = manifest.references;
		assert.equal(r1.fulltext_source, 'mineru');
		assert.equal(r2.fulltext_status, 'scanned');
		assert.match(r2.ocr_needed.command, /--pages all/);

		const quote = 'On average the cats slept fifteen hours a day, most of it in the afternoon.';
		await IOUtils.writeUTF8(PathUtils.join(projectDir(project.project_id), 'results.jsonl'), toJSONL([
			{ cite_id: citations[0].cite_id, ref: '1', input_hash: citations[0].input_hash, verdict: '支持', content_type: '实验数据或结果', intent: '支持论点', claim: 'c', reason: 'r', evidence: [{ attachment_key: cited.attachment.key, page: 1, quote, matched: true }] },
			{ cite_id: citations[1].cite_id, ref: '2', input_hash: citations[1].input_hash, verdict: '无法核查（缺全文）', claim: 'c', reason: '扫描版未 OCR', evidence: [] },
		]));
		const written = await writeBack(project);
		assert.equal(written.citing, 2);
		assert.equal(written.evidence, 1);
		const own = att => att.getAnnotations().filter(a => a.hasTag(OWN_TAG));
		const [evidence] = own(cited.attachment);
		assert.include(evidence.annotationComment, 'MinerU OCR');
		assert.include(evidence.annotationText, 'fifteen hours');
		const pos = JSON.parse(evidence.annotationPosition);
		assert.equal(pos.pageIndex, 0);
		assert.isAbove(pos.rects[0][1], 400, 'the estimated box lies in the upper part of the page, as the MinerU block does');
		assert.isTrue(own(citing.attachment).every(a => a.annotationComment.includes('MinerU OCR')));
	});
});
