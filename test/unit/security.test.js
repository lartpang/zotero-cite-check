import assert from 'node:assert/strict';
import { createHash, createHmac } from 'node:crypto';
import test from 'node:test';
import { checkBridgeTarget, hmacSha256, publicURL, redactURLs, signRequest, verifyRequest } from '../../src/lib/security.js';

const sha256 = bytes => new Uint8Array(createHash('sha256').update(bytes).digest());
const hex = b => Buffer.from(b).toString('hex');

test('HMAC-SHA256 matches Node for short and long keys', () => {
	for (const key of ['k', 'x'.repeat(40), 'y'.repeat(100)]) {
		assert.equal(hex(hmacSha256(sha256, key, 'message ✓')), createHmac('sha256', key).update('message ✓').digest('hex'));
	}
});

test('signed requests: accepted once, refused when replayed, old, altered or wrongly keyed', () => {
	const seen = new Map();
	const body = '{"jsonrpc":"2.0","id":1,"method":"ping"}';
	const now = 1_800_000_000_000;
	const header = signRequest(sha256, 'secret-token', body, { ts: now, nonce: 'a'.repeat(32) });
	assert.doesNotMatch(header, /secret-token/, 'the token is never in the header');
	assert.deepEqual(verifyRequest(sha256, 'secret-token', body, header, seen, now + 1000), { ok: true });
	assert.match(verifyRequest(sha256, 'secret-token', body, header, seen, now + 2000).reason, /already used/);
	const other = signRequest(sha256, 'secret-token', body, { ts: now, nonce: 'b'.repeat(32) });
	assert.match(verifyRequest(sha256, 'secret-token', body.replace('ping', 'tools/list'), other, seen, now).reason, /wrong signature/);
	assert.match(verifyRequest(sha256, 'another-token', body, signRequest(sha256, 'secret-token', body, { ts: now, nonce: 'c'.repeat(32) }), seen, now).reason, /wrong signature/);
	assert.match(verifyRequest(sha256, 'secret-token', body, signRequest(sha256, 'secret-token', body, { ts: now - 120_000, nonce: 'd'.repeat(32) }), seen, now).reason, /too old/);
	assert.match(verifyRequest(sha256, 'secret-token', body, 'Bearer secret-token', seen, now).reason, /malformed/);
});

test('publicURL keeps plain links and drops credentials (and the link when it depended on them)', () => {
	assert.deepEqual(publicURL('https://ceur-ws.org/Vol-4112/xpreface.pdf#page=2'), { url: 'https://ceur-ws.org/Vol-4112/xpreface.pdf', removed: [] });
	assert.equal(publicURL('https://user:pw@example.org/a.pdf').url, 'https://example.org/a.pdf');
	assert.equal(publicURL('https://bucket.s3.amazonaws.com/p.pdf?X-Amz-Signature=abc&X-Amz-Expires=300').url, '');
	assert.equal(publicURL('https://pub.example.org/doi/pdf/10.1/x?token=abc').url, '');
	assert.equal(publicURL('https://cdn.example.org/p.pdf?Expires=1&Signature=x&Key-Pair-Id=y').url, '');
	assert.equal(publicURL('https://acl.org/paper?id=123&page=2').url, 'https://acl.org/paper?id=123&page=2');
	assert.equal(publicURL('file:///etc/passwd').url, '');
	assert.equal(redactURLs('import from https://x.org/a.pdf?sig=1 failed; see https://acl.org/p'), 'import from <link removed> failed; see https://acl.org/p');
});

test('the bridge only signs requests to the Zotero endpoint on this computer', () => {
	assert.ok(checkBridgeTarget('http://127.0.0.1:23119/cite-check/mcp').ok);
	assert.ok(checkBridgeTarget('http://localhost:23124/cite-check/mcp').ok);
	assert.ok(checkBridgeTarget('http://[::1]:23119/cite-check/mcp').ok);
	assert.match(checkBridgeTarget('https://127.0.0.1:23119/cite-check/mcp').reason, /only http/);
	assert.match(checkBridgeTarget('http://evil.example/cite-check/mcp').reason, /not this computer/);
	assert.match(checkBridgeTarget('http://127.0.0.1.evil.example/cite-check/mcp').reason, /not this computer/);
	assert.match(checkBridgeTarget('http://u:p@127.0.0.1:23119/cite-check/mcp').reason, /user name/);
	assert.match(checkBridgeTarget('http://127.0.0.1:23119/other').reason, /path/);
});

test('the stdio bridge signs each request and sends no token', async (t) => {
	const { createServer } = await import('node:http');
	const { spawn } = await import('node:child_process');
	const { fileURLToPath } = await import('node:url');
	const seen = [];
	const server = createServer((req, res) => {
		let body = '';
		req.on('data', c => (body += c));
		req.on('end', () => {
			seen.push({ headers: req.headers, body });
			res.setHeader('Content-Type', 'application/json');
			res.end(JSON.stringify({ jsonrpc: '2.0', id: 1, result: {} }));
		});
	});
	try {
		await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
	}
	catch (e) {
		t.skip(`cannot listen here (${e.code})`);
		return;
	}
	const port = server.address().port;
	const { mkdtempSync, writeFileSync } = await import('node:fs');
	const { tmpdir } = await import('node:os');
	const { join } = await import('node:path');
	const tokenFile = join(mkdtempSync(join(tmpdir(), 'cc-token-')), 'token');
	writeFileSync(tokenFile, 'tok-123\n');
	const script = `import { bridge } from ${JSON.stringify(fileURLToPath(new URL('../../src/analyzer/mcp.js', import.meta.url)))}; await bridge(process.argv[1], { tokenFile: process.argv[2] || null });`;
	const run = (url, input, { file = tokenFile, env = '' } = {}) => new Promise((resolve) => {
		const child = spawn(process.execPath, ['--input-type=module', '-e', script, url, ...(file ? [file] : [])], { env: { ...process.env, CITE_CHECK_TOKEN: env || '' } });
		let out = '';
		let err = '';
		child.stdout.on('data', c => (out += c));
		child.stderr.on('data', c => (err += c));
		child.on('close', code => resolve({ code, out, err }));
		child.stdin.end(input);
	});
	try {
		const ok = await run(`http://127.0.0.1:${port}/cite-check/mcp`, '{"jsonrpc":"2.0","id":1,"method":"ping","params":{"q":"引用"}}\n');
		assert.equal(ok.code, 0, ok.err);
		assert.equal(seen.length, 1);
		const h = seen[0].headers;
		assert.equal(h['content-type'], 'application/vnd.cite-check.mcp+json');
		assert.equal(h.authorization, undefined);
		assert.doesNotMatch(JSON.stringify(h), /tok-123/);
		assert.ok(verifyRequest(sha256, 'tok-123', seen[0].body, h['x-cite-check-auth'], new Map()).ok);
		// Configurations of earlier versions: the token in the environment.
		const legacy = await run(`http://127.0.0.1:${port}/cite-check/mcp`, '{"jsonrpc":"2.0","id":2,"method":"ping"}\n', { file: null, env: 'tok-123' });
		assert.equal(legacy.code, 0, legacy.err);
		assert.ok(verifyRequest(sha256, 'tok-123', seen[1].body, seen[1].headers['x-cite-check-auth'], new Map()).ok);
		seen.pop();
		const bad = await run('http://example.org/cite-check/mcp', '{"jsonrpc":"2.0","id":1,"method":"ping"}\n');
		assert.equal(bad.code, 2);
		assert.match(bad.err, /not this computer/);
		assert.equal(seen.length, 1);
	}
	finally {
		server.close();
	}
});

test('reference lookups send no web addresses (Crossref and OpenAlex queries)', async () => {
	globalThis.Zotero = { Prefs: { get: () => '' } };
	const { resolveEntry } = await import('../../src/zotero/resolve.js');
	const sent = [];
	const fetcher = async (url) => {
		sent.push(url);
		return url.includes('crossref') ? { message: { items: [] } } : { results: [] };
	};
	const text = 'A. Smith. Sleeping cats in the wild. Data: https://data.example.org/share/abc?token=SECRETTOKEN123 and www.drive.example.com/s/PRIVATEPATH, Journal of Tests, 2020.';
	const r = await resolveEntry({ text, year: 2020, firstAuthor: 'Smith' }, { libraryID: 1, fetchJSON: fetcher });
	assert.equal(r.status, 'unresolved');
	assert.ok(sent.length >= 2, 'both services were asked');
	for (const url of sent) {
		const decoded = decodeURIComponent(url);
		assert.doesNotMatch(decoded, /SECRETTOKEN|PRIVATEPATH|data\.example|drive\.example/);
	}
	assert.match(decodeURIComponent(sent[0]), /Sleeping cats in the wild/);
	delete globalThis.Zotero;
});

test('links with credentials are recognised beyond known parameter names', async () => {
	const { isPrivateURL } = await import('../../src/lib/security.js');
	for (const u of [
		'https://x.org/a.pdf?accessKey=abc',
		'https://x.org/a.pdf?X-Auth-Token=abc',
		'https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWxYz012345/view',
		'https://www.dropbox.com/scl/fi/abc/paper.pdf?rlkey=xyz&dl=1',
		'https://files.example.org/dl/9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08/p.pdf',
		'https://x.org/get?id=aB3dE5gH7jK9mN1pQ3sT5vW7yZ9bC1dE3fG',
		'https://user:pw@example.org/a.pdf',
	]) assert.ok(isPrivateURL(u), u);
	for (const u of ['https://arxiv.org/pdf/2101.00001v2', 'https://dl.acm.org/doi/pdf/10.1145/3290605.3300233', 'https://ceur-ws.org/Vol-4112/xpreface.pdf', 'https://aclanthology.org/2020.acl-main.1.pdf']) {
		assert.ok(!isPrivateURL(u), u);
	}
});

test('reference text kept for agents and notes: private links go, a DOI in them stays; DOIs end before ? and #', async () => {
	const { extractIdentifiers, publicReferenceText } = await import('../../src/lib/match.js');
	for (const t of ['doi.org/10.9999/sample?token=FAKE_MARKER', 'dx.doi.org/10.9999/sample#frag', 'DOI: 10.9999/sample?x=1', 'https://pub.example.org/doi/pdf/10.9999/sample?token=SECRET&sig=abc']) {
		assert.equal(extractIdentifiers(t).doi, '10.9999/sample', t);
	}
	assert.equal(extractIdentifiers('10.1145/3290605.3300233.').doi, '10.1145/3290605.3300233');
	const text = publicReferenceText('A. B. Title. https://pub.example.org/doi/pdf/10.1145/123.456?token=SECRETabc https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWxYz012345/view https://acl.org/p, 2020.');
	assert.equal(text, 'A. B. Title. doi:10.1145/123.456 <link removed> https://acl.org/p, 2020.');
	assert.equal(extractIdentifiers(text).doi, '10.1145/123.456', 'still found by a lookup');
});
