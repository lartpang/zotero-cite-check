import assert from 'node:assert/strict';
import test from 'node:test';
import { citingComment, evidenceComment, evidenceHighlight, groupVerdict, noteBody, pageLayout, sortIndex, verdictColor } from '../../src/lib/annotate.js';
import { pageTexts } from '../../src/lib/manifest.js';

function run(text, x = 100, y = 500) {
	const encoded = [];
	let gap = 0;
	for (const c of text) {
		if (/\s/.test(c)) {
			gap += 3;
			continue;
		}
		encoded.push(gap ? [gap, 5] : 5);
		gap = 0;
	}
	return { text, anchor: { textMap: JSON.stringify([[0, 0, x, y, x + 400, y + 10, ...encoded]]) } };
}
const para = (text, y) => ({ type: 'paragraph', anchor: { pageRects: [[0, 0, 0, 1, 1]] }, content: [run(text, 100, y)] });
const pages = [[
	{ type: 'paragraph', flowClass: 'excluded', content: [run('Running header', 100, 800)] },
	para('First paragraph about cats.', 700),
	para('The corpus contains 1,200 Italian tweets annotated for misogyny.', 680),
]];

test('pageLayout lines up with the exported page text', () => {
	assert.equal(pageLayout(pages[0]).text, pageTexts(pages)[0]);
	assert.equal(pageLayout(pages[0]).boxes.length, pageTexts(pages)[0].length);
});

test('evidenceHighlight gives the rects of the quote', () => {
	const h = evidenceHighlight(pages, '1,200 Italian tweets annotated', 1);
	assert.equal(h.page_index, 0);
	assert.equal(h.rects.length, 1);
	assert.equal(h.rects[0][1], 680);
	assert.ok(h.rects[0][0] > 100);
	assert.equal(h.text, '1,200 Italian tweets annotated');
	assert.equal(evidenceHighlight(pages, 'nothing like this is on the page'), null);
});

test('colours and the verdict of a place with several refs', () => {
	assert.equal(groupVerdict(['支持', '部分支持']), '部分支持');
	assert.equal(groupVerdict(['无法核查（缺全文）', '支持']), '支持');
	assert.match(verdictColor('支持'), /^#[0-9a-f]{6}$/);
	assert.equal(sortIndex(2, [[0, 0, 1, 742]], 842), '00002|000000|00100');
});

test('comments and the note show human verdicts and link through the formatter', () => {
	const result = { verdict: '支持', human_verdict: '部分支持', human_note: '只覆盖英语', claim: '本文声称原文……', reason: 'r', content_type: '数据集', intent: '背景介绍' };
	assert.match(citingComment([{ ref: '4', result }]), /\[4\] 部分支持（人工；模型：支持）/);
	assert.doesNotMatch(citingComment([{ ref: '4', result }]), /点击|右键/, 'no usage hints in the comment');
	const fmt = { highlight: a => `<span class="highlight">${a.text}</span>`, citation: (item, loc) => `<span class="citation">${item.key}${loc ? ` p.${loc}` : ''}</span>` };
	const html = noteBody({
		title: 'MAMITA <x>',
		places: [{ page: 2, refs: ['4'], citing: { text: 'HATEVAL for English' }, entries: [{ ref: '4', result, item: { key: 'I4' }, evidence: [{ text: 'quote', pageLabel: '3' }] }] },
			{ page: 3, refs: ['9'], citing: null, entries: [{ ref: '9', result: { verdict: '无法核查（缺全文）' }, item: null, evidence: [], label: 'EXIST 2023' }] }],
	}, fmt);
	assert.match(html, /<h1>引用核查：MAMITA &lt;x&gt;<\/h1>/);
	assert.match(html, /需要关注：<\/strong>\[4\] 部分支持（第 2 页）/);
	assert.match(html, /<span class="highlight">HATEVAL for English<\/span>/);
	assert.match(html, /<blockquote><p><span class="highlight">quote<\/span> <span class="citation">I4 p.3<\/span>/);
	assert.match(html, /EXIST 2023/);
});

test('an evidence comment says how many places use the quote and the verdict, but nothing of the paper', () => {
	const text = evidenceComment([
		{ ref: '13', page: 2, text: 'AMI and PejorativITy', result: { verdict: '支持', claim: '本文声称A', reason: '理由A', content_type: '数据集', intent: '背景介绍' } },
		{ ref: '13', page: 3, text: 'PejorativITy, an Italian tweet corpus', result: { verdict: '部分支持', claim: '本文声称B', reason: '理由B' } },
	]);
	assert.equal(text, 'Cite Check · 证据 · 2 处引用用到这段原文 · 部分支持');
	assert.doesNotMatch(text, /AMI|PejorativITy|本文声称|理由|MAMITA/);
});

test('a possibly wrong reference is flagged in the comments and listed first in the note', () => {
	const result = { verdict: '未找到证据', wrong_reference: true, wrong_reference_note: 'MacArthur 量表不在此文中', claim: 'c', reason: 'r' };
	assert.match(citingComment([{ ref: '26', result }]), /⚠ 疑似引错文献：MacArthur 量表不在此文中/);
	const fmt = { highlight: () => '', citation: () => '' };
	const html = noteBody({ title: 'T', places: [{ page: 6, refs: ['26'], citing: null, entries: [{ ref: '26', result, item: null, evidence: [] }] }] }, fmt);
	assert.match(html, /需要关注：<\/strong>\[26\] 疑似引错文献（第 6 页）/);
	assert.match(html, /⚠ 疑似引错文献：<\/strong>MacArthur/);
});

test('an evidence comment of an older version becomes the current one: count and verdict, OCR line kept', async () => {
	const { currentEvidenceComment } = await import('../../src/lib/annotate.js');
	const { outputLabels } = await import('../../src/lib/labels.js');
	const zh = outputLabels('zh');
	const old = 'Cite Check · 证据 · 《MAMITA》中 2 处引用用到这段原文\n\n1. 第 2 页 [13]：“x”\n理由：y\n\n（扫描版：文字来自 MinerU OCR，高亮位置为估算）';
	assert.equal(currentEvidenceComment(old, '#ffd400', zh), 'Cite Check · 证据 · 2 处引用用到这段原文 · 部分支持\n\n（扫描版：文字来自 MinerU OCR，高亮位置为估算）');
	assert.equal(currentEvidenceComment('Cite Check · Evidence · 1 citation in “T” uses this passage\n\nPage 2 [4]: “x”', '#5fb236', outputLabels('en')), 'Cite Check · Evidence · 1 citation uses this passage · Supported');
	assert.equal(currentEvidenceComment('Cite Check · 证据：older wording', '#ff6666', zh), 'Cite Check · 证据');
	assert.equal(currentEvidenceComment('Cite Check · 证据 · 2 处引用用到这段原文 · 部分支持', '#ffd400', zh), null, 'already current');
	assert.equal(currentEvidenceComment('Cite Check\n\n[1] 支持', '#5fb236', zh), null, 'a citation highlight');
	assert.equal(currentEvidenceComment('my own note', '#5fb236', zh), null);
});
