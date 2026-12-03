/* Cite Check: pure helpers of the import window (filtering, chips, TSV, l10n ids).
 * Works as a classic script in the window (global CCImportView) and in node (module.exports). */
(function (root, factory) {
	if (typeof module === 'object' && module.exports) module.exports = factory();
	else root.CCImportView = factory();
})(this, function () {
	const STATUSES = ['queued', 'running', 'existing', 'new', 'unresolved', 'cancelled'];
	// chips: what needs attention first
	const CHIP_ORDER = ['unresolved', 'running', 'queued', 'new', 'existing', 'cancelled'];
	const FILTERS = ['all', 'unresolved', 'existing', 'new', 'active', 'cancelled'];
	const REASONS = ['empty', 'no-candidates', 'weak-match', 'lookup-failed', 'import-failed', 'duplicate', 'aborted', 'error'];
	const SOURCES = ['doi', 'arxiv', 'crossref', 'openalex', 'library', 'manual', 'url', 'reference'];

	function statusL10nId(status) {
		return STATUSES.includes(status) ? 'cite-check-import-status-' + status : null;
	}

	function reasonL10nId(code) {
		return REASONS.includes(code) ? 'cite-check-import-reason-' + code : null;
	}

	function sourceL10nId(source) {
		return SOURCES.includes(source) ? 'cite-check-import-source-' + source : null;
	}

	function stepL10nId(step) {
		return step === 'lookup' || step === 'import' ? 'cite-check-import-step-' + step : null;
	}

	function normalizeFilter(filter) {
		return FILTERS.includes(filter) ? filter : 'all';
	}

	/** A chip click filters by its status; running and queued share the "active" filter. */
	function filterForChip(status) {
		return status === 'running' || status === 'queued' ? 'active' : status;
	}

	function matchesFilter(row, filter) {
		if (!filter || filter === 'all') return true;
		if (filter === 'active') return row.status === 'running' || row.status === 'queued';
		return row.status === filter;
	}

	function filterRows(rows, filter) {
		return rows.filter(r => matchesFilter(r, filter));
	}

	/** Chips to show: statuses with a count > 0, in CHIP_ORDER. */
	function chipList(counts) {
		return CHIP_ORDER.filter(st => counts && counts[st] > 0).map(st => ({ status: st, count: counts[st] }));
	}

	function unresolvedKeys(rows) {
		return rows.filter(r => r.status === 'unresolved').map(r => r.key);
	}

	function retryableKeys(rows) {
		return rows.filter(r => r.status === 'unresolved' || r.status === 'cancelled').map(r => r.key);
	}

	function isRetryable(row) {
		return !!row && (row.status === 'unresolved' || row.status === 'cancelled');
	}

	/** Collapse whitespace and cut at max characters (with an ellipsis). */
	function truncate(text, max) {
		let s = String(text === null || text === undefined ? '' : text).replace(/\s+/g, ' ').trim();
		if (!max || s.length <= max) return s;
		return s.slice(0, Math.max(0, max - 1)).trimEnd() + '…';
	}

	function formatMs(ms) {
		if (ms === null || ms === undefined || !isFinite(ms)) return '';
		return (ms / 1000).toFixed(1) + ' s';
	}

	function tsvCell(v) {
		return String(v === null || v === undefined ? '' : v).replace(/[\t\r\n]+/g, ' ').trim();
	}

	/**
	 * Rows as tab-separated text, one line per row.
	 * labels: { status(row) -> string, reason(row) -> string, source(row) -> string } (all optional)
	 * header: optional array of column names.
	 */
	function rowsToTSV(rows, labels = {}, header = null) {
		let lines = [];
		if (header) lines.push(header.map(tsvCell).join('\t'));
		for (let r of rows) {
			let result = r.status === 'unresolved' || r.status === 'cancelled'
				? (labels.reason ? labels.reason(r) : (r.reasonCode || ''))
				: (r.title || '');
			lines.push([
				r.label !== null && r.label !== undefined ? r.label : r.key,
				r.text,
				labels.status ? labels.status(r) : r.status,
				result,
				labels.source ? labels.source(r) : (r.source || ''),
				r.doi || '',
				r.arxiv || '',
				r.candidateTitle || '',
				r.reason || '',
			].map(tsvCell).join('\t'));
		}
		return lines.join('\n');
	}

	return {
		STATUSES, CHIP_ORDER, FILTERS, REASONS, SOURCES,
		statusL10nId, reasonL10nId, sourceL10nId, stepL10nId,
		normalizeFilter, filterForChip, matchesFilter, filterRows, chipList,
		unresolvedKeys, retryableKeys, isRetryable, truncate, formatMs, rowsToTSV,
	};
});
