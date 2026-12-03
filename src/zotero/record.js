// The check record as a Zotero attachment: a JSON file under the checked paper (see src/lib/record.js for what it
// holds and why it is in the library, not in the project folder). It syncs with the paper; agents never write it.
import { OWN_TAG, PREF_PREFIX } from '../constants.js';
import { parseJSONL } from '../lib/analysis.js';
import { CITATIONS_FILE, RESULTS_FILE } from '../lib/manifest.js';
import { currentEvidenceComment } from '../lib/annotate.js';
import { publicReferenceText } from '../lib/match.js';
import { cleanHuman, emptyRecord, humanFromRows, legacyMap, mergeResultRows, noteAnnotationRefs, normalizeRecord, withHuman } from '../lib/record.js';
import { randomHex } from './crypto.js';
import { allProjectRoots, loadProject, projectDir, projectsRoot } from './project.js';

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

/** Deleting a project: its waiting human verdicts go too. */
export function forgetWaitingHuman(projectId) {
	setPendingHuman(projectId, null);
}

/**
 * Saves the record: into its attachment's file, or as a new attachment under the paper. Creating it is the moment
 * the check reaches the library, so it happens only from a write-back or a human verdict (the user's actions).
 * @param {string} [projectId] the project whose waiting human verdicts this record now holds (a write-back or a
 *   human verdict): they stop waiting
 */
export async function saveRecord(paper, record, projectId = null) {
	record.updated_at = new Date().toISOString();
	const item = recordItem(paper);
	if (item) {
		const path = (await item.getFilePathAsync()) || item.getFilePath();
		if (!path) throw new Error('the Cite Check record has no file');
		await IOUtils.makeDirectory(PathUtils.parent(path), { createAncestors: true, ignoreExisting: true });
		await IOUtils.writeJSON(path, record, { tmpPath: `${path}.tmp` });
		if (projectId) setPendingHuman(projectId, null);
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
	const { record } = paper ? await readRecord(paper, project.citing_attachment) : { record: emptyRecord(project.citing_attachment) };
	// Human verdicts of an older version waiting on this computer: shown, and taken into the record by the next
	// write-back or verdict.
	record.human = { ...record.human, ...cleanHuman(pendingHuman()[project.project_id] || {}) };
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
			// Only what that write-back had: results and verdicts from before it. Later ones (a local review since)
			// stay on this computer until the user writes back again.
			const writtenAt = Date.parse(project.annotations?.written_at || legacy?.written_at || '') || 0;
			const until = r => writtenAt && (Date.parse(r || '') || Infinity) <= writtenAt;
			const record = emptyRecord(project.citing_attachment);
			record.results = mergeResultRows([], rows.filter(r => until(r.created_at)));
			const kept = Object.fromEntries(Object.entries(human).filter(([, h]) => until(h.at)));
			const later = Object.fromEntries(Object.entries(human).filter(([, h]) => !until(h.at)));
			record.human = kept;
			if (Object.keys(later).length) setPendingHuman(project.project_id, { ...(pendingHuman()[project.project_id] || {}), ...later });
			const keys = noteAnnotationRefs(note.getNote()).map(r => r.key);
			record.annotations = {
				written_at: project.annotations?.written_at || legacy?.written_at || null,
				note: note.key,
				previous_notes: [],
				map: legacyMap(legacy, keys) || { citing: {}, evidence: {}, by_cite: {} },
			};
			await saveRecord(paper, record);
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
 * Evidence highlights written before 0.16 carry the paper's text in their comment (title, citing sentences, claims,
 * reasons, human notes). They are found in the whole database, not through project folders (folders may have moved,
 * be on another computer, or the highlights may sync in later), and get the comment 0.16 writes: the number of
 * citations and the verdict (from the highlight's colour), nothing of the paper; an OCR line stays. Runs at every
 * start; finds nothing once they are done. Read-only libraries are left alone.
 * @returns {Promise<{ changed: number, skipped: number }>}
 */
export async function cleanLegacyEvidenceComments(L) {
	const ids = await Zotero.DB.columnQueryAsync(
		'SELECT IA.itemID FROM itemAnnotations IA JOIN itemTags IT ON IT.itemID = IA.itemID JOIN tags T ON T.tagID = IT.tagID '
		+ 'WHERE T.name = ? AND (IA.comment LIKE ? OR IA.comment LIKE ?)',
		[OWN_TAG, 'Cite Check · 证据%', 'Cite Check · Evidence%'],
	);
	const out = { changed: 0, skipped: 0 };
	if (!ids || !ids.length) return out;
	const items = await Zotero.Items.getAsync(ids);
	const byLibrary = new Map();
	for (const a of items) {
		if (!a || !a.isAnnotation() || !a.hasTag(OWN_TAG)) continue;
		const comment = currentEvidenceComment(a.annotationComment, a.annotationColor, L);
		if (comment == null) continue;
		if (!Zotero.Libraries.get(a.libraryID)?.editable) {
			out.skipped++;
			continue;
		}
		if (!byLibrary.has(a.libraryID)) byLibrary.set(a.libraryID, []);
		byLibrary.get(a.libraryID).push([a, comment]);
	}
	for (const list of byLibrary.values()) {
		try {
			await Zotero.DB.executeTransaction(async () => {
				for (const [a, comment] of list) {
					a.annotationComment = comment;
					await a.save({ skipSelect: true });
				}
			});
			out.changed += list.length;
		}
		catch (e) {
			Zotero.logError(e);
			out.skipped += list.length;
		}
	}
	return out;
}

/**
 * Check records written by 0.16.0 kept whole result lines (possibly local paths or debugging data): every record in
 * the database is rewritten with the fields a record keeps (reading applies the same list). Read-only libraries and
 * records not downloaded here are left alone (they are cleaned when read and saved again).
 */
export async function tidyRecords() {
	const s = new Zotero.Search();
	s.addCondition('itemType', 'is', 'attachment');
	s.addCondition('tag', 'is', OWN_TAG);
	s.addCondition('title', 'is', RECORD_TITLE);
	let tidied = 0;
	for (const item of await Zotero.Items.getAsync(await s.search())) {
		try {
			if (!item || item.attachmentContentType !== 'application/json' || !Zotero.Libraries.get(item.libraryID)?.editable) continue;
			const path = await item.getFilePathAsync();
			if (!path) continue;
			const raw = await IOUtils.readJSON(path);
			const clean = normalizeRecord(raw, raw?.citing_attachment ?? null);
			if (JSON.stringify(clean) === JSON.stringify(raw)) continue;
			await IOUtils.writeJSON(path, clean, { tmpPath: `${path}.tmp` });
			tidied++;
		}
		catch (e) {
			Zotero.logError(e);
		}
	}
	return tidied;
}

/**
 * Project folders of older versions: reference entries in project.json without links that carry credentials (as
 * 0.16.1 writes them), and results.jsonl without human fields (they live in the record, or wait on this computer).
 */
export async function tidyProjectFolders() {
	const dirs = [];
	for (const root of allProjectRoots()) {
		try {
			if (await IOUtils.exists(root)) dirs.push(...(await IOUtils.getChildren(root)).filter(d => /^p_\d+_[A-Z0-9]{8}$/.test(PathUtils.filename(d))));
		}
		catch (e) {
			Zotero.logError(e);
		}
	}
	for (const dir of dirs) {
		try {
			const projectPath = PathUtils.join(dir, 'project.json');
			const project = (await IOUtils.exists(projectPath)) ? await IOUtils.readJSON(projectPath) : { references: [] };
			let changed = false;
			for (const r of project.references || []) {
				if (typeof r.text !== 'string') continue;
				const text = publicReferenceText(r.text);
				if (text !== r.text) {
					r.text = text;
					changed = true;
				}
			}
			if (changed) await IOUtils.writeJSON(projectPath, project, { tmpPath: `${projectPath}.tmp` });
			const resultsPath = PathUtils.join(dir, RESULTS_FILE);
			const rows = await readJSONL(resultsPath);
			if (rows.some(r => 'human_verdict' in r || 'human_note' in r || 'human_sig' in r)) {
				// The human verdicts are taken over first (migrateProjects); then the copies here go.
				const stripped = rows.map(({ human_verdict: _v, human_note: _n, human_at: _a, human_sig: _s, human_previous: _p, ...rest }) => rest);
				const text = stripped.map(r => JSON.stringify(r)).join('\n') + (stripped.length ? '\n' : '');
				await IOUtils.writeUTF8(resultsPath, text, { tmpPath: `${resultsPath}.tmp` });
			}
		}
		catch (e) {
			Zotero.logError(e);
		}
	}
}
