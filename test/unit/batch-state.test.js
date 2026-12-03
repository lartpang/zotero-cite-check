import assert from 'node:assert/strict';
import { test } from 'node:test';
import { countStatuses, createBatchState, rowFromEntry, rowFromReference } from '../../src/lib/batch-state.js';

const entries = [
	{ key: '1', label: '1', index: 0, text: 'A. Author, First paper, 2020.' },
	{ key: '2', label: '2', index: 1, text: 'B. Author, Second paper, 2021.' },
	{ key: '3', label: '3', index: 2, text: 'C. Author, Third paper, 2022.' },
];
const sync = fn => fn();

test('a new batch has every row queued and counts them', () => {
	const state = createBatchState(entries.map(rowFromEntry), { schedule: sync });
	const snap = state.snapshot();
	assert.equal(snap.total, 3);
	assert.equal(snap.done, 0);
	assert.equal(snap.counts.queued, 3);
	assert.equal(snap.phase, 'reading');
});

test('results update rows, counts and the done count; subscribers get snapshots', () => {
	const state = createBatchState(entries.map(rowFromEntry), { schedule: sync });
	const seen = [];
	state.subscribe(s => seen.push(s));
	state.setPhase('resolving');
	state.update('1', { status: 'running', step: 'lookup' });
	state.result('1', { status: 'new', source: 'crossref', doi: '10.1/x', title: 'First paper', itemKey: 'AAAAAAAA', ms: 120 });
	state.result('2', { status: 'unresolved', reasonCode: 'weak-match', candidateTitle: 'Other paper', reason: 'coverage 0.4' });
	const snap = state.snapshot();
	assert.deepEqual(
		{ new: snap.counts.new, unresolved: snap.counts.unresolved, queued: snap.counts.queued },
		{ new: 1, unresolved: 1, queued: 1 },
	);
	assert.equal(snap.done, 2);
	assert.equal(snap.rows[1].candidateTitle, 'Other paper');
	assert.ok(seen.length >= 3);
	assert.equal(seen.at(-1).rows[0].itemKey, 'AAAAAAAA');
	// Snapshots are copies: later changes do not leak into them.
	state.update('3', { status: 'running' });
	assert.equal(snap.rows[2].status, 'queued');
});

test('notifications are coalesced until the scheduler runs', () => {
	const queue = [];
	const state = createBatchState(entries.map(rowFromEntry), { schedule: fn => queue.push(fn) });
	let calls = 0;
	state.subscribe(() => calls++);
	state.update('1', { status: 'running' });
	state.update('2', { status: 'running' });
	state.update('3', { status: 'running' });
	assert.equal(queue.length, 1);
	queue.shift()();
	assert.equal(calls, 1);
});

test('cancelRemaining and requeue', () => {
	const state = createBatchState(entries.map(rowFromEntry), { schedule: sync });
	state.result('1', { status: 'existing' });
	state.update('2', { status: 'running' });
	state.cancelRemaining();
	assert.deepEqual(state.snapshot().rows.map(r => r.status), ['existing', 'cancelled', 'cancelled']);
	state.requeue(['2']);
	assert.equal(state.row('2').status, 'queued');
	assert.equal(state.row('2').reasonCode, null);
});

test('rows can be rebuilt from stored project references', () => {
	const row = rowFromReference({ ref: '7', label: '7', index: 6, text: 't', status: 'unresolved', reason_code: 'no-candidates', item_key: null });
	assert.equal(row.key, '7');
	assert.equal(row.status, 'unresolved');
	assert.equal(row.reasonCode, 'no-candidates');
	assert.deepEqual(countStatuses([row]).unresolved, 1);
});
