// The list a click on an evidence highlight shows: the places of the checked paper that use this passage, each with
// its verdict, claim and reason, and a button that opens the paper there (read-only preview). Shown on demand from
// the check record and never stored on the cited PDF, so the paper's text stays with the paper.
const HTML = 'http://www.w3.org/1999/xhtml';
const CLIP = 300;
const clip = s => (s.length > CLIP ? `${s.slice(0, CLIP - 1)}…` : s);

/**
 * @param {Window} win the window of the reader (main window for tabs)
 * @param {{ screenX: number, screenY: number }} at
 * @param {{ title: string, places: ReturnType<typeof import('../lib/click.js').evidencePlaces>,
 *   str: (id: string, args?: object) => string, verdictName: (v: string) => string, open: (place: object) => void }} model
 */
export function showEvidencePanel(win, at, { title, places, str, verdictName, open }) {
	const doc = win.document;
	doc.getElementById('cite-check-evidence-panel')?.remove();
	const panel = doc.createXULElement('panel');
	panel.id = 'cite-check-evidence-panel';
	panel.setAttribute('type', 'arrow');
	panel.setAttribute('noautofocus', 'true');
	const box = doc.createElementNS(HTML, 'div');
	box.setAttribute('style', 'max-width:440px;max-height:60vh;overflow:auto;padding:8px 10px;font-size:13px;line-height:1.4;user-select:text');
	const el = (tag, text, style) => {
		const n = doc.createElementNS(HTML, tag);
		if (text) n.textContent = text;
		if (style) n.setAttribute('style', style);
		return n;
	};
	box.append(el('div', str('cite-check-evidence-title', { count: places.length, title }), 'font-weight:600;margin-bottom:6px'));
	for (const p of places) {
		const item = el('div', '', 'border-top:1px solid color-mix(in srgb, currentColor 18%, transparent);padding:6px 0');
		const verdict = p.verdict ? verdictName(p.verdict) : str('cite-check-evidence-not-checked');
		const head = p.human
			? str('cite-check-evidence-place-human', { page: p.page ?? '?', ref: p.ref, verdict, model: p.model ? verdictName(p.model) : '-' })
			: str('cite-check-evidence-place', { page: p.page ?? '?', ref: p.ref, verdict });
		item.append(el('div', head, 'font-weight:600'));
		if (p.text) item.append(el('div', `“${clip(p.text)}”`, 'opacity:.85;margin:2px 0'));
		if (p.claim) item.append(el('div', `${str('cite-check-evidence-claim')} ${clip(p.claim)}`));
		if (p.reason) item.append(el('div', `${str('cite-check-evidence-reason')} ${clip(p.reason)}`));
		if (p.note) item.append(el('div', `${str('cite-check-evidence-note')} ${clip(p.note)}`));
		if (p.citing) {
			const button = el('button', str('cite-check-evidence-open'), 'margin-top:4px');
			button.addEventListener('click', () => {
				panel.hidePopup();
				open(p);
			});
			item.append(button);
		}
		box.append(item);
	}
	panel.append(box);
	panel.addEventListener('popuphidden', () => panel.remove(), { once: true });
	(doc.getElementById('mainPopupSet') || doc.documentElement).append(panel);
	panel.openPopupAtScreen(at.screenX, at.screenY, false);
	return panel;
}
