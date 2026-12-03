import assert from 'node:assert/strict';
import test from 'node:test';
import { locateCitations, parseNumberList, splitSentences } from '../../src/lib/citations.js';
import { blockLayout, rangeRects, runGlyphs } from '../../src/lib/sdt-text.js';

// --- invented SDT ---
// A run whose glyphs are laid out on one line of page `page`, 5 units per character, starting at x.
function run(text, { page = 0, x = 100, y = 500, sup = false } = {}) {
	const glyphs = [...text].filter(c => !/\s/.test(c)).map(() => 5);
	// Spaces are gaps of 3 before the next glyph.
	const encoded = [];
	let pendingGap = 0;
	let gi = 0;
	for (const c of text) {
		if (/\s/.test(c)) {
			pendingGap += 3;
			continue;
		}
		encoded.push(pendingGap ? [pendingGap, glyphs[gi]] : glyphs[gi]);
		pendingGap = 0;
		gi++;
	}
	const width = encoded.reduce((s, g) => s + (Array.isArray(g) ? g[0] + g[1] : g), 0);
	return {
		text,
		...(sup ? { style: { sup: true } } : {}),
		anchor: { textMap: JSON.stringify([[0, page, x, y, x + width, y + 10, ...encoded]]) },
	};
}
const para = (runs, page = 0) => ({ type: 'paragraph', anchor: { pageRects: [[page, 0, 0, 1, 1]] }, content: runs });
const entry = (key, label, firstAuthor, year, text, yearSuffix = null) =>
	({ key, label, firstAuthor, year, yearSuffix, text, pageRects: [[9, 9, 9, 9, 9]] });

test('runGlyphs decodes widths, gaps, single-glyph segments and soft hyphens', () => {
	const g = runGlyphs({ text: 'ab c', anchor: { textMap: '[[0,2,10,0,40,10,4,5,[6,3]]]' } });
	assert.deepEqual(g.map(x => x.rect[0]), [10, 14, 25]);
	assert.deepEqual(g.map(x => x.rect[2]), [14, 19, 28]);
	assert.equal(g[0].page, 2);
	assert.equal(runGlyphs({ text: '1', anchor: { textMap: '[[0,0,5,5,9,9]]' } }).length, 1);
	// "Car-" | "lini": the hyphen glyph is not part of the text.
	const soft = runGlyphs({ text: 'Carlini', anchor: { textMap: '[[1,0,0,0,40,10,5,5,5,3],[0,0,0,-12,40,-2,5,5,5,5]]' } });
	assert.equal(soft.length, 7);
	assert.equal(soft[3].rect[1], -12);
});

test('blockLayout keeps a box per character and the superscript flag', () => {
	const L = blockLayout(para([run('see  '), run('12', { sup: true })]));
	assert.equal(L.text, 'see 12');
	assert.equal(L.boxes[3], null);
	assert.deepEqual(L.sup, [false, false, false, false, true, true]);
	assert.equal(rangeRects(L, 4, 6)[0].rects.length, 1);
});

test('parseNumberList: lists and ranges, nothing else', () => {
	assert.deepEqual(parseNumberList('3, 5'), [3, 5]);
	assert.deepEqual(parseNumberList('3–6'), [3, 4, 5, 6]);
	assert.deepEqual(parseNumberList('2; 9-10'), [2, 9, 10]);
	assert.equal(parseNumberList('0, 1]'), null);
	assert.equal(parseNumberList('1–200'), null);
	assert.equal(parseNumberList('see 3'), null);
});

test('splitSentences does not split after "et al." or initials', () => {
	const text = 'Smith et al. (2020) found it. Fig. 3 shows J. Doe agrees. Done';
	assert.deepEqual(splitSentences(text).map(([s, e]) => text.slice(s, e)),
		['Smith et al. (2020) found it.', 'Fig. 3 shows J. Doe agrees.', 'Done']);
});

test('numeric: ranges and lists become one record per reference, in one group, with the marker position', () => {
	const entries = [1, 2, 3, 4, 5].map(n => entry(String(n), String(n), 'X', 2020, `Ref ${n}`));
	const pages = [[
		para([run('Prior work [1] studied it. Others [2, 4] and [3–5] did too. A range [0, 1] is maths.')]),
		{ type: 'heading', content: [run('References')] },
	]];
	const r = locateCitations(pages, { style: 'numeric', entries });
	assert.equal(r.stats.mode, 'bracket');
	assert.deepEqual(r.citations.map(c => c.ref), ['1', '2', '4', '3', '4', '5']);
	assert.deepEqual(r.citations.map(c => c.marker), ['[1]', '[2, 4]', '[2, 4]', '[3–5]', '[3–5]', '[3–5]']);
	assert.equal(r.citations[1].group, r.citations[2].group);
	assert.notEqual(r.citations[0].group, r.citations[1].group);
	assert.equal(r.citations[0].sentence, 'Prior work [1] studied it.');
	assert.equal(r.citations[1].context, 'Prior work [1] studied it. Others [2, 4] and [3–5] did too. A range [0, 1] is maths.');
	assert.equal(r.citations[0].page, 1);
	assert.equal(r.citations[0].rects.length, 1);
	assert.ok(r.citations[0].bbox[0] > 100);
	assert.deepEqual(r.uncited, []);
	assert.deepEqual(r.unknownLabels, []);
	assert.match(r.citations[0].cite_id, /^c_[0-9a-f]{10}$/);
	assert.equal(r.citations[0].seq, 1);
});

test('numeric: superscript and parenthesised numbers only when brackets are not used', () => {
	const entries = [1, 2, 3].map(n => entry(String(n), String(n), 'X', 2020, `Ref ${n}`));
	const sup = locateCitations([[para([run('democracy'), run('1,3', { sup: true }), run(' and x'), run('2', { sup: true })])]], { style: 'numeric', entries });
	assert.equal(sup.stats.mode, 'superscript');
	assert.deepEqual(sup.citations.map(c => c.ref), ['1', '3', '2']);
	const paren = locateCitations([[para([run('As shown (1, 2) and later (3). See step (4).')])]], { style: 'numeric', entries });
	assert.equal(paren.stats.mode, 'parenthesis');
	assert.deepEqual(paren.citations.map(c => c.ref), ['1', '2', '3']);
});

test('bibliography entries themselves are not citations', () => {
	const entries = [entry('1', '1', 'X', 2020, 'Ref')];
	entries[0].pageRects = [[0, 1, 1, 2, 2]];
	const pages = [[para([run('Body [1].')]), { type: 'paragraph', anchor: { pageRects: [[0, 1, 1, 2, 2]] }, content: [run('[1] X. Ref, 2020.')] }]];
	assert.equal(locateCitations(pages, { style: 'numeric', entries }).citations.length, 1);
});

test('alpha keys', () => {
	const entries = [entry('Smi20', 'Smi20', 'Smith', 2020, 'a'), entry('KLM+19', 'KLM+19', 'K', 2019, 'b')];
	const r = locateCitations([[para([run('As in [Smi20, KLM+19].')])]], { style: 'author-year', entries });
	assert.equal(r.stats.mode, 'alpha');
	assert.deepEqual(r.citations.map(c => c.ref), ['Smi20', 'KLM+19']);
});

test('author-year: parenthetical, narrative, several years, suffixes, lost spaces and diacritics', () => {
	const entries = [
		entry('Smith 2020', null, 'Smith', 2020, 'Smith, J. and Lee, K. 2020. T.'),
		entry('Smith 2021', null, 'Smith', 2021, 'Smith, J. 2021. T.'),
		entry('Lee 2019a', null, 'Lee', 2019, 'Lee, K. 2019a. T.', 'a'),
		entry('Lee 2019b', null, 'Lee', 2019, 'Lee, K. 2019b. T.', 'b'),
		entry('Landis 1977', null, 'Landis', 1977, 'Landis and Koch. 1977.'),
		entry('Röttger 2021', null, 'Röttger', 2021, 'Röttger, P. 2021.'),
		entry('van den Oord 2018', null, 'van den Oord', 2018, 'Aaron van den Oord. 2018.'),
	];
	const text = 'Earlier studies (Smith and Lee, 2020; Lee 2019b,a) differ. Smith (2020, 2021) disagreed. '
		+ 'Agreement was moderate according toLandis and Koch(1977). Data from Röttger et al. (2021) and (Oord et al., 2018). '
		+ 'In 2020 nothing happened.';
	const r = locateCitations([[para([run(text)])]], { style: 'author-year', entries });
	assert.equal(r.stats.mode, 'author-year');
	assert.deepEqual(r.citations.map(c => c.ref),
		['Smith 2020', 'Lee 2019b', 'Lee 2019a', 'Smith 2020', 'Smith 2021', 'Landis 1977', 'Röttger 2021', 'van den Oord 2018']);
	assert.equal(r.citations[0].marker, 'Smith and Lee, 2020');
	assert.equal(r.citations[5].marker, 'Landis and Koch(1977');
	assert.equal(r.citations[6].marker, 'Röttger et al. (2021');
	assert.deepEqual(r.uncited, []);
});

test('author-year: same author and year told apart by the co-authors the citation names', () => {
	const entries = [
		entry('Suhr 2019a', null, 'Suhr', 2019, 'Alane Suhr and Yoav Artzi. 2019. A.', 'a'),
		entry('Suhr 2019b', null, 'Suhr', 2019, 'Alane Suhr, Stephanie Zhou, Ally Zhang, and Yoav Artzi. 2019. B.', 'b'),
	];
	const r = locateCitations([[para([run('NLVR2 (Suhr and Artzi, 2019) and (Suhr et al., 2019) and Suhr (2019).')])]], { style: 'author-year', entries });
	assert.deepEqual(r.citations.map(c => [c.ref, c.ambiguous]),
		[['Suhr 2019a', false], ['Suhr 2019b', false], ['Suhr 2019a', true], ['Suhr 2019b', true]]);
});

test('highlight: the sentence without its marker; with several markers, the clause of each', () => {
	const entries = [1, 2, 3].map(n => entry(String(n), String(n), 'X', 2020, `Ref ${n}`));
	const r = locateCitations([[para([run('Earlier work [1] showed that cats sleep. Datasets: HATEVAL [2] for English, Bajer [3] for Danish. Two, i.e., AMI [1] and PejorativITy [2].')])]], { style: 'numeric', entries });
	const [a, b, c, d, e] = r.citations.map(x => x.highlight);
	assert.equal(d.text, 'AMI');
	assert.equal(e.text, 'and PejorativITy.');
	assert.equal(a.text, 'Earlier work showed that cats sleep.');
	assert.equal(a.page_index, 0);
	assert.equal(a.next_rects, null);
	// The marker "[1]" (x 100 + 13 chars) is cut out: two pieces on the line.
	assert.equal(a.rects.length, 2);
	assert.equal(b.text, 'HATEVAL for English');
	assert.equal(c.text, 'Bajer for Danish.');
});

test('cite ids depend on the content, not the position', () => {
	const entries = [1, 2].map(n => entry(String(n), String(n), 'X', 2020, `Ref ${n}`));
	const a = locateCitations([[para([run('Cats sleep [2]. Dogs bark [1].')])]], { style: 'numeric', entries });
	const b = locateCitations([[para([run('New first sentence [1]. Cats sleep [2]. Dogs bark [1]. Dogs bark [1].')])]], { style: 'numeric', entries });
	const idOf = (r, sentence) => r.citations.filter(c => c.sentence === sentence).map(c => c.cite_id);
	assert.deepEqual(idOf(b, 'Cats sleep [2].'), idOf(a, 'Cats sleep [2].'));
	assert.equal(idOf(b, 'Dogs bark [1].')[0], idOf(a, 'Dogs bark [1].')[0]);
	assert.equal(idOf(b, 'Dogs bark [1].')[1], `${idOf(a, 'Dogs bark [1].')[0]}-2`);
});
