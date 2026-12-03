import assert from 'node:assert/strict';
import { test } from 'node:test';
import { extractIdentifiers, isConvincingMatch, normalizeTitle, parseCrossrefWorks, titleCoverage } from '../../src/lib/match.js';

const BADJATIYA = 'Pinkesh Badjatiya, Shashank Gupta, Manish Gupta, and Vasudeva Varma. 2017. Deep learning for hate speech detection in tweets. In Proceedings of the 26th International Conference on World Wide Web Companion, pages 759–760.';

test('extracts DOIs, including doi.org URLs, and strips trailing punctuation', () => {
	assert.equal(extractIdentifiers('Foo. Nature 2020. doi:10.1038/s41586-020-2649-2.').doi, '10.1038/s41586-020-2649-2');
	assert.equal(extractIdentifiers('see https://doi.org/10.1145/3292500.3330701, p. 3').doi, '10.1145/3292500.3330701');
	assert.equal(extractIdentifiers('(DOI 10.1000/xyz(12)34).').doi, '10.1000/xyz(12)34');
	assert.equal(extractIdentifiers('no identifiers here, pages 10.5').doi, null);
});

test('extracts arXiv ids from prefixes and URLs, dropping the version', () => {
	assert.equal(extractIdentifiers('OpenAI. GPT-4 technical report. arXiv:2303.08774').arxiv, '2303.08774');
	assert.equal(extractIdentifiers('arXiv preprint arXiv: 2303.08774v2 [cs.CL]').arxiv, '2303.08774');
	assert.equal(extractIdentifiers('https://arxiv.org/abs/2303.08774v2').arxiv, '2303.08774');
	assert.equal(extractIdentifiers('arXiv:hep-th/9901001').arxiv, 'hep-th/9901001');
	assert.equal(extractIdentifiers('plain text').arxiv, null);
});

test('an arXiv DOI is reported as an arXiv id only', () => {
	assert.deepEqual(extractIdentifiers('doi.org/10.48550/arXiv.2303.08774'), { doi: null, arxiv: '2303.08774' });
});

test('normalizeTitle folds case, diacritics, punctuation and ligatures', () => {
	assert.equal(normalizeTitle('  Ježek: The “Œuvre” of ﬁne-tuning — Straße! '), 'jezek the oeuvre of fine tuning strasse');
	assert.equal(normalizeTitle(''), '');
	assert.equal(normalizeTitle(undefined), '');
});

test('titleCoverage: full, partial, short titles, hyphenation', () => {
	assert.equal(titleCoverage('Deep learning for hate speech detection in tweets', BADJATIYA), 1);
	assert.ok(titleCoverage('Deep learning for hate speech detection in tweets: a survey of methods', BADJATIYA) < 0.9);
	assert.equal(titleCoverage('Attention', 'Vaswani et al. Attention is all you need'), 1);
	assert.equal(titleCoverage('Attention need', 'Vaswani et al. Attention is all you need'), 0);
	assert.equal(titleCoverage('Hate speech detection', 'hate speech detec- tion in tweets'), 1);
	assert.equal(titleCoverage('', 'x'), 0);
});

const good = { doi: '10.1145/3041021.3054223', title: 'Deep Learning for Hate Speech Detection in Tweets', year: 2017, authors: ['Badjatiya', 'Gupta', 'Gupta', 'Varma'], score: 80 };
const entry = { text: BADJATIYA, year: 2017, firstAuthor: 'Badjatiya' };

test('accepts a candidate whose title, year and author agree', () => {
	assert.equal(isConvincingMatch(entry, good).ok, true);
	assert.equal(isConvincingMatch(entry, { ...good, year: 2018 }).ok, true);
});

test('rejects a wrong year, a near-miss title, and a wrong author', () => {
	assert.equal(isConvincingMatch(entry, { ...good, year: 2021 }).ok, false);
	const nearMiss = { ...good, title: 'Deep Learning for Hate Speech Detection in Tweets: A Critical Survey of Datasets and Methods' };
	assert.equal(isConvincingMatch(entry, nearMiss).ok, false);
	assert.match(isConvincingMatch(entry, { ...good, authors: ['Smith'] }).reason, /author/);
	assert.equal(isConvincingMatch(entry, { ...good, title: '' }).ok, false);
});

test('a high Crossref score alone is not enough', () => {
	assert.equal(isConvincingMatch(entry, { doi: '10.1/x', title: 'Graph attention networks for molecules', year: 2017, authors: ['Badjatiya'], score: 500 }).ok, false);
});

test('short titles need exact containment; unknown year or authors are tolerated', () => {
	const e = { text: 'A. Vaswani et al. 2017. Attention is all you need. NeurIPS.', year: null };
	assert.equal(isConvincingMatch(e, { doi: '10.1/a', title: 'Attention is all you need', year: 2017, authors: ['Vaswani'] }).ok, true);
	assert.equal(isConvincingMatch(e, { doi: '10.1/a', title: 'Attention need', year: 2017, authors: [] }).ok, false);
	assert.equal(isConvincingMatch(e, { doi: '10.1/a', title: 'Attention is all you need', year: null, authors: [] }).ok, true);
});

test('parseCrossrefWorks reads DOI, title, year, authors and score', () => {
	const json = {
		message: {
			items: [
				{ DOI: '10.1145/3041021.3054223', title: ['Deep Learning for <i>Hate</i> Speech &amp; Detection'], author: [{ family: 'Badjatiya', given: 'Pinkesh' }, { name: 'ACME Consortium' }], issued: { 'date-parts': [[2017, 4]] }, score: 71.2, type: 'proceedings-article' },
				{ DOI: '10.1/no-title', title: [] },
				{ DOI: '10.1/no-year', title: ['Something'], author: [] },
			],
		},
	};
	const c = parseCrossrefWorks(json);
	assert.equal(c.length, 2);
	assert.deepEqual(c[0], { doi: '10.1145/3041021.3054223', title: 'Deep Learning for Hate Speech & Detection', year: 2017, authors: ['Badjatiya', 'ACME Consortium'], score: 71.2, type: 'proceedings-article' });
	assert.equal(c[1].year, null);
	assert.deepEqual(parseCrossrefWorks(null), []);
	assert.deepEqual(parseCrossrefWorks({ message: {} }), []);
});

// Regressions from a real run: a proceedings volume and a book chapter whose titles appear inside the reference.
const aclRef = {
	text: 'B. Writer, A. Other, Invented dataset for subtle examples detection and mitigation, in: L.-W. Ku, A. Martins (Eds.), Proceedings of the 62nd Annual Meeting of the Association for Examples (Volume 1: Long Papers), Association for Examples, 2024, pp. 427–452.',
	year: 2024,
	firstAuthor: 'Writer',
};

test('isConvincingMatch rejects records of whole volumes, series and journals', () => {
	const volume = { title: 'Proceedings of the 62nd Annual Meeting of the Association for Examples (Volume 1: Long Papers)', year: 2024, authors: [] };
	assert.equal(isConvincingMatch(aclRef, { ...volume, type: 'proceedings' }).ok, false);
	// Even without a type: the volume title is the reference's venue, not its title.
	const r = isConvincingMatch(aclRef, volume);
	assert.equal(r.ok, false);
	assert.match(r.reason, /only part of the reference's title/);
	assert.equal(isConvincingMatch(aclRef, { title: 'Invented Dataset for Subtle Examples Detection and Mitigation', year: 2024, authors: ['Writer'] }).ok, true);
});

test('isConvincingMatch rejects a title that is only the second half of the reference title', () => {
	const report = {
		text: 'The Council of Examples, 6th general report on example activities: Group of experts on action against invented things and other things, 2024. URL: https://example.org/report.',
		year: 2024,
	};
	const chapter = { title: 'Group of experts on action against invented things and other things', year: 2024, authors: ['Vido'] };
	assert.equal(isConvincingMatch(report, chapter).ok, false);
});

test('titleCoverage ignores a lost or added hyphen between two words ("VLM-based" / "VLMbased")', () => {
	const ref = 'P. Writer, InventGuard: An LLM and VLMbased framework for advancing invented moderation via example intervention, in: Proceedings of Examples, 2024.';
	assert.equal(titleCoverage('InventGuard: An LLM and VLM-based Framework for Advancing Invented Moderation via Example Intervention', ref), 1);
	assert.equal(titleCoverage('An LLM and VLMbased framework for advancing invented moderation', 'A. B, An LLM and VLM-based framework for advancing invented moderation, 2024.'), 1);
	// Joining is not a loophole: unrelated words still count as missing.
	assert.ok(titleCoverage('Totally different words about things', ref) < 0.5);
});

test('titleCoverage also matches compounds of 3 and 4 words with or without hyphens', () => {
	assert.equal(titleCoverage('A State-of-the-Art Survey of Examples', 'A. B, A stateoftheart survey of examples, 2020.'), 1);
	assert.equal(titleCoverage('A Stateoftheart Survey of Examples', 'A. B, A state-of-the-art survey of examples, 2020.'), 1);
	assert.equal(titleCoverage('End-to-End Learning of Invented Examples', 'A. B, Endtoend learning of invented examples, 2020.'), 1);
	assert.equal(titleCoverage('Out-of-Distribution Detection for Examples', 'A. B, Outofdistribution detection for examples, 2020.'), 1);
	// Five words joined is beyond the limit: those tokens count as missing.
	assert.ok(titleCoverage('One-Two-Three-Four-Five Invented Example Words Here', 'A. B, Onetwothreefourfive invented example words here, 2020.') < 0.9);
});
