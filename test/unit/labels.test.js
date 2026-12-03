import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { citingComment, evidenceComment, noteBody, ocrNote } from '../../src/lib/annotate.js';
import { CONTENT_CODES, INTENT_CODES, languageOf, outputLabels, VERDICT_CODES } from '../../src/lib/labels.js';
import { CONTENT_TYPES, INTENTS, VERDICTS } from '../../src/lib/quote.js';

test('every stored value has a code and an English name', () => {
	const en = outputLabels('en');
	assert.deepEqual(Object.keys(VERDICT_CODES).sort(), [...VERDICTS].sort());
	assert.deepEqual(Object.keys(CONTENT_CODES).sort(), [...CONTENT_TYPES].sort());
	assert.deepEqual(Object.keys(INTENT_CODES).sort(), [...INTENTS].sort());
	for (const v of VERDICTS) assert.doesNotMatch(en.verdictName(v), /[一-鿿]/, v);
	for (const v of CONTENT_TYPES) assert.doesNotMatch(en.contentName(v), /[一-鿿]/, v);
	for (const v of INTENTS) assert.doesNotMatch(en.intentName(v), /[一-鿿]/, v);
	assert.equal(outputLabels('zh').verdictName('部分支持'), '部分支持', 'Chinese shows the stored value');
});

test('every verdict has a name in both interface languages', () => {
	for (const lang of ['en-US', 'zh-CN']) {
		const ftl = readFileSync(`addon/locale/${lang}/cite-check.ftl`, 'utf8');
		for (const code of [...Object.values(VERDICT_CODES), 'unknown']) assert.match(ftl, new RegExp(`^cite-check-verdict-${code} = \\S`, 'm'), `${lang}: ${code}`);
	}
});

test('languageOf: Chinese locales give zh, everything else en', () => {
	assert.equal(languageOf('zh-CN'), 'zh');
	assert.equal(languageOf('zh-TW'), 'zh');
	assert.equal(languageOf('en-US'), 'en');
	assert.equal(languageOf('de'), 'en');
	assert.equal(languageOf(''), 'en');
});

test('comments and the note in English', () => {
	const en = outputLabels('en');
	const result = { verdict: '支持', human_verdict: '部分支持', human_note: 'only English', claim: 'The paper says the source built a corpus.', reason: 'It does.', content_type: '数据集', intent: '背景介绍', wrong_reference: true, wrong_reference_note: 'probably another paper' };
	const c = citingComment([{ ref: '4', result }], en);
	assert.match(c, /\[4\] Partly supported \(human; model: Supported\)/);
	assert.match(c, /⚠ Possibly the wrong reference: probably another paper/);
	assert.match(c, /Reason: It does\./);
	assert.match(c, /Note: only English/);
	assert.doesNotMatch(c, /[一-鿿]/);
	const e = evidenceComment([{ ref: '4', page: 2, text: 'HATEVAL for English', result }], en);
	assert.equal(e, 'Cite Check · Evidence · 1 citation uses this passage · Partly supported');
	assert.equal(ocrNote(en), '\n\n(Scan: text from MinerU OCR, highlight positions are estimated)');
	const fmt = { highlight: () => '<span/>', citation: () => '' };
	const html = noteBody({ title: 'MAMITA', places: [{ page: 2, refs: ['4'], citing: null, entries: [{ ref: '4', result, item: null, evidence: [] }, { ref: '5', result: null, item: null, evidence: [] }] }] }, fmt, en);
	assert.match(html, /<h1>Citation check: MAMITA<\/h1>/);
	assert.match(html, /1 citation place, 1 verdict: Partly supported 1/);
	assert.match(html, /Worth a look: <\/strong>\[4\] possibly the wrong reference \(page 2\)/);
	assert.match(html, /<h2>Page 2 · \[4\] · Partly supported<\/h2>/);
	assert.match(html, /\[5\] not checked/);
	assert.doesNotMatch(html, /[一-鿿]/);
});
