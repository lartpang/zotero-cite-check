// State of one "import the bibliography" batch, shared by the runner and the progress window (pure, no Zotero).
// The window gets snapshots through subscribe(); notifications are coalesced so 3 parallel lookups do not repaint
// the table on every event.

export const STATUSES = ['queued', 'running', 'existing', 'new', 'unresolved', 'cancelled'];

/** Row of the window for one bibliography entry. */
export function rowFromEntry(entry) {
	return {
		key: entry.key,
		label: entry.label ?? null,
		index: entry.index,
		text: entry.text,
		titleGuess: entry.titleGuess ?? null,
		status: 'queued',
		step: null,
		source: null,
		doi: null,
		arxiv: null,
		title: null,
		itemKey: null,
		reasonCode: null,
		reason: null,
		candidateTitle: null,
		ms: null,
	};
}

/** Row rebuilt from a stored project reference (window reopened after the batch is over). */
export function rowFromReference(ref) {
	return {
		key: ref.ref,
		label: ref.label ?? null,
		index: ref.index,
		text: ref.text,
		titleGuess: ref.title_guess ?? null,
		status: STATUSES.includes(ref.status) ? ref.status : 'unresolved',
		step: null,
		source: ref.source ?? null,
		doi: ref.doi ?? null,
		arxiv: ref.arxiv ?? null,
		title: ref.title ?? null,
		itemKey: ref.item_key ?? null,
		reasonCode: ref.reason_code ?? null,
		reason: ref.reason ?? null,
		candidateTitle: ref.candidate_title ?? null,
		ms: null,
	};
}

/** Copies a resolveAndImport result into a row. */
export function applyResult(row, result) {
	Object.assign(row, {
		status: result.status,
		step: null,
		source: result.source ?? null,
		doi: result.doi ?? null,
		arxiv: result.arxiv ?? null,
		title: result.title ?? null,
		itemKey: result.itemKey ?? null,
		reasonCode: result.reasonCode ?? null,
		reason: result.reason ?? null,
		candidateTitle: result.candidateTitle ?? null,
		ms: result.ms ?? null,
	});
	return row;
}

export function countStatuses(rows) {
	const counts = Object.fromEntries(STATUSES.map(s => [s, 0]));
	for (const r of rows) counts[r.status] = (counts[r.status] || 0) + 1;
	return counts;
}

/**
 * @param {object[]} rows
 * @param {{ schedule?: (fn: Function) => void }} [options] schedule coalesces notifications (default: microtask)
 */
export function createBatchState(rows, { schedule = fn => Promise.resolve().then(fn) } = {}) {
	const byKey = new Map(rows.map(r => [r.key, r]));
	const listeners = new Set();
	let phase = 'reading';
	let running = false;
	let cancelled = false;
	let pending = false;

	function snapshot() {
		const counts = countStatuses(rows);
		const finished = rows.length - counts.queued - counts.running;
		return {
			running,
			cancelled,
			phase,
			done: finished,
			total: rows.length,
			counts,
			rows: rows.map(r => ({ ...r })),
		};
	}

	function changed() {
		if (pending) return;
		pending = true;
		schedule(() => {
			pending = false;
			const snap = snapshot();
			for (const fn of listeners) {
				try {
					fn(snap);
				}
				catch (e) {
					// a closed window must not break the batch
				}
			}
		});
	}

	return {
		rows,
		snapshot,
		subscribe(fn) {
			listeners.add(fn);
			return () => listeners.delete(fn);
		},
		row: key => byKey.get(key) || null,
		setPhase(p, { isRunning = p !== 'done', isCancelled = cancelled } = {}) {
			phase = p;
			running = isRunning;
			cancelled = isCancelled;
			changed();
		},
		/** Marks rows as queued again (before a retry). */
		requeue(keys) {
			for (const k of keys) {
				const r = byKey.get(k);
				if (r) Object.assign(r, { status: 'queued', step: null, reasonCode: null, reason: null, candidateTitle: null, ms: null });
			}
			changed();
		},
		update(key, patch) {
			const r = byKey.get(key);
			if (!r) return;
			Object.assign(r, patch);
			changed();
		},
		result(key, result) {
			const r = byKey.get(key);
			if (!r) return;
			applyResult(r, result);
			changed();
		},
		/** Rows still queued or running become 'cancelled'. */
		cancelRemaining() {
			for (const r of rows) {
				if (r.status === 'queued' || r.status === 'running') Object.assign(r, { status: 'cancelled', step: null, reasonCode: 'aborted' });
			}
			changed();
		},
	};
}
