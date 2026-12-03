import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isConvincingMatch } from '../../src/lib/match.js';
import { guessTitles, itemDataFromOpenAlex, parseOpenAlexWorks, splitName, titleSearchURL } from '../../src/lib/openalex.js';

test('guessTitles: numeric style with an initials author list and "in:"', () => {
	const text = 'A. Rossi, B. Bianchi, C. D. Verdi, Detecting irony in short texts with small models, in: Proceedings of the Tenth Workshop on Examples, CEUR-WS.org, 2024, pp. 1–9.';
	assert.equal(guessTitles(text)[0], 'Detecting irony in short texts with small models');
});

test('guessTitles: decomposed letters in author names (z + combining caron) are still names', () => {
	const text = 'E. Ježek, M. Kónya, A study of invented examples, in: Proceedings of Nothing, 2025.'.normalize('NFD');
	assert.equal(guessTitles(text)[0], 'A study of invented examples');
});

test('guessTitles: ACL style "Authors. 2020. Title. In …", also with a glued year', () => {
	assert.equal(guessTitles('Mario Rossi, Anna Bianchi, and Luca Verdi. 2020. Learning to rank invented things. In Proceedings of Something, pages 1–10.')[0],
		'Learning to rank invented things');
	assert.equal(guessTitles('Mario Rossi and Anna Bianchi. 2021.The cost of invented benchmarks. In Findings of Something.')[0],
		'The cost of invented benchmarks');
});

test('guessTitles: APA style "Author, A. (2019). Title. Journal"', () => {
	assert.equal(guessTitles('Rossi, M., & Bianchi, A. (2019). Measuring invented effects in synthetic data. Journal of Examples, 3(2), 10–20.')[0],
		'Measuring invented effects in synthetic data');
});

test('guessTitles: a trailing journal after the last comma is also tried without it', () => {
	const g = guessTitles('A. Rossi, B. Bianchi, Answering an invented question about coding data, Communication examples 1 (2007) 77–89.');
	assert.ok(g.includes('Answering an invented question about coding data'), JSON.stringify(g));
});

test('guessTitles: a Title-Case title is not mistaken for an author', () => {
	assert.equal(guessTitles('A. Rossi, Deep Invented Learning, in: Proceedings of Examples, 2016.')[0], 'Deep Invented Learning');
});

test('titleSearchURL removes characters that mean something in OpenAlex filters', () => {
	const url = titleSearchURL('Ami@ evalita2020: Automatic, misogyny | identification');
	assert.match(url, /^https:\/\/api\.openalex\.org\/works\?filter=title\.search:/);
	const q = decodeURIComponent(url.split('title.search:')[1].split('&')[0]);
	assert.equal(q, 'Ami@ evalita2020 Automatic misogyny identification');
});

test('splitName keeps particles with the surname', () => {
	assert.deepEqual(splitName('Giulia Rossi'), { firstName: 'Giulia', lastName: 'Rossi' });
	assert.deepEqual(splitName('Laurens van der Maaten'), { firstName: 'Laurens', lastName: 'van der Maaten' });
	assert.deepEqual(splitName('Plato'), { firstName: '', lastName: 'Plato' });
	// OpenAlex sometimes has "Surname I." display names.
	assert.deepEqual(splitName('Cascione A.'), { firstName: 'A.', lastName: 'Cascione' });
	assert.deepEqual(splitName('Rossi M. M.'), { firstName: 'M. M.', lastName: 'Rossi' });
	assert.deepEqual(splitName('A. Rossi'), { firstName: 'A.', lastName: 'Rossi' });
});

const sample = {
	results: [
		{
			id: 'https://openalex.org/W123',
			doi: null,
			title: 'Detecting irony in short texts with small models',
			publication_year: 2024,
			type: 'article',
			authorships: [{ author: { display_name: 'Anna Rossi' } }, { author: { display_name: 'Bruno Bianchi' } }],
			primary_location: { landing_page_url: 'https://ceur-ws.org/Vol-9999/1.pdf', pdf_url: null, source: { display_name: 'CEUR Workshop Proceedings', type: 'book series' } },
			biblio: { volume: '9999', first_page: '1', last_page: '9' },
		},
		{ id: 'https://openalex.org/W456', doi: 'https://doi.org/10.1234/ABC', title: 'Other', publication_year: 2020, type: 'article', authorships: [], primary_location: { source: { display_name: 'Journal of Examples', type: 'journal' } } },
		{ id: 'https://openalex.org/W789', title: null },
	],
};

test('parseOpenAlexWorks gives candidates that isConvincingMatch can judge', () => {
	const [c, d] = parseOpenAlexWorks(sample);
	assert.equal(parseOpenAlexWorks(sample).length, 2);
	assert.equal(c.openalexId, 'W123');
	assert.equal(c.doi, null);
	assert.deepEqual(c.authors, ['Rossi', 'Bianchi']);
	assert.equal(c.pages, '1-9');
	assert.equal(d.doi, '10.1234/abc');
	const entry = { text: 'A. Rossi, B. Bianchi, Detecting irony in short texts with small models, in: Proceedings of the Tenth Workshop on Examples, 2024.', year: 2024, firstAuthor: 'Rossi' };
	assert.equal(isConvincingMatch(entry, c).ok, true);
	assert.equal(isConvincingMatch({ ...entry, year: 2015 }, c).ok, false);
});

test('itemDataFromOpenAlex: CEUR proceedings become a conference paper with the PDF link', () => {
	const data = itemDataFromOpenAlex(parseOpenAlexWorks(sample)[0]);
	assert.equal(data.itemType, 'conferencePaper');
	assert.equal(data.fields.proceedingsTitle, 'CEUR Workshop Proceedings');
	assert.equal(data.fields.url, 'https://ceur-ws.org/Vol-9999/1.pdf');
	assert.equal(data.fields.date, '2024');
	assert.equal(data.fields.extra, 'OpenAlex: W123');
	assert.deepEqual(data.creators[0], { firstName: 'Anna', lastName: 'Rossi', creatorType: 'author' });
});

test('itemDataFromOpenAlex: journals, preprints and repositories', () => {
	const base = { title: 'T', authorNames: [], year: 2020 };
	assert.equal(itemDataFromOpenAlex({ ...base, venue: 'Journal of Examples', venueType: 'journal' }).itemType, 'journalArticle');
	assert.equal(itemDataFromOpenAlex({ ...base, type: 'preprint', venue: 'arXiv', venueType: 'repository' }).itemType, 'preprint');
	assert.equal(itemDataFromOpenAlex({ ...base, venue: 'Some University Repository', venueType: 'repository' }).itemType, 'document');
});

test('titleSearchURL adds the API key last (Zotero.HTTP strips "key=…" from logged URLs), and only when set', () => {
	assert.doesNotMatch(titleSearchURL('Some invented title'), /api_key/);
	assert.doesNotMatch(titleSearchURL('Some invented title', { apiKey: '  ' }), /api_key/);
	const url = titleSearchURL('Some invented title', { apiKey: 'abc 123' });
	assert.match(url, /&api_key=abc%20123$/);
	// What Zotero's debug log would show (xpcom/http.js: dispURL.replace(/key=[^&]+&?/, '')).
	assert.doesNotMatch(url.replace(/key=[^&]+&?/, ''), /abc/);
});
