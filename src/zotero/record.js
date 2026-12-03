// The check record as a Zotero attachment: a JSON file under the checked paper (see src/lib/record.js for what it
// holds and why it is in the library, not in the project folder). It syncs with the paper; agents never write it.
import { OWN_TAG } from '../constants.js';
import { parseJSONL } from '../lib/analysis.js';
import { CITATIONS_FILE, RESULTS_FILE } from '../lib/manifest.js';
import { emptyRecord, humanFromRows, legacyMap, mergeResultRows, noteAnnotationRefs, normalizeRecord, withHuman } from '../lib/record.js';
import { randomHex } from './crypto.js';
import { loadProject, projectDir, projectsRoot } from './project.js';

export const RECORD_TITLE = 'Cite Check record';
const RECORD_FILE = 'cite-check-record.json';

/** The paper (regular item) a project checks. */
export function paperOfProject(project) {
	const attachment = Zotero.Items.getByLibraryAndKey(project.library_id, project.citing_attachment);
	return attachment?.parentItem || Zotero.Items.getByLibraryAndKey(project.library_id, project.citing_item) || null;
}

/** The record attachment of a paper: a child attachment with the own tag and a JSON file. */
export function recordItem(paper) {
	if (!paper || !paper.isRegularItem()) return null;
	for (const id of paper.getAttachments()) {
		const a = Zotero.Items.get(id);
		if (a && a.hasTag(OWN_TAG) && a.attachmentContentType === 'application/json' && a.getField('title') === RECORD_TITLE) return a;
	}
	return null;
}

async function fileOf(item) {
	let path = await item.getFilePathAsync();
	// Another computer: the record may not be downloaded yet (file sync on demand).
	if (!path && typeof Zotero.Sync?.Runner?.downloadFile === 'function') {
		try {
			await Zotero.Sync.Runner.downloadFile(item);
			path = await item.getFilePathAsync();
		}
		catch (e) {
			Zotero.logError(e);
		}
	}
	return path || null;
}

/**
 * The paper's record (an empty one when there is none yet).
 * @returns {Promise<{ item: Zotero.Item|null, record: object }>}
 */
export async function readRecord(paper, citingAttachment = null) {
	const item = recordItem(paper);
	if (!item) return { item: null, record: emptyRecord(citingAttachment) };
	const path = await fileOf(item);
	let data = null;
	if (path) {
		try {
			data = await IOUtils.readJSON(path);
		}
		catch (e) {
			Zotero.logError(e);
		}
	}
	return { item, record: normalizeRecord(data, citingAttachment) };
}

/** Saves the record: into its attachment's file, or as a new attachment under the paper. */
export async function saveRecord(paper, record) {
	record.updated_at = new Date().toISOString();
	const item = recordItem(paper);
	if (item) {
		const path = (await item.getFilePathAsync()) || item.getFilePath();
		if (!path) throw new Error('the Cite Check record has no file');
		await IOUtils.makeDirectory(PathUtils.parent(path), { createAncestors: true, ignoreExisting: true });
		await IOUtils.writeJSON(path, record, { tmpPath: `${path}.tmp` });
		return item;
	}
	const dir = PathUtils.join(PathUtils.tempDir, `cite-check-${randomHex(8)}`);
	await IOUtils.makeDirectory(dir, { ignoreExisting: true });
	const file = PathUtils.join(dir, RECORD_FILE);
	try {
		await IOUtils.writeJSON(file, record);
		const created = await Zotero.Attachments.importFromFile({ file, parentItemID: paper.id, title: RECORD_TITLE, contentType: 'application/json' });
		created.addTag(OWN_TAG);
		await created.saveTx({ skipSelect: true });
		return created;
	}
	finally {
		await IOUtils.remove(dir, { recursive: true, ignoreAbsent: true });
	}
}

async function readJSONL(path) {
	return (await IOUtils.exists(path)) ? parseJSONL(await IOUtils.readUTF8(path)).rows : [];
}

/**
 * A project's results as Cite Check uses them: the latest per citation from the record and the workspace, with the
 * user's verdicts from the record on them. Human fields in results.jsonl are ignored (agents write that file).
 * @returns {Promise<{ paper: Zotero.Item|null, record: object, rows: object[], citations: object[] }>}
 */
export async function projectResults(project) {
	const dir = projectDir(project.project_id);
	const citations = await readJSONL(PathUtils.join(dir, CITATIONS_FILE));
	const workspace = await readJSONL(PathUtils.join(dir, RESULTS_FILE));
	const paper = paperOfProject(project);
	const { record } = paper ? await readRecord(paper, project.citing_attachment) : { record: emptyRecord(project.citing_attachment) };
	const keep = citations.length ? new Set(citations.map(c => c.cite_id)) : null;
	const rows = withHuman(mergeResultRows(record.results, workspace, keep), record.human);
	return { paper, record, rows, citations };
}

/**
 * Once, after updating from a version before 0.16: every project folder with results gets its record. The human
 * verdicts of results.jsonl and the highlights of the last write-back (the annotation note's links; the old
 * annotations.json only where the note confirms it) are taken over as they were, then results.jsonl's human fields no
 * longer count. Returns the number of records created.
 */
export async function migrateProjects() {
	const root = projectsRoot();
	if (!(await IOUtils.exists(root))) return 0;
	let created = 0;
	for (const dir of await IOUtils.getChildren(root)) {
		const m = /^p_(\d+)_([A-Z0-9]{8})$/.exec(PathUtils.filename(dir));
		if (!m) continue;
		try {
			const project = await loadProject(Number(m[1]), m[2], { mismatch: 'ignore' });
			const paper = project && paperOfProject(project);
			if (!paper || recordItem(paper)) continue;
			const rows = await readJSONL(PathUtils.join(dir, RESULTS_FILE));
			const legacyPath = PathUtils.join(dir, 'annotations.json');
			const legacy = (await IOUtils.exists(legacyPath)) ? await IOUtils.readJSON(legacyPath).catch(() => null) : null;
			if (!rows.length && !legacy && !project.annotations) continue;
			const record = emptyRecord(project.citing_attachment);
			record.results = mergeResultRows([], rows);
			record.human = humanFromRows(rows);
			const noteKey = project.annotations?.note || legacy?.note || null;
			const note = noteKey && Zotero.Items.getByLibraryAndKey(project.library_id, noteKey);
			if (note && note.isNote() && note.hasTag(OWN_TAG) && note.parentItem?.key === paper.key) {
				const keys = noteAnnotationRefs(note.getNote()).map(r => r.key);
				record.annotations = {
					written_at: project.annotations?.written_at || legacy?.written_at || null,
					note: note.key,
					previous_notes: [],
					map: legacyMap(legacy, keys) || { citing: {}, evidence: {}, by_cite: {} },
				};
			}
			await saveRecord(paper, record);
			await IOUtils.remove(legacyPath, { ignoreAbsent: true });
			created++;
		}
		catch (e) {
			Zotero.logError(e);
		}
	}
	return created;
}
