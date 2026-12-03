import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
	PROJECT_VERSION, defaultCollectionPath, mergeReferences, newProject, parseCollectionPath, projectIdOf, shortTitleOf,
} from '../../src/lib/project-model.js';

test('short title: the Short Title field wins', () => {
	assert.equal(shortTitleOf({ shortTitle: ' MAMITA ', title: 'Whatever' }), 'MAMITA');
});

test('short title: acronym before a colon', () => {
	assert.equal(shortTitleOf({ title: 'MAMITA: Benchmarking Misogyny in Italian Memes' }), 'MAMITA');
	assert.equal(shortTitleOf({ title: 'Deep Residual Learning: for Images' }), 'Deep Residual Learning');
});

test('short title: long colon prefix falls back to the first words', () => {
	assert.equal(
		shortTitleOf({ title: 'A Survey of Large Language Model Agents: Tools and Memory' }),
		'A Survey of Large Language Model',
	);
});

test('short title: plain and very long titles', () => {
	assert.equal(shortTitleOf({ title: 'Attention Is All You Need' }), 'Attention Is All You Need');
	const t = shortTitleOf({ title: 'Internationalization Characterization Recontextualization Standardization Optimization' });
	assert.ok(t.length <= 40, t);
	assert.ok(!/\s$/.test(t));
	assert.equal(shortTitleOf({ title: 'Supercalifragilisticexpialidocious'.repeat(3) }).length, 40);
});

test('short title: no trailing punctuation, no slashes, empty input', () => {
	assert.equal(shortTitleOf({ title: 'What is it? Really, truly, madly, deeply, so, yes?' }), 'What is it? Really, truly, madly');
	assert.equal(shortTitleOf({ title: 'Is it so?' }), 'Is it so');
	assert.equal(shortTitleOf({ title: 'TCP/IP and friends' }), 'TCP-IP and friends');
	assert.equal(shortTitleOf({}), '');
	assert.equal(shortTitleOf(), '');
});

test('collection path: default and parsing', () => {
	assert.deepEqual(defaultCollectionPath('MAMITA'), ['核查', 'MAMITA', '参考文献']);
	assert.deepEqual(parseCollectionPath(' 核查 / MAMITA //参考文献/ '), ['核查', 'MAMITA', '参考文献']);
	assert.throws(() => parseCollectionPath(' / // '));
	assert.throws(() => parseCollectionPath(''));
});

test('project id', () => {
	assert.equal(projectIdOf(1, 'ABCD1234'), 'p_1_ABCD1234');
});

test('newProject fills the schema', () => {
	const p = newProject({ libraryID: 1, citingItem: 'ABCD1234', shortTitle: 'MAMITA', now: new Date('2026-01-02T03:04:05Z') });
	assert.equal(p.version, PROJECT_VERSION);
	assert.equal(p.project_id, 'p_1_ABCD1234');
	assert.deepEqual(p.collection_path, ['核查', 'MAMITA', '参考文献']);
	assert.equal(p.status, 'created');
	assert.equal(p.citation_style, 'unknown');
	assert.equal(p.created_at, '2026-01-02T03:04:05.000Z');
	assert.deepEqual(p.references, []);
});

test('mergeReferences keeps later-step fields for the same ref and item', () => {
	const old = [
		{ ref: '1', item_key: 'AAA', pdf: '/a.pdf', fulltext: true, attachment_key: 'ATT1' },
		{ ref: '2', item_key: 'BBB', pdf: '/b.pdf', fulltext: true, attachment_key: 'ATT2' },
		{ ref: '3', item_key: null, pdf: null, fulltext: false, attachment_key: null },
	];
	const fresh = [
		{ ref: '1', item_key: 'AAA', pdf: null, fulltext: false, attachment_key: null, title: 'new' },
		{ ref: '2', item_key: 'CCC', pdf: null, fulltext: false, attachment_key: null },
		{ ref: '3', item_key: null, pdf: null, fulltext: false, attachment_key: null },
		{ ref: '4', item_key: 'DDD', pdf: null, fulltext: false, attachment_key: null },
	];
	const m = mergeReferences(old, fresh);
	assert.deepEqual([m[0].pdf, m[0].fulltext, m[0].attachment_key, m[0].title], ['/a.pdf', true, 'ATT1', 'new']);
	assert.equal(m[1].pdf, null);
	assert.equal(m[2].pdf, null);
	assert.equal(m[3].item_key, 'DDD');
	assert.deepEqual(mergeReferences(undefined, fresh), fresh);
});
