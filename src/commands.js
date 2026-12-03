// User-facing flows of M1: create a check project (F1 + F2) and get full text (F3).
import { parseCollectionPath, projectIdOf } from './lib/project-model.js';
import { fetchFulltextFor, importBatch, paperOf, prepareProject, proposedCollectionPath, StepError } from './services.js';
import { agentSettings, claudeCommand, exportProject } from './zotero/export.js';
import { clearAnnotations, removeRecord, setHumanVerdict, writeBack } from './zotero/writeback.js';
import { VERDICTS } from './lib/quote.js';
import { VERDICT_CODES } from './lib/labels.js';
import { citingAttachment, loadProject, projectDir } from './zotero/project.js';
import { SdtError } from './zotero/sdt.js';
import { allowProjectForAgents } from './zotero/mcp-host.js';
import { projectResults } from './zotero/record.js';

export { paperOf } from './services.js';

/** Progress window with one line that can be updated. */
function progress(addon, headlineID) {
	const win = new Zotero.ProgressWindow({ closeOnClick: false });
	win.changeHeadline('Cite Check: ' + addon.str(headlineID));
	const line = new win.ItemProgress(addon.rootURI + 'icon.svg', '');
	win.show();
	return {
		set(text, percent) {
			line.setText(text);
			if (typeof percent === 'number') line.setProgress(Math.max(0, Math.min(100, percent)));
		},
		done(text, error) {
			line.setText(text);
			if (error) line.setError();
			else line.setProgress(100);
			win.startCloseTimer(error ? 12000 : 6000);
		},
	};
}

/**
 * F1 + F2: asks for the target collection, parses the bibliography, finds or imports every reference into the
 * collection (import window) and stores the project (mapping "citation key → item") in project.json.
 */
export async function createProject(addon, selected) {
	const paper = paperOf(selected);
	if (!paper || !(await citingAttachment(selected))) {
		addon.alert('cite-check-error-no-pdf');
		return null;
	}
	if (addon.jobs?.busy(projectIdOf(paper.libraryID, paper.key))) {
		addon.alert('cite-check-error-agent-busy');
		return null;
	}
	const running = addon.getBatch(paper.libraryID, paper.key);
	if (running && running.running) {
		running.open();
		return null;
	}
	const input = { value: (await proposedCollectionPath(paper)).join('/') };
	const ok = Services.prompt.prompt(Zotero.getMainWindow(), 'Cite Check', addon.str('cite-check-prompt-collection'), input, null, {});
	if (!ok) return null;
	let path = null;
	try {
		path = parseCollectionPath(input.value);
	}
	catch {
		// empty path
	}
	if (!path) {
		addon.alert('cite-check-error-collection-path');
		return null;
	}

	const p = progress(addon, 'cite-check-progress-create');
	try {
		p.set(addon.str('cite-check-progress-reading'));
		const { project, entries } = await prepareProject(selected, path);
		addon.projectChanged(project);
		p.done(addon.str('cite-check-progress-parsed', { total: entries.length }));
		// Lookups run in parallel and are shown row by row in the import window (cancel / retry / enter a DOI there).
		const batch = importBatch(addon, project, entries);
		batch.open();
		await batch.start();
		return project;
	}
	catch (e) {
		Zotero.logError(e);
		if (e instanceof StepError) {
			const id = { 'no-pdf': 'cite-check-error-no-pdf', scanned: 'cite-check-error-scanned', 'no-bibliography': 'cite-check-error-no-bibliography' }[e.code];
			// A scan: the MinerU command for it goes to the clipboard.
			if (e.code === 'scanned' && e.ocr?.command) Zotero.Utilities.Internal.copyTextToClipboard(e.ocr.command);
			p.done(addon.str(id || 'cite-check-error-generic', { reason: e.message }), true);
		}
		else {
			const id = e instanceof SdtError ? 'cite-check-error-sdt' : 'cite-check-error-generic';
			p.done(addon.str(id, { reason: e.reason || e.message || String(e) }), true);
		}
		return null;
	}
}

/** F3: Zotero's "Find Available PDF" for every reference without one, text and title checks, then the export. */
export async function getFulltext(addon, project) {
	if (addon.jobs?.busy(project.project_id)) {
		addon.alert('cite-check-error-agent-busy');
		return;
	}
	const p = progress(addon, 'cite-check-progress-fulltext');
	try {
		const stats = await fetchFulltextFor(project, {
			onProgress: ({ phase, done, total }) => p.set(
				addon.str(phase === 'find' ? 'cite-check-progress-resolving' : 'cite-check-progress-reading-pdfs', { done, total }),
				total ? (100 * done) / total : 100,
			),
		});
		addon.projectChanged(project);
		p.done(addon.str('cite-check-progress-fulltext-done', stats));
	}
	catch (e) {
		Zotero.logError(e);
		p.done(addon.str('cite-check-error-generic', { reason: e.message || String(e) }), true);
		return;
	}
	// The citations and texts follow the full text at once: one step less, and PDFs added later count right away.
	await exportManifest(addon, project);
}

/** Step 4 (first half): locate the citations (F4) and write the analyzer's input files into the project folder. */
export async function exportManifest(addon, project) {
	const p = progress(addon, 'cite-check-progress-export');
	try {
		p.set(addon.str('cite-check-progress-reading'));
		const result = await exportProject(project, {
			onProgress: ({ done, total }) => p.set(addon.str('cite-check-progress-reading-pdfs', { done, total }), total ? (100 * done) / total : 100),
		});
		addon.projectChanged(project);
		const c = result.manifest.counts;
		p.done(addon.str('cite-check-progress-export-done', {
			citations: c.citations, places: c.places, cited: c.cited, references: c.references, notCheckable: c.not_checkable,
		}));
		return result;
	}
	catch (e) {
		Zotero.logError(e);
		const id = e instanceof SdtError ? 'cite-check-error-sdt' : 'cite-check-error-generic';
		p.done(addon.str(id, { reason: e.reason || e.message || String(e) }), true);
		return null;
	}
}

/** “Start check”: export the project again, then copy the command that starts Claude Code in its folder. */
export async function copyClaudeCommand(addon, project) {
	// Export first, so Claude Code sees the current citations and texts (PDFs added since, a new plugin version).
	const exported = await exportManifest(addon, project);
	if (!exported) return null;
	const command = claudeCommand(project);
	Zotero.Utilities.Internal.copyTextToClipboard(command);
	const win = new Zotero.ProgressWindow({ closeOnClick: true });
	win.changeHeadline('Cite Check: ' + addon.str('cite-check-progress-command'));
	win.addDescription(addon.str('cite-check-progress-command-copied', { agent: agentSettings().label }));
	win.show();
	win.startCloseTimer(8000);
	return command;
}

/** F7: results → highlights in both PDFs and the annotation note. */
export async function writeAnnotations(addon, project, { quiet = false } = {}) {
	const p = quiet ? null : progress(addon, 'cite-check-progress-annotate');
	try {
		const result = await writeBack(project, {
			onProgress: ({ done, total }) => p?.set(addon.str('cite-check-progress-annotate-places', { done, total }), total ? (100 * done) / total : 100),
		});
		addon.readerHook?.indexProject(project.project_id, result.record);
		addon.projectChanged(project);
		p?.done(addon.str('cite-check-progress-annotate-done', { citing: result.citing, evidence: result.evidence, missing: result.missingEvidence }));
		return result;
	}
	catch (e) {
		Zotero.logError(e);
		if (p) p.done(addon.str('cite-check-error-generic', { reason: e.message || String(e) }), true);
		else addon.alert('cite-check-error-generic', { reason: e.message || String(e) });
		return null;
	}
}

/** Opens the annotation note in its own window. */
export function openAnnotationNote(project) {
	const note = project.annotations?.note && Zotero.Items.getByLibraryAndKey(project.library_id, project.annotations.note);
	if (note) Zotero.getActiveZoteroPane()?.openNoteWindow(note.id);
}

/** F8: a human verdict for one of the citations at a place, then the annotations are written again. */
export async function judgeCitation(addon, projectId, citeIDs) {
	const m = /^p_(\d+)_(\w+)$/.exec(projectId);
	if (!m) return;
	const project = await loadProject(Number(m[1]), m[2]);
	if (!project) return;
	const win = Zotero.getMainWindow();
	// The user's verdicts come from the record under the paper, never from the folder agents write.
	const results = new Map((await projectResults(project)).rows.map(r => [r.cite_id, r]));
	const title = 'Cite Check';
	let citeID = citeIDs[0];
	if (citeIDs.length > 1) {
		const labels = citeIDs.map((id) => {
			const r = results.get(id);
			return r ? `[${r.ref}] ${addon.str(`cite-check-verdict-${VERDICT_CODES[r.human_verdict || r.verdict] || 'unknown'}`)}` : id;
		});
		const pick = { value: 0 };
		if (!Services.prompt.select(win, title, addon.str('cite-check-judge-which'), labels, pick)) return;
		citeID = citeIDs[pick.value];
	}
	const current = results.get(citeID);
	if (!current) return;
	// Stored values stay the data format's; people read their names in the interface language.
	const name = v => addon.str(`cite-check-verdict-${VERDICT_CODES[v] || 'unknown'}`);
	const options = VERDICTS.map(v => (v === (current.human_verdict || current.verdict) ? addon.str('cite-check-judge-current', { verdict: name(v) }) : name(v)));
	if (current.human_verdict) options.push(addon.str('cite-check-judge-reset', { verdict: name(current.verdict) }));
	const pick = { value: 0 };
	const prompt = addon.str('cite-check-judge-prompt', { ref: current.ref, verdict: name(current.verdict), claim: current.claim || '' });
	if (!Services.prompt.select(win, title, prompt, options, pick)) return;
	const verdict = pick.value < VERDICTS.length ? VERDICTS[pick.value] : null;
	let note = null;
	if (verdict) {
		const input = { value: current.human_note || '' };
		if (!Services.prompt.prompt(win, title, addon.str('cite-check-judge-note'), input, null, {})) return;
		note = input.value.trim() || null;
	}
	await setHumanVerdict(project, citeID, verdict, note);
	await writeAnnotations(addon, project, { quiet: true });
}

/** Removes the project's highlights and annotation note (asks first). */
export async function clearProjectAnnotations(addon, project) {
	if (!Services.prompt.confirm(Zotero.getMainWindow(), 'Cite Check', addon.str('cite-check-confirm-clear'))) return false;
	try {
		await clearAnnotations(project);
		addon.readerHook?.indexProject(project.project_id, null);
		addon.projectChanged(project);
		return true;
	}
	catch (e) {
		Zotero.logError(e);
		addon.alert('cite-check-error-generic', { reason: e.message || String(e) });
		return false;
	}
}

/**
 * Deletes the check project: its highlights and note, and its folder (manifest, citations, results, texts). The
 * collection and the imported references stay in the library.
 */
export async function deleteProject(addon, project) {
	if (!Services.prompt.confirm(Zotero.getMainWindow(), 'Cite Check', addon.str('cite-check-confirm-delete'))) return false;
	try {
		await clearAnnotations(project);
		await removeRecord(project);
		addon.readerHook?.indexProject(project.project_id, null);
		await IOUtils.remove(projectDir(project.project_id), { recursive: true, ignoreAbsent: true });
		allowProjectForAgents(project.project_id, false);
		addon.projectRemoved(project);
		return true;
	}
	catch (e) {
		Zotero.logError(e);
		addon.alert('cite-check-error-generic', { reason: e.message || String(e) });
		return false;
	}
}
