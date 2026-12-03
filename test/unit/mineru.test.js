import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';
import { parseBibliography } from '../../src/lib/bibliography.js';
import { locateCitations } from '../../src/lib/citations.js';
import { pageTexts } from '../../src/lib/manifest.js';
import { checkMinerU, chooseParse, MINERU_SUPPORTED, mergeRanges, mineruDocDir, pagesFromMinerU } from '../../src/lib/mineru.js';
import { blockLayout } from '../../src/lib/sdt-text.js';

const text = (content, styles) => ({ type: 'text', content, ...(styles ? { styles } : {}) });
function doc({ pages, total = pages.length, version = '4.2.3', schema = 'docvortex.middle', schemaVersion = '2.0', tier = 'standard' }) {
	return {
		schema, schema_version: schemaVersion,
		metadata: { producer: { name: 'mineru', version }, document: { page_count: total } },
		extensions: { mineru: { tier, parse_mode: 'ocr' }, docvortex_layout: { version: 1, pages: pages.map(p => ({ page_idx: p.page_idx, width_pt: 600, height_pt: 800 })) } },
		is_full_document: false,
		pages,
	};
}
const page0 = {
	page_idx: 0,
	blocks: [
		{ type: 'page_number', bbox: [0.5, 0.95, 0.52, 0.97], content: [text('1')] },
		{ type: 'doc_title', bbox: [0.1, 0.05, 0.9, 0.1], content: [text('An Invented Scanned Paper')] },
		{ type: 'text', bbox: [0.1, 0.2, 0.9, 0.26], content: [text('Cats sleep a lot'), { type: 'equation_inline', content: '^{1,2}' }, text('. Dogs do not.')] },
		{ type: 'table', bbox: [0.1, 0.3, 0.9, 0.4], content: [{ type: 'table_body', content: '<table><tr><td>x</td></tr></table>' }] },
		{ type: 'paragraph_title', bbox: [0.1, 0.5, 0.4, 0.52], content: [text('References')] },
		{ type: 'ref_text', bbox: [0.1, 0.55, 0.9, 0.6], content: [text('[1] A. Smith. Sleep of cats. Journal of Cats,')] },
	],
};
const page1 = {
	page_idx: 1,
	blocks: [
		{ type: 'ref_text', continues_prev: true, bbox: [0.1, 0.05, 0.9, 0.08], content: [text('2019.')] },
		{ type: 'ref_text', bbox: [0.1, 0.1, 0.9, 0.15], content: [text('[2] B. Jones. Dogs awake. Dog Studies, 2020.')] },
	],
};

test('checkMinerU accepts MinerU 4.2.x docvortex.middle 2.x and refuses anything else', () => {
	assert.deepEqual(checkMinerU(doc({ pages: [page0] })), { ok: true, version: '4.2.3', tier: 'standard' });
	assert.match(checkMinerU(doc({ pages: [page0], version: '4.3.0' })).reason, /reads MinerU 4\.2\.x/);
	assert.match(checkMinerU(doc({ pages: [page0], version: '5.0.1' })).reason, /4\.2\.x/);
	assert.match(checkMinerU(doc({ pages: [page0], schema: 'other' })).reason, /is not docvortex\.middle/);
	assert.match(checkMinerU(doc({ pages: [page0], schemaVersion: '3.0' })).reason, /not 2\.x/);
	assert.equal(MINERU_SUPPORTED.versions, '4.2.x');
	assert.equal(mineruDocDir('/h/.mineru/', 'abcdef'), '/h/.mineru/doclib/parsed/ab/abcdef');
});

test('page ranges are merged and must cover the whole document', () => {
	const d0 = doc({ pages: [page0], total: 2 });
	assert.match(mergeRanges([d0]).reason, /pages 2 missing/);
	const merged = mergeRanges([d0, doc({ pages: [page1], total: 2 })]);
	assert.ok(merged.ok);
	assert.deepEqual(merged.doc.pages.map(p => p.page_idx), [0, 1]);
});

test('chooseParse: best tier that covers every page; flash alone is not OCR', () => {
	const full = [doc({ pages: [page0], total: 2 }), doc({ pages: [page1], total: 2 })];
	const files = [
		{ tier: 'basic', name: '1-2_5.json', doc: doc({ pages: [page0, page1], tier: 'basic' }) },
		{ tier: 'standard', name: '1-1_1.json', doc: full[0] },
		{ tier: 'standard', name: '2-2_2.json', doc: full[1] },
		{ tier: 'flash', name: '1-2_3.json', doc: doc({ pages: [page0, page1], tier: 'flash' }) },
	];
	const pick = chooseParse(files);
	assert.equal(pick.tier, 'standard');
	assert.match(chooseParse([files[3]]).reason, /only a flash parse/);
	assert.match(chooseParse([{ tier: 'standard', name: '1-1_1.json', doc: full[0] }]).reason, /--pages all/);
	assert.match(chooseParse([{ tier: 'standard', name: 'x_1.json', doc: doc({ pages: [page0, page1], version: '3.1.0' }) }]).reason, /4\.2\.x/);
});

test('pagesFromMinerU: SDT-like blocks in PDF points, superscripts, continued references, no headers or tables', () => {
	const { pages, heights } = pagesFromMinerU(mergeRanges([doc({ pages: [page0], total: 2 }), doc({ pages: [page1], total: 2 })]).doc);
	assert.deepEqual(heights, [800, 800]);
	const types = pages[0].map(b => `${b.type}${b.flowClass ? `/${b.flowClass}` : ''}`);
	assert.deepEqual(types, ['paragraph/excluded', 'heading', 'paragraph', 'heading', 'paragraph']);
	const title = pages[0][1];
	assert.deepEqual(title.anchor.pageRects[0], [0, 60, 720, 540, 760], 'x from the left, y from the bottom');
	const body = blockLayout(pages[0][2]);
	assert.equal(body.text, 'Cats sleep a lot1,2. Dogs do not.');
	assert.ok(body.sup[16] && body.sup[18] && !body.sup[15], 'the citation numbers are superscript');
	assert.ok(body.boxes.every((b, i) => b || body.text[i] === ' '), 'every character has an (estimated) box');
	assert.equal(pages[1].length, 1, 'the continued reference joined its entry on the previous page');
	assert.equal(pageTexts(pages)[0].split('\n').pop(), '[1] A. Smith. Sleep of cats. Journal of Cats, 2019.');
	const bib = parseBibliography(pages);
	assert.deepEqual(bib.entries.map(e => [e.label, e.year]), [['1', 2019], ['2', 2020]]);
	const r = locateCitations(pages, bib);
	assert.equal(r.stats.mode, 'superscript');
	assert.deepEqual(r.citations.map(c => c.ref), ['1', '2']);
	assert.ok(r.citations[0].highlight.rects.length >= 1);
});

// Local only: a real MinerU 4.2.3 result of a scanned (image-only) copy of a paper whose text-layer SDT is also in
// .local/fixtures; both must give the same bibliography and citations.
const local = '.local/fixtures/mineru/veil/standard';
test('real scan: MinerU text gives the same references and citations as the text layer', { skip: !existsSync(local) && 'no local MinerU sample' }, () => {
	const files = readdirSync(local).map(name => ({ tier: 'standard', name, doc: { ...JSON.parse(readFileSync(`${local}/${name}`, 'utf8')), __stamp: Number(/_(\d+)\.json$/.exec(name)[1]) } }));
	const pick = chooseParse(files);
	assert.ok(pick.ok, pick.reason);
	const { pages } = pagesFromMinerU(pick.doc);
	const ocrBib = parseBibliography(pages);
	const ocr = locateCitations(pages, ocrBib);
	const sdt = JSON.parse(readFileSync('.local/fixtures/3GAXLYJB.sdt.json', 'utf8')).pages;
	const ref = locateCitations(sdt, parseBibliography(sdt));
	assert.equal(ocrBib.entries.length, 36);
	assert.equal(ocr.stats.cited, ref.stats.cited);
	assert.ok(Math.abs(ocr.stats.places - ref.stats.places) <= 2, `${ocr.stats.places} vs ${ref.stats.places}`);
});
