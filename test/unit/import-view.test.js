import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

function load() {
	let src = fs.readFileSync(new URL('../../addon/content/import-view.js', import.meta.url), 'utf8');
	let mod = { exports: {} };
	vm.runInNewContext(src, { module: mod }, { filename: 'import-view.js' });
	return mod.exports;
}
const V = load();
// arrays from the vm context have another prototype: compare through JSON
const same = (a, b) => assert.equal(JSON.stringify(a), JSON.stringify(b));

const rows = [
	{ key: '1', label: '[1]', text: 'A. Ref one.\tWith tab', status: 'existing', title: 'One', source: 'library', doi: '10.1/x', arxiv: null, reason: null, candidateTitle: null, reasonCode: null },
	{ key: '2', label: null, text: 'B. Ref two', status: 'unresolved', title: null, source: null, doi: null, arxiv: null, reason: 'no hit\nat all', candidateTitle: 'Other', reasonCode: 'weak-match' },
	{ key: '3', label: '[3]', text: 'C', status: 'new', title: 'Three', source: 'crossref', doi: '10.2/y', arxiv: null, reason: null, candidateTitle: null, reasonCode: null },
	{ key: '4', label: '[4]', text: 'D', status: 'running', title: null, source: null, doi: null, arxiv: null, reasonCode: null },
	{ key: '5', label: '[5]', text: 'E', status: 'queued', title: null, source: null, doi: null, arxiv: null, reasonCode: null },
	{ key: '6', label: '[6]', text: 'F', status: 'cancelled', title: null, source: null, doi: null, arxiv: null, reasonCode: 'aborted' },
];

test('l10n ids', () => {
	assert.equal(V.statusL10nId('unresolved'), 'cite-check-import-status-unresolved');
	assert.equal(V.statusL10nId('bogus'), null);
	assert.equal(V.reasonL10nId('weak-match'), 'cite-check-import-reason-weak-match');
	assert.equal(V.reasonL10nId(null), null);
	assert.equal(V.sourceL10nId('arxiv'), 'cite-check-import-source-arxiv');
	assert.equal(V.stepL10nId('import'), 'cite-check-import-step-import');
	assert.equal(V.stepL10nId(null), null);
});

test('filters keep bibliography order', () => {
	same(V.filterRows(rows, 'all').map(r => r.key), ['1', '2', '3', '4', '5', '6']);
	same(V.filterRows(rows, 'unresolved').map(r => r.key), ['2']);
	same(V.filterRows(rows, 'active').map(r => r.key), ['4', '5']);
	same(V.filterRows(rows, 'new').map(r => r.key), ['3']);
	assert.equal(V.normalizeFilter('nope'), 'all');
	assert.equal(V.normalizeFilter('unresolved'), 'unresolved');
	assert.equal(V.filterForChip('running'), 'active');
	assert.equal(V.filterForChip('queued'), 'active');
	assert.equal(V.filterForChip('existing'), 'existing');
});

test('chips: unresolved first, zero counts hidden', () => {
	let chips = V.chipList({ queued: 1, running: 2, existing: 5, new: 0, unresolved: 3, cancelled: 0 });
	same(chips.map(c => c.status), ['unresolved', 'running', 'queued', 'existing']);
	assert.equal(chips[0].count, 3);
	same(V.chipList(null), []);
});

test('retry keys', () => {
	same(V.unresolvedKeys(rows), ['2']);
	same(V.retryableKeys(rows), ['2', '6']);
	assert.equal(V.isRetryable(rows[1]), true);
	assert.equal(V.isRetryable(rows[0]), false);
	assert.equal(V.isRetryable(null), false);
});

test('truncate and formatMs', () => {
	assert.equal(V.truncate('a  b\n c', 10), 'a b c');
	assert.equal(V.truncate('abcdefghij', 5), 'abcd…');
	assert.equal(V.truncate(null, 5), '');
	assert.equal(V.formatMs(1234), '1.2 s');
	assert.equal(V.formatMs(null), '');
});

test('TSV export', () => {
	let tsv = V.rowsToTSV(rows.slice(0, 2), {
		status: r => 'S:' + r.status,
		reason: r => 'R:' + r.reasonCode,
		source: r => 'src:' + r.source,
	}, ['Ref', 'Text']);
	let lines = tsv.split('\n');
	assert.equal(lines.length, 3);
	assert.equal(lines[0], 'Ref\tText');
	let c1 = lines[1].split('\t');
	assert.equal(c1.length, 9);
	assert.equal(c1[0], '[1]');
	assert.equal(c1[1], 'A. Ref one. With tab');
	assert.equal(c1[3], 'One');
	let c2 = lines[2].split('\t');
	assert.equal(c2[0], '2'); // no label: falls back to the key
	assert.equal(c2[3], 'R:weak-match');
	assert.equal(c2[7], 'Other');
	assert.equal(c2[8], 'no hit at all');
});
