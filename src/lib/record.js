// The check record: what a check produced that has to last, kept as a JSON attachment under the checked paper
// (src/zotero/record.js). The library is the durable, synced place the user owns; the project folder is a local
// workspace shared with agents that can be rebuilt any time. So the record holds:
//   results      the agents' results (latest per citation): another computer, or a rebuilt folder, continues from them
//   human        the user's own verdicts, by citation: only Cite Check writes them, never an agent
//   annotations  what the last write-back created (the note, and the highlights' roles for clicks in the reader)
// Pure helpers; no Zotero.

export const RECORD_FORMAT = 'cite-check-record';
export const RECORD_VERSION = 1;

export function emptyRecord(citingAttachment = null) {
	return { format: RECORD_FORMAT, version: RECORD_VERSION, citing_attachment: citingAttachment, updated_at: null, results: [], human: {}, annotations: null };
}

/** A record read from a file, made safe to use (unknown or broken content gives an empty one). */
export function normalizeRecord(data, citingAttachment = null) {
	if (!data || typeof data !== 'object' || data.format !== RECORD_FORMAT) return emptyRecord(citingAttachment);
	return {
		...emptyRecord(citingAttachment),
		...data,
		// Records of 0.16.0 kept whole result lines: whatever is read goes through the same field list as what is written.
		results: Array.isArray(data.results) ? data.results.filter(r => r && typeof r.cite_id === 'string').map(agentPart) : [],
		human: cleanHuman(data.human),
		annotations: data.annotations && typeof data.annotations === 'object' ? data.annotations : null,
	};
}

// What the record keeps of an agent's result: these fields only, so nothing else an agent or a tool put into a result
// line (local paths, debugging context, request data, anything that claims to be the user's) reaches the library.
// The citing sentence and context are not kept either: the export rebuilds them from the paper.
const RESULT_TEXT = ['cite_id', 'ref', 'input_hash', 'verdict', 'model_verdict', 'content_type', 'intent', 'claim', 'reason',
	'wrong_reference_note', 'model', 'prompt_version', 'created_at'];
const RESULT_FLAGS = ['wrong_reference', 'injection_suspect'];
const MAX_TEXT = 4000;
const text = v => (v == null ? undefined : String(v).slice(0, MAX_TEXT));

/** An agent's result reduced to the fields the record keeps (no human fields: those are the user's, kept apart). */
export function agentPart(row) {
	const out = {};
	for (const f of RESULT_TEXT) {
		const v = text(row?.[f]);
		if (v !== undefined) out[f] = v;
	}
	for (const f of RESULT_FLAGS) if (row?.[f] === true) out[f] = true;
	if (Array.isArray(row?.evidence)) {
		out.evidence = row.evidence.slice(0, 10).map(e => ({
			attachment_key: e?.attachment_key == null ? null : String(e.attachment_key).slice(0, 16),
			page: Number.isInteger(e?.page) ? e.page : null,
			quote: String(e?.quote ?? '').slice(0, MAX_TEXT),
			matched: e?.matched === true,
		}));
	}
	return out;
}

const time = r => Date.parse(r?.created_at || '') || 0;

/**
 * The latest result per citation from the record and the workspace (results.jsonl, where agents append; a later line
 * wins there). On equal times the workspace wins. Human fields are dropped: in the workspace they are not the user's.
 * @param {object[]} recordRows
 * @param {object[]} workspaceRows
 * @param {Set<string>|null} [keep] cite_ids to keep (the current citations); null keeps all
 */
export function mergeResultRows(recordRows, workspaceRows, keep = null) {
	const byId = new Map();
	for (const r of recordRows || []) byId.set(r.cite_id, agentPart(r));
	const latestWs = new Map();
	for (const r of workspaceRows || []) latestWs.set(r.cite_id, r);
	for (const r of latestWs.values()) {
		const old = byId.get(r.cite_id);
		if (!old || time(r) >= time(old)) byId.set(r.cite_id, agentPart(r));
	}
	return [...byId.values()].filter(r => !keep || keep.has(r.cite_id));
}

/** Record results the workspace lacks or has only older ones of (to append to results.jsonl when exporting). */
export function rowsToSeed(workspaceRows, recordRows) {
	const latestWs = new Map();
	for (const r of workspaceRows || []) latestWs.set(r.cite_id, r);
	return (recordRows || []).filter((r) => {
		const ws = latestWs.get(r.cite_id);
		return !ws || time(r) > time(ws);
	});
}

/**
 * Results with the user's verdicts on them: a human verdict applies to the input it was given on (input_hash);
 * for changed input it is shown as human_previous, never applied.
 * @param {object[]} rows agent results
 * @param {Record<string, { input_hash: string, verdict: string, note?: string|null, at?: string|null }>} human
 */
export function withHuman(rows, human) {
	return (rows || []).map((r) => {
		const out = agentPart(r);
		const h = human?.[r.cite_id];
		out.human_verdict = null;
		out.human_note = null;
		if (h && h.verdict) {
			if (h.input_hash === r.input_hash) {
				out.human_verdict = h.verdict;
				out.human_note = h.note ?? null;
				if (h.at) out.human_at = h.at;
			}
			else out.human_previous = { verdict: h.verdict, note: h.note ?? null, at: h.at ?? null };
		}
		return out;
	});
}

/** The user's verdicts: by cite_id, these fields only. */
export function cleanHuman(human) {
	const out = {};
	if (!human || typeof human !== 'object') return out;
	for (const [id, h] of Object.entries(human)) {
		if (!h || typeof h !== 'object' || !h.verdict) continue;
		out[id] = { input_hash: String(h.input_hash ?? ''), verdict: String(h.verdict).slice(0, 40), note: h.note == null ? null : String(h.note).slice(0, 4000), at: h.at == null ? null : String(h.at).slice(0, 40) };
	}
	return out;
}

/** Human verdicts of an older version, from results.jsonl rows (taken over once, when the record is created). */
export function humanFromRows(rows) {
	const out = {};
	for (const r of rows || []) {
		if (r.human_verdict && r.input_hash) out[r.cite_id] = { input_hash: r.input_hash, verdict: r.human_verdict, note: r.human_note ?? null, at: r.human_at ?? null };
		else if (!r.human_verdict) delete out[r.cite_id];
	}
	return out;
}

/**
 * The highlights a Cite Check annotation note links (Zotero's note markup: data-annotation spans carry the
 * annotation's key and its attachment's URI). The note is the index of what a write-back created: it is saved in the
 * same transaction as the highlights, syncs with them, and only Cite Check writes it.
 * @returns {{ key: string, attachmentKey: string|null }[]}
 */
export function noteAnnotationRefs(html) {
	const out = [];
	const seen = new Set();
	for (const m of String(html || '').matchAll(/data-annotation="([^"]+)"/g)) {
		let data;
		try {
			data = JSON.parse(decodeURIComponent(m[1]));
		}
		catch {
			continue;
		}
		const key = String(data?.annotationKey || '');
		if (!/^[A-Z0-9]{8}$/.test(key) || seen.has(key)) continue;
		seen.add(key);
		const uri = String(data.attachmentURI || '');
		const am = /\/items\/([A-Z0-9]{8})$/.exec(uri);
		out.push({ key, attachmentKey: am ? am[1] : null });
	}
	return out;
}

/**
 * A navigation map of an older version (annotations.json in the project folder), kept only for highlights the
 * annotation note links (the note is trusted, the folder is not).
 */
export function legacyMap(map, noteKeys) {
	if (!map || typeof map !== 'object') return null;
	const ok = new Set(noteKeys);
	const pick = obj => Object.fromEntries(Object.entries(obj || {}).filter(([k]) => ok.has(k)));
	return { citing: pick(map.citing), evidence: pick(map.evidence), by_cite: map.by_cite && typeof map.by_cite === 'object' ? map.by_cite : {} };
}
