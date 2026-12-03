// The vendored Ref Peek modules load as CommonJS and expose the functions Cite Check relies on.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';

const require = createRequire(import.meta.url);

test('vendored Ref Peek modules load in node', () => {
	const entry = require('../../src/vendor/ref-peek/entry.cjs');
	const authorYear = require('../../src/vendor/ref-peek/authoryear.cjs');
	const range = require('../../src/vendor/ref-peek/range.cjs');
	const backref = require('../../src/vendor/ref-peek/backref.cjs');
	assert.equal(typeof entry.findEntryRect, 'function');
	assert.equal(typeof authorYear.findCitations, 'function');
	assert.equal(typeof range.findRange, 'function');
	assert.equal(typeof backref.groupSites, 'function');
});
