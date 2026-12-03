import assert from 'node:assert/strict';
import test from 'node:test';
import { findQuote, matchKey, verifyResult } from '../../src/lib/quote.js';

const pages = [
	'Intro text.\nWe collected 1,880 memes from Face-\nbook and Twitter using “misogyny” keywords.',
	'Results: the inter-annotator agreement (Fleiss’ κ) was 0.62 on the expert\nlabels.',
];

test('matchKey drops spacing and hyphens and keeps a map to the original', () => {
	const { key, map } = matchKey('A ﬁ–b');
	assert.equal(key, 'afib');
	assert.deepEqual(map, [0, 2, 2, 4]);
});

test('findQuote tolerates line breaks, hyphenation, quotes, ligatures and lost spaces', () => {
	const hit = findQuote(pages, 'collected 1,880 memes from Facebook and Twitter using "misogyny" keywords');
	assert.equal(hit.page, 1);
	assert.match(hit.text, /^collected 1,880 memes from Face-\nbook/);
	assert.equal(findQuote(pages, "agreement (Fleiss' κ) was 0.62 on the expert labels").page, 2);
	assert.equal(findQuote(pages, 'agreement(Fleiss’κ)was0.62').page, 2);
});

test('findQuote refuses paraphrases, wrong numbers and too-short quotes', () => {
	assert.equal(findQuote(pages, 'agreement (Fleiss’ κ) was 0.65 on the expert labels'), null);
	assert.equal(findQuote(pages, 'we gathered 1,880 memes from Facebook'), null);
	assert.equal(findQuote(pages, 'memes'), null);
});

test('findQuote finds a quote across a page break', () => {
	assert.equal(findQuote(pages, 'using “misogyny” keywords. Results: the inter-annotator').page, 1);
});

test('verifyResult corrects pages, flags misses and downgrades unsupported support', () => {
	const pagesOf = key => (key === 'A' ? pages : null);
	const ok = verifyResult({ verdict: '支持', content_type: '数据集', intent: '背景介绍', evidence: [{ attachment_key: 'A', page: 1, quote: 'inter-annotator agreement (Fleiss’ κ) was 0.62' }] }, pagesOf);
	assert.equal(ok.result.verdict, '支持');
	assert.equal(ok.result.evidence[0].page, 2);
	assert.equal(ok.result.evidence[0].matched, true);
	const bad = verifyResult({ verdict: '部分支持', reason: 'x', evidence: [{ attachment_key: 'A', page: 2, quote: 'agreement was excellent among all the annotators' }] }, pagesOf);
	assert.equal(bad.result.verdict, '未找到证据');
	assert.equal(bad.result.model_verdict, '部分支持');
	assert.equal(bad.result.evidence[0].matched, false);
	assert.ok(bad.problems.length >= 2);
	assert.deepEqual(verifyResult({ verdict: '无法核查（缺全文）', evidence: [] }, pagesOf).problems, []);
	assert.match(verifyResult({ verdict: 'maybe', evidence: [] }, pagesOf).problems[0], /unknown verdict/);
});
