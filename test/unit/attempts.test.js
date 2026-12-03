import assert from 'node:assert/strict';
import { test } from 'node:test';
import { attemptIdentity, importAttempts } from '../../src/lib/attempts.js';

test('published DOI first, then arXiv, then arXiv\'s DataCite DOI, then the OpenAlex record', () => {
	const metadata = { itemType: 'conferencePaper', fields: { title: 'T' } };
	assert.deepEqual(importAttempts({ doi: '10.18653/V1/D19-1410', arxiv: '1908.10084', metadata }), [
		{ doi: '10.18653/v1/d19-1410' },
		{ arxiv: '1908.10084' },
		{ doi: '10.48550/arxiv.1908.10084' },
		{ metadata },
	]);
});

test('an arXiv-only reference still has a route when the arXiv API refuses (DataCite DOI)', () => {
	assert.deepEqual(importAttempts({ arxiv: '1908.10084' }), [{ arxiv: '1908.10084' }, { doi: '10.48550/arxiv.1908.10084' }]);
});

test('an arXiv DOI is not tried before the arXiv id, and never twice', () => {
	assert.deepEqual(importAttempts({ doi: '10.48550/arXiv.1908.10084', arxiv: '1908.10084' }), [
		{ arxiv: '1908.10084' },
		{ doi: '10.48550/arxiv.1908.10084' },
	]);
});

test('OpenAlex record only, and nothing at all', () => {
	const metadata = { fields: { title: 'T' } };
	assert.deepEqual(importAttempts({ metadata }), [{ metadata }]);
	assert.deepEqual(importAttempts({}), []);
});

test('identity follows the first route', () => {
	assert.equal(attemptIdentity(importAttempts({ doi: '10.1/X', arxiv: '1' }), 't'), 'doi:10.1/x');
	assert.equal(attemptIdentity(importAttempts({ arxiv: '1908.10084' }), 't'), 'arxiv:1908.10084');
	assert.equal(attemptIdentity([], 'some title'), 'title:some title');
});
