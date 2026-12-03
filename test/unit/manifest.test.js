import assert from 'node:assert/strict';
import test from 'node:test';
import { buildManifest, hashString, pageTexts, textFile } from '../../src/lib/manifest.js';

const located = {
	citations: [
		{ cite_id: 'c_0001', group: 'g_0001', ref: '1', marker: '[1, 2]', page: 1, page_index: 0, rects: [[1, 2, 3, 4]], bbox: [1, 2, 3, 4], sentence: 'S [1, 2].', context: 'S [1, 2].', ambiguous: false },
		{ cite_id: 'c_0002', group: 'g_0001', ref: '2', marker: '[1, 2]', page: 1, page_index: 0, rects: [[1, 2, 3, 4]], bbox: [1, 2, 3, 4], sentence: 'S [1, 2].', context: 'S [1, 2].', ambiguous: false },
	],
	uncited: ['3'],
	unknownLabels: [],
	stats: { mode: 'bracket', places: 1, citations: 2, refs: 3, cited: 2 },
};
const project = {
	project_id: 'p_1_ABCD', library_id: 1, citing_item: 'ABCD', citing_attachment: 'PDF0', citing_pdf: '/x.pdf', citation_style: 'numeric',
	references: [
		{ ref: '1', item_key: 'I1', attachment_key: 'A1', status: 'existing', fulltext_status: 'ok', title: 'One' },
		{ ref: '2', item_key: 'I2', attachment_key: null, status: 'new', fulltext_status: 'missing' },
		{ ref: '3', item_key: null, status: 'unresolved' },
	],
};

test('hashString is stable and sensitive', () => {
	assert.equal(hashString('abc'), hashString('abc'));
	assert.notEqual(hashString('abc'), hashString('abd'));
	assert.match(hashString(''), /^[0-9a-f]{16}$/);
});

test('pageTexts leaves out running headers', () => {
	const p = (text, extra = {}) => ({ type: 'paragraph', content: [{ text }], ...extra });
	assert.deepEqual(pageTexts([[p('Header', { flowClass: 'excluded' }), p('Body one.'), p('Body two.')]]), ['Body one.\nBody two.']);
});

test('buildManifest: references, citations with item keys, checkability and input hashes', () => {
	const texts = new Map([['A1', 'h1']]);
	const { manifest, citations } = buildManifest(project, { located, texts, now: new Date('2026-12-02T00:00:00Z') });
	assert.equal(manifest.citation_mode, 'bracket');
	assert.deepEqual(manifest.counts, { references: 3, cited: 2, citations: 2, places: 1, checkable: 1, not_checkable: 1 });
	assert.deepEqual(manifest.references.map(r => [r.ref, r.fulltext, r.fulltext_status, r.fulltext_file, r.cited]), [
		['1', true, 'ok', textFile('A1'), true],
		['2', false, 'missing', null, true],
		['3', false, 'not-in-library', null, false],
	]);
	assert.deepEqual(citations.map(c => [c.ref, c.item_key, c.attachment_key, c.checkable]), [['1', 'I1', 'A1', true], ['2', 'I2', null, false]]);
	// The hash follows the cited text: a new version of the PDF text changes it.
	const again = buildManifest(project, { located, texts: new Map([['A1', 'h2']]) }).citations;
	assert.notEqual(again[0].input_hash, citations[0].input_hash);
	assert.equal(again[1].input_hash, citations[1].input_hash);
});

test('citing_text and citing_pdf: the file and the path, or null when the paper is not given to agents', () => {
	const on = buildManifest(project, { located, texts: new Map([['A1', 'h']]) }).manifest;
	assert.equal(on.citing_text, textFile('citing'));
	assert.equal(on.citing_pdf, '/x.pdf');
	const off = buildManifest(project, { located, texts: new Map([['A1', 'h']]), citingText: false }).manifest;
	assert.equal(off.citing_text, null);
	assert.equal(off.citing_pdf, null);
});
