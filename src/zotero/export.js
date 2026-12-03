// Writes the analyzer's input into the project folder (see src/lib/manifest.js): locates the citations of the citing
// PDF (F4), saves the page texts of the citing paper and of every readable cited PDF, and adds what an agent (Claude
// Code, Codex, Gemini CLI, Copilot CLI, Cursor, ...) needs to run the check there: AGENTS.md, the tool cite-check.mjs
// (also an MCP server) and each agent's project-level config pointing at it (src/lib/agents.js).

const TOOL_URL = 'chrome://cite-check/content/analyzer/cite-check.mjs';

/** cite-check.mjs, read from the plugin. */
async function toolSource() {
	let tool = '';
	try {
		tool = await Zotero.File.getContentsFromURLAsync(TOOL_URL);
	}
	catch {
		// reported below
	}
	if (!tool) throw new Error(`${TOOL_URL} is missing from this build of the plugin`);
	return tool;
}

/** A copy of cite-check.mjs in the projects folder, for the stdio bridge to the MCP server inside Zotero. */
export async function installBridge() {
	const root = projectsRoot();
	await IOUtils.makeDirectory(root, { createAncestors: true, ignoreExisting: true });
	const path = PathUtils.join(root, TOOL_FILE);
	await IOUtils.writeUTF8(path, await toolSource());
	return path;
}

/** AGENTS.md, cite-check.mjs and the agents' config files (refreshed on every export: a newer plugin brings newer ones). */
async function writeAgentFiles(dir) {
	await IOUtils.writeUTF8(PathUtils.join(dir, 'AGENTS.md'), instructions({ mineruSkill: await mineruSkillPath(), language: resultLanguage() }));
	const toolPath = PathUtils.join(dir, TOOL_FILE);
	await IOUtils.writeUTF8(toolPath, await toolSource());
	for (const file of agentFiles(dir, toolPath)) {
		const path = PathUtils.join(dir, ...file.path.split('/'));
		await IOUtils.makeDirectory(PathUtils.parent(path), { createAncestors: true, ignoreExisting: true });
		await IOUtils.writeUTF8(path, file.content);
	}
}

/**
 * Progress of the check (the record's and the workspace's results against citations.jsonl, with the user's
 * verdicts), or null before the export.
 * @returns {Promise<ReturnType<typeof summarize>|null>}
 */
export async function loadAnalysis(project) {
	const dir = projectDir(project.project_id);
	const citationsPath = PathUtils.join(dir, CITATIONS_FILE);
	if (!(await IOUtils.exists(citationsPath))) return null;
	const { citations, rows } = await projectResults(project);
	const summary = summarize(citations, rows);
	// Newest change to the inputs of the write-back, to tell whether the annotations are out of date (a human
	// verdict writes the annotations again by itself).
	const resultsPath = PathUtils.join(dir, 'results.jsonl');
	const stamps = [(await IOUtils.stat(citationsPath)).lastModified];
	if (await IOUtils.exists(resultsPath)) stamps.push((await IOUtils.stat(resultsPath)).lastModified);
	summary.changedAt = Math.max(...stamps);
	return summary;
}

/** The agent chosen in the settings, its model and (for "custom") its command template. */
export function agentSettings() {
	const get = key => String(Zotero.Prefs.get(`${PREF_PREFIX}.${key}`, true) ?? '').trim();
	const agent = get('agent') || 'claude';
	// Before 0.10 the model was the Claude-only "claudeModel".
	const model = get('agentModel') || (agent === 'claude' ? get('claudeModel') : '');
	return { agent, model, template: get('agentCommand'), label: agent === 'custom' ? 'agent' : (AGENTS[agent] || AGENTS.claude).label };
}

/** The command that starts the chosen agent in the project folder (for the user's terminal). */
export function claudeCommand(project) {
	const { agent, model, template } = agentSettings();
	return agentCommand({ agent, model, template, dir: projectDir(project.project_id), windows: !!Zotero.isWin });
}
import { parseBibliography } from '../lib/bibliography.js';
import { locateCitations } from '../lib/citations.js';
import { PREF_PREFIX } from '../constants.js';
import { agentCommand, AGENTS, agentFiles } from '../lib/agents.js';
import { instructions, migrateResultIds, parseJSONL, summarize, toJSONL, TOOL_FILE } from '../lib/analysis.js';
import { buildManifest, CITATIONS_FILE, hashString, pageTexts, TEXT_DIR, textFile } from '../lib/manifest.js';
import { pdfOf, readFulltext } from './fulltext.js';
import { projectDir, projectsRoot, saveProject } from './project.js';
import { readDocument } from './sdt.js';
import { resultLanguage } from './language.js';
import { mineruParseCommand, mineruSkillPath } from './ocr.js';
import { projectResults, readRecord } from './record.js';
import { rowsToSeed } from '../lib/record.js';

/** Whether the citing paper's full text goes into the project folder (text/citing.json, read_citing_page). */
export const exportCitingText = () => Zotero.Prefs.get(`${PREF_PREFIX}.exportCitingText`, true) !== false;

/**
 * Whether a file in the text folder is one an export wrote: the text format ({ attachment_key, pages }) under the
 * name exports give it (the attachment's key, or "citing" for the paper's own attachment). Anything else in the folder
 * (the user's notes, another tool's output) is not Cite Check's and is never removed.
 */
async function isExportedText(dir, rel, citingAttachment) {
	const path = PathUtils.join(dir, ...rel.split('/'));
	try {
		const data = await IOUtils.readJSON(path);
		if (!data || typeof data.attachment_key !== 'string' || !Array.isArray(data.pages)) return false;
		return rel === textFile(data.attachment_key) || (rel === textFile('citing') && data.attachment_key === citingAttachment);
	}
	catch {
		return false;
	}
}

/**
 * Removes texts an earlier export wrote that this one did not (a reference unlinked, a PDF replaced, the citing text
 * turned off): agents read the folder, so it holds only what the current check uses. Candidates are the files the
 * previous manifest lists (or, for a folder of an older version without that list, every file of the text folder);
 * each is removed only if it is still an exported text.
 */
async function removeStaleTexts(dir, written, previous, citingAttachment) {
	let candidates = Array.isArray(previous?.text_files) ? previous.text_files.map(String) : null;
	if (!candidates) {
		const textDir = PathUtils.join(dir, TEXT_DIR);
		candidates = (await IOUtils.exists(textDir)) ? (await IOUtils.getChildren(textDir)).map(p => `${TEXT_DIR}/${PathUtils.filename(p)}`) : [];
	}
	for (const rel of candidates) {
		if (written.has(rel) || !/^text\/[\w.-]+\.json$/.test(rel)) continue;
		if (await isExportedText(dir, rel, citingAttachment)) await IOUtils.remove(PathUtils.join(dir, ...rel.split('/')), { ignoreAbsent: true });
	}
}

// Every folder that has held projects (the setting can point elsewhere later): withdrawing covers them all.
const ROOTS_PREF = `${PREF_PREFIX}.projectRoots`;

function knownRoots() {
	try {
		const list = JSON.parse(String(Zotero.Prefs.get(ROOTS_PREF, true) || '[]'));
		return Array.isArray(list) ? list.filter(r => typeof r === 'string' && r) : [];
	}
	catch {
		return [];
	}
}

function rememberRoot(root) {
	const list = knownRoots();
	if (list.includes(root)) return;
	list.push(root);
	Zotero.Prefs.set(ROOTS_PREF, JSON.stringify(list), true);
}

/** Takes the paper's text out of one project folder: text/citing.json, and the PDF's path in manifest and project. */
async function withdrawIn(dir) {
	let removed = 0;
	const projectPath = PathUtils.join(dir, 'project.json');
	const project = (await IOUtils.exists(projectPath)) ? await IOUtils.readJSON(projectPath) : null;
	const rel = textFile('citing');
	const citingPath = PathUtils.join(dir, ...rel.split('/'));
	if ((await IOUtils.exists(citingPath)) && (await isExportedText(dir, rel, project?.citing_attachment))) {
		await IOUtils.remove(citingPath);
		removed++;
	}
	const manifestPath = PathUtils.join(dir, 'manifest.json');
	if (await IOUtils.exists(manifestPath)) {
		const manifest = await IOUtils.readJSON(manifestPath);
		if (manifest.citing_text || manifest.citing_pdf) {
			manifest.citing_text = null;
			manifest.citing_pdf = null;
			if (Array.isArray(manifest.text_files)) manifest.text_files = manifest.text_files.filter(f => f !== rel);
			await IOUtils.writeJSON(manifestPath, manifest, { tmpPath: `${manifestPath}.tmp` });
		}
	}
	if (project?.citing_pdf) {
		project.citing_pdf = null;
		await IOUtils.writeJSON(projectPath, project, { tmpPath: `${projectPath}.tmp` });
	}
	if (await IOUtils.exists(citingPath)) throw new Error(`${citingPath} could not be removed`);
	return removed;
}

/**
 * Takes the citing paper's text out of every project folder (the user turned off giving it to agents), in every
 * folder that has held projects: text/citing.json, and the PDF's path in manifest.json and project.json. Runs when the
 * setting is turned off and at startup while it is off; an export running at that moment checks again when it ends.
 * @returns {Promise<{ withdrawn: number, failed: string[] }>} failed: project folders that still hold the text
 */
export async function withdrawCitingTexts() {
	const out = { withdrawn: 0, failed: [] };
	for (const root of [...new Set([projectsRoot(), ...knownRoots()])]) {
		let dirs = [];
		try {
			if (!(await IOUtils.exists(root))) continue;
			dirs = await IOUtils.getChildren(root);
		}
		catch (e) {
			Zotero.logError(e);
			out.failed.push(root);
			continue;
		}
		for (const dir of dirs) {
			if (!/^p_\d+_[A-Z0-9]{8}$/.test(PathUtils.filename(dir))) continue;
			try {
				out.withdrawn += await withdrawIn(dir);
			}
			catch (e) {
				Zotero.logError(e);
				out.failed.push(dir);
			}
		}
	}
	return out;
}

async function writeJSON(dir, name, data) {
	const path = PathUtils.join(dir, ...name.split('/'));
	await IOUtils.makeDirectory(PathUtils.parent(path), { createAncestors: true, ignoreExisting: true });
	await IOUtils.writeJSON(path, data, { tmpPath: `${path}.tmp` });
}

/**
 * @param {object} project project.json record; references get attachment_key / pdf / fulltext_status refreshed
 * @param {{ onProgress?: (p: { done: number, total: number }) => void }} [options]
 * @returns {Promise<{ dir: string, manifest: object, citations: object[] }>}
 */
export async function exportProject(project, { onProgress } = {}) {
	const libraryID = project.library_id;
	const citing = Zotero.Items.getByLibraryAndKey(libraryID, project.citing_attachment);
	if (!citing) throw new Error('the citing PDF is no longer in the library');
	const dir = projectDir(project.project_id);

	const citingDoc = await readDocument(citing.id);
	const pages = citingDoc.pages;
	project.citing_text_source = citingDoc.source;
	const bibliography = parseBibliography(pages);
	const located = locateCitations(pages, bibliography);
	const manifestPath = PathUtils.join(dir, 'manifest.json');
	const previousManifest = (await IOUtils.exists(manifestPath)) ? await IOUtils.readJSON(manifestPath).catch(() => null) : null;
	const citingText = exportCitingText();
	project.citing_pdf = citingText ? (await citing.getFilePathAsync()) || null : null;
	const written = new Set();
	if (citingText) {
		await writeJSON(dir, textFile('citing'), { attachment_key: citing.key, item_key: project.citing_item, pages: pageTexts(pages) });
		written.add(textFile('citing'));
	}

	// Cited PDFs: read each linked one (Zotero caches the text), save its pages, remember a hash for input_hash.
	const texts = new Map();
	const linked = (project.references || []).filter(r => r.item_key);
	let done = 0;
	for (const ref of linked) {
		const item = Zotero.Items.getByLibraryAndKey(libraryID, ref.item_key);
		const pdf = item ? await pdfOf(item) : null;
		ref.attachment_key = pdf ? pdf.attachmentKey : null;
		ref.pdf = pdf ? pdf.path : null;
		if (!pdf) ref.fulltext_status = item ? 'missing' : 'not-in-library';
		else {
			const { status, pages: refPages, source, ocr } = await readFulltext(pdf.attachmentID, { title: item.getField('title') });
			ref.fulltext_status = status;
			ref.fulltext_source = status === 'ok' ? source || 'pdf' : null;
			ref.ocr_needed = status === 'scanned' && ocr?.needed ? { path: ocr.path, reason: ocr.reason, command: await mineruParseCommand(ocr.path) } : null;
			if (refPages) {
				const text = pageTexts(refPages);
				texts.set(pdf.attachmentKey, hashString(text.join('\f')));
				await writeJSON(dir, textFile(pdf.attachmentKey), { attachment_key: pdf.attachmentKey, item_key: ref.item_key, pages: text });
				written.add(textFile(pdf.attachmentKey));
			}
		}
		ref.fulltext = ref.fulltext_status === 'ok';
		onProgress?.({ done: ++done, total: linked.length });
	}

	const { manifest, citations } = buildManifest(project, { located, texts, citingText });
	const lines = citations.map(c => JSON.stringify(c)).join('\n') + (citations.length ? '\n' : '');
	const citationsPath = PathUtils.join(dir, CITATIONS_FILE);
	await IOUtils.writeUTF8(citationsPath, lines, { tmpPath: `${citationsPath}.tmp` });
	// The texts this export wrote, so the next one removes exactly those it no longer writes.
	manifest.text_files = [...written].sort();
	await writeJSON(dir, 'manifest.json', manifest);
	await removeStaleTexts(dir, written, previousManifest, project.citing_attachment);
	rememberRoot(projectsRoot());
	await writeAgentFiles(dir);
	// Results of an earlier export (other ids, same input) follow their citation.
	const resultsPath = PathUtils.join(dir, 'results.jsonl');
	let workspace = (await IOUtils.exists(resultsPath)) ? parseJSONL(await IOUtils.readUTF8(resultsPath)).rows : [];
	const { results: migrated, moved } = migrateResultIds(workspace, citations);
	if (moved) {
		workspace = migrated;
		await IOUtils.writeUTF8(resultsPath, toJSONL(workspace), { tmpPath: `${resultsPath}.tmp` });
	}
	// The record under the paper keeps the results: a new or rebuilt folder (another computer) continues from them
	// instead of checking again.
	const paper = citing.parentItem;
	if (paper) {
		const { record } = await readRecord(paper, project.citing_attachment);
		const seed = rowsToSeed(workspace, migrateResultIds(record.results, citations).results);
		if (seed.length) await IOUtils.writeUTF8(resultsPath, toJSONL([...workspace, ...seed]), { tmpPath: `${resultsPath}.tmp` });
	}

	// Turned off while this export ran: what it wrote of the paper goes again.
	if (citingText && !exportCitingText()) {
		await withdrawIn(dir);
		project.citing_pdf = null;
	}

	project.status = 'exported';
	project.citations = { mode: manifest.citation_mode, ...manifest.counts, uncited: manifest.uncited, unknown_labels: manifest.unknown_labels };
	await saveProject(project);
	return { dir, manifest, citations };
}
