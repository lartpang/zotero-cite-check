#!/usr/bin/env node
// Copies Ref Peek's pure citation/bibliography modules into src/vendor/ref-peek/ (bundled by esbuild).
// They have no Zotero dependencies and are tested in the Ref Peek repository; fixes go there first, then re-sync here.
//   node scripts/sync-ref-peek.mjs            copy from ../zotero-ref-peek (or $REF_PEEK_DIR)
//   node scripts/sync-ref-peek.mjs --check    fail if the vendored copies differ from the source
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SOURCE = resolve(process.env.REF_PEEK_DIR || join(ROOT, '..', 'zotero-ref-peek'));
const TARGET = join(ROOT, 'src', 'vendor', 'ref-peek');
// UMD files; saved as .cjs so both node (package "type": "module") and esbuild load them as CommonJS.
const MODULES = ['entry', 'authoryear', 'range', 'backref'];
const check = process.argv.includes('--check');

if (!existsSync(join(SOURCE, 'addon', 'lib'))) {
	console.error(`Ref Peek sources not found at ${SOURCE} (set REF_PEEK_DIR).`);
	process.exit(1);
}
const version = JSON.parse(readFileSync(join(SOURCE, 'package.json'), 'utf8')).version;
let commit = 'unknown';
try {
	commit = execFileSync('git', ['-C', SOURCE, 'log', '-1', '--format=%h'], { encoding: 'utf8' }).trim();
}
catch {
	// not a git checkout
}

let stale = [];
mkdirSync(TARGET, { recursive: true });
for (const name of MODULES) {
	const body = readFileSync(join(SOURCE, 'addon', 'lib', name + '.js'), 'utf8');
	const out = join(TARGET, name + '.cjs');
	if (check) {
		const current = existsSync(out) ? readFileSync(out, 'utf8') : '';
		// Compare the code only: the header records where it came from.
		if (current.slice(current.indexOf('\n') + 1) !== body) stale.push(name);
		continue;
	}
	const header = `// Vendored from zotero-ref-peek ${version} (${commit}) by scripts/sync-ref-peek.mjs. Do not edit here.\n`;
	writeFileSync(out, header + body);
}

if (check) {
	if (stale.length) {
		console.error('Out of date with Ref Peek: ' + stale.join(', ') + '. Run `npm run sync:ref-peek`.');
		process.exit(1);
	}
	console.log(`Vendored Ref Peek modules match ${SOURCE} (${version}, ${commit}).`);
}
else {
	console.log(`Copied ${MODULES.length} modules from Ref Peek ${version} (${commit}) to src/vendor/ref-peek/.`);
}
