// "Get full text" readability check and the analyzer export (manifest.json, citations.jsonl, text/*.json) on invented
// PDFs: a citing paper with a numbered bibliography, a readable cited PDF, one without text, one without a PDF.
import { PREF_PREFIX } from '../../src/constants.js';
import { newProject } from '../../src/lib/project-model.js';
import { textFile } from '../../src/lib/manifest.js';
import { claudeCommand, exportProject, loadAnalysis, withdrawCitingTexts } from '../../src/zotero/export.js';
import { checkReadable, MISMATCH_FULLTEXT_TAG, UNREADABLE_FULLTEXT_TAG } from '../../src/zotero/fulltext.js';
import { projectDir } from '../../src/zotero/project.js';
import { createItemWithPdfPages } from './fixtures.js';

describe('full text check and export for the analyzer', function () {
	this.timeout(120000);
	const PREF = `${PREF_PREFIX}.projectsDir`;
	const stamp = Date.now();
	const items = [];
	let oldPref;
	let tmpRoot;
	let citing;
	let readable;
	let scanned;
	let noPdf;
	let wrongPdf;
	let exported;

	const prose = n => Array.from({ length: n }, (_, i) => `Line ${i + 1} of an invented paper about sleeping cats, with enough words to read.`);
	const refs = Array.from({ length: 9 }, (_, i) => `[${i + 1}] A. Author${i + 1}, An invented reference title number ${i + 1}, Journal of Tests, 20${10 + i}.`);

	before(async function () {
		oldPref = Zotero.Prefs.get(PREF, true);
		tmpRoot = PathUtils.join(PathUtils.tempDir, `cite-check-export-${stamp}`);
		Zotero.Prefs.set(PREF, tmpRoot, true);
		citing = await createItemWithPdfPages(`Citing paper ${stamp}`, [
			[
				{ text: 'An Invented Citing Paper', size: 18, bold: true },
				'Earlier work [1] showed that cats sleep a lot.',
				'Two studies [2, 3] disagreed with this finding.',
				...prose(12),
			],
			[{ text: 'References', size: 14, bold: true }, ...refs],
		]);
		readable = await createItemWithPdfPages(`Cited readable ${stamp}`, [[{ text: `Cited readable ${stamp}`, size: 16, bold: true }, ...prose(20)], prose(20)]);
		wrongPdf = await createItemWithPdfPages(`A completely different title about dogs ${stamp}`, [[{ text: `Cited readable ${stamp}`, size: 16, bold: true }, ...prose(20)]]);
		scanned = await createItemWithPdfPages(`Cited scanned ${stamp}`, [[], []]);
		noPdf = await createItemWithPdfPages(`Cited without PDF ${stamp}`, null);
		items.push(citing.parent, readable.parent, scanned.parent, noPdf.parent, wrongPdf.parent);
	});

	after(async function () {
		Zotero.Prefs.set(PREF, oldPref ?? '', true);
		await IOUtils.remove(tmpRoot, { recursive: true, ignoreAbsent: true });
		for (const item of items) await item.eraseTx();
	});

	it('checkReadable tags a PDF without text and leaves a readable one alone', async function () {
		const result = await checkReadable([
			{ item: readable.parent, attachmentID: readable.attachment.id },
			{ item: scanned.parent, attachmentID: scanned.attachment.id },
		]);
		assert.equal(result.get(readable.parent.id).status, 'ok');
		assert.equal(result.get(scanned.parent.id).status, 'scanned');
		assert.isFalse(readable.parent.hasTag(UNREADABLE_FULLTEXT_TAG));
		assert.isTrue(scanned.parent.hasTag(UNREADABLE_FULLTEXT_TAG));
	});

	it('checkReadable flags a PDF that does not carry the item\u2019s title (another paper)', async function () {
		const result = await checkReadable([{ item: wrongPdf.parent, attachmentID: wrongPdf.attachment.id }]);
		assert.equal(result.get(wrongPdf.parent.id).status, 'mismatch');
		assert.isTrue(wrongPdf.parent.hasTag(MISMATCH_FULLTEXT_TAG));
	});

	it('exports the manifest, one citation per reference and the page texts', async function () {
		const project = newProject({
			libraryID: citing.parent.libraryID, citingItem: citing.parent.key, citingAttachment: citing.attachment.key,
			shortTitle: 'Citing', citationStyle: 'numeric', status: 'fulltext',
			references: refs.map((text, i) => ({
				ref: String(i + 1), label: String(i + 1), text, status: i < 3 ? 'existing' : 'unresolved',
				item_key: [readable, scanned, noPdf][i]?.parent.key ?? null,
			})),
		});
		exported = project;
		const { dir, manifest, citations } = await exportProject(project);
		assert.equal(dir, projectDir(project.project_id));
		assert.deepEqual(citations.map(c => [c.ref, c.marker, c.checkable]), [['1', '[1]', true], ['2', '[2, 3]', false], ['3', '[2, 3]', false]]);
		assert.equal(citations[0].sentence, 'Earlier work [1] showed that cats sleep a lot.');
		assert.equal(citations[0].page, 1);
		assert.equal(citations[0].item_key, readable.parent.key);
		assert.equal(citations[0].attachment_key, readable.attachment.key);
		assert.lengthOf(citations[0].rects, 1);
		assert.deepEqual(manifest.references.slice(0, 3).map(r => r.fulltext_status), ['ok', 'scanned', 'missing']);
		// A PDF's path only where OCR needs it; never the paper's own.
		assert.isNull(manifest.references[0].pdf);
		assert.isString(manifest.references[1].pdf);
		assert.isNull(manifest.citing_pdf);
		assert.equal(manifest.references[3].fulltext_status, 'not-in-library');
		assert.includeMembers(manifest.uncited, ['4', '9']);

		const onDisk = await IOUtils.readJSON(PathUtils.join(dir, 'manifest.json'));
		assert.equal(onDisk.counts.citations, 3);
		const lines = (await IOUtils.readUTF8(PathUtils.join(dir, 'citations.jsonl'))).trim().split('\n').map(l => JSON.parse(l));
		assert.deepEqual(lines.map(l => l.cite_id), citations.map(c => c.cite_id));
		assert.deepEqual(lines.map(l => l.seq), [1, 2, 3]);
		const text = await IOUtils.readJSON(PathUtils.join(dir, ...textFile(readable.attachment.key).split('/')));
		assert.lengthOf(text.pages, 2);
		assert.include(text.pages[0], 'sleeping cats');
		const citingText = await IOUtils.readJSON(PathUtils.join(dir, ...textFile('citing').split('/')));
		assert.include(citingText.pages[0], 'Earlier work [1]');
		// What Claude Code needs in the folder.
		assert.include(await IOUtils.readUTF8(PathUtils.join(dir, 'AGENTS.md')), 'node cite-check.mjs merge');
		assert.equal((await IOUtils.readUTF8(PathUtils.join(dir, 'CLAUDE.md'))).trim(), '@AGENTS.md');
		// Every agent's MCP config points at the copied tool.
		const tool = PathUtils.join(dir, 'cite-check.mjs');
		const mcp = await IOUtils.readJSON(PathUtils.join(dir, '.mcp.json'));
		assert.deepEqual(mcp.mcpServers['cite-check'].args, [tool, 'mcp', '--dir', dir]);
		for (const file of [['.cursor', 'mcp.json'], ['.gemini', 'settings.json'], ['.codex', 'config.toml']]) {
			assert.include(await IOUtils.readUTF8(PathUtils.join(dir, ...file)), 'cite-check.mjs', file.join('/'));
		}
		assert.match(await IOUtils.readUTF8(PathUtils.join(dir, 'cite-check.mjs')), /^#!\/usr\/bin\/env node/);
		const analysis = await loadAnalysis(project);
		assert.deepInclude(analysis, { total: 3, done: 0, pending: 3 });
		assert.include(claudeCommand(project), dir);
		assert.include(claudeCommand(project), 'claude --model sonnet ', 'Sonnet is the default model');
		assert.equal(project.status, 'exported');
		assert.equal(project.citations.citations, 3);
		assert.equal(manifest.citing_text, 'text/citing.json');
		assert.sameMembers(manifest.text_files, [textFile('citing'), textFile(readable.attachment.key)]);
	});

	it('a new export removes only texts an export wrote and no longer needs; the user’s files stay', async function () {
		const dir = projectDir(exported.project_id);
		const at = rel => PathUtils.join(dir, ...rel.split('/'));
		// A text an earlier export wrote (listed in its manifest), a file of the user's, and one in the text format
		// that no export listed.
		const stale = textFile('ZZZZ2345');
		await IOUtils.writeJSON(at(stale), { attachment_key: 'ZZZZ2345', item_key: 'X', pages: ['old'] });
		await IOUtils.writeJSON(at('text/notes.json'), { mine: true });
		await IOUtils.writeJSON(at('text/other.json'), { attachment_key: 'YYYY2345', pages: [] });
		const manifestPath = at('manifest.json');
		const m = await IOUtils.readJSON(manifestPath);
		m.text_files.push(stale, 'text/notes.json', 'text/other.json');
		await IOUtils.writeJSON(manifestPath, m);
		await exportProject(exported);
		assert.isFalse(await IOUtils.exists(at(stale)), 'the stale exported text is gone');
		assert.isTrue(await IOUtils.exists(at('text/notes.json')), 'the user’s file stays, even when listed');
		assert.isTrue(await IOUtils.exists(at('text/other.json')), 'a file not named for its content stays');
	});

	it('turning off the paper’s full text for agents takes it out of every folder, and later exports leave it out', async function () {
		const CITING = `${PREF_PREFIX}.exportCitingText`;
		const dir = projectDir(exported.project_id);
		const at = rel => PathUtils.join(dir, ...rel.split('/'));
		assert.isTrue(await IOUtils.exists(at(textFile('citing'))));
		// The folder setting points elsewhere now: the earlier folder is cleaned too.
		const elsewhere = PathUtils.join(PathUtils.tempDir, `cite-check-export-other-${stamp}`);
		Zotero.Prefs.set(PREF, elsewhere, true);
		Zotero.Prefs.set(CITING, false, true);
		try {
			const { failed } = await withdrawCitingTexts();
			assert.deepEqual(failed, []);
			Zotero.Prefs.set(PREF, tmpRoot, true);
			assert.isFalse(await IOUtils.exists(at(textFile('citing'))));
			const m = await IOUtils.readJSON(at('manifest.json'));
			assert.isNull(m.citing_text);
			assert.isNull(m.citing_pdf);
			assert.isNull((await IOUtils.readJSON(at('project.json'))).citing_pdf ?? null);
			const { manifest } = await exportProject(exported);
			assert.isNull(manifest.citing_text);
			assert.notInclude(manifest.text_files, textFile('citing'));
			assert.isFalse(await IOUtils.exists(at(textFile('citing'))));
			assert.isTrue(await IOUtils.exists(at('text/notes.json')));
		}
		finally {
			Zotero.Prefs.set(CITING, true, true);
			Zotero.Prefs.set(PREF, tmpRoot, true);
		}
		const { manifest } = await exportProject(exported);
		assert.equal(manifest.citing_text, textFile('citing'));
	});
});
