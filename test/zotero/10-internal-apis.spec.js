// Regression checks for the Zotero APIs Cite Check depends on, run against each Zotero version before a release.
// Internal (undocumented) APIs are marked; if one of these fails, the matching fallback in the plugin must kick in.
import { createPaperWithPdf } from './fixtures.js';

describe('Zotero APIs', function () {
	let paper;

	before(async function () {
		paper = await createPaperWithPdf();
	});

	after(async function () {
		if (paper) await paper.parent.eraseTx();
	});

	it('official plugin APIs exist', function () {
		assert.isFunction(Zotero.MenuManager?.registerMenu, 'MenuManager (Zotero 8+)');
		assert.isFunction(Zotero.ItemPaneManager?.registerSection);
		assert.isFunction(Zotero.ItemTreeManager?.registerColumn);
		assert.isFunction(Zotero.PreferencePanes?.register);
		assert.isFunction(Zotero.Reader?.registerEventListener);
	});

	it('Zotero.Reader.open exists (preview window: openInWindow + annotationID)', function () {
		assert.isFunction(Zotero.Reader.open);
	});

	it('internal: PDF worker returns the full text', async function () {
		const r = await Zotero.PDFWorker.getFullText(paper.attachment.id, null, true);
		assert.include(r.text, 'evidence matching');
	});

	it('internal: PDF worker recognizer data is available', async function () {
		assert.isFunction(Zotero.PDFWorker.getRecognizerData);
		const r = await Zotero.PDFWorker.getRecognizerData(paper.attachment.id, true);
		assert.isOk(r);
	});

	it('internal (Zotero 10): Zotero.SDT gives page blocks with text and coordinates', async function () {
		assert.isFunction(Zotero.SDT?.getReader, 'Zotero.SDT.getReader');
		const sdt = await Zotero.SDT.getReader(paper.attachment.id, { isPriority: true });
		assert.isOk(sdt, 'SDT reader');
		const catalog = await sdt.getCatalog();
		assert.lengthOf(catalog.pages, 1);
		const blocks = await sdt.getPageBlocks(0);
		const block = blocks.find(b => (b.content || []).some(c => /evidence\s*matching/.test(c.text || '')));
		assert.isOk(block, 'block with the fixture sentence');
		const [pageIndex, x1, y1, x2, y2] = block.anchor.pageRects[0];
		assert.equal(pageIndex, 0);
		// The fixture text starts at x = 72, baseline y = 400 (PDF user space).
		assert.approximately(x1, 72, 2);
		assert.isAbove(x2, x1);
		assert.isBelow(y1, 404);
		assert.isAbove(y2, 400);
		assert.isString(block.content[0].anchor.textMap);
	});

	it('internal: a reader window can be made read-only (preview of the cited source)', async function () {
		const reader = await Zotero.Reader.open(paper.attachment.id, undefined, { openInWindow: true, allowDuplicate: true });
		try {
			assert.equal(reader.constructor.name, 'ReaderWindow');
			await reader._initPromise;
			const ir = Components.utils.waiveXrays(reader._internalReader);
			assert.isFunction(ir.setReadOnly, '_internalReader.setReadOnly');
			ir.setReadOnly(true);
			assert.isTrue(!!ir._state.readOnly, 'reader state is read-only');
		}
		finally {
			reader._window?.close();
		}
	});

	it('internal: note markup helpers used by the annotation note', function () {
		assert.isFunction(Zotero.EditorInstanceUtilities?.formatCitation, 'EditorInstanceUtilities.formatCitation');
		assert.isFunction(Zotero.URI?.getItemURI);
		assert.isFunction(Zotero.Utilities?.Item?.itemToCSLJSON);
		assert.isFunction(Zotero.Reader?.open);
	});

	it('internal: Zotero.Attachments.addAvailablePDFs exists', function () {
		assert.isFunction(Zotero.Attachments.addAvailablePDFs);
	});

	it('creates a highlight annotation as a Zotero.Item', async function () {
		const position = { pageIndex: 0, rects: [[72, 398, 330, 412]] };
		const a = new Zotero.Item('annotation');
		a.libraryID = paper.attachment.libraryID;
		a.parentID = paper.attachment.id;
		a.annotationType = 'highlight';
		a.annotationText = 'Cite Check test sentence';
		a.annotationComment = 'via Zotero.Item';
		a.annotationColor = '#059669';
		a.annotationPageLabel = '1';
		a.annotationSortIndex = '00000|000000|00380';
		a.annotationPosition = JSON.stringify(position);
		a.addTag('cite-check');
		await a.saveTx({ skipSelect: true });

		const saved = Zotero.Items.get(a.id);
		assert.equal(saved.annotationType, 'highlight');
		assert.deepEqual(JSON.parse(saved.annotationPosition), position);
		assert.include(saved.getTags().map(t => t.tag), 'cite-check');
		assert.include(paper.attachment.getAnnotations().map(x => x.id), a.id);
	});

	it('internal: creates a highlight annotation with Zotero.Annotations.saveFromJSON', async function () {
		assert.isFunction(Zotero.Annotations.saveFromJSON);
		const key = Zotero.DataObjectUtilities.generateKey();
		const item = await Zotero.Annotations.saveFromJSON(paper.attachment, {
			key,
			type: 'highlight',
			text: 'evidence matching',
			comment: 'via saveFromJSON',
			color: '#f28c1b',
			pageLabel: '1',
			sortIndex: '00000|000000|00380',
			position: { pageIndex: 0, rects: [[200, 398, 330, 412]] },
			tags: [{ name: 'cite-check' }],
		});
		assert.equal(item.key, key);
		assert.equal(item.annotationComment, 'via saveFromJSON');
	});

	it('annotation colours must be lower-case #rrggbb', function () {
		const a = new Zotero.Item('annotation');
		a.parentID = paper.attachment.id;
		a.annotationType = 'highlight';
		assert.throws(() => {
			a.annotationColor = '#F28C1B';
		}, /Invalid annotation color/);
	});
});
