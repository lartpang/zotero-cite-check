import assert from 'node:assert/strict';
import test from 'node:test';
import { blockText, looksScanned, parseBibliography, parseEntryFields } from '../../src/lib/bibliography.js';

// --- builders for invented SDT pages ---
const run = (text) => ({ text });
const para = (text, extra = {}) => ({ type: 'paragraph', anchor: { pageRects: [[0, 0, 0, 10, 10]] }, content: [run(text)], ...extra });
const item = (text) => ({ type: 'listitem', anchor: { pageRects: [[0, 0, 0, 10, 10]] }, content: [run(text)] });
const list = (...texts) => ({ type: 'list', anchor: { pageRects: [] }, content: texts.map(item) });
const heading = (text) => ({ type: 'heading', anchor: { pageRects: [] }, content: [run(text)] });
const body = (n = 1) => Array.from({ length: n }, () => para('Lorem ipsum '.repeat(30)));

test('blockText joins runs and child blocks, normalizing whitespace', () => {
	assert.equal(blockText({ type: 'paragraph', content: [run('Hello  '), run('wor'), run('ld \n now')] }), 'Hello world now');
	assert.equal(blockText(list('a  b', 'c')), 'a b c');
	assert.equal(blockText(null), '');
});

test('numeric bibliography with column-break continuation and glued labels', () => {
	const pages = [
		body(3),
		[
			heading('7 References'),
			list(
				'[1]A. Alpha, B. Beta, Some invented title, in: Proceedings of Nothing, 2019, pp.',
				'1-9.',
				'[2] C. Gamma, Another invented title, Journal of Nothing 3 (2020) 1-5.',
			),
		],
		[
			list('[3]  D. Delta,   Third   made up title, 2021.', '4. E. Epsilon, Fourth made up title, 2022.'),
			heading('A Dataset Details'),
			list('[99] Not a reference, 2000.'),
		],
	];
	const r = parseBibliography(pages);
	assert.equal(r.style, 'numeric');
	assert.equal(r.headingPage, 1);
	assert.deepEqual(r.entries.map((e) => e.key), ['1', '2', '3', '4']);
	assert.deepEqual(r.entries.map((e) => e.label), ['1', '2', '3', '4']);
	assert.deepEqual(r.entries.map((e) => e.index), [0, 1, 2, 3]);
	assert.ok(r.entries[0].text.endsWith('pp. 1-9.'));
	assert.ok(r.entries[0].text.startsWith('A. Alpha'), 'label stripped from text');
	assert.equal(r.entries[0].pageRects.length, 2, 'pageRects merged from pieces');
	assert.equal(r.entries[2].text, 'D. Delta, Third made up title, 2021.');
	assert.equal(r.entries[0].firstAuthor, 'Alpha');
	assert.equal(r.entries[0].year, 2019);
	assert.deepEqual(r.warnings, []);
});

test('numeric: a continuation that looks like a year label ("2024. URL") is not a new entry', () => {
	const pages = [[
		heading('References'),
		list('[1] A. Alpha, Title, 2020. Available at', '2024. URL: https://example.org/x', '[2] B. Beta, Title two, 2021.'),
	]];
	const r = parseBibliography(pages);
	assert.deepEqual(r.entries.map((e) => e.key), ['1', '2']);
	assert.ok(r.entries[0].text.includes('2024. URL'));
});

test('numeric: gaps are reported', () => {
	const pages = [[heading('References'), list('[1] A. A, T, 2020.', '[2] B. B, T, 2020.', '[4] C. C, T, 2020.')]];
	const r = parseBibliography(pages);
	assert.ok(r.warnings.some((w) => /gap/i.test(w)));
});

test('alphanumeric labels like [Smi20] are kept as labels', () => {
	const pages = [[heading('Bibliography'), list('[Smi20] J. Smith. Invented title. 2020.', '[Doe19] A. Doe. Other title. 2019.')]];
	const r = parseBibliography(pages);
	assert.deepEqual(r.entries.map((e) => e.label), ['Smi20', 'Doe19']);
	assert.equal(r.entries[0].firstAuthor, 'Smith');
});

test('author-year: merges split entries, assigns a/b suffixes in order', () => {
	const pages = [[
		heading('References'),
		list(
			'Alice Smith and Bob Jones. 2020. An invented study of nothing. In Proceedings of the Imaginary Conference,',
			'pages 1-9. Imaginary Press.',
			'Alice Smith. 2020. Another invented study. Journal of Nothing, 3:1-5.',
			'Carol Brown, Dan Green, and Eve White. 2019. Third invented work. In',
			'Proceedings of the Fake Workshop. 2019.',
			'Smith, A. 2021a. Printed suffix. Nowhere.',
			'Smith, A. 2021. Unprinted suffix. Nowhere.',
			'Wikipedia. n.d. Invented page. URL: https://example.org/page',
		),
	]];
	const r = parseBibliography(pages);
	assert.equal(r.style, 'author-year');
	assert.equal(r.entries.length, 6);
	assert.ok(r.entries[0].text.includes('pages 1-9'));
	assert.deepEqual(r.entries.map((e) => e.key), [
		'Smith 2020a', 'Smith 2020b', 'Brown 2019', 'Smith 2021a', 'Smith 2021b', 'Wikipedia n.d.',
	]);
	assert.equal(r.entries[0].yearSuffix, 'a');
	assert.equal(r.entries[5].year, null);
	assert.equal(new Set(r.entries.map((e) => e.key)).size, r.entries.length);
});

test('author-year: "In Proceedings", URL and lowercase pieces are continuations', () => {
	const pages = [[
		heading('References'),
		list(
			'Doe, J. (2018). Invented title. Journal of Fake Results, 1(2), 3-4.',
			'Roe, R., and Poe, P. 2017. Another title that is made up.',
			'In Proceedings of the Fake Conference, pages 5-6.',
			'Moe, M. 2016. Yet another title.',
			'https://example.org/moe',
			'Zed, Z. 2015. Last title. arXiv preprint',
			'arXiv:1234.56789.',
		),
	]];
	const r = parseBibliography(pages);
	assert.deepEqual(r.entries.map((e) => e.key), ['Doe 2018', 'Roe 2017', 'Moe 2016', 'Zed 2015']);
});

test('author name forms', () => {
	const f = (t) => parseEntryFields(t).firstAuthor;
	assert.equal(f('C. Bosco, E. Ježek, M. Polignano, Invented title, 2025.'), 'Bosco');
	assert.equal(f('Pinkesh Badjatiya, Shashank Gupta. 2017. Invented.'), 'Badjatiya');
	assert.equal(f('Aluru, S. S.; Mathew, B.; Saha, P. 2020. Invented.'), 'Aluru');
	assert.equal(f('Smith, J., and Doe, A. (2019). Invented.'), 'Smith');
	assert.equal(f('Wikipedia. 2020. Invented page.'), 'Wikipedia');
	assert.equal(f('The Council of Europe. 2018. Invented report.'), 'Council of Europe');
	assert.equal(f('World Health Organization. 2020. Invented.'), 'World Health Organization');
	assert.equal(f('Laurens van der Maaten and Someone Else. 2008. Invented.'), 'van der Maaten');
	assert.equal(f('de Gibert, O.; Perez, N. 2018. Invented.'), 'de Gibert');
	assert.equal(f('Smith J, Doe K. Invented title. 2019;3:1-2.'), 'Smith');
	assert.equal(f('Jane Roe et al. 2021. Invented.'), 'Roe');
	assert.equal(f('J.-P. Martin, A. Other, Invented, 2010.'), 'Martin');
});

test('parseEntryFields: label, year, suffix', () => {
	assert.deepEqual(parseEntryFields('[12]E. Acar, S. Spiegel, Invented title, 2020.'), {
		label: '12', firstAuthor: 'Acar', year: 2020, yearSuffix: null,
	});
	assert.deepEqual(parseEntryFields('Smith, A. (2020b). Invented.'), {
		label: null, firstAuthor: 'Smith', year: 2020, yearSuffix: 'b',
	});
	assert.equal(parseEntryFields('Smith, A. 2020.The invented title. arXiv:2020.12345.').year, 2020);
	assert.equal(parseEntryFields('Smith, A. Invented. arXiv:2101.00001, 2022.').year, 2022);
	assert.equal(parseEntryFields('Smith, A. Invented title, no date').year, null);
});

test('ends at the next heading; skips excluded and non-text blocks', () => {
	const pages = [[
		heading('REFERENCES'),
		list('[1] A. A, Title, 2020.', '[2] B. B, Title, 2021.'),
		para('12', { flowClass: 'excluded' }),
		{ type: 'image', anchor: { pageRects: [] }, content: [] },
		{ type: 'caption', anchor: { pageRects: [] }, content: [run('Figure 3: not a reference, 2020.')] },
		list('[3] C. C, Title, 2022.'),
		heading('Paper Checklist'),
		list('(a) Yes', '(b) No'),
	]];
	const r = parseBibliography(pages);
	assert.deepEqual(r.entries.map((e) => e.key), ['1', '2', '3']);
});

test('no heading: last run of reference-like items is used, with a warning', () => {
	const refs = Array.from({ length: 10 }, (_, i) => `[${i + 1}] A. Author${i}, Some invented title number ${i}, in: Proc. of Nothing, 20${10 + i}.`);
	const pages = [body(4), [list(...refs)]];
	const r = parseBibliography(pages);
	assert.equal(r.headingPage, null);
	assert.equal(r.entries.length, 10);
	assert.ok(r.warnings.length > 0);
});

test('no heading and nothing reference-like: empty result with a warning', () => {
	const r = parseBibliography([body(3)]);
	assert.equal(r.entries.length, 0);
	assert.equal(r.style, 'unknown');
	assert.ok(r.warnings.length > 0);
});

test('looksScanned', () => {
	assert.equal(looksScanned([]), true);
	assert.equal(looksScanned([[], [], []]), true);
	assert.equal(looksScanned([[para('x'.repeat(50))], [para('page 2')]]), true);
	assert.equal(looksScanned([body(2), body(2)]), false);
});
