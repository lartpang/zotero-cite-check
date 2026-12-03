// Item pane section layout: three steps each with its button, the not-found box, one line per reference; the
// secondary actions are header buttons whose icons exist.
import { renderProject } from '../../src/ui/section.js';
import { showEvidencePanel } from '../../src/ui/evidence-panel.js';

describe('item pane section', function () {
	const project = {
		project_id: 'p_1_X', citation_style: 'numeric',
		references: [
			{ ref: '1', status: 'unresolved', text: 'C. Bosco, Preface, 2025.', reason: 'not found' },
			{ ref: '2', status: 'existing', item_key: 'A', title: 'A title', fulltext: true, fulltext_status: 'ok' },
			{ ref: '3', status: 'new', item_key: 'B', title: 'B title', fulltext: false, fulltext_status: 'scanned' },
		],
		citations: { citations: 4, places: 3, cited: 2, references: 3, not_checkable: 1, uncited: ['1'] },
	};

	it('renders the steps with their buttons and a compact list', async function () {
		const doc = Zotero.getMainWindow().document;
		const body = doc.createElement('div');
		const calls = [];
		const actions = new Proxy({}, { get: (_, name) => (name === 'runningJob' ? () => null : (...args) => calls.push(name)) });
		renderProject(doc, body, project, actions);
		const steps = body.querySelectorAll('.cite-check-step');
		assert.lengthOf(steps, 4, 'references, full text, citations, check');
		assert.deepEqual([...steps].map(s => s.querySelector('button')?.dataset.l10nId ?? null),
			['cite-check-button-import-window', 'cite-check-button-fulltext', null, 'cite-check-button-claude']);
		steps[3].querySelector('button').click();
		assert.deepEqual(calls.filter(c => !['agentLabel', 'runningJob', 'mcpAccess'].includes(c)), ['copyClaudeCommand'], 'Start Check exports and copies the command');
		assert.equal(JSON.parse(steps[2].querySelector('[data-l10n-id="cite-check-step-citations-detail"]').dataset.l10nArgs).uncited, 1);
		assert.isOk(body.querySelector('.cite-check-unresolved'));
		const rows = body.querySelectorAll('tr.cite-check-ref');
		assert.deepEqual([...rows].map(r => r.cells[1].textContent), ['!', '✓', '+']);
		assert.match(rows[2].cells[2].textContent, /^⚠️ B title/);
	});

	it('shows the check step with its progress after the export', function () {
		const doc = Zotero.getMainWindow().document;
		const body = doc.createElement('div');
		const calls = [];
		const actions = new Proxy({}, { get: (_, name) => (name === 'runningJob' ? () => null : (...args) => calls.push(name)) });
		renderProject(doc, body, project, actions, { total: 4, done: 3, pending: 1, human: 2, agree: 1, wrongReference: 1, counts: { 支持: 2, 未找到证据: 1 } });
		const steps = body.querySelectorAll('.cite-check-step');
		assert.lengthOf(steps, 5, 'with results: the annotation step too');
		assert.equal(steps[4].querySelector('button').dataset.l10nId, 'cite-check-button-annotate');
		const buttons = steps[3].querySelectorAll('button');
		assert.deepEqual([...buttons].map(b => b.dataset.l10nId), ['cite-check-button-claude']);
		buttons[0].click();
		assert.deepEqual(calls.filter(c => !['agentLabel', 'runningJob', 'mcpAccess'].includes(c)), ['copyClaudeCommand']);
		assert.deepInclude(JSON.parse(steps[3].querySelector('[data-l10n-id="cite-check-step-check-detail"]').dataset.l10nArgs), { done: 3, supported: 2, noEvidence: 1, human: 2, agree: 1, wrongReference: 1 });
	});

	it('opens the project to agents on the Zotero MCP server only by its own switch', function () {
		const doc = Zotero.getMainWindow().document;
		const body = doc.createElement('div');
		const set = [];
		let allowed = false;
		const actions = {
			mcpAccess: () => ({ enabled: true, allowed, writeAll: false }),
			setMCPAccess: (p, value) => set.push([p.project_id, value]),
		};
		renderProject(doc, body, project, actions);
		const box = body.querySelectorAll('.cite-check-step')[3].querySelector('input[type="checkbox"]');
		assert.isOk(box);
		assert.isFalse(box.checked);
		box.checked = true;
		box.dispatchEvent(new Event('change'));
		assert.deepEqual(set, [['p_1_X', true]]);
		const off = doc.createElement('div');
		renderProject(doc, off, project, { mcpAccess: () => ({ enabled: false }) });
		assert.isNull(off.querySelector('input[type="checkbox"]'), 'no switch while the MCP server is off');
		allowed = true;
	});

	it('says when the annotations are older than the results, and offers to clear them', function () {
		const doc = Zotero.getMainWindow().document;
		const body = doc.createElement('div');
		const written = { written_at: '2026-12-01T00:00:00Z', citing: 2, evidence: 1, note: 'NOTE0001' };
		renderProject(doc, body, { ...project, annotations: written }, {}, { total: 4, done: 3, pending: 1, counts: {}, changedAt: Date.parse('2026-12-02T00:00:00Z') });
		const step = body.querySelectorAll('.cite-check-step')[4];
		assert.isOk(step.querySelector('[data-l10n-id="cite-check-step-annotate-stale"]'));
		assert.deepEqual([...step.querySelectorAll('button')].map(b => b.dataset.l10nId),
			['cite-check-button-annotate-again', 'cite-check-button-note', 'cite-check-button-clear']);
		const fresh = doc.createElement('div');
		renderProject(doc, fresh, { ...project, annotations: written }, {}, { total: 4, done: 3, pending: 1, counts: {}, changedAt: Date.parse('2026-11-30T00:00:00Z') });
		assert.isNull(fresh.querySelector('[data-l10n-id="cite-check-step-annotate-stale"]'));
	});

	it('shows what an agent is doing on the project', function () {
		const doc = Zotero.getMainWindow().document;
		const body = doc.createElement('div');
		renderProject(doc, body, project, { runningJob: () => ({ kind: 'import', progress: { done: 3, total: 9 } }) });
		const box = body.querySelector('.cite-check-agent');
		assert.equal(box.dataset.l10nId, 'cite-check-agent-running');
		assert.deepEqual(JSON.parse(box.dataset.l10nArgs), { kind: 'import', done: 3, total: 9 });
	});

	it('shows "not exported yet" before the export', function () {
		const doc = Zotero.getMainWindow().document;
		const body = doc.createElement('div');
		renderProject(doc, body, { ...project, citations: null }, {});
		assert.isOk(body.querySelector('[data-l10n-id="cite-check-step-citations-none"]'));
	});

	it('header button icons exist', async function () {
		for (const name of ['refresh', 'folder-open']) {
			const text = await Zotero.File.getContentsFromURLAsync(`chrome://zotero/skin/16/universal/${name}.svg`);
			assert.include(text, '<svg');
		}
	});

	it('lists the places that use an evidence passage, each opening the paper there', function () {
		const win = Zotero.getMainWindow();
		const opened = [];
		const places = [
			{ cite_id: 'a', ref: '3', page: 2, text: 'A sentence of the paper.', verdict: '部分支持', model: '支持', human: true, claim: 'C', reason: 'R', note: 'mine', citing: 'CITE0001' },
			{ cite_id: 'b', ref: '3', page: 5, text: '', verdict: null, model: null, human: false, claim: '', reason: '', note: '', citing: null },
		];
		const panel = showEvidencePanel(win, { screenX: 200, screenY: 200 }, {
			title: 'T', places, str: (id, args) => `${id}${args ? JSON.stringify(args) : ''}`, verdictName: v => `V(${v})`, open: p => opened.push(p.cite_id),
		});
		try {
			assert.equal(win.document.getElementById('cite-check-evidence-panel'), panel);
			const text = panel.textContent;
			assert.include(text, 'cite-check-evidence-place-human');
			assert.include(text, 'A sentence of the paper.');
			assert.include(text, 'cite-check-evidence-not-checked');
			const buttons = panel.querySelectorAll('button');
			assert.lengthOf(buttons, 1, 'only a place with a highlight can be opened');
			buttons[0].click();
			assert.deepEqual(opened, ['a']);
		}
		finally {
			panel.hidePopup();
			panel.remove();
		}
	});
});
