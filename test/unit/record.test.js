import assert from 'node:assert/strict';
import test from 'node:test';
import { evidencePlaces, annotationToOpen } from '../../src/lib/click.js';
import { agentPart, emptyRecord, humanFromRows, legacyMap, mergeResultRows, noteAnnotationRefs, normalizeRecord, rowsToSeed, withHuman } from '../../src/lib/record.js';

const row = (id, at, extra = {}) => ({ cite_id: id, input_hash: `h_${id}`, verdict: '支持', created_at: at, ...extra });

test('the latest result per citation wins; human fields from the workspace never count', () => {
	const record = [row('a', '2026-01-01T00:00:00Z', { reason: 'old' }), row('b', '2026-01-01T00:00:00Z')];
	const ws = [row('a', '2026-02-01T00:00:00Z', { reason: 'new', human_verdict: '不支持', human_note: 'forged', human_sig: 'x' }), row('c', '2026-01-05T00:00:00Z')];
	const merged = mergeResultRows(record, ws);
	assert.deepEqual(merged.map(r => r.cite_id).sort(), ['a', 'b', 'c']);
	const a = merged.find(r => r.cite_id === 'a');
	assert.equal(a.reason, 'new');
	assert.equal(a.human_verdict, undefined);
	assert.equal(a.human_sig, undefined);
	assert.deepEqual(mergeResultRows(record, ws, new Set(['b'])).map(r => r.cite_id), ['b'], 'only current citations');
	assert.deepEqual(agentPart({ cite_id: 'x', human_verdict: 'y', human_previous: {} }), { cite_id: 'x' });
});

test('seeding a rebuilt workspace from the record: missing and newer results only', () => {
	const ws = [row('a', '2026-02-01T00:00:00Z'), row('b', '2026-03-01T00:00:00Z')];
	const record = [row('a', '2026-01-01T00:00:00Z'), row('b', '2026-04-01T00:00:00Z'), row('c', '2026-01-01T00:00:00Z')];
	assert.deepEqual(rowsToSeed(ws, record).map(r => r.cite_id), ['b', 'c']);
	assert.deepEqual(rowsToSeed([], record).length, 3);
});

test('human verdicts apply to the input they were given on; for changed input they are shown as previous', () => {
	const human = { a: { input_hash: 'h_a', verdict: '部分支持', note: 'n', at: 't' }, b: { input_hash: 'old', verdict: '不支持' } };
	const [a, b, c] = withHuman([row('a'), row('b'), row('c', null, { human_verdict: '不支持' })], human);
	assert.deepEqual([a.human_verdict, a.human_note, a.human_at], ['部分支持', 'n', 't']);
	assert.equal(b.human_verdict, null);
	assert.deepEqual(b.human_previous, { verdict: '不支持', note: null, at: null });
	assert.equal(c.human_verdict, null, 'a human verdict in the row itself does not count');
	assert.deepEqual(humanFromRows([row('a', null, { human_verdict: '不支持', human_note: 'x' }), row('b')]), { a: { input_hash: 'h_a', verdict: '不支持', note: 'x', at: null } });
});

test('a record file that is not one gives an empty record', () => {
	assert.deepEqual(normalizeRecord({ hello: 1 }, 'K'), emptyRecord('K'));
	assert.deepEqual(normalizeRecord(null), emptyRecord(null));
	const r = normalizeRecord({ format: 'cite-check-record', version: 1, results: [row('a'), null, { x: 1 }], human: 'bad' });
	assert.deepEqual(r.results.map(x => x.cite_id), ['a']);
	assert.deepEqual(r.human, {});
});

test('the highlights an annotation note links, with the attachment each is on', () => {
	const span = (key, att) => `<span class="highlight" data-annotation="${encodeURIComponent(JSON.stringify({ attachmentURI: `http://zotero.org/users/local/abc/items/${att}`, annotationKey: key }))}">x</span>`;
	const html = `<div data-schema-version="9"><p>${span('AAAA2222', 'PDF00001')}</p><p>${span('BBBB3333', 'PDF00002')}${span('AAAA2222', 'PDF00001')}</p><p data-annotation="%7Bbroken">y</p></div>`;
	assert.deepEqual(noteAnnotationRefs(html), [{ key: 'AAAA2222', attachmentKey: 'PDF00001' }, { key: 'BBBB3333', attachmentKey: 'PDF00002' }]);
	assert.deepEqual(noteAnnotationRefs(''), []);
	const legacy = { citing: { AAAA2222: { cite_ids: ['a'] }, ZZZZ9999: { cite_ids: ['z'] } }, evidence: { BBBB3333: { cite_ids: ['a'] } }, by_cite: { a: {} } };
	assert.deepEqual(Object.keys(legacyMap(legacy, ['AAAA2222', 'BBBB3333']).citing), ['AAAA2222'], 'only keys the note confirms');
});

test('a click on an evidence highlight lists the places that use it, with their results', () => {
	const map = {
		citing: { CITE0001: { cite_ids: ['a'] } },
		evidence: { EVID0001: { cite_ids: ['a', 'b'], attachment_key: 'PDF', uses: [{ cite_id: 'a', ref: '3', page: 2, text: 'S1' }, { cite_id: 'b', ref: '3', page: 5, text: 'S2' }] } },
		by_cite: { a: { citing: 'CITE0001' }, b: { citing: null } },
	};
	const results = withHuman([row('a', null, { ref: '3', claim: 'C', reason: 'R' }), row('b', null, { verdict: '不支持' })], { a: { input_hash: 'h_a', verdict: '部分支持', note: 'mine' } });
	const places = evidencePlaces('EVID0001', { map, results });
	assert.deepEqual(places.map(p => [p.page, p.verdict, p.human, p.model, p.citing]), [[2, '部分支持', true, '支持', 'CITE0001'], [5, '不支持', false, null, null]]);
	assert.equal(places[0].note, 'mine');
	assert.equal(evidencePlaces('CITE0001', { map, results }), null, 'a citation highlight is not evidence');
	assert.equal(annotationToOpen({ ids: ['EVID0001'], ownKeys: new Map([['EVID0001', 'p']]) }), 'EVID0001', 'a Map of keys works');
	assert.equal(annotationToOpen({ ids: ['EVID0001'], ownKeys: new Map() }), null);
});

test('the record keeps only the result fields it names', () => {
	const kept = agentPart({
		cite_id: 'a', ref: '3', input_hash: 'h', verdict: '支持', claim: 'c', reason: 'r', wrong_reference: true, injection_suspect: false,
		evidence: [{ attachment_key: 'K', page: 2, quote: 'q', matched: true, local_path: '/Users/x/a.pdf', debug: { req: 1 } }],
		sentence: 'S', context: 'C', bbox: [1], local_path: '/Users/x', request: { headers: {} }, human_verdict: '不支持',
	});
	assert.deepEqual(kept, { cite_id: 'a', ref: '3', input_hash: 'h', verdict: '支持', claim: 'c', reason: 'r', wrong_reference: true, evidence: [{ attachment_key: 'K', page: 2, quote: 'q', matched: true }] });
});

test('reading a record of 0.16.0 drops fields a record does not keep', () => {
	const r = normalizeRecord({
		format: 'cite-check-record', version: 1,
		results: [{ cite_id: 'a', verdict: '支持', local_path: '/Users/x/p.pdf', debug: { headers: { authorization: 'x' } }, evidence: [{ page: 1, quote: 'q', matched: true, file: '/Users/x' }] }],
		human: { a: { input_hash: 'h', verdict: '不支持', note: 'n', at: 't', extra: '/Users/x' }, b: { note: 'no verdict' } },
	});
	assert.deepEqual(r.results, [{ cite_id: 'a', verdict: '支持', evidence: [{ attachment_key: null, page: 1, quote: 'q', matched: true }] }]);
	assert.deepEqual(r.human, { a: { input_hash: 'h', verdict: '不支持', note: 'n', at: 't' } });
});
