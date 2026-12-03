/* Cite Check: import window (the bibliography of one paper: which references were found, imported, or not found).
 * window.arguments[0] is a plain `io` object: title, initialFilter, registerWindow, windowClosed, getSnapshot,
 * subscribe, cancel, retry, setIdentifier, showItem. All text is Fluent (cite-check-import.ftl).
 * Pure helpers are in import-view.js (CCImportView). */

var CCImport = {
	io: null,
	unsubscribe: null,
	snap: null,
	str: {},
	filter: 'all',
	selectedKey: null,
	rowEls: new Map(), // key -> { tr, cells, sig }
	detailSig: null,
	detailMessage: '',
	chipsSig: null,
	NS: 'http://www.w3.org/1999/xhtml',
	REF_TRUNCATE: 400,

	el(id) {
		return document.getElementById(id);
	},

	async loadStrings() {
		let V = CCImportView;
		let ids = [
			...V.STATUSES.map(V.statusL10nId),
			...V.REASONS.map(V.reasonL10nId),
			...V.SOURCES.map(V.sourceL10nId),
			'cite-check-import-step-lookup', 'cite-check-import-step-import',
			'cite-check-import-col-ref', 'cite-check-import-col-reference', 'cite-check-import-col-status',
			'cite-check-import-col-result', 'cite-check-import-col-source',
			'cite-check-import-detail-doi', 'cite-check-import-detail-arxiv',
			'cite-check-import-detail-candidate', 'cite-check-import-detail-reason',
			'cite-check-import-identifier-title', 'cite-check-import-identifier-prompt',
			'cite-check-import-identifier-failed',
			'cite-check-import-url-title', 'cite-check-import-url-prompt', 'cite-check-import-url-working',
		];
		let values = await document.l10n.formatValues(ids.map(id => ({ id })));
		ids.forEach((id, i) => {
			this.str[id] = values[i] || id;
		});
	},

	t(id) {
		return (id && this.str[id]) || id || '';
	},

	async init() {
		let arg = window.arguments && window.arguments[0];
		this.io = (arg && arg.wrappedJSObject) || arg;
		if (this.io.registerWindow) this.io.registerWindow(window);
		await document.l10n.ready;
		await this.loadStrings();

		document.l10n.setAttributes(document.documentElement, 'cite-check-import-window', { title: this.io.title || '' });
		this.el('cc-title').textContent = this.io.title || '';

		this.filter = CCImportView.normalizeFilter(this.io.initialFilter);
		let select = this.el('cc-filter');
		select.value = this.filter;
		select.addEventListener('change', () => {
			this.filter = select.value;
			this.render();
		});
		this.el('cc-cancel').addEventListener('click', () => this.io.cancel());
		this.el('cc-retry-all').addEventListener('click', () => this.retryAll());
		this.el('cc-copy-unresolved').addEventListener('click', () => this.copyTSV(true));
		this.el('cc-copy-all').addEventListener('click', () => this.copyTSV(false));
		this.el('cc-show').addEventListener('click', () => this.showItem());
		this.el('cc-retry').addEventListener('click', () => this.retryOne());
		this.el('cc-identifier').addEventListener('click', () => this.enterIdentifier());
		this.el('cc-url').addEventListener('click', () => this.enterURL());
		this.el('cc-copy-ref').addEventListener('click', () => this.copyReference());
		this.el('cc-rows').addEventListener('click', (e) => {
			let tr = e.target.closest && e.target.closest('tr');
			if (tr && tr.dataset.key !== undefined) this.select(tr.dataset.key);
		});
		this.el('cc-rows').addEventListener('dblclick', (e) => {
			let tr = e.target.closest && e.target.closest('tr');
			if (tr && tr.dataset.key !== undefined) {
				this.select(tr.dataset.key);
				this.showItem();
			}
		});
		window.addEventListener('keydown', e => this.onKey(e));

		this.unsubscribe = this.io.subscribe(snap => this.onState(snap));
		this.onState(this.io.getSnapshot());
	},

	destroy() {
		if (this.unsubscribe) this.unsubscribe();
		this.unsubscribe = null;
		if (this.io && this.io.windowClosed) this.io.windowClosed(window);
	},

	onState(snap) {
		if (!snap) return;
		this.snap = snap;
		this.render();
	},

	selectedRow() {
		return (this.snap && this.snap.rows.find(r => r.key === this.selectedKey)) || null;
	},

	visibleRows() {
		return this.snap ? CCImportView.filterRows(this.snap.rows, this.filter) : [];
	},

	select(key, scroll) {
		this.selectedKey = key;
		for (let [k, ent] of this.rowEls) ent.tr.dataset.selected = String(k === key);
		let ent = this.rowEls.get(key);
		if (scroll && ent) ent.tr.scrollIntoView({ block: 'nearest' });
		this.renderDetail();
		this.renderButtons();
	},

	// ---- rendering ------------------------------------------------------------------------------

	render() {
		let s = this.snap;
		if (!s) return;
		this.renderHeader(s);
		this.renderTable(s);
		this.renderDetail();
		this.renderButtons();
	},

	renderHeader(s) {
		let c = s.counts || {};
		let phase = this.el('cc-phase');
		let id, args;
		if (s.phase === 'reading') id = 'cite-check-import-phase-reading';
		else if (s.running) {
			id = 'cite-check-import-phase-resolving';
			args = { done: s.done, total: s.total };
		}
		else {
			id = s.cancelled ? 'cite-check-import-phase-cancelled' : 'cite-check-import-phase-done';
			args = { existing: c.existing || 0, new: c.new || 0, unresolved: c.unresolved || 0 };
		}
		let sig = id + JSON.stringify(args || {});
		if (phase.dataset.sig !== sig) {
			phase.dataset.sig = sig;
			document.l10n.setAttributes(phase, id, args);
		}

		let bar = this.el('cc-bar');
		if (s.phase === 'reading' || !(s.total > 0)) {
			if (s.running) bar.removeAttribute('value');
			else {
				bar.max = 1;
				bar.value = 0;
			}
		}
		else {
			bar.max = s.total;
			bar.value = Math.min(s.done, s.total);
		}
		this.el('cc-cancel').disabled = !s.running || !!s.cancelled;

		// chips: rebuilt only when counts or the active filter change
		let chips = CCImportView.chipList(c);
		let csig = chips.map(x => x.status + ':' + x.count).join(',') + '|' + this.filter;
		if (csig !== this.chipsSig) {
			this.chipsSig = csig;
			let box = this.el('cc-chips');
			box.replaceChildren();
			for (let { status, count } of chips) {
				let f = CCImportView.filterForChip(status);
				let b = document.createElementNS(this.NS, 'button');
				b.className = 'cc-chip cc-st-' + status;
				b.dataset.active = String(this.filter === f);
				if (status === 'unresolved') b.dataset.warn = 'true';
				b.textContent = this.t(CCImportView.statusL10nId(status)) + ' ' + count;
				b.addEventListener('click', () => {
					this.filter = this.filter === f ? 'all' : f;
					this.el('cc-filter').value = this.filter;
					this.render();
				});
				box.appendChild(b);
			}
		}
		let select = this.el('cc-filter');
		if (select.value !== this.filter) select.value = this.filter;
	},

	statusText(row) {
		let text = this.t(CCImportView.statusL10nId(row.status));
		if (row.status === 'running' && row.step) text += ' · ' + this.t(CCImportView.stepL10nId(row.step));
		return text;
	},

	reasonText(row) {
		return row.reasonCode ? this.t(CCImportView.reasonL10nId(row.reasonCode)) : '';
	},

	sourceText(row) {
		return row.source ? this.t(CCImportView.sourceL10nId(row.source)) : '';
	},

	resultText(row) {
		if (row.status === 'unresolved' || row.status === 'cancelled') return this.reasonText(row);
		return row.title || '';
	},

	makeRow(row) {
		let tr = document.createElementNS(this.NS, 'tr');
		tr.dataset.key = row.key;
		let cells = [];
		for (let cls of ['', '', 'cc-status', '', '', 'cc-num']) {
			let td = document.createElementNS(this.NS, 'td');
			if (cls) td.className = cls;
			tr.appendChild(td);
			cells.push(td);
		}
		let ent = { tr, cells, sig: null };
		this.rowEls.set(row.key, ent);
		return ent;
	},

	updateRow(ent, row) {
		let label = row.label !== null && row.label !== undefined ? row.label : row.key;
		let status = this.statusText(row);
		let result = this.resultText(row);
		let source = this.sourceText(row);
		let time = CCImportView.formatMs(row.ms);
		let sig = [label, row.text, row.status, status, result, source, time].join('\u0001');
		if (sig === ent.sig) return;
		ent.sig = sig;
		let [cRef, cText, cStatus, cResult, cSource, cTime] = ent.cells;
		ent.tr.dataset.status = row.status;
		cRef.textContent = label;
		cText.textContent = CCImportView.truncate(row.text, this.REF_TRUNCATE);
		cText.title = row.text;
		cStatus.textContent = status;
		cStatus.className = 'cc-status cc-st-' + row.status;
		cResult.textContent = result;
		cResult.title = result;
		cResult.className = row.status === 'unresolved' ? 'cc-reason' : '';
		cSource.textContent = source;
		cTime.textContent = time;
	},

	renderTable(s) {
		let tbody = this.el('cc-rows');
		let visible = this.visibleRows();
		let seen = new Set();
		let prev = null;
		for (let row of visible) {
			let ent = this.rowEls.get(row.key) || this.makeRow(row);
			seen.add(row.key);
			this.updateRow(ent, row);
			ent.tr.dataset.selected = String(row.key === this.selectedKey);
			// keep bibliography order with as few DOM moves as possible
			let expected = prev ? prev.nextElementSibling : tbody.firstElementChild;
			if (ent.tr !== expected) tbody.insertBefore(ent.tr, expected);
			prev = ent.tr;
		}
		for (let [key, ent] of [...this.rowEls]) {
			if (seen.has(key)) continue;
			ent.tr.remove();
			// rows that are only filtered out stay cached; rows that vanished from the snapshot are dropped
			if (!s.rows.some(r => r.key === key)) this.rowEls.delete(key);
		}
		this.el('cc-empty').hidden = visible.length > 0;
	},

	setText(id, text) {
		let node = this.el(id);
		if (node.textContent !== text) node.textContent = text;
	},

	renderDetail() {
		let box = this.el('cc-detail');
		let row = this.selectedRow();
		box.hidden = !row;
		if (!row) {
			this.detailSig = null;
			return;
		}
		let sig = JSON.stringify([row.key, row.text, row.titleGuess, row.status, row.step, row.source, row.doi, row.arxiv, row.title,
			row.candidateTitle, row.reasonCode, row.reason]);
		if (sig === this.detailSig) return;
		this.detailSig = sig;
		this.setText('cc-d-text', row.text);
		this.setText('cc-d-guess', row.titleGuess || '');
		let status = this.statusText(row);
		let reason = this.reasonText(row);
		this.setText('cc-d-status', reason && row.status !== 'existing' && row.status !== 'new' ? status + ' · ' + reason : status);
		this.setText('cc-d-source', this.sourceText(row));
		this.setText('cc-d-doi', row.doi || '');
		this.setText('cc-d-arxiv', row.arxiv || '');
		this.setText('cc-d-title', row.title || '');
		this.setText('cc-d-candidate', row.candidateTitle || '');
		this.setText('cc-d-reason', row.reason || '');
		// Empty fields (no DOI, nothing matched, ...) are hidden with their label, so only what is known is listed.
		for (let id of ['cc-d-guess', 'cc-d-source', 'cc-d-doi', 'cc-d-arxiv', 'cc-d-title', 'cc-d-candidate', 'cc-d-reason']) {
			let value = this.el(id);
			let empty = !value.textContent;
			value.hidden = empty;
			if (value.previousElementSibling) value.previousElementSibling.hidden = empty;
		}
		this.setMessage('');
	},

	setMessage(text) {
		let m = this.el('cc-d-message');
		m.textContent = text;
		m.hidden = !text;
	},

	renderButtons() {
		let s = this.snap;
		if (!s) return;
		let row = this.selectedRow();
		let c = s.counts || {};
		this.el('cc-retry-all').disabled = s.running || !(c.unresolved > 0);
		this.el('cc-copy-unresolved').disabled = !(c.unresolved > 0);
		this.el('cc-show').disabled = !(row && row.itemKey);
		this.el('cc-retry').disabled = !(row && CCImportView.isRetryable(row)) || s.running;
		this.el('cc-identifier').disabled = !(row && CCImportView.isRetryable(row));
		this.el('cc-url').disabled = !(row && CCImportView.isRetryable(row));
	},

	// ---- actions --------------------------------------------------------------------------------

	onKey(e) {
		if (e.altKey || e.ctrlKey || e.metaKey) return;
		let tag = e.target && e.target.localName;
		if (tag === 'button' || tag === 'select' || tag === 'input' || tag === 'textarea') return;
		if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
			let rows = this.visibleRows();
			if (!rows.length) return;
			let i = rows.findIndex(r => r.key === this.selectedKey);
			if (e.key === 'ArrowDown') i = i < 0 ? 0 : Math.min(i + 1, rows.length - 1);
			else i = i < 0 ? rows.length - 1 : Math.max(i - 1, 0);
			this.select(rows[i].key, true);
			e.preventDefault();
		}
		else if (e.key === 'Enter') {
			let row = this.selectedRow();
			if (row && row.itemKey) {
				this.showItem();
				e.preventDefault();
			}
		}
	},

	showItem() {
		let row = this.selectedRow();
		if (row && row.itemKey) this.io.showItem(row.itemKey);
	},

	retryOne() {
		let row = this.selectedRow();
		if (row && CCImportView.isRetryable(row)) this.io.retry([row.key]);
	},

	retryAll() {
		let keys = CCImportView.unresolvedKeys(this.snap.rows);
		if (keys.length) this.io.retry(keys);
	},

	async enterIdentifier() {
		let row = this.selectedRow();
		if (!row) return;
		let value = { value: '' };
		let ok = Services.prompt.prompt(window, this.t('cite-check-import-identifier-title'),
			this.t('cite-check-import-identifier-prompt'), value, null, { value: false });
		let text = (value.value || '').trim();
		if (!ok || !text) return;
		let res;
		try {
			res = await this.io.setIdentifier(row.key, text);
		}
		catch (e) {
			res = { ok: false, message: String(e && e.message || e) };
		}
		if (res && !res.ok) {
			this.setMessage(res.message || this.t('cite-check-import-identifier-failed'));
		}
		else this.setMessage('');
	},

	async enterURL() {
		let row = this.selectedRow();
		if (!row) return;
		let value = { value: '' };
		let ok = Services.prompt.prompt(window, this.t('cite-check-import-url-title'),
			this.t('cite-check-import-url-prompt'), value, null, { value: false });
		let text = (value.value || '').trim();
		if (!ok || !text) return;
		this.setMessage(this.t('cite-check-import-url-working'));
		let res;
		try {
			res = await this.io.addFromURL(row.key, text);
		}
		catch (e) {
			res = { ok: false, message: String(e && e.message || e) };
		}
		this.setMessage(res && !res.ok ? (res.message || this.t('cite-check-import-identifier-failed')) : '');
	},

	copy(text) {
		Zotero.Utilities.Internal.copyTextToClipboard(text);
	},

	copyReference() {
		let row = this.selectedRow();
		if (row) this.copy(row.text);
	},

	copyTSV(unresolvedOnly) {
		if (!this.snap) return;
		let rows = unresolvedOnly ? this.snap.rows.filter(r => r.status === 'unresolved') : this.snap.rows;
		let header = [
			'cite-check-import-col-ref', 'cite-check-import-col-reference', 'cite-check-import-col-status',
			'cite-check-import-col-result', 'cite-check-import-col-source', 'cite-check-import-detail-doi',
			'cite-check-import-detail-arxiv', 'cite-check-import-detail-candidate', 'cite-check-import-detail-reason',
		].map(id => this.t(id));
		this.copy(CCImportView.rowsToTSV(rows, {
			status: r => this.statusText(r),
			reason: r => this.reasonText(r),
			source: r => this.sourceText(r),
		}, header));
	},
};
