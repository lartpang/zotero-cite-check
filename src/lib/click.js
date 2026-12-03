// Pure decision for a click that selected annotations in the citing paper (from the view's _onSelectAnnotations).

/**
 * Whether Cite Check should open the cited source for this selection.
 * - Only a single annotation created by Cite Check (its key is in `ownKeys`).
 * - Not with Alt/Option held: that keeps Zotero's own behaviour, as in Ref Peek.
 * - Not when the click is also on a link or citation: Zotero follows the link on pointer-up anyway (and Ref Peek
 *   turns that into its side-pane peek), so opening the cited source too would act twice on one click.
 * @param {{ ids: string[], ownKeys: Set<string>|Map<string, any>|string[], altKey?: boolean, onLink?: boolean }} input
 * @returns {string|null} the annotation key to act on, or null
 */
export function annotationToOpen({ ids, ownKeys, altKey = false, onLink = false }) {
	if (!Array.isArray(ids) || ids.length !== 1 || altKey || onLink) return null;
	// A Set or a Map of keys (anything with has()), or a list.
	const own = ownKeys && typeof ownKeys.has === 'function' ? ownKeys : new Set(ownKeys || []);
	return own.has(ids[0]) ? ids[0] : null;
}

/**
 * What clicking one of Cite Check's highlights in the citing paper opens: the cited PDF at the first evidence highlight
 * of the place's citations; without evidence, the first cited PDF there is; with no PDF at all, nothing (the comment
 * says why). Evidence highlights in cited PDFs open no PDF: one quote can serve several places, so a click lists them
 * (evidencePlaces).
 * @param {string} key annotation key
 * @param {{ citing: object, by_cite: object }} map
 * @returns {{ attachment_key: string, annotation: string|null }|null}
 */
export function clickTarget(key, map) {
	const citing = map && map.citing && map.citing[key];
	if (!citing) return null;
	const cites = (citing.cite_ids || []).map(id => map.by_cite?.[id]).filter(Boolean);
	const withEvidence = cites.find(c => c.evidence && c.evidence.length && c.attachment_key);
	if (withEvidence) return { attachment_key: withEvidence.attachment_key, annotation: withEvidence.evidence[0] };
	const withPdf = cites.find(c => c.attachment_key);
	return withPdf ? { attachment_key: withPdf.attachment_key, annotation: null } : null;
}

/**
 * What a click on one of Cite Check's evidence highlights lists: the places of the checked paper that use this
 * passage, each with its result. Built from the check record (it keeps the places; the highlight's comment does not,
 * so the paper's text never sits on the cited PDF).
 * @param {string} key annotation key
 * @param {{ map: object, results: object[] }} input map: the record's annotation map; results: with human verdicts
 * @returns {{ cite_id: string, ref: string, page: number|null, text: string, verdict: string|null, model: string|null,
 *   human: boolean, claim: string, reason: string, note: string, citing: string|null }[]|null} null: not evidence
 */
export function evidencePlaces(key, { map, results }) {
	const entry = map?.evidence?.[key];
	if (!entry) return null;
	const byId = new Map((results || []).map(r => [r.cite_id, r]));
	const uses = Array.isArray(entry.uses) && entry.uses.length
		? entry.uses
		: (entry.cite_ids || []).map(id => ({ cite_id: id, ref: byId.get(id)?.ref ?? '?', page: null, text: '' }));
	return uses.map((u) => {
		const r = byId.get(u.cite_id) || {};
		return {
			cite_id: u.cite_id,
			ref: String(u.ref ?? r.ref ?? '?'),
			page: u.page ?? null,
			text: String(u.text || ''),
			verdict: r.human_verdict || r.verdict || null,
			model: r.human_verdict ? r.verdict || null : null,
			human: !!r.human_verdict,
			claim: String(r.claim || ''),
			reason: String(r.reason || ''),
			note: String(r.human_note || ''),
			citing: map.by_cite?.[u.cite_id]?.citing || null,
		};
	});
}
