// The MCP server inside Zotero (src/zotero/mcp-host.js), called the way Zotero's HTTP server calls an endpoint:
// token and Origin checks, the protocol, project tools and the check tools on an exported invented project.
import { PREF_PREFIX } from '../../src/constants.js';
import { newProject } from '../../src/lib/project-model.js';
import { exportProject } from '../../src/zotero/export.js';
import { SIGNED_CONTENT_TYPE, signRequest } from '../../src/lib/security.js';
import { randomHex, sha256 } from '../../src/zotero/crypto.js';
import { allowProjectForAgents, bindAddon, ensureTokenFile, handleHTTP, MCP_PATH, mcpClientConfig, mcpToken } from '../../src/zotero/mcp-host.js';
import { saveProject } from '../../src/zotero/project.js';
import { createItemWithPdfPages } from './fixtures.js';

describe('MCP server inside Zotero', function () {
	this.timeout(120000);
	const PREF = `${PREF_PREFIX}.projectsDir`;
	const stamp = Date.now();
	const items = [];
	let oldPref;
	let tmpRoot;
	let project;
	let citations;
	const prose = n => Array.from({ length: n }, (_, i) => `Line ${i + 1} of an invented paper about sleeping cats, with enough words to read.`);
	const names = ['Smith', 'Jones', 'Brown', 'Taylor', 'Wilson', 'Davies', 'Evans', 'Thomas', 'Roberts'];
	const refs = names.map((name, i) => `[${i + 1}] A. ${name}. An invented reference title number ${i + 1}. Journal of Tests, 20${10 + i}.`);
	// As the stdio bridge sends it: the body as text, signed with the token.
	const signed = (body, { token = mcpToken(), ts } = {}) => {
		const text = JSON.stringify(body);
		return {
			headers: { 'host': '127.0.0.1:23119', 'content-type': SIGNED_CONTENT_TYPE, 'x-cite-check-auth': signRequest(sha256, token, text, { ts, nonce: randomHex(16) }) },
			data: text,
		};
	};
	const rpc = async (body, request = signed(body)) => handleHTTP({ method: 'POST', ...request }, { version: 'test' });
	const call = async (name, args) => {
		const [status, , body] = await rpc({ jsonrpc: '2.0', id: 9, method: 'tools/call', params: { name, arguments: args } });
		assert.equal(status, 200);
		return JSON.parse(body).result;
	};
	const json = (result) => {
		try {
			return JSON.parse(result.content[0].text);
		}
		catch {
			throw new Error(`not JSON: ${result.content[0].text}`);
		}
	};

	before(async function () {
		oldPref = Zotero.Prefs.get(PREF, true);
		Zotero.Prefs.set(`${PREF_PREFIX}.resultLanguage`, 'zh', true);
		tmpRoot = PathUtils.join(PathUtils.tempDir, `cite-check-mcp-${stamp}`);
		Zotero.Prefs.set(PREF, tmpRoot, true);
		const citing = await createItemWithPdfPages(`MCP citing ${stamp}`, [
			['Earlier work [1] showed that cats sleep a lot.', 'Two studies [2, 3] disagreed with this finding.', ...prose(12)],
			[{ text: 'References', size: 14, bold: true }, ...refs],
		]);
		const cited = await createItemWithPdfPages(`Cited readable ${stamp}`, [[{ text: `Cited readable ${stamp}`, size: 16, bold: true }, ...prose(20)]]);
		items.push(citing.parent, cited.parent);
		project = newProject({
			libraryID: citing.parent.libraryID, citingItem: citing.parent.key, citingAttachment: citing.attachment.key,
			shortTitle: 'MCP', citationStyle: 'numeric', status: 'fulltext',
			references: refs.map((text, i) => ({ ref: String(i + 1), label: String(i + 1), text: text.replace(/^\[\d+\]\s*/, ''), status: i === 0 ? 'existing' : 'unresolved', item_key: i === 0 ? cited.parent.key : null, reason: i ? 'not found' : null })),
		});
		await saveProject(project);
		({ citations } = await exportProject(project));
		// The test bundle has its own copy of mcp-host.js: give it the running plugin (batches, job lock).
		bindAddon(Zotero.CiteCheck);
		allowProjectForAgents(project.project_id);
	});

	after(async function () {
		Zotero.Prefs.set(PREF, oldPref ?? '', true);
		Zotero.Prefs.set(`${PREF_PREFIX}.mcpEnabled`, true, true);
		Zotero.Prefs.set(`${PREF_PREFIX}.resultLanguage`, 'auto', true);
		allowProjectForAgents(project.project_id, false);
		await IOUtils.remove(tmpRoot, { recursive: true, ignoreAbsent: true });
		for (const item of items) await item.eraseTx();
	});

	it('is registered on Zotero’s HTTP server, with a 256-bit token replacing older ones', async function () {
		assert.isFunction(Zotero.Server.Endpoints[MCP_PATH]);
		assert.match(mcpToken(), /^[0-9a-f]{64}$/);
		const old = mcpToken();
		Zotero.Prefs.set(`${PREF_PREFIX}.mcpTokenVersion`, 1, true);
		assert.notEqual(mcpToken(), old, 'a token of an older version is replaced');
		const config = mcpClientConfig('/x/cite-check.mjs');
		assert.notInclude(config.claude, '--transport http');
		assert.include(config.claude, '-- node /x/cite-check.mjs mcp --zotero');
		// No token anywhere in what is copied: the bridge reads it from the token file.
		assert.include(config.claude, '--token-file');
		assert.notInclude(config.claude, mcpToken());
		assert.notInclude(JSON.stringify(config.stdio), mcpToken());
		const file = await ensureTokenFile();
		assert.equal((await IOUtils.readUTF8(file)).trim(), mcpToken());
		if (!Zotero.isWin) {
			assert.equal((await IOUtils.stat(file)).permissions & 0o777, 0o600);
			// A file that became readable by others (restored from a backup, say) is made private again.
			await IOUtils.setPermissions(file, 0o644);
			await ensureTokenFile();
			assert.equal((await IOUtils.stat(file)).permissions & 0o777, 0o600);
		}
		assert.include(config.stdio.mcpServers['zotero-cite-check'].args, file);
		assert.isNull(config.json, 'no plain HTTP configuration unless allowed');
		assert.throws(() => mcpClientConfig('cite-check.mjs'), /not installed/, 'never a relative script that gets the token');
	});

	it('accepts only signed requests: no token on the wire, no replays, no web pages', async function () {
		const init = { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25' } };
		const request = signed(init);
		const [status, , , options] = await rpc(init, request);
		assert.equal(status, 200);
		assert.notInclude(JSON.stringify(request.headers), mcpToken());
		assert.notInclude(options.logFilter('{"secret paper text":1}'), 'secret', 'responses are not logged');
		assert.equal((await rpc(init, request))[0], 401, 'a replayed request is refused');
		assert.equal((await rpc(init, signed(init, { token: 'f'.repeat(64) })))[0], 401);
		assert.equal((await rpc(init, signed(init, { ts: Date.now() - 10 * 60000 })))[0], 401);
		const tampered = signed(init);
		tampered.data = tampered.data.replace('initialize', 'tools/list');
		assert.equal((await rpc(init, tampered))[0], 401);
		assert.equal((await rpc(init, { headers: { host: '127.0.0.1:23119' }, data: init }))[0], 401);
		const fromPage = signed(init);
		fromPage.headers.origin = 'https://evil.example';
		assert.equal((await rpc(init, fromPage))[0], 403);
		assert.equal((await handleHTTP({ method: 'GET', headers: signed(init).headers, data: null }))[0], 405);
		Zotero.Prefs.set(`${PREF_PREFIX}.mcpEnabled`, false, true);
		assert.equal((await rpc(init))[0], 404);
		Zotero.Prefs.set(`${PREF_PREFIX}.mcpEnabled`, true, true);
	});

	it('accepts a plain Bearer token only when the user allowed it', async function () {
		const init = { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25' } };
		const bearer = { headers: { host: '127.0.0.1:23119', authorization: `Bearer ${mcpToken()}` }, data: init };
		assert.equal((await rpc(init, bearer))[0], 401);
		Zotero.Prefs.set(`${PREF_PREFIX}.mcpAllowBearer`, true, true);
		try {
			assert.equal((await rpc(init, bearer))[0], 200);
			assert.equal((await rpc(init, { ...bearer, headers: { ...bearer.headers, authorization: 'Bearer wrong' } }))[0], 401);
			assert.isObject(mcpClientConfig('/x/cite-check.mjs').json);
		}
		finally {
			Zotero.Prefs.set(`${PREF_PREFIX}.mcpAllowBearer`, false, true);
		}
	});

	it('without write access, reaches only projects the user opened to agents, and cannot search the library', async function () {
		allowProjectForAgents(project.project_id, false);
		assert.notInclude(json(await call('list_projects', {})).map(p => p.project_id), project.project_id);
		const refused = await call('list_pending', { project_id: project.project_id });
		assert.isTrue(refused.isError);
		assert.include(refused.content[0].text, 'Citation Check section');
		assert.isTrue((await call('find_papers', { query: 'MCP' })).isError);
		allowProjectForAgents(project.project_id);
		// The paper's own text only while the user gives it to agents.
		const cite = citations[0].cite_id;
		assert.isNotTrue((await call('read_citing_page', { project_id: project.project_id, page: 1 })).isError);
		Zotero.Prefs.set(`${PREF_PREFIX}.exportCitingText`, false, true);
		try {
			const refusedPage = await call('read_citing_page', { project_id: project.project_id, page: 1 });
			assert.isTrue(refusedPage.isError);
			assert.include(refusedPage.content[0].text, 'not in the project folder');
			assert.isNotTrue((await call('get_citation', { project_id: project.project_id, cite_id: cite })).isError);
		}
		finally {
			Zotero.Prefs.set(`${PREF_PREFIX}.exportCitingText`, true, true);
		}
	});

	it('speaks MCP: initialize, notifications, tools/list, server/discover', async function () {
		const [status, , body] = await rpc({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25' } });
		assert.equal(status, 200);
		assert.equal(JSON.parse(body).result.serverInfo.name, 'zotero-cite-check');
		assert.equal((await rpc({ jsonrpc: '2.0', method: 'notifications/initialized' }))[0], 202);
		const tools = JSON.parse((await rpc({ jsonrpc: '2.0', id: 2, method: 'tools/list' }))[2]).result.tools;
		assert.includeMembers(tools.map(t => t.name), ['list_projects', 'get_project', 'find_papers', 'list_pending', 'submit_result']);
		assert.include(tools.find(t => t.name === 'submit_result').inputSchema.required, 'project_id');
		const discover = JSON.parse((await rpc({ jsonrpc: '2.0', id: 3, method: 'server/discover', params: { _meta: { 'io.modelcontextprotocol/protocolVersion': '2026-07-28' } } }))[2]);
		assert.deepEqual(discover.result.supportedVersions, ['2026-07-28']);
	});

	it('offers the whole workflow as a prompt', async function () {
		const list = JSON.parse((await rpc({ jsonrpc: '2.0', id: 4, method: 'prompts/list' }))[2]).result.prompts;
		assert.equal(list[0].name, 'check_paper');
		const got = JSON.parse((await rpc({ jsonrpc: '2.0', id: 5, method: 'prompts/get', params: { name: 'check_paper', arguments: { paper: 'MAMITA' } } }))[2]).result;
		assert.include(got.messages[0].content.text, '"MAMITA"');
		assert.include(got.messages[0].content.text, 'write_annotations');
	});

	it('project tools: list, detail with the unresolved references, search the library', async function () {
		const list = json(await call('list_projects', {}));
		const mine = list.find(p => p.project_id === project.project_id);
		assert.equal(mine.references.unresolved, 8);
		assert.equal(mine.check.total, 3);
		const detail = json(await call('get_project', { project_id: project.project_id }));
		assert.equal(detail.reference_list[1].reason, 'not found');
		assert.include(detail.reference_list[1].entry, 'invented reference title number 2');
		Zotero.Prefs.set(`${PREF_PREFIX}.mcpAllowWrite`, true, true);
		try {
			const found = json(await call('find_papers', { query: `MCP citing ${stamp}` }));
			assert.equal(found[0].project_id, project.project_id);
			assert.isTrue(found[0].has_pdf);
		}
		finally {
			Zotero.Prefs.set(`${PREF_PREFIX}.mcpAllowWrite`, false, true);
		}
		assert.isTrue((await call('get_project', { project_id: 'p_1_NOPE0000' })).isError);
	});

	it('check tools work per project, and a submitted result is verified before it is saved', async function () {
		const pending = json(await call('list_pending', { project_id: project.project_id }));
		assert.equal(pending.pending, 3);
		const first = citations[0];
		const hits = json(await call('search_source', { project_id: project.project_id, cite_id: first.cite_id, query: 'sleeping cats' }));
		assert.equal(hits.results[0].page, 1);
		const base = { project_id: project.project_id, cite_id: first.cite_id, content_type: '结论或发现', intent: '支持论点', claim: '本文声称原文说猫睡得多。', verdict: '支持', reason: '原文写了。' };
		const refused = await call('submit_result', { ...base, evidence: [{ page: 1, quote: 'cats sleep twenty hours every single day in the study' }] });
		assert.isTrue(refused.isError);
		const saved = json(await call('submit_result', { ...base, evidence: [{ page: 1, quote: 'Line 3 of an invented paper about sleeping cats, with enough words to read.' }] }));
		assert.equal(saved.pending, 2);
		const results = (await IOUtils.readUTF8(PathUtils.join(tmpRoot, project.project_id, 'results.jsonl'))).trim().split('\n');
		assert.lengthOf(results, 1);
	});

	describe('write tools', function () {
		const WRITE = `${PREF_PREFIX}.mcpAllowWrite`;
		after(function () {
			Zotero.Prefs.set(WRITE, false, true);
		});

		it('are refused while writing is turned off', async function () {
			Zotero.Prefs.set(WRITE, false, true);
			const r = await call('set_reference_identifier', { project_id: project.project_id, ref: '5', identifier: '10.1234/x' });
			assert.isTrue(r.isError);
			assert.match(r.content[0].text, /turned off/);
		});

		it('create_reference_item keeps only metadata that matches the reference, tagged 待核对', async function () {
			Zotero.Prefs.set(WRITE, true, true);
			const base = { project_id: project.project_id, ref: '5', item_type: 'journalArticle', creators: [{ first_name: 'A.', last_name: 'Wilson' }], date: '2014', container_title: 'Journal of Tests' };
			const wrong = await call('create_reference_item', { ...base, title: 'Something else entirely about dogs and their owners' });
			assert.isTrue(wrong.isError);
			assert.match(wrong.content[0].text, /does not match/);
			const made = json(await call('create_reference_item', { ...base, title: 'An invented reference title number 5' }));
			const item = Zotero.Items.getByLibraryAndKey(project.library_id, made.item_key);
			items.push(item);
			assert.isTrue(item.hasTag('待核对'));
			assert.equal(item.getField('publicationTitle'), 'Journal of Tests');
			const detail = json(await call('get_project', { project_id: project.project_id }));
			assert.equal(detail.reference_list.find(r => r.ref === '5').status, 'new');
		});

		it('get_fulltext runs as a job; write_annotations writes the checked result back', async function () {
			const started = json(await call('get_fulltext', { project_id: project.project_id }));
			assert.equal(started.job.status, 'running');
			const busy = await call('write_annotations', { project_id: project.project_id });
			assert.isTrue(busy.isError, 'one job per project');
			let job = started.job;
			for (let i = 0; i < 120 && job.status === 'running'; i++) {
				await Zotero.Promise.delay(250);
				job = json(await call('get_job', { job_id: job.job_id }));
			}
			assert.equal(job.status, 'done', job.error);
			assert.equal(job.result.citations.citations, 3);
			const written = json(await call('write_annotations', { project_id: project.project_id }));
			assert.equal(written.citation_highlights, 1);
			assert.equal(written.evidence_highlights, 1);
			const note = Zotero.Items.getByLibraryAndKey(project.library_id, written.note_key);
			assert.include(note.getNote(), '引用核查');
		});

		it('attach_pdf refuses what is not a web address', async function () {
			const r = await call('attach_pdf', { project_id: project.project_id, ref: '5', url: 'file:///etc/passwd' });
			assert.isTrue(r.isError);
		});
	});
});
