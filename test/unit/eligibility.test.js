import assert from 'node:assert/strict';
import { test } from 'node:test';
import { canCreateProject } from '../../src/lib/eligibility.js';

const regular = pdfs => ({ isRegularItem: () => true, isPDFAttachment: () => false, numPDFAttachments: () => pdfs });
const pdf = { isRegularItem: () => false, isPDFAttachment: () => true };
const note = { isRegularItem: () => false, isPDFAttachment: () => false };

test('one paper with a PDF can start a project', () => {
	assert.equal(canCreateProject([regular(1)]), true);
	assert.equal(canCreateProject([pdf]), true);
});

test('no PDF, not a paper, or not exactly one item: no project', () => {
	assert.equal(canCreateProject([regular(0)]), false);
	assert.equal(canCreateProject([note]), false);
	assert.equal(canCreateProject([]), false);
	assert.equal(canCreateProject([regular(1), regular(1)]), false);
	assert.equal(canCreateProject(null), false);
});
