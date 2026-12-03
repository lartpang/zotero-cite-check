// F7: writes the check results back into Zotero, and keeps what has to last in the check record under the paper.
//   - a highlight per citation place in the citing PDF (markers left out), coloured by verdict
//   - a highlight per verified evidence quote in the cited PDFs; its comment carries no text of the paper (that stays
//     with the paper: the record lists the places, the reader shows them on a click)
//   - the annotation note: a child note of the citing paper that walks through every citation, linking the
//     highlights in both PDFs and the cited items (Zotero's own note markup, as "Add Note from Annotations" makes)
// The note is also the index of what a write-back created: every new highlight is linked in it, it is saved in the
// same transaction as they are, it syncs with them, and only Cite Check writes it. Writing again replaces the items
// the previous note links (still own-tagged, on the attachment the link names) and nothing else: other projects'
// highlights on the same PDF and the user's own annotations stay. Replacing is one transaction.
import { OWN_TAG } from '../constants.js';
import {
	citingComment, effectiveVerdict, evidenceComment, evidenceHighlight, groupVerdict, noteBody, ocrNote, sortIndex, verdictColor,
} from '../lib/annotate.js';
import { CITATIONS_FILE } from '../lib/manifest.js';
import { agentPart, noteAnnotationRefs } from '../lib/record.js';
import { projectDir, saveProject } from './project.js';
import { forgetWaitingHuman, paperOfProject, projectResults, readRecord, recordItem, saveRecord } from './record.js';
import { readDocument } from './sdt.js';
import { resultLabels } from './language.js';
import { parseJSONL } from '../lib/analysis.js';
import { publicReferenceText } from '../lib/match.js';

/** annotations.json of versions before 0.16 (its content moved into the record); removed when found. */
export const LEGACY_MAP_FILE = 'annotations.json';

async function readJSONL(path) {
	return (await IOUtils.exists(path)) ? parseJSONL(await IOUtils.readUTF8(path)).rows : [];
}

async function readJSON(path, fallback) {
	return (await IOUtils.exists(path)) ? IOUtils.readJSON(path) : fallback;
}

/** Current results by cite_id (a result whose input_hash no longer matches its citation is ignored). */
function currentResults(citations, results) {
	const latest = new Map();
	for (const r of results) latest.set(r.cite_id, r);
	const out = new Map();
	for (const c of citations) {
		const r = latest.get(c.cite_id);
		if (r && r.input_hash === c.input_hash) out.set(c.cite_id, r);
	}
	return out;
}

/** A new item with its key chosen now (as Zotero does for annotations from JSON: key, then loadPrimaryData). */
async function newItemWithKey(type, libraryID) {
	const item = new Zotero.Item(type);
	item.libraryID = libraryID;
	item.key = Zotero.DataObjectUtilities.generateKey();
	await item.loadPrimaryData();
	return item;
}

/** A highlight, not saved yet, with its key already chosen (so the note can link it before it exists). */
async function buildHighlight(attachment, { highlight, comment, color, pageHeight }) {
	const position = { pageIndex: highlight.page_index, rects: highlight.rects };
	if (highlight.next_rects) position.nextPageRects = highlight.next_rects;
	const a = await newItemWithKey('annotation', attachment.libraryID);
	a.parentID = attachment.id;
	a.annotationType = 'highlight';
	a.annotationText = highlight.text;
	a.annotationComment = comment;
	a.annotationColor = color;
	a.annotationPageLabel = String(highlight.page_index + 1);
	a.annotationSortIndex = sortIndex(highlight.page_index, highlight.rects, pageHeight);
	a.annotationPosition = JSON.stringify(position);
	a.addTag(OWN_TAG);
	return a;
}

// One write-back, clearing or human verdict at a time per project (they all write the record).
const locks = new Map();
function serialized(projectId, fn) {
	const run = (locks.get(projectId) || Promise.resolve()).catch(() => {}).then(fn);
	locks.set(projectId, run);
	run.catch(() => {}).finally(() => {
		if (locks.get(projectId) === run) locks.delete(projectId);
	});
	return run;
}

/**
 * What the previous write-back created: the notes the record names (the current one, and old ones a run was replacing
 * when it was interrupted; for a project of an older version, the note in project.json), each still an own-tagged
 * note under this paper, and the highlights those notes link, each still own-tagged and on the attachment the link
 * names. Nothing is found by tag alone.
 * @returns {Zotero.Item[]}
 */
function previousItems(project, paper, record) {
	if (!paper) return [];
	const libraryID = project.library_id;
	const noteKeys = record.annotations
		? [record.annotations.note, ...(record.annotations.previous_notes || [])]
		: [project.annotations?.note];
	const out = new Map();
	for (const key of noteKeys.filter(Boolean)) {
		const note = Zotero.Items.getByLibraryAndKey(libraryID, key);
		if (!note || !note.isNote() || !note.hasTag(OWN_TAG) || note.parentItem?.key !== paper.key) continue;
		out.set(note.id, note);
		for (const { key: k, attachmentKey } of noteAnnotationRefs(note.getNote())) {
			const a = Zotero.Items.getByLibraryAndKey(libraryID, k);
			if (!a || !a.isAnnotation() || !a.hasTag(OWN_TAG)) continue;
			if (attachmentKey && a.parentItem?.key !== attachmentKey) continue;
			out.set(a.id, a);
		}
	}
	return [...out.values()];
}

// ---------- Zotero note markup (as Zotero.EditorInstanceUtilities.serializeAnnotations writes it) ----------

const escHTML = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

function noteFormatter() {
	const citationItems = [];
	const citationItemOf = (item, locator) => {
		const uris = [Zotero.URI.getItemURI(item)];
		if (!citationItems.some(c => c.uris[0] === uris[0])) citationItems.push({ uris, itemData: Zotero.Utilities.Item.itemToCSLJSON(item) });
		return locator ? { uris, locator } : { uris };
	};
	return {
		citationItems,
		citation(item, locator) {
			if (!item) return '';
			const citation = { citationItems: [citationItemOf(item, locator)], properties: {} };
			const withData = JSON.parse(JSON.stringify(citation));
			withData.citationItems[0].itemData = Zotero.Utilities.Item.itemToCSLJSON(item);
			const formatted = Zotero.EditorInstanceUtilities.formatCitation(withData);
			return `<span class="citation" data-citation="${encodeURIComponent(JSON.stringify(citation))}">${formatted}</span>`;
		},
		/** @param {{ annotation: Zotero.Item, attachment: Zotero.Item, parent: Zotero.Item|null }} ref */
		highlight({ annotation, attachment, parent }) {
			const stored = {
				attachmentURI: Zotero.URI.getItemURI(attachment),
				annotationKey: annotation.key,
				color: annotation.annotationColor,
				pageLabel: annotation.annotationPageLabel,
				position: JSON.parse(annotation.annotationPosition),
			};
			if (parent) stored.citationItem = citationItemOf(parent, annotation.annotationPageLabel);
			return `<span class="highlight" data-annotation="${encodeURIComponent(JSON.stringify(stored))}">“${escHTML(annotation.annotationText)}”</span>`;
		},
	};
}

/**
 * @param {object} project
 * @param {{ onProgress?: (p: { done: number, total: number }) => void }} [options]
 * @returns {Promise<{ citing: number, evidence: number, missingEvidence: number, note: Zotero.Item, record: object }>}
 */
export function writeBack(project, options = {}) {
	return serialized(project.project_id, () => replaceAnnotations(project, options));
}

async function replaceAnnotations(project, { onProgress } = {}) {
	const libraryID = project.library_id;
	const dir = projectDir(project.project_id);
	const citations = await readJSONL(PathUtils.join(dir, CITATIONS_FILE));
	if (!citations.length) throw new Error('no citations: export the project first');
	if (!citations.some(c => c.highlight)) throw new Error('this export is too old for annotations: click “Export for Checking” again');
	// Results: the record's and the workspace's, with the user's verdicts from the record.
	const { record, rows } = await projectResults(project);
	const results = currentResults(citations, rows);
	if (!results.size) throw new Error('no results yet: run the check first');
	const manifest = await readJSON(PathUtils.join(dir, 'manifest.json'), { references: [] });
	const refsByKey = new Map((manifest.references || []).map(r => [String(r.ref), r]));
	const citingAttachment = Zotero.Items.getByLibraryAndKey(libraryID, project.citing_attachment);
	const paper = citingAttachment && citingAttachment.parentItem;
	if (!citingAttachment || !paper) throw new Error('the citing PDF is no longer in the library');
	const citingTitle = project.short_title || paper.getDisplayTitle();

	// Labels in the result language (setting; by default Zotero's interface language).
	const L = resultLabels();
	const previous = previousItems(project, paper, record);

	// Everything is read and prepared before anything in the library changes.
	const citingDoc = await readDocument(citingAttachment.id);
	const created = [];
	const docs = new Map();
	const docOf = async (attachment) => {
		if (!docs.has(attachment.id)) docs.set(attachment.id, await readDocument(attachment.id).catch(() => null));
		return docs.get(attachment.id);
	};

	// Citation places in reading order.
	const groups = new Map();
	for (const c of citations) {
		if (!groups.has(c.group)) groups.set(c.group, []);
		groups.get(c.group).push(c);
	}
	const map = { citing: {}, evidence: {}, by_cite: {} };
	const writtenAt = new Date().toISOString();
	const places = [];
	const evidenceSpecs = new Map(); // attachment key + page + quote → { attachment, highlight, uses: [...] }
	let missingEvidence = 0;
	let done = 0;
	for (const [group, cites] of groups) {
		const entries = cites.map(c => ({ cite: c, ref: c.ref, result: results.get(c.cite_id) || null }));
		const verdict = groupVerdict(entries.map(e => effectiveVerdict(e.result)));
		onProgress?.({ done: ++done, total: groups.size });
		if (!verdict) continue;
		const head = cites[0];
		let citingRef = null;
		if (head.highlight) {
			const annotation = await buildHighlight(citingAttachment, {
				highlight: head.highlight,
				comment: citingComment(entries.filter(e => e.result), L) + (citingDoc.source === 'mineru' ? ocrNote(L) : ''),
				color: verdictColor(verdict),
				pageHeight: citingDoc.heights[head.highlight.page_index],
			});
			created.push(annotation);
			map.citing[annotation.key] = { group, cite_ids: cites.map(c => c.cite_id) };
			citingRef = { annotation, attachment: citingAttachment, parent: paper };
		}
		const place = { page: head.page, refs: cites.map(c => c.ref), citing: citingRef, entries: [] };
		for (const e of entries) {
			const c = e.cite;
			const ref = refsByKey.get(String(c.ref)) || {};
			const item = c.item_key ? Zotero.Items.getByLibraryAndKey(libraryID, c.item_key) : null;
			const attachment = c.attachment_key ? Zotero.Items.getByLibraryAndKey(libraryID, c.attachment_key) : null;
			const entry = { ref: c.ref, result: e.result, item, evidence: [], label: publicReferenceText(ref.text || ref.title || '') };
			place.entries.push(entry);
			map.by_cite[c.cite_id] = { citing: citingRef ? citingRef.annotation.key : null, evidence: [], attachment_key: c.attachment_key || null };
			if (!e.result || !attachment) continue;
			for (const ev of (e.result.evidence || []).filter(x => x.matched)) {
				const id = `${attachment.key}|${ev.page}|${ev.quote}`;
				let spec = evidenceSpecs.get(id);
				if (!spec) {
					const doc = await docOf(attachment);
					const highlight = doc ? evidenceHighlight(doc.pages, ev.quote, ev.page) : null;
					if (!highlight) {
						missingEvidence++;
						continue;
					}
					spec = { attachment, highlight, pageHeight: doc.heights[highlight.page_index], source: doc.source, uses: [] };
					evidenceSpecs.set(id, spec);
				}
				spec.uses.push({ cite: c, ref: c.ref, page: c.page, text: c.highlight?.text || c.sentence, result: e.result, entry });
			}
		}
		places.push(place);
	}

	// Evidence highlights, once per quote, coloured by the verdict of the citations that use them.
	for (const spec of evidenceSpecs.values()) {
		const annotation = await buildHighlight(spec.attachment, {
			highlight: spec.highlight,
			comment: evidenceComment(spec.uses, L) + (spec.source === 'mineru' ? ocrNote(L) : ''),
			color: verdictColor(groupVerdict(spec.uses.map(u => effectiveVerdict(u.result)))),
			pageHeight: spec.pageHeight,
		});
		created.push(annotation);
		// What a click on the evidence lists (the citing places); kept in the record, under the paper, never on the
		// cited PDF: the paper's sentences stay with the paper.
		map.evidence[annotation.key] = {
			cite_ids: spec.uses.map(u => u.cite.cite_id),
			attachment_key: spec.attachment.key,
			uses: spec.uses.map(u => ({ cite_id: u.cite.cite_id, ref: u.ref, page: u.page, text: u.text })),
		};
		const parent = spec.attachment.parentItem || null;
		for (const u of spec.uses) {
			u.entry.evidence.push({ annotation, attachment: spec.attachment, parent, pageLabel: annotation.annotationPageLabel });
			map.by_cite[u.cite.cite_id].evidence.push(annotation.key);
		}
	}

	// The annotation note.
	const fmt = noteFormatter();
	const body = noteBody({ title: citingTitle, places }, {
		highlight: ref => fmt.highlight(ref),
		citation: (item, locator) => fmt.citation(item, locator),
	}, L);
	const note = await newItemWithKey('note', libraryID);
	note.parentID = paper.id;
	note.setNote(`<div data-citation-items="${encodeURIComponent(JSON.stringify(fmt.citationItems))}" data-schema-version="9">${body}</div>`);
	note.addTag(OWN_TAG);
	created.push(note);
	// The note is the index of what this write-back created: it must link every new highlight.
	const linked = new Set(noteAnnotationRefs(note.getNote()).map(r => r.key));
	if (created.some(i => i.isAnnotation() && !linked.has(i.key))) throw new Error('internal: the annotation note does not link every highlight');

	// The record names the new note (and the old ones until they are gone) before the library changes, then one
	// transaction replaces the old items with the new: whatever is interrupted, the next run finds both.
	const previousNotes = previous.filter(i => i.isNote()).map(i => i.key);
	record.results = rows.map(agentPart);
	record.annotations = { written_at: writtenAt, note: note.key, previous_notes: previousNotes, map };
	await saveRecord(paper, record, project.project_id);
	await Zotero.DB.executeTransaction(async () => {
		for (const item of previous) await item.erase();
		for (const item of created) await item.save({ skipSelect: true });
	});
	record.annotations.previous_notes = [];
	await saveRecord(paper, record, project.project_id);
	await IOUtils.remove(PathUtils.join(dir, LEGACY_MAP_FILE), { ignoreAbsent: true });
	project.annotations = {
		written_at: writtenAt,
		citing: Object.keys(map.citing).length,
		evidence: Object.keys(map.evidence).length,
		note: note.key,
	};
	await saveProject(project);
	return { citing: project.annotations.citing, evidence: project.annotations.evidence, missingEvidence, note, record };
}

/**
 * F8: the user's verdict for one citation, kept in the record under the paper (never in the project folder, which
 * agents write). It holds for the input it was given on.
 * @param {string|null} verdict null removes the human verdict
 */
export function setHumanVerdict(project, citeID, verdict, note = null) {
	return serialized(project.project_id, async () => {
		const { paper, record, rows } = await projectResults(project);
		if (!paper) throw new Error('the paper is no longer in the library');
		const row = rows.find(r => r.cite_id === citeID);
		if (!row) throw new Error(`no result for ${citeID}`);
		record.results = rows.map(agentPart);
		if (verdict) record.human[citeID] = { input_hash: row.input_hash, verdict, note: note || null, at: new Date().toISOString() };
		else delete record.human[citeID];
		await saveRecord(paper, record, project.project_id);
	});
}

/** Removes everything the write-back created for this project (highlights in both PDFs, the note); the record stays. */
export function clearAnnotations(project) {
	return serialized(project.project_id, async () => {
		const paper = paperOfProject(project);
		const { item, record } = paper ? await readRecord(paper, project.citing_attachment) : { item: null, record: null };
		const previous = record ? previousItems(project, paper, record) : [];
		if (previous.length) {
			await Zotero.DB.executeTransaction(async () => {
				for (const i of previous) await i.erase();
			});
		}
		if (item && record.annotations) {
			record.annotations = null;
			await saveRecord(paper, record);
		}
		await IOUtils.remove(PathUtils.join(projectDir(project.project_id), LEGACY_MAP_FILE), { ignoreAbsent: true });
		project.annotations = null;
		await saveProject(project);
	});
}

/** Removes the record (deleting the project: results and human verdicts go with it). */
export function removeRecord(project) {
	return serialized(project.project_id, async () => {
		const item = recordItem(paperOfProject(project));
		if (item) await item.eraseTx();
		forgetWaitingHuman(project.project_id);
	});
}
