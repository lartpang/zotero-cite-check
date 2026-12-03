// Project storage (project.json on disk) and the collection tree for a check project. Needs Zotero globals.
import { PREF_PREFIX } from '../constants.js';

/** Root folder for all projects: pref projectsDir, else <Zotero data directory>/cite-check. */
export function projectsRoot() {
	const custom = Zotero.Prefs.get(`${PREF_PREFIX}.projectsDir`, true);
	if (typeof custom === 'string' && custom.trim()) return custom.trim();
	return PathUtils.join(Zotero.DataDirectory.dir, 'cite-check');
}

// Every folder that has held projects (the setting can point elsewhere later), so cleaning up covers them all.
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

/** Remembers a folder that holds projects (the current one at start and on every export). */
export function rememberRoot(root = projectsRoot()) {
	const list = knownRoots();
	if (list.includes(root)) return;
	list.push(root);
	Zotero.Prefs.set(ROOTS_PREF, JSON.stringify(list), true);
}

/** The current folder for projects and every earlier one. */
export function allProjectRoots() {
	return [...new Set([projectsRoot(), ...knownRoots()])];
}

export function projectDir(projectId) {
	return PathUtils.join(projectsRoot(), projectId);
}

function projectFile(projectId) {
	return PathUtils.join(projectDir(projectId), 'project.json');
}

/**
 * The project of a paper. project.json sits in a folder agents can write, so its identity is checked against where
 * it was found: project_id, library_id and citing_item must name this paper, and the citing attachment must belong to
 * it. Every later step (folders it deletes, items it annotates) relies on these fields.
 * @param {{ mismatch?: 'throw'|'ignore' }} [options] "ignore": a mismatching file counts as no project (logged), so
 *   the item pane stays usable and creating the project again replaces the file
 * @returns {Promise<object|null>}
 */
export async function loadProject(libraryID, itemKey, { mismatch = 'throw' } = {}) {
	const projectId = `p_${libraryID}_${itemKey}`;
	const path = projectFile(projectId);
	if (!(await IOUtils.exists(path))) return null;
	const project = await IOUtils.readJSON(path);
	const problem = identityProblem(project, libraryID, itemKey);
	if (problem) {
		const e = new Error(`${path} does not belong to this paper (${problem}); it was changed outside Cite Check. Cite Check does not use it.`);
		e.code = 'project-mismatch';
		if (mismatch === 'ignore') {
			Zotero.logError(e);
			return null;
		}
		throw e;
	}
	return project;
}

function identityProblem(project, libraryID, itemKey) {
	if (!project || typeof project !== 'object') return 'not a project';
	if (project.project_id !== `p_${libraryID}_${itemKey}`) return `project_id ${project.project_id}`;
	if (Number(project.library_id) !== Number(libraryID)) return `library_id ${project.library_id}`;
	if (project.citing_item !== itemKey) return `citing_item ${project.citing_item}`;
	const attachment = project.citing_attachment && Zotero.Items.getByLibraryAndKey(libraryID, project.citing_attachment);
	if (attachment && attachment.key !== itemKey && attachment.parentItem?.key !== itemKey) return `citing_attachment ${project.citing_attachment}`;
	return null;
}

/** Atomic write (temp file + rename); sets updated_at. Returns the project. */
export async function saveProject(project) {
	project.updated_at = new Date().toISOString();
	const path = projectFile(project.project_id);
	await IOUtils.makeDirectory(PathUtils.parent(path), { createAncestors: true, ignoreExisting: true });
	await IOUtils.writeJSON(path, project, { tmpPath: `${path}.tmp` });
	return project;
}

/**
 * The PDF attachment to check: the item itself if it is a PDF attachment, else its best attachment if that is a PDF.
 * @returns {Promise<Zotero.Item|null>}
 */
export async function citingAttachment(item) {
	if (!item) return null;
	if (item.isAttachment()) return item.isPDFAttachment() ? item : null;
	if (!item.isRegularItem()) return null;
	const best = await item.getBestAttachment();
	return best && best.isPDFAttachment() ? best : null;
}

/** The project of a regular item or of its PDF attachment (null if none was created). */
export async function projectForItem(item) {
	if (!item) return null;
	const paper = item.isAttachment() && item.parentItemID ? Zotero.Items.get(item.parentItemID) : item;
	if (!paper || !paper.isRegularItem()) return null;
	return loadProject(paper.libraryID, paper.key, { mismatch: 'ignore' });
}

/**
 * Find or create nested collections by exact name; the first name lives at the library root.
 * @param {number} libraryID
 * @param {string[]} names
 * @returns {Promise<Zotero.Collection>} the innermost collection
 */
export async function ensureCollectionPath(libraryID, names) {
	if (!names?.length) throw new Error('ensureCollectionPath: empty path');
	let parent = null;
	for (const name of names) {
		const siblings = parent
			? Zotero.Collections.getByParent(parent.id)
			: Zotero.Collections.getByLibrary(libraryID);
		let col = siblings.find(c => c.name === name && !c.deleted);
		if (!col) {
			col = new Zotero.Collection();
			col.libraryID = libraryID;
			col.name = name;
			if (parent) col.parentID = parent.id;
			await col.saveTx();
		}
		parent = col;
	}
	return parent;
}
