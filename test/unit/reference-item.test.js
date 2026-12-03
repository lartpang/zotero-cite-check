import assert from 'node:assert/strict';
import { test } from 'node:test';
import { REVIEW_TAG, itemDataFromReference, parseAuthors, referenceURL } from '../../src/lib/reference-item.js';

test('a CEUR-style preface becomes a conference paper with authors, proceedings and year', () => {
	const d = itemDataFromReference({
		text: 'A. Rossi, B. Ježek, C. D. Verdi, Preface to the Twelfth Invented Conference on Examples (IC-Ex 2026), in: Proceedings of the Twelfth Invented Conference on Examples (IC-Ex 2026), 2026, pp. –.',
		year: 2026,
	});
	assert.equal(d.itemType, 'conferencePaper');
	assert.equal(d.fields.title, 'Preface to the Twelfth Invented Conference on Examples (IC-Ex 2026)');
	assert.equal(d.fields.proceedingsTitle, 'Proceedings of the Twelfth Invented Conference on Examples (IC-Ex 2026)');
	assert.equal(d.fields.date, '2026');
	assert.deepEqual(d.creators.map(c => [c.firstName, c.lastName]), [['A.', 'Rossi'], ['B.', 'Ježek'], ['C. D.', 'Verdi']]);
	assert.deepEqual(d.tags, [REVIEW_TAG]);
});

test('editors are dropped from the proceedings title; pages are kept', () => {
	const d = itemDataFromReference({
		text: 'A. Rossi, Invented results on example data, in: J. May, E. Shutova (Eds.), Proceedings of the 13th Workshop on Examples, Association for Computational Linguistics, 2019, pp. 54–63.',
		year: 2019,
	});
	assert.equal(d.fields.proceedingsTitle, 'Proceedings of the 13th Workshop on Examples');
	assert.equal(d.fields.pages, '54-63');
});

test('ACL style: the year after the authors is not an author; "pages" are read', () => {
	const d = itemDataFromReference({
		text: 'Mario Rossi, Anna Bianchi, and Luca Verdi. 2017. Deep invented learning for examples. In Proceedings of the 26th Conference on Examples, pages 759–760.',
		year: 2017,
	});
	assert.equal(d.itemType, 'conferencePaper');
	assert.deepEqual(d.creators.map(c => c.lastName), ['Rossi', 'Bianchi', 'Verdi']);
	assert.equal(d.fields.pages, '759-760');
});

test('journals: "Name, 58: 47–73" and "Name 7(2):223–242"', () => {
	const a = itemDataFromReference({ text: 'R. Rossi and M. Bianchi. Perception of invented motion. Annu. Rev. Examples, 58: 47–73, 2007.', year: 2007 });
	assert.equal(a.itemType, 'journalArticle');
	assert.deepEqual([a.fields.publicationTitle, a.fields.volume, a.fields.pages], ['Annu. Rev. Examples', '58', '47-73']);
	const b = itemDataFromReference({ text: 'Pete Rossi and Matthew L Bianchi. 2015. Invented hate speech on examples. Policy & Examples 7(2):223–242.', year: 2015 });
	assert.deepEqual([b.fields.publicationTitle, b.fields.volume, b.fields.issue, b.fields.pages], ['Policy & Examples', '7', '2', '223-242']);
});

test('a publisher makes a book', () => {
	const d = itemDataFromReference({ text: 'Rogers Rossi. 2004. Invented ethnicity without groups. Harvard Example Press.', year: 2004 });
	assert.equal(d.itemType, 'book');
	assert.equal(d.fields.publisher, 'Harvard Example Press');
});

test('the URL in the text is kept (also "http: //" with a stray space); a URL from the user wins', () => {
	const text = 'N. Rossi, I. Bianchi, Invented embeddings using siamese examples, in: Proceedings of the 2019 Conference on Examples, 2019. URL: http: //arxiv.org/abs/2399.00001.';
	assert.equal(referenceURL(text), 'http://arxiv.org/abs/2399.00001');
	assert.equal(itemDataFromReference({ text, year: 2019 }).fields.url, 'http://arxiv.org/abs/2399.00001');
	assert.equal(itemDataFromReference({ text, year: 2019 }, { url: 'https://example.org/x.pdf' }).fields.url, 'https://example.org/x.pdf');
});

test('no title, no item', () => {
	assert.equal(itemDataFromReference({ text: 'Roland Rossi. 1957. Examples. Seuil.' }), null);
});

test('parseAuthors: initials first, surname first (APA), full names and organisations', () => {
	assert.deepEqual(parseAuthors('Rossi, M., & Bianchi, A.').map(c => [c.lastName, c.firstName]), [['Rossi', 'M.'], ['Bianchi', 'A.']]);
	assert.deepEqual(parseAuthors('S.-F. Chang, et al.').map(c => [c.lastName, c.firstName]), [['Chang', 'S.-F.']]);
	const org = parseAuthors('The Council of Examples');
	assert.equal(org[0].fieldMode, 1);
	assert.equal(org[0].lastName, 'The Council of Examples');
});
