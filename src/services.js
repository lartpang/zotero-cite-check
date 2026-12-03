// Cite Check's steps without any UI, shared by the item pane (src/commands.js) and the MCP server inside Zotero
// (src/zotero/mcp-host.js): the same code runs whether a person clicks or an agent calls a tool.
import { createImportBatch } from './batch.js';
import { looksScanned, parseBibliography } from './lib/bibliography.js';
import { defaultCollectionPath, newProject, shortTitleOf } from './lib/project-model.js';
import { checkReadable, fetchFulltext, pdfOf } from './zotero/fulltext.js';
import { citingAttachment, ensureCollectionPath, loadProject, saveProject } from './zotero/project.js';
import { mineruParseCommand } from './zotero/ocr.js';
import { readDocument } from './zotero/sdt.js';

/** A step that cannot go on; `code` names the reason (localized by the UI, returned as is to agents). */
export class StepError extends Error {
	constructor(code, message) {
		super(message || code);
		this.name = 'StepError';
		this.code = code;
	}
}

/** The regular item that a selection (item or its PDF) stands for. */
export function paperOf(item) {
	return item && item.isAttachment() && item.parentItem ? item.parentItem : item;
}

/** The collection path a new project of this paper is proposed into (the previous one when re-parsing). */
export async function proposedCollectionPath(paper) {
	const previous = await loadProject(paper.libraryID, paper.key, { mismatch: 'ignore' });
	if (previous && previous.collection_path) return previous.collection_path;
	return defaultCollectionPath(shortTitleOf({ shortTitle: paper.getField('shortTitle'), title: paper.getField('title') }));
}

/**
 * F1 + F2 (parsing): reads the paper, parses its bibliography and stores a fresh project (references of an earlier
 * parse are kept where they still match). Does not look anything up yet: see importBatch.
 * @returns {Promise<{ project: object, entries: object[], collection: Zotero.Collection, paper: Zotero.Item }>}
 */
export async function prepareProject(selected, path) {
	const paper = paperOf(selected);
	const attachment = await citingAttachment(selected);
	if (!paper || !attachment) throw new StepError('no-pdf', 'the item has no PDF');
	const libraryID = paper.libraryID;
	const previous = await loadProject(libraryID, paper.key, { mismatch: 'ignore' });
	const shortTitle = (previous && previous.short_title) || shortTitleOf({ shortTitle: paper.getField('shortTitle'), title: paper.getField('title') });

	const collection = await ensureCollectionPath(libraryID, path);
	if (path.length > 1) {
		const parent = await ensureCollectionPath(libraryID, path.slice(0, -1));
		if (!paper.inCollection(parent.id)) {
			paper.addToCollection(parent.id);
			await paper.saveTx();
		}
	}
	const doc = await readDocument(attachment.id);
	const pages = doc.pages;
	if (doc.ocr?.needed || (doc.source !== 'mineru' && looksScanned(pages))) {
		const pdfPath = doc.ocr?.path || (await attachment.getFilePathAsync());
		const command = await mineruParseCommand(pdfPath);
		const error = new StepError('scanned', `the PDF has no text layer (scanned?). Run MinerU on it on this computer, then try again: ${command}`);
		error.ocr = { path: pdfPath, reason: doc.ocr?.reason || null, command };
		throw error;
	}
	const bib = parseBibliography(pages);
	if (!bib.entries.length) throw new StepError('no-bibliography', 'no reference list was found in the PDF');

	const pdf = await pdfOf(attachment);
	const project = newProject({
		libraryID,
		citingItem: paper.key,
		citingAttachment: attachment.key,
		// Not the paper's file path: agents read its text, never the file (project.json is in the folder they read).
		citingPdf: null,
		shortTitle,
		collectionPath: path,
		collectionKey: collection.key,
		citationStyle: bib.style,
		status: 'parsed',
		citingTextSource: doc.source,
		warnings: bib.warnings,
		references: previous ? previous.references || [] : [],
	});
	if (previous) project.created_at = previous.created_at;
	await saveProject(project);
	return { project, entries: bib.entries, collection, paper };
}

/**
 * The import batch of a project: the live one of this session, a fresh one for new entries, or one rebuilt from
 * project.json (retries work there). Shared with the import window, which shows an agent's lookups live.
 */
export function importBatch(addon, project, entries = null) {
	let batch = addon.getBatch(project.library_id, project.citing_item);
	if (batch && !entries) return batch;
	const collection = project.collection_key && Zotero.Collections.getByLibraryAndKey(project.library_id, project.collection_key);
	const paper = Zotero.Items.getByLibraryAndKey(project.library_id, project.citing_item);
	batch = createImportBatch(addon, project, entries, {
		collectionID: collection ? collection.id : null,
		title: paper ? paper.getDisplayTitle() : project.short_title,
	});
	addon.setBatch(project.project_id, batch);
	return batch;
}

/**
 * F3: PDFs for linked references without one (Fulltext Plus when it runs, else Zotero's "Find Available PDF"), then
 * every PDF's text layer and title. showWindow: Fulltext Plus's progress window (off for agents' jobs).
 * @returns {Promise<{ found: number, missing: number, unreadable: number, mismatch: number }>}
 */
export async function fetchFulltextFor(project, { onProgress, showWindow = true } = {}) {
	const items = [];
	for (const ref of project.references) {
		if (!ref.item_key) continue;
		const item = Zotero.Items.getByLibraryAndKey(project.library_id, ref.item_key);
		if (item) items.push(item);
	}
	const total = items.length;
	const { found, missing, finder, needsManual } = await fetchFulltext(items, { showWindow, onProgress: ({ done }) => onProgress?.({ phase: 'find', done, total }) });
	const pdfs = [];
	for (const item of found) {
		const pdf = await pdfOf(item);
		if (pdf) pdfs.push({ item, attachmentID: pdf.attachmentID });
	}
	const readable = await checkReadable(pdfs, { onProgress: ({ done, total: n }) => onProgress?.({ phase: 'read', done, total: n }) });
	for (const ref of project.references) {
		const item = ref.item_key && Zotero.Items.getByLibraryAndKey(project.library_id, ref.item_key);
		const pdf = item ? await pdfOf(item) : null;
		const check = item && readable.get(item.id);
		ref.attachment_key = pdf ? pdf.attachmentKey : null;
		ref.fulltext_status = !item ? null : !pdf ? 'missing' : (check?.status || 'ok');
		// A PDF's path only where an agent has to run OCR on it (project.json is in the folder agents read).
		ref.pdf = pdf && ref.fulltext_status === 'scanned' ? pdf.path : null;
		ref.fulltext_source = ref.fulltext_status === 'ok' ? (check?.source || 'pdf') : null;
		ref.fulltext = ref.fulltext_status === 'ok';
	}
	project.status = 'fulltext';
	await saveProject(project);
	const count = status => project.references.filter(r => r.fulltext_status === status).length;
	return {
		found: count('ok'),
		missing: missing.length,
		unreadable: count('scanned') + count('unreadable'),
		mismatch: count('mismatch'),
		finder,
		needsManual,
	};
}
