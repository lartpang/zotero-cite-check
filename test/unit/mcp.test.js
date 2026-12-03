import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { parseJSONL, toJSONL } from '../../src/lib/analysis.js';
import { createToolHandler, passages, searchPassages, TOOLS } from '../../src/lib/mcp-tools.js';
import { handleMessage as handle } from '../../src/lib/mcp-protocol.js';

const handleMessage = (message, call, version) => handle(message, { tools: TOOLS, callTool: call, version });

const sourcePages = [
	'Title of the cited paper\nWe introduce a corpus of 1,200 Italian tweets annotated for misogyny at the sentence level.\nRelated work on hate speech.',
	'Results\nInter-annotator agreement was moderate (κ = 0.62) across all annotators.',
];
const citations = [
	{ cite_id: 'c_a', group: 'g1', ref: '13', marker: '[13]', page: 2, sentence: 'PejorativITy [13] is an Italian corpus.', context: 'x', checkable: true, attachment_key: 'A', input_hash: 'h1' },
	{ cite_id: 'c_b', group: 'g1', ref: '9', marker: '[9]', page: 2, sentence: 'EXIST [9].', context: 'y', checkable: false, attachment_key: null, input_hash: 'h2' },
];
const manifest = { references: [{ ref: '13', title: 'PejorativITy', text: '[13] A. B., PejorativITy, 2024.', fulltext_status: 'ok' }, { ref: '9', title: 'EXIST 2023', fulltext_status: 'missing' }] };

function project() {
	const saved = [];
	return {
		saved,
		citations, manifest,
		results: () => saved,
		pagesOf: key => (key === 'A' ? sourcePages : key === 'citing' ? ['citing page one', 'citing page two'] : null),
		citingPages: () => ['citing page one', 'citing page two'],
		save: row => saved.push(row),
		now: () => new Date('2026-12-03T00:00:00Z'),
	};
}
const json = r => JSON.parse(r.content[0].text);
const good = { cite_id: 'c_a', content_type: '数据集', intent: '背景介绍', claim: '本文声称原文提出意大利语语料。', verdict: '支持', reason: '原文写明。', evidence: [{ page: 1, quote: 'a corpus of 1,200 Italian tweets annotated for misogyny' }], model: 'test' };

test('passages and search find the relevant line with its page', () => {
	assert.equal(passages(sourcePages).length, 5);
	const hits = searchPassages(sourcePages, 'Italian tweets misogyny corpus');
	assert.equal(hits[0].page, 1);
	assert.match(hits[0].text, /1,200 Italian tweets/);
	assert.deepEqual(searchPassages(sourcePages, 'the of and'), []);
});

test('tools: list, get, search, read pages', async () => {
	const call = createToolHandler(project());
	assert.equal(json(await call('list_pending', {})).pending, 2);
	assert.deepEqual(json(await call('list_pending', { refs: ['9'] })).listed.map(c => c.cite_id), ['c_b']);
	const c = json(await call('get_citation', { cite_id: 'c_a' }));
	assert.deepEqual(c.cited_together, ['9']);
	assert.equal(c.reference.title, 'PejorativITy');
	assert.equal(c.source_pages, 2);
	assert.equal(json(await call('search_source', { cite_id: 'c_a', query: 'agreement annotators' })).results[0].page, 2);
	assert.match(json(await call('read_source_page', { cite_id: 'c_a', page: 2 })).text, /κ = 0.62/);
	assert.equal((await call('read_source_page', { cite_id: 'c_a', page: 9 })).isError, true);
	assert.match((await call('search_source', { cite_id: 'c_b', query: 'x' })).content[0].text, /no full text/);
	assert.equal(json(await call('read_citing_page', { page: 2 })).text, 'citing page two');
	assert.equal((await call('get_citation', { cite_id: 'nope' })).isError, true);
});

test('submit_result: refuses what fails the checks, saves what passes', async () => {
	const p = project();
	const call = createToolHandler(p);
	const notVerbatim = await call('submit_result', { ...good, evidence: [{ page: 1, quote: 'a corpus of 1,300 Italian tweets annotated for misogyny' }] });
	assert.equal(notVerbatim.isError, true);
	assert.match(notVerbatim.content[0].text, /quote not found/);
	assert.match((await call('submit_result', { ...good, evidence: [] })).content[0].text, /no verbatim evidence/);
	assert.match((await call('submit_result', { ...good, cite_id: 'c_b', evidence: [] })).content[0].text, /not checkable/);
	assert.equal(p.saved.length, 0, 'nothing refused is saved');

	const ok = json(await call('submit_result', { ...good, evidence: [{ page: 2, quote: 'a corpus of 1,200 Italian tweets annotated for misogyny' }] }));
	assert.equal(ok.saved, 'c_a');
	assert.equal(ok.pending, 1);
	assert.match(ok.notes.join(' '), /on p\.1, not p\.2/, 'a wrong page is corrected, not refused');
	assert.equal(p.saved[0].evidence[0].page, 1);
	assert.equal(p.saved[0].evidence[0].attachment_key, 'A');
	assert.equal(p.saved[0].input_hash, 'h1');
	const na = json(await call('submit_result', { cite_id: 'c_b', content_type: '数据集', intent: '背景介绍', claim: 'c', verdict: '无法核查（缺全文）', reason: '缺全文', evidence: [] }));
	assert.equal(na.pending, 0);
});

test('protocol: initialize, tools/list, tools/call, notifications, unknown methods', async () => {
	const call = createToolHandler(project());
	const init = (await handleMessage({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } }, call, '1.0'));
	assert.equal(init.result.protocolVersion, '2025-06-18');
	assert.deepEqual(init.result.capabilities, { tools: { listChanged: false } });
	assert.equal((await handleMessage({ jsonrpc: '2.0', id: 2, method: 'initialize', params: { protocolVersion: '1999-01-01' } }, call)).result.protocolVersion, '2025-11-25');
	assert.equal((await handleMessage({ jsonrpc: '2.0', id: 6, method: 'tools/call', params: { name: 'nope' } }, call)).error.code, -32602);
	assert.equal((await handleMessage({ jsonrpc: '2.0', method: 'notifications/initialized' }, call)), null);
	assert.equal((await handleMessage({ jsonrpc: '2.0', id: 3, method: 'tools/list' }, call)).result.tools.length, TOOLS.length);
	assert.equal(json((await handleMessage({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'status', arguments: {} } }, call)).result).total, 2);
	assert.equal((await handleMessage({ jsonrpc: '2.0', id: 5, method: 'resources/list' }, call)).error.code, -32601);
});

test('the bundled-style CLI serves MCP over stdio and appends results to the folder', async () => {
	const dir = mkdtempSync(join(tmpdir(), 'cite-check-mcp-'));
	mkdirSync(join(dir, 'text'));
	writeFileSync(join(dir, 'citations.jsonl'), toJSONL(citations));
	writeFileSync(join(dir, 'manifest.json'), JSON.stringify(manifest));
	writeFileSync(join(dir, 'text', 'A.json'), JSON.stringify({ pages: sourcePages }));
	writeFileSync(join(dir, 'text', 'citing.json'), JSON.stringify({ pages: ['p1'] }));
	const cli = fileURLToPath(new URL('../../src/analyzer/cli.js', import.meta.url));
	const child = spawn(process.execPath, [cli, 'mcp', '--dir', dir], { stdio: ['pipe', 'pipe', 'inherit'] });
	const lines = [];
	let buffer = '';
	child.stdout.on('data', (d) => {
		buffer += d;
		let i;
		while ((i = buffer.indexOf('\n')) >= 0) {
			lines.push(JSON.parse(buffer.slice(0, i)));
			buffer = buffer.slice(i + 1);
		}
	});
	const send = m => child.stdin.write(JSON.stringify(m) + '\n');
	send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 't', version: '0' } } });
	send({ jsonrpc: '2.0', method: 'notifications/initialized' });
	send({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'submit_result', arguments: good } });
	child.stdin.end();
	await new Promise(resolve => child.on('close', resolve));
	assert.deepEqual(lines.map(l => l.id), [1, 2], 'one response per request, nothing else on stdout');
	assert.equal(lines[0].result.serverInfo.name, 'cite-check');
	assert.equal(lines[1].result.isError, undefined);
	const saved = parseJSONL(readFileSync(join(dir, 'results.jsonl'), 'utf8')).rows;
	assert.equal(saved.length, 1);
	assert.equal(saved[0].verdict, '支持');
});

test('protocol 2026-07-28: server/discover, version in _meta, unsupported versions', async () => {
	const call = createToolHandler(project());
	const meta = { _meta: { 'io.modelcontextprotocol/protocolVersion': '2026-07-28' } };
	const discover = (await handleMessage({ jsonrpc: '2.0', id: 'd', method: 'server/discover', params: meta }, call, '1.2'));
	assert.equal(discover.result.resultType, 'complete');
	assert.deepEqual(discover.result.supportedVersions, ['2026-07-28']);
	assert.deepEqual(discover.result._meta['io.modelcontextprotocol/serverInfo'], { name: 'cite-check', version: '1.2' });
	const list = (await handleMessage({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: meta }, call));
	assert.equal(list.result.resultType, 'complete');
	assert.equal(list.result.tools.length, TOOLS.length);
	const res = (await handleMessage({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { ...meta, name: 'status', arguments: {} } }, call));
	assert.equal(res.result.resultType, 'complete');
	assert.equal(json(res.result).total, 2);
	const bad = (await handleMessage({ jsonrpc: '2.0', id: 3, method: 'tools/list', params: { _meta: { 'io.modelcontextprotocol/protocolVersion': '1900-01-01' } } }, call));
	assert.equal(bad.error.code, -32022);
	assert.equal(bad.error.data.requested, '1900-01-01');
	assert.ok(bad.error.data.supported.includes('2026-07-28') && bad.error.data.supported.includes('2025-11-25'));
	// Legacy requests carry no resultType.
	assert.equal((await handleMessage({ jsonrpc: '2.0', id: 4, method: 'tools/list' }, call)).result.resultType, undefined);
});

test('protocol: prompts are listed and filled when the server has some', async () => {
	const prompts = [{ name: 'check_paper', arguments: [{ name: 'paper', required: true }] }];
	const server = { tools: TOOLS, callTool: async () => ({}), prompts, getPrompt: async (name, args) => ({ messages: [{ role: 'user', content: { type: 'text', text: `check ${args.paper}` } }] }) };
	const init = await handle({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25' } }, server);
	assert.ok(init.result.capabilities.prompts);
	assert.equal((await handle({ jsonrpc: '2.0', id: 2, method: 'prompts/list' }, server)).result.prompts[0].name, 'check_paper');
	assert.equal((await handle({ jsonrpc: '2.0', id: 3, method: 'prompts/get', params: { name: 'check_paper', arguments: { paper: 'MAMITA' } } }, server)).result.messages[0].content.text, 'check MAMITA');
	assert.equal((await handle({ jsonrpc: '2.0', id: 4, method: 'prompts/get', params: { name: 'nope' } }, server)).error.code, -32602);
	const plain = await handle({ jsonrpc: '2.0', id: 5, method: 'initialize', params: { protocolVersion: '2025-11-25' } }, { tools: TOOLS, callTool: async () => ({}) });
	assert.equal(plain.result.capabilities.prompts, undefined);
});
