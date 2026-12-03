// Runs the bibliography parser over real SDT dumps in .local/fixtures (local only, copyrighted: never committed).
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { parseBibliography } from '../../src/lib/bibliography.js';

const dir = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '.local', 'fixtures');

// Fixtures whose bibliography cannot be recovered cleanly. Keep this list explicit and justified.
const KNOWN_BAD = new Map([
	// (none at the moment)
]);

if (!existsSync(dir)) {
	test('bibliography fixtures', { skip: 'no .local/fixtures' }, () => {});
}
else {
	for (const file of readdirSync(dir).filter((f) => f.endsWith('.sdt.json')).sort()) {
		const { pages } = JSON.parse(readFileSync(join(dir, file), 'utf8'));
		const r = parseBibliography(pages);
		if (r.headingPage === null) continue; // no References heading: books / law reviews / heuristics only

		test(`bibliography ${file}`, { skip: KNOWN_BAD.get(file) }, () => {
			assert.ok(r.entries.length > 5, `only ${r.entries.length} entries`);
			if (r.style === 'numeric') {
				const labels = r.entries.map((e) => e.label);
				assert.deepEqual(labels, r.entries.map((_, i) => String(i + 1)), 'labels must be 1..N');
			}
			else if (r.style === 'author-year') {
				const noYear = r.entries.filter((e) => e.year === null);
				assert.ok(noYear.length === 0 || r.warnings.some((w) => /no year/.test(w)), 'missing years need a warning');
				assert.equal(new Set(r.entries.map((e) => e.key)).size, r.entries.length, 'keys unique');
			}
			else assert.fail('style unknown');
		});
	}
}
