// F8 in the reader. Clicking a Cite Check highlight in the citing paper opens the cited PDF at its evidence (one preview
// window, read-only). Clicking an evidence highlight in a cited PDF lists the places of the paper that use it, with
// their analysis, each opening the paper there (one quote can serve several citations, so it is a list, not a jump).
// The list comes from the check record under the paper: the paper's text is never stored on the cited PDF. The
// annotation context menu (official Reader event) adds "open the cited source" (citations) and "change verdict" (both).
//
// Click detection wraps the reader view's _onSelectAnnotations (internal; checked by the M0 probe of Zotero 10, T3):
// Zotero calls it on mouse-down when an annotation is selected. Only a single own annotation selected by a pointer
// event counts (opening a reader at an annotation selects it too, without an event), and never with Alt/Option held.
import { ADDON_ID } from '../constants.js';
import { annotationToOpen, clickTarget, evidencePlaces } from '../lib/click.js';
import { VERDICT_CODES } from '../lib/labels.js';
import { withHuman } from '../lib/record.js';
import { loadProject, projectsRoot } from '../zotero/project.js';
import { paperOfProject, readRecord } from '../zotero/record.js';
import { showEvidencePanel } from './evidence-panel.js';

const ATTACH_TRIES = 40;
const ATTACH_DELAY = 250;

export function createReaderHook(addon, actions) {
	const Cu = Components.utils;
	const token = {};
	let running = true;
	/** annotation key → project_id (citation and evidence highlights); project_id → its record's map and results. */
	const keyIndex = new Map();
	/** Keys of the citation highlights (a click opens the cited source); the others are evidence (a click lists). */
	const citingKeys = new Set();
	const maps = new Map();
	const results = new Map();
	const titles = new Map();
	const patches = [];
	let preview = null;

	// ---- index ---------------------------------------------------------------------------------------------------

	/** @param {object|null} record the project's check record (its last write-back), null: forget the project */
	function indexProject(projectId, record, title = null) {
		for (const [key, id] of keyIndex) {
			if (id !== projectId) continue;
			keyIndex.delete(key);
			citingKeys.delete(key);
		}
		maps.delete(projectId);
		results.delete(projectId);
		const map = record?.annotations?.map;
		if (!map) return;
		maps.set(projectId, map);
		results.set(projectId, withHuman(record.results || [], record.human || {}));
		if (title) titles.set(projectId, title);
		for (const key of Object.keys(map.citing || {})) {
			keyIndex.set(key, projectId);
			citingKeys.add(key);
		}
		for (const key of Object.keys(map.evidence || {})) keyIndex.set(key, projectId);
	}

	async function loadAll() {
		let dirs = [];
		try {
			const root = projectsRoot();
			if (!(await IOUtils.exists(root))) return;
			dirs = await IOUtils.getChildren(root);
		}
		catch (e) {
			Zotero.logError(e);
			return;
		}
		// Each project on its own (one broken record does not keep the others out). The index comes from the records
		// under the papers (the library), not from the project folders agents write.
		for (const dir of dirs) {
			const m = /^p_(\d+)_([A-Z0-9]{8})$/.exec(PathUtils.filename(dir));
			if (!m) continue;
			try {
				const project = await loadProject(Number(m[1]), m[2], { mismatch: 'ignore' });
				const paper = project && paperOfProject(project);
				if (!paper) continue;
				const { record } = await readRecord(paper, project.citing_attachment);
				indexProject(project.project_id, record, project.short_title || paper.getDisplayTitle());
			}
			catch (e) {
				Zotero.logError(e);
			}
		}
	}

	function libraryOf(projectId) {
		const m = /^p_(\d+)_/.exec(projectId);
		return m ? Number(m[1]) : Zotero.Libraries.userLibraryID;
	}

	// ---- opening the other side -------------------------------------------------------------------------------------

	async function openFor(key) {
		const projectId = keyIndex.get(key);
		const target = projectId && clickTarget(key, maps.get(projectId));
		if (!target) return false;
		return openPreview(libraryOf(projectId), target.attachment_key, target.annotation);
	}

	/** The read-only preview window at an annotation of an attachment (the cited PDF, or the paper from the list). */
	async function openPreview(libraryID, attachmentKey, annotationKey) {
		const attachment = Zotero.Items.getByLibraryAndKey(libraryID, attachmentKey);
		if (!attachment) return false;
		// One preview window: a different PDF replaces it, the same one just moves to the evidence.
		if (preview && preview.itemID !== attachment.id) {
			try {
				preview._window?.close();
			}
			catch {
				// already closed
			}
		}
		const isWindow = r => r && r.itemID === attachment.id && r.constructor?.name === 'ReaderWindow';
		// A window of this PDF the user opened themselves is reused as it is (not made read-only).
		const usersOwn = (Zotero.Reader._readers || []).some(r => isWindow(r) && r !== preview);
		const location = annotationKey ? { annotationID: annotationKey } : undefined;
		// allowDuplicate: always a window, even when the PDF has an unloaded tab (Zotero would select that tab).
		const reader = await Zotero.Reader.open(attachment.id, location, { openInWindow: true, allowDuplicate: true });
		if (isWindow(reader) && !usersOwn) {
			preview = reader;
			await makeReadOnly(reader);
		}
		return true;
	}

	/**
	 * The preview is for reading the evidence: no new annotations, no edits (Zotero's own read-only mode, the one it
	 * uses for libraries without write access; internal setReadOnly).
	 */
	async function makeReadOnly(reader) {
		try {
			await reader._initPromise;
			const ir = reader._internalReader ? Cu.waiveXrays(reader._internalReader) : null;
			if (ir && typeof ir.setReadOnly === 'function') ir.setReadOnly(true);
		}
		catch (e) {
			Zotero.logError(e);
		}
	}

	// ---- click interception -------------------------------------------------------------------------------------

	/** The list of places that use an evidence passage, next to the click. */
	function showPlaces(key, win, at) {
		const projectId = keyIndex.get(key);
		const places = projectId && evidencePlaces(key, { map: maps.get(projectId), results: results.get(projectId) });
		if (!places || !places.length || !win) return;
		const libraryID = libraryOf(projectId);
		const map = maps.get(projectId);
		const citingAttachment = Object.keys(map.citing || {}).map(k => Zotero.Items.getByLibraryAndKey(libraryID, k)?.parentItem?.key).find(Boolean);
		showEvidencePanel(win, at, {
			title: titles.get(projectId) || projectId,
			places,
			str: (id, args) => addon.str(id, args),
			verdictName: v => addon.str(`cite-check-verdict-${VERDICT_CODES[v] || 'unknown'}`),
			open: (p) => {
				const attachmentKey = p.citing && Zotero.Items.getByLibraryAndKey(libraryID, p.citing)?.parentItem?.key;
				if (attachmentKey || citingAttachment) openPreview(libraryID, attachmentKey || citingAttachment, p.citing).catch(e => Zotero.logError(e));
			},
		});
	}

	function onSelect(ids, event, reader) {
		let list = [];
		try {
			list = Array.from(Cu.waiveXrays(ids) || []).map(String);
		}
		catch {
			return;
		}
		const ev = event ? Cu.waiveXrays(event) : null;
		if (!ev || !/^(?:pointer|mouse)(?:down|up)$|^click$/.test(String(ev.type))) return;
		const key = annotationToOpen({ ids: list, ownKeys: keyIndex, altKey: !!ev.altKey });
		if (!key) return;
		// After Zotero has finished handling the click.
		if (citingKeys.has(key)) {
			Zotero.Promise.delay(30).then(() => openFor(key)).catch(e => Zotero.logError(e));
			return;
		}
		const win = reader?._window && !Cu.isDeadWrapper(reader._window) ? reader._window : Zotero.getMainWindow();
		const at = { screenX: Number(ev.screenX) || 0, screenY: Number(ev.screenY) || 0 };
		Zotero.Promise.delay(30).then(() => showPlaces(key, win, at)).catch(e => Zotero.logError(e));
	}

	function patchView(view, reader) {
		if (!view || view.__citeCheck === token || typeof view._onSelectAnnotations !== 'function') return;
		const original = view._onSelectAnnotations;
		const hadOwn = Object.prototype.hasOwnProperty.call(view, '_onSelectAnnotations');
		view._onSelectAnnotations = Cu.exportFunction(function (ids, event) {
			if (running) {
				try {
					onSelect(ids, event, reader);
				}
				catch (e) {
					Zotero.logError(e);
				}
			}
			// Explicit arguments: a chrome `arguments` object is opaque to content code.
			return event === undefined ? original.call(view, ids) : original.call(view, ids, event);
		}, view);
		view.__citeCheck = token;
		patches.push({ view, original, hadOwn });
	}

	function attach(reader, attempt = 0) {
		if (!running) return;
		// Readers whose window is gone stay in Zotero.Reader._readers for a while ("can't access dead object").
		try {
			if (!reader._internalReader || Cu.isDeadWrapper(reader._internalReader)) throw new Error('not ready');
			const ir = Cu.waiveXrays(reader._internalReader);
			const views = [ir._primaryView, ir._secondaryView].filter(v => v && !Cu.isDeadWrapper(v));
			if (views.length) {
				for (const view of views) patchView(view, reader);
				return;
			}
		}
		catch {
			if (reader._internalReader && Cu.isDeadWrapper(reader._internalReader)) return;
		}
		if (attempt < ATTACH_TRIES) Zotero.Promise.delay(ATTACH_DELAY).then(() => attach(reader, attempt + 1));
	}

	async function adopt(reader) {
		try {
			if (!reader || reader._type !== 'pdf') return;
			await reader._initPromise;
			attach(reader);
		}
		catch (e) {
			Zotero.logError(e);
		}
	}

	function scan() {
		for (const reader of (Zotero.Reader._readers || []).slice()) adopt(reader);
	}

	// ---- context menu ---------------------------------------------------------------------------------------------

	const onContextMenu = (event) => {
		const { params, append } = event;
		const ids = Array.from(params?.ids || []).map(String);
		if (ids.length !== 1 || !keyIndex.has(ids[0])) return;
		const key = ids[0];
		if (citingKeys.has(key)) append({ label: addon.str('cite-check-menu-open'), onCommand: () => openFor(key).catch(e => Zotero.logError(e)) });
		append({ label: addon.str('cite-check-menu-judge'), onCommand: () => judge(key).catch(e => Zotero.logError(e)) });
	};

	/** Asks for a verdict (and the citation, at a place with several) and writes everything back again. */
	async function judge(key) {
		const projectId = keyIndex.get(key);
		const map = maps.get(projectId);
		if (!map) return;
		const entry = map.citing[key] || map.evidence[key];
		const citeIDs = entry?.cite_ids || [];
		if (!citeIDs.length) return;
		await actions.judgeCitation(projectId, citeIDs);
	}

	// ---- lifecycle ------------------------------------------------------------------------------------------------

	const onToolbar = ({ reader }) => adopt(reader);
	Zotero.Reader.registerEventListener('renderToolbar', onToolbar, ADDON_ID);
	Zotero.Reader.registerEventListener('createAnnotationContextMenu', onContextMenu, ADDON_ID);
	// Split view and switching tabs can bring new views: look again on tab events.
	const notifierID = Zotero.Notifier.registerObserver({ notify: (event) => (event === 'select' || event === 'add' ? scan() : undefined) }, ['tab'], 'cite-check-reader');
	loadAll().then(scan);

	return {
		indexProject,
		openFor,
		showPlaces,
		reload: () => loadAll(),
		has: key => keyIndex.has(key),
		destroy() {
			running = false;
			Zotero.Reader.unregisterEventListener('renderToolbar', onToolbar);
			Zotero.Reader.unregisterEventListener('createAnnotationContextMenu', onContextMenu);
			Zotero.Notifier.unregisterObserver(notifierID);
			for (const { view, original, hadOwn } of patches.splice(0)) {
				try {
					if (hadOwn) view._onSelectAnnotations = original;
					else delete view._onSelectAnnotations;
					delete view.__citeCheck;
				}
				catch {
					// view gone
				}
			}
		},
	};
}
