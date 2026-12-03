// The bundled plugin (src/) runs in Zotero's bootstrap sandbox, not in a window. Globals that only windows have
// (AbortController, setTimeout, fetch, Localization, ...) are undefined there: using them broke the import batch
// once ("AbortController is not defined"), while the tests passed because they run in a window.
// Window-only APIs must be reached through Zotero (Zotero.Promise.delay, Zotero.HTTP) or Zotero.getMainWindow().
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const SRC = join(ROOT, 'src');
const FORBIDDEN = [
	'AbortController', 'AbortSignal', 'setTimeout', 'setInterval', 'clearTimeout', 'clearInterval',
	'requestAnimationFrame', 'fetch', 'Localization', 'DOMParser', 'XMLHttpRequest', 'structuredClone',
	'queueMicrotask', 'localStorage', 'document', 'window', 'navigator',
];

function files(dir) {
	return readdirSync(dir).flatMap((name) => {
		const p = join(dir, name);
		if (statSync(p).isDirectory()) return name === 'vendor' ? [] : files(p);
		return p.endsWith('.js') ? [p] : [];
	});
}

/** Code without comments and string literals, so mentions in prose do not count. */
function code(text) {
	return text
		.replace(/\/\*[\s\S]*?\*\//g, '')
		.replace(/\/\/.*$/gm, '')
		.replace(/`(?:\\.|[^`\\])*`/g, '``')
		.replace(/'(?:\\.|[^'\\])*'/g, "''")
		.replace(/"(?:\\.|[^"\\])*"/g, '""');
}

test('src/ uses no window-only globals directly', () => {
	const problems = [];
	for (const file of files(SRC)) {
		const lines = code(readFileSync(file, 'utf8')).split('\n');
		lines.forEach((line, i) => {
			for (const name of FORBIDDEN) {
				// a bare identifier: not a property (".x"), not an object key ("x:"), not part of another name
				const re = new RegExp(`(?<![.\\w$])${name}(?![\\w$])(?!\\s*:)`);
				if (re.test(line)) problems.push(`${relative(ROOT, file)}:${i + 1}: ${name}`);
			}
		});
	}
	assert.deepEqual(problems, []);
});
