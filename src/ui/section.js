// Item pane section (official Zotero.ItemPaneManager API): the three steps of a project (references, full text,
// citations) each with its button, the not-found references, and the reference list. "Parse again" and "Show project
// files" are header buttons (sectionButtons), so the body fits narrow panes. Shown for papers that have a check project.
import { ADDON_ID } from '../constants.js';
import { paperOf } from '../commands.js';
import { loadAnalysis } from '../zotero/export.js';
import { loadProject } from '../zotero/project.js';

const STATUS_ORDER = ['existing', 'new', 'unresolved'];

function el(doc, tag, props = {}, children = []) {
	const node = doc.createElement(tag);
	for (const [k, v] of Object.entries(props)) {
		if (k === 'style') node.setAttribute('style', v);
		else if (k === 'l10n') {
			node.dataset.l10nId = v.id;
			if (v.args) node.dataset.l10nArgs = JSON.stringify(v.args);
		}
		else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
		else node[k] = v;
	}
	for (const c of children) node.append(c);
	return node;
}

const BAD = new Set(['unresolved', 'cancelled']);
const UNREADABLE = new Set(['scanned', 'unreadable']);
const MISMATCH = 'mismatch';
const STATUS_MARK = { existing: '✓', new: '+', unresolved: '!', cancelled: '–' };
const ORANGE_BG = 'background:color-mix(in srgb, #f59e0b 14%, transparent)';

/** One workflow step: a label and its counts (wrapping freely), then the step's button on a line of its own. */
function step(doc, labelID, detail, button) {
	return el(doc, 'div', {
		className: 'cite-check-step',
		style: 'padding:4px 0 6px;border-bottom:1px solid var(--fill-quinary, rgba(128,128,128,.2));overflow-wrap:anywhere',
	}, [
		el(doc, 'div', {}, [
			el(doc, 'span', { style: 'font-weight:600;margin-inline-end:6px', l10n: { id: labelID } }),
			detail,
		]),
		...(button ? [el(doc, 'button', { ...button, style: 'margin-top:4px' })] : []),
	]);
}

/** Step 4: the check by Claude Code, with its progress read from results.jsonl. */
function checkStep(doc, project, actions, analysis) {
	const c = (analysis && analysis.counts) || {};
	let detail;
	if (analysis && analysis.done) {
		detail = el(doc, 'span', { l10n: { id: 'cite-check-step-check-detail', args: {
			done: analysis.done, total: analysis.total, supported: c['支持'] || 0, partly: c['部分支持'] || 0,
			unsupported: c['不支持'] || 0, noEvidence: c['未找到证据'] || 0, notCheckable: c['无法核查（缺全文）'] || 0,
			wrongReference: analysis.wrongReference || 0, human: analysis.human || 0, agree: analysis.agree || 0,
		} } });
	}
	else {
		detail = el(doc, 'span', { l10n: { id: 'cite-check-step-check-none', args: { total: analysis ? analysis.total : 0 } }, style: 'opacity:.7' });
	}
	const node = step(doc, 'cite-check-step-check', detail,
		{ l10n: { id: 'cite-check-button-claude', args: { agent: actions.agentLabel ? actions.agentLabel() : 'Claude Code' } }, onclick: () => actions.copyClaudeCommand(project) });
	// The Zotero MCP server (agents in other clients): this project is open to them only when the user says so here.
	const access = actions.mcpAccess ? actions.mcpAccess(project) : null;
	if (access && access.enabled) {
		const box = el(doc, 'input', { type: 'checkbox', checked: access.allowed || access.writeAll, disabled: access.writeAll });
		box.addEventListener('change', () => actions.setMCPAccess(project, box.checked));
		node.append(el(doc, 'label', { style: 'display:flex;gap:4px;align-items:flex-start;margin-top:4px;font-size:.92em' }, [
			box,
			el(doc, 'span', { l10n: { id: access.writeAll ? 'cite-check-step-check-mcp-all' : 'cite-check-step-check-mcp' } }),
		]));
	}
	return node;
}

/** Step 5: the results as highlights in both PDFs and the annotation note; says when they are out of date. */
function annotateStep(doc, project, actions, analysis) {
	const a = project.annotations;
	const stale = !!(a && analysis.changedAt && analysis.changedAt > Date.parse(a.written_at) + 1000);
	const detail = a
		? el(doc, 'span', {}, [
			el(doc, 'span', { l10n: { id: 'cite-check-step-annotate-detail', args: { citing: a.citing, evidence: a.evidence } } }),
			...(stale ? [el(doc, 'div', { l10n: { id: 'cite-check-step-annotate-stale' }, style: 'color:#d97706;font-weight:600' })] : []),
		])
		: el(doc, 'span', { l10n: { id: 'cite-check-step-annotate-none' }, style: 'opacity:.7' });
	const node = step(doc, 'cite-check-step-annotate', detail,
		{ l10n: { id: a ? 'cite-check-button-annotate-again' : 'cite-check-button-annotate' }, onclick: () => actions.writeAnnotations(project) });
	const more = [];
	if (a && a.note) more.push(el(doc, 'button', { l10n: { id: 'cite-check-button-note' }, onclick: () => actions.openAnnotationNote(project) }));
	if (a) more.push(el(doc, 'button', { l10n: { id: 'cite-check-button-clear' }, onclick: () => actions.clearAnnotations(project) }));
	for (const b of more) {
		b.style.marginTop = '4px';
		b.style.marginInlineStart = '6px';
		node.append(b);
	}
	return node;
}

/** Renders the project into `body` (HTML div in the item pane). Exported for tests. */
export function renderProject(doc, body, project, actions, analysis = null) {
	const refs = project.references || [];
	const counts = Object.fromEntries(STATUS_ORDER.map(s => [s, refs.filter(r => r.status === s).length]));
	const withPdf = refs.filter(r => r.fulltext).length;
	const unreadable = refs.filter(r => UNREADABLE.has(r.fulltext_status)).length;
	const mismatch = refs.filter(r => r.fulltext_status === MISMATCH).length;
	const linked = refs.filter(r => r.item_key).length;
	const c = project.citations;

	// An agent working on this project (MCP job): what it does, so the person does not start the same step.
	const job = actions.runningJob ? actions.runningJob(project) : null;
	const agentBox = job
		? el(doc, 'div', {
			className: 'cite-check-agent',
			style: 'margin:0 0 6px;padding:6px 8px;border-inline-start:3px solid #2563eb;background:color-mix(in srgb, #3b82f6 12%, transparent);border-radius:4px',
			l10n: { id: 'cite-check-agent-running', args: { kind: job.kind, done: job.progress?.done ?? 0, total: job.progress?.total ?? 0 } },
		})
		: null;
	const steps = el(doc, 'div', { className: 'cite-check-steps', style: 'margin-bottom:6px' }, [
		step(doc, 'cite-check-step-references',
			el(doc, 'span', { l10n: { id: 'cite-check-step-references-detail', args: { total: refs.length, ...counts, style: project.citation_style || 'unknown' } } }),
			{ l10n: { id: 'cite-check-button-import-window' }, onclick: () => actions.openImport(project, 'all') }),
		step(doc, 'cite-check-step-fulltext',
			el(doc, 'span', { l10n: { id: 'cite-check-step-fulltext-detail', args: { found: withPdf, total: linked, unreadable, mismatch } } }),
			{ l10n: { id: 'cite-check-button-fulltext' }, onclick: () => actions.getFulltext(project) }),
		step(doc, 'cite-check-step-citations',
			c
				? el(doc, 'span', { l10n: { id: 'cite-check-step-citations-detail', args: { citations: c.citations, places: c.places, cited: c.cited, references: c.references, notCheckable: c.not_checkable, uncited: (c.uncited || []).length } } })
				: el(doc, 'span', { l10n: { id: 'cite-check-step-citations-none' }, style: 'opacity:.7' }),
			null),
		checkStep(doc, project, actions, analysis),
		...(analysis && analysis.done ? [annotateStep(doc, project, actions, analysis)] : []),
	]);

	// References that were not found or created: listed on their own, so they cannot be missed.
	const unresolved = refs.filter(r => BAD.has(r.status));
	const warning = unresolved.length
		? el(doc, 'div', {
			className: 'cite-check-unresolved',
			style: `margin:6px 0;padding:6px 8px;border-inline-start:3px solid #d97706;${ORANGE_BG};border-radius:4px`,
		}, [
			el(doc, 'div', { style: 'font-weight:600;margin-bottom:4px', l10n: { id: 'cite-check-section-unresolved', args: { count: unresolved.length } } }),
			...unresolved.slice(0, 8).map(r => el(doc, 'div', {
				textContent: `[${r.ref}] ${r.text || ''}`,
				title: r.reason || r.text || '',
				style: 'white-space:nowrap;overflow:hidden;text-overflow:ellipsis',
			})),
			el(doc, 'button', {
				l10n: { id: 'cite-check-button-show-unresolved' },
				style: 'margin-top:4px',
				onclick: () => actions.openImport(project, 'unresolved'),
			}),
		])
		: null;

	// The list: one line per reference (number, status mark, title), the full text in the tooltip.
	const keyWidth = project.citation_style === 'numeric' ? '2.6em' : '7.5em';
	const cell = 'white-space:nowrap;overflow:hidden;text-overflow:ellipsis;padding:1px 4px 1px 0';
	const rows = refs.map((r) => {
		const title = r.title || r.text || '';
		const row = el(doc, 'tr', {
			className: 'cite-check-ref status-' + r.status,
			style: BAD.has(r.status) ? ORANGE_BG : '',
		}, [
			el(doc, 'td', { textContent: r.ref, title: r.ref, style: cell }),
			el(doc, 'td', {
				textContent: STATUS_MARK[r.status] || '?',
				l10n: { id: 'cite-check-status-tip-' + (STATUS_MARK[r.status] ? r.status : 'unresolved') },
				style: cell + ';text-align:center' + (r.status === 'new' ? ';color:#16a34a' : BAD.has(r.status) ? ';color:#d97706' : ';opacity:.6'),
			}),
			el(doc, 'td', {
				textContent: (r.fulltext ? '📄 ' : UNREADABLE.has(r.fulltext_status) ? '⚠️ ' : r.fulltext_status === MISMATCH ? '❓ ' : '') + title,
				title: [title, r.reason].filter(Boolean).join('\n'),
				style: cell,
			}),
		]);
		if (r.item_key) {
			row.style.cursor = 'pointer';
			row.addEventListener('dblclick', () => actions.selectItem(project, r));
		}
		return row;
	});
	const table = el(doc, 'table', { style: 'width:100%;table-layout:fixed;border-collapse:collapse;font-size:0.95em' }, [
		el(doc, 'colgroup', {}, [
			el(doc, 'col', { style: `width:${keyWidth}` }),
			el(doc, 'col', { style: 'width:1.4em' }),
			el(doc, 'col', {}),
		]),
		...rows,
	]);
	const scroller = el(doc, 'div', { style: 'max-height:360px;overflow:auto;margin-top:4px' }, [table]);
	body.replaceChildren(...[agentBox, steps, warning, scroller].filter(Boolean));
	return counts;
}

async function withProject(item, fn) {
	const paper = item && paperOf(item);
	const project = paper && await loadProject(paper.libraryID, paper.key, { mismatch: 'ignore' });
	if (project) fn(project);
}

/** Registers the section; returns its pane ID (or false). */
export function registerSection(addon, actions) {
	return Zotero.ItemPaneManager.registerSection({
		paneID: 'cite-check-project',
		pluginID: ADDON_ID,
		header: { l10nID: 'cite-check-section-header', icon: addon.rootURI + 'icon.svg' },
		sidenav: { l10nID: 'cite-check-section-sidenav', icon: addon.rootURI + 'icon.svg' },
		sectionButtons: [
			{
				type: 'reparse',
				icon: 'chrome://zotero/skin/16/universal/refresh.svg',
				l10nID: 'cite-check-section-button-reparse',
				onClick: ({ item }) => withProject(item, p => actions.reparse(p)),
			},
			{
				type: 'delete',
				icon: 'chrome://zotero/skin/16/universal/trash.svg',
				l10nID: 'cite-check-section-button-delete',
				onClick: ({ item }) => withProject(item, p => actions.deleteProject(p)),
			},
			{
				type: 'folder',
				icon: 'chrome://zotero/skin/16/universal/folder-open.svg',
				l10nID: 'cite-check-section-button-folder',
				onClick: ({ item }) => withProject(item, p => actions.openFolder(p)),
			},
		],
		// One section instance per item pane (library, each reader); each can be refreshed after a project changes.
		onInit: ({ body, refresh }) => {
			// The body must never set the pane's width: single-line rows (ellipsis) would otherwise widen the whole item
			// pane past the window edge, hiding the buttons on the right. inline-size containment keeps the content's
			// width out of the layout of the pane; the body still takes the width the pane gives it.
			body.style.contain = 'inline-size';
			body.style.minWidth = '0';
			body.__citeCheckRefresh = refresh;
			addon.sectionRefreshers.add(refresh);
		},
		onDestroy: ({ body }) => {
			addon.sectionRefreshers.delete(body.__citeCheckRefresh);
		},
		onItemChange: ({ item, setEnabled }) => {
			const paper = item && paperOf(item);
			setEnabled(!!paper && addon.hasProject(paper.libraryID, paper.key));
			return true;
		},
		onRender: ({ doc, body }) => {
			body.replaceChildren(el(doc, 'div', { l10n: { id: 'cite-check-section-loading' } }));
		},
		onAsyncRender: async ({ doc, body, item, setSectionSummary }) => {
			const paper = paperOf(item);
			const project = paper && await loadProject(paper.libraryID, paper.key, { mismatch: 'ignore' });
			if (!project) {
				body.replaceChildren();
				return;
			}
			let analysis = null;
			try {
				analysis = await loadAnalysis(project);
			}
			catch (e) {
				Zotero.logError(e);
			}
			const counts = renderProject(doc, body, project, actions, analysis);
			setSectionSummary(`${counts.existing + counts.new}/${(project.references || []).length}`);
		},
	});
}
