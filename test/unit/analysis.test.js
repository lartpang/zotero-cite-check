import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { instructions, mergeResults, migrateResultIds, parseJSONL, pendingCitations, summarize, toJSONL, TOOL_FILE } from '../../src/lib/analysis.js';
import { main } from '../../src/analyzer/cli.js';

const pages = ['The corpus contains 1,200 Italian tweets annotated for misogyny at the sentence level.'];
const citations = [
	{ cite_id: 'c_0001', ref: '1', marker: '[1]', page: 2, sentence: 'A corpus [1].', context: 'A corpus [1].', checkable: true, attachment_key: 'A', input_hash: 'h1' },
	{ cite_id: 'c_0002', ref: '2', marker: '[2]', page: 3, sentence: 'B [2].', context: 'B [2].', checkable: false, attachment_key: null, input_hash: 'h2' },
];
const good = { cite_id: 'c_0001', verdict: '支持', content_type: '数据集', intent: '背景介绍', claim: 'c', reason: 'r', evidence: [{ attachment_key: 'A', page: 1, quote: '1,200 Italian tweets annotated for misogyny' }] };
const pagesOf = key => (key === 'A' ? pages : null);

test('pending: no result or a stale input_hash', () => {
	assert.deepEqual(pendingCitations(citations, []).map(c => c.cite_id), ['c_0001', 'c_0002']);
	assert.deepEqual(pendingCitations(citations, [{ cite_id: 'c_0001', input_hash: 'h1' }, { cite_id: 'c_0002', input_hash: 'old' }]).map(c => c.cite_id), ['c_0002']);
});

test('merge: verifies, takes export fields from the citation, forces 无法核查 without full text, keeps human verdicts', () => {
	const previous = [{ cite_id: 'c_0001', input_hash: 'h1', verdict: '不支持', human_verdict: '支持', human_note: 'checked' }];
	const parts = [good, { cite_id: 'c_0002', verdict: '支持', evidence: [{ attachment_key: 'A', page: 1, quote: 'x' }] }, { cite_id: 'c_9999', verdict: '支持' }];
	const { results, problems, merged, unknown } = mergeResults(citations, previous, parts, pagesOf);
	assert.equal(merged, 2);
	assert.deepEqual(unknown, ['c_9999']);
	assert.equal(results[0].input_hash, 'h1');
	assert.equal(results[0].marker, '[1]');
	assert.equal(results[0].evidence[0].matched, true);
	assert.equal(results[0].human_verdict, '支持');
	assert.equal(results[1].verdict, '无法核查（缺全文）');
	assert.deepEqual(results[1].evidence, []);
	assert.deepEqual(problems.map(p => p.cite_id), ['c_0002']);
});

test('merge: evidence from another PDF does not count', () => {
	const other = { ...good, evidence: [{ attachment_key: 'B', page: 1, quote: '1,200 Italian tweets annotated for misogyny' }] };
	const { results, problems } = mergeResults(citations, [], [other], pagesOf);
	assert.equal(results[0].verdict, '未找到证据');
	assert.match(problems[0].messages.join(' '), /cited PDF is A/);
});

test('summarize: agreement between human and model, wrong references', () => {
	const s = summarize(citations, [
		{ cite_id: 'c_0001', input_hash: 'h1', verdict: '支持', human_verdict: '支持', wrong_reference: false },
		{ cite_id: 'c_0002', input_hash: 'h2', verdict: '支持', human_verdict: '不支持', wrong_reference: true },
	]);
	assert.deepEqual([s.human, s.agree, s.wrongReference], [2, 1, 1]);
});

test('merge: wrong_reference must be a boolean and travels with the result', () => {
	const { results, problems } = mergeResults(citations, [], [{ ...good, wrong_reference: true, wrong_reference_note: '量表出自别处' }], pagesOf);
	assert.equal(results[0].wrong_reference, true);
	assert.equal(results[0].wrong_reference_note, '量表出自别处');
	assert.equal(problems.length, 0);
	assert.match(mergeResults(citations, [], [{ ...good, wrong_reference: 'yes' }], pagesOf).problems[0].messages[0], /true or false/);
});

test('summarize counts current results, human verdicts first', () => {
	const s = summarize(citations, [{ cite_id: 'c_0001', input_hash: 'h1', verdict: '不支持', human_verdict: '支持' }, { cite_id: 'c_0002', input_hash: 'old', verdict: '支持' }]);
	assert.equal(s.done, 1);
	assert.equal(s.pending, 1);
	assert.equal(s.human, 1);
	assert.equal(s.counts['支持'], 1);
});

test('instructions name the tool and the result fields', () => {
	const md = instructions();
	assert.match(md, new RegExp(`node ${TOOL_FILE.replace('.', '\\.')} merge`));
	assert.match(md, /results\.part-/);
	assert.match(md, /无法核查（缺全文）/);
});

test('CLI: pending, check, merge, status in a project folder', () => {
	const dir = mkdtempSync(join(tmpdir(), 'cite-check-cli-'));
	mkdirSync(join(dir, 'text'));
	writeFileSync(join(dir, 'manifest.json'), JSON.stringify({ project_id: 'p', references: [] }));
	writeFileSync(join(dir, 'citations.jsonl'), toJSONL(citations));
	writeFileSync(join(dir, 'text', 'A.json'), JSON.stringify({ pages }));
	const log = [];
	const orig = console.log;
	console.log = (...a) => log.push(a.join(' '));
	try {
		assert.equal(main(['pending'], dir), 0);
		assert.match(log.join('\n'), /2 of 2 pending citations listed/);
		log.length = 0;
		assert.equal(main(['pending', '--refs', '2'], dir), 0);
		assert.match(log.join('\n'), /1 of 2 pending citations listed/);
		assert.doesNotMatch(log.join('\n'), /c_0001/);
		writeFileSync(join(dir, 'results.part-a.jsonl'), toJSONL([{ ...good, evidence: [{ attachment_key: 'A', page: 1, quote: 'tweets annotated for misogyny at the word level' }] }]));
		assert.equal(main(['check'], dir), 1, 'a quote that is not verbatim fails the check');
		writeFileSync(join(dir, 'results.part-a.jsonl'), toJSONL([good, { cite_id: 'c_0002', verdict: '无法核查（缺全文）', evidence: [] }]));
		assert.equal(main(['check'], dir), 0);
		assert.equal(main(['merge'], dir), 0);
		assert.deepEqual(readdirSync(dir).filter(f => f.startsWith('results.part-')), []);
		assert.equal(parseJSONL(readFileSync(join(dir, 'results.jsonl'), 'utf8')).rows.length, 2);
		log.length = 0;
		assert.equal(main(['pending'], dir), 0);
		assert.match(log.join('\n'), /0 of 0 pending citations listed/);
	}
	finally {
		console.log = orig;
	}
});

test('merge: a human verdict on other content is kept aside, not applied', () => {
	const previous = [{ cite_id: 'c_0001', input_hash: 'old', verdict: '不支持', human_verdict: '支持', human_note: 'n' }];
	const { results, problems } = mergeResults(citations, previous, [good], pagesOf);
	assert.equal(results[0].human_verdict, null);
	assert.deepEqual(results[0].human_previous, { verdict: '支持', note: 'n', at: null });
	assert.match(problems[0].messages.join(' '), /earlier version/);
});

test('migrateResultIds moves results to the new id of the same input', () => {
	const old = [{ cite_id: 'c_0007', input_hash: 'h1', verdict: '支持' }, { cite_id: 'c_0002', input_hash: 'h2', verdict: '支持' }, { cite_id: 'gone', input_hash: 'zz' }];
	const { results, moved } = migrateResultIds(old, citations);
	assert.equal(moved, 1);
	assert.deepEqual(results.map(r => r.cite_id), ['c_0001', 'c_0002', 'gone']);
});
