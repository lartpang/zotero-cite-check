// The check record as a Zotero attachment: a JSON file under the checked paper (see src/lib/record.js for what it
// holds and why it is in the library, not in the project folder). It syncs with the paper; agents never write it.
import { OWN_TAG, PREF_PREFIX } from '../constants.js';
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

// ---------- human verdicts of versions before 0.16, for projects never written back ----------
// They stay on this computer (preferences) until the first write-back or human verdict creates the record: nothing
// reaches the library, and a group library, without one of those actions.

const pref = (key, value) => (value === undefined
	? Zotero.Prefs.get(`${PREF_PREFIX}.${key}`, true)
	: Zotero.Prefs.set(`${PREF_PREFIX}.${key}`, value, true));

function pendingHuman() {
	try {
		const data = JSON.parse(String(pref('legacyHumanVerdicts') || '{}'));
		return data && typeof data === 'object' ? data : {};
	}
	catch {
		return {};
	}
}

function setPendingHuman(projectId, human) {
	const all = pendingHuman();
	if (human && Object.keys(human).length) all[projectId] = human;
	else delete all[projectId];
	if (Object.keys(all).length) pref('legacyHumanVerdicts', JSON.stringify(all));
	else Zotero.Prefs.clear(`${PREF_PREFIX}.legacyHumanVerdicts`, true);
}

/**
 * Saves the record: into its attachment's file, or as a new attachment under the paper. Creating it is the moment
 * the check reaches the library, so it happens only from a write-back or a human verdict (the user's actions).
 * @param {string} [projectId] when creating: the project whose waiting human verdicts it now holds
 */
export async function saveRecord(paper, record, projectId = null) {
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
		if (projectId) setPendingHuman(projectId, null);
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
	const { item, record } = paper ? await readRecord(paper, project.citing_attachment) : { item: null, record: emptyRecord(project.citing_attachment) };
	// No record yet: human verdicts of an older version wait on this computer until it is created.
	if (!item) record.human = { ...(pendingHuman()[project.project_id] || {}) };
	const keep = citations.length ? new Set(citations.map(c => c.cite_id)) : null;
	const rows = withHuman(mergeResultRows(record.results, workspace, keep), record.human);
	return { paper, record, rows, citations };
}

/**
 * After updating from a version before 0.16, for every project folder:
 *   - written back before (its annotation note exists): the record is created, since the note already put the
 *     analysis into the library. It takes the results, the human verdicts of results.jsonl and the highlights the
 *     note links (the old annotations.json only where the note confirms it).
 *   - never written back: nothing goes into the library. Its human verdicts wait on this computer until the user
 *     writes back or gives a verdict.
 * Then results.jsonl's human fields no longer count. Idempotent.
 * @returns {Promise<{ records: number, waiting: number }>}
 */
export async function migrateProjects() {
	const out = { records: 0, waiting: 0 };
	for (const { dir, project, paper } of await projectFolders()) {
		try {
			if (recordItem(paper)) continue;
			const rows = await readJSONL(PathUtils.join(dir, RESULTS_FILE));
			const legacyPath = PathUtils.join(dir, 'annotations.json');
			const legacy = (await IOUtils.exists(legacyPath)) ? await IOUtils.readJSON(legacyPath).catch(() => null) : null;
			const human = humanFromRows(rows);
			const noteKey = project.annotations?.note || legacy?.note || null;
			const note = noteKey && Zotero.Items.getByLibraryAndKey(project.library_id, noteKey);
			if (!(note && note.isNote() && note.hasTag(OWN_TAG) && note.parentItem?.key === paper.key)) {
				if (Object.keys(human).length && !pendingHuman()[project.project_id]) {
					setPendingHuman(project.project_id, human);
					out.waiting++;
				}
				continue;
			}
			const record = emptyRecord(project.citing_attachment);
			record.results = mergeResultRows([], rows);
			record.human = { ...(pendingHuman()[project.project_id] || {}), ...human };
			const keys = noteAnnotationRefs(note.getNote()).map(r => r.key);
			record.annotations = {
				written_at: project.annotations?.written_at || legacy?.written_at || null,
				note: note.key,
				previous_notes: [],
				map: legacyMap(legacy, keys) || { citing: {}, evidence: {}, by_cite: {} },
			};
			await saveRecord(paper, record, project.project_id);
			await IOUtils.remove(legacyPath, { ignoreAbsent: true });
			out.records++;
		}
		catch (e) {
			Zotero.logError(e);
		}
	}
	return out;
}

/** Project folders with their project and paper (folders whose project.json does not check out are left out). */
async function projectFolders() {
	const root = projectsRoot();
	if (!(await IOUtils.exists(root))) return [];
	const out = [];
	for (const dir of await IOUtils.getChildren(root)) {
		const m = /^p_(\d+)_([A-Z0-9]{8})$/.exec(PathUtils.filename(dir));
		if (!m) continue;
		try {
			const project = await loadProject(Number(m[1]), m[2], { mismatch: 'ignore' });
			const paper = project && paperOfProject(project);
			if (paper) out.push({ dir, project, paper });
		}
		catch (e) {
			Zotero.logError(e);
		}
	}
	return out;
}

/**
 * Evidence highlights of versions before 0.16 carry the paper's text in their comment (title, citing sentences,
 * claims, reasons, human notes). For every project, the evidence highlights its annotation note links (own-tagged, on
 * a cited PDF) get the comment 0.16 writes: how many citations use the passage and the verdict, nothing of the paper.
 * Idempotent. Returns the number of comments rewritten.
 * @param {(uses: object[]) => string} commentFor the new comment for a highlight's uses ({ result } each)
 */
export async function cleanEvidenceComments(commentFor, bare) {
	let changed = 0;
	for (const { project, paper } of await projectFolders()) {
		try {
			const { record } = await readRecord(paper, project.citing_attachment);
			const noteKey = record.annotations?.note || project.annotations?.note;
			const note = noteKey && Zotero.Items.getByLibraryAndKey(project.library_id, noteKey);
			if (!note || !note.isNote() || !note.hasTag(OWN_TAG) || note.parentItem?.key !== paper.key) continue;
			const results = new Map(withHuman(record.results, record.human).map(r => [r.cite_id, r]));
			const map = record.annotations?.map || {};
			const toSave = [];
			for (const { key, attachmentKey } of noteAnnotationRefs(note.getNote())) {
				if (attachmentKey === project.citing_attachment) continue;
				const a = Zotero.Items.getByLibraryAndKey(project.library_id, key);
				if (!a || !a.isAnnotation() || !a.hasTag(OWN_TAG) || (attachmentKey && a.parentItem?.key !== attachmentKey)) continue;
				const ids = map.evidence?.[key]?.cite_ids || [];
				const head = ids.length ? commentFor(ids.map(id => ({ result: results.get(id) || null }))) : bare;
				const ocr = /\n\n[（(][^\n]*MinerU OCR[^\n]*[)）]$/.exec(a.annotationComment || '');
				const comment = head + (ocr ? ocr[0] : '');
				if (a.annotationComment === comment) continue;
				a.annotationComment = comment;
				toSave.push(a);
			}
			if (toSave.length) {
				await Zotero.DB.executeTransaction(async () => {
					for (const a of toSave) await a.save({ skipSelect: true });
				});
				changed += toSave.length;
			}
		}
		catch (e) {
			Zotero.logError(e);
		}
	}
	return changed;
}
