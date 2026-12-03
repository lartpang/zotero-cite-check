// Click routing between Cite Check, Zotero's own link handling and Ref Peek (theoretical tests: see
// the M0 probe of Zotero 10, T5 — Zotero selects the annotation on mouse-down and still follows a link on pointer-up).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { annotationToOpen, clickTarget } from '../../src/lib/click.js';
import { intersects, pointInRects, subtractRects } from '../../src/lib/geometry.js';

const own = new Set(['OWN00001', 'OWN00002']);

test('a plain click on one of our annotations opens the cited source', () => {
	assert.equal(annotationToOpen({ ids: ['OWN00001'], ownKeys: own }), 'OWN00001');
});

test('user annotations, empty selections and multi-selections are left alone', () => {
	assert.equal(annotationToOpen({ ids: ['USER0001'], ownKeys: own }), null);
	assert.equal(annotationToOpen({ ids: [], ownKeys: own }), null);
	assert.equal(annotationToOpen({ ids: ['OWN00001', 'OWN00002'], ownKeys: own }), null);
});

test('Alt/Option keeps Zotero behaviour; a click on a link belongs to the link (Zotero / Ref Peek)', () => {
	assert.equal(annotationToOpen({ ids: ['OWN00001'], ownKeys: own, altKey: true }), null);
	assert.equal(annotationToOpen({ ids: ['OWN00001'], ownKeys: own, onLink: true }), null);
});

test('the citing highlight leaves the citation marker uncovered', () => {
	// "... as shown in prior work [12] and later ..." on one line; marker [12] at x 300–318.
	let line = [72, 400, 540, 412];
	let marker = [300, 401, 318, 411];
	let rects = subtractRects([line], [marker]);
	assert.deepEqual(rects, [[72, 400, 300, 412], [318, 400, 540, 412]]);
	assert.ok(rects.every(r => !intersects(r, marker)));
	// A click in the middle of the marker hits no highlight, so only the link handles it.
	assert.equal(pointInRects(309, 406, rects), false);
	assert.equal(pointInRects(200, 406, rects), true);
});

test('markers at a line edge, several markers, and lines without markers', () => {
	assert.deepEqual(subtractRects([[72, 400, 540, 412]], [[530, 401, 541, 411]]), [[72, 400, 530, 412]]);
	assert.deepEqual(subtractRects([[72, 400, 540, 412]], [[100, 401, 110, 411], [200, 401, 215, 411]]),
		[[72, 400, 100, 412], [110, 400, 200, 412], [215, 400, 540, 412]]);
	assert.deepEqual(subtractRects([[72, 380, 540, 392]], [[100, 401, 110, 411]]), [[72, 380, 540, 392]]);
	// A line that is only the marker disappears.
	assert.deepEqual(subtractRects([[300, 400, 318, 412]], [[299, 401, 319, 411]]), []);
});

test('clickTarget: a citation opens its evidence or its PDF; evidence highlights open nothing', () => {
	const map = {
		citing: { A: { cite_ids: ['c1', 'c2'] }, B: { cite_ids: ['c3'] }, C: { cite_ids: ['c4'] } },
		evidence: { E: { cite_ids: ['c2', 'c5'] } },
		by_cite: {
			c1: { citing: 'A', evidence: [], attachment_key: null },
			c2: { citing: 'A', evidence: ['E'], attachment_key: 'P2' },
			c3: { citing: 'B', evidence: [], attachment_key: 'P3' },
			c4: { citing: 'C', evidence: [], attachment_key: null },
		},
	};
	assert.deepEqual(clickTarget('A', map), { attachment_key: 'P2', annotation: 'E' });
	assert.deepEqual(clickTarget('B', map), { attachment_key: 'P3', annotation: null });
	assert.equal(clickTarget('C', map), null);
	assert.equal(clickTarget('E', map), null);
	assert.equal(clickTarget('X', map), null);
});
