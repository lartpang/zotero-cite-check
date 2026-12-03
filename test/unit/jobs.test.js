import assert from 'node:assert/strict';
import test from 'node:test';
import { createJobs } from '../../src/jobs.js';

test('jobs: one per project, progress, result and failure', async () => {
	const jobs = createJobs();
	let release;
	const gate = new Promise((r) => {
		release = r;
	});
	const a = jobs.start('p1', 'import', async (progress) => {
		progress({ done: 1, total: 3 });
		await gate;
		return { imported: 3 };
	});
	assert.equal(a.status, 'running');
	assert.ok(jobs.busy('p1'));
	assert.throws(() => jobs.start('p1', 'fulltext', async () => {}), /busy with import/);
	const b = jobs.start('p2', 'fulltext', async () => {
		throw new Error('offline');
	});
	await new Promise(r => setTimeout(r, 0));
	assert.deepEqual(jobs.get(a.job_id).progress, { done: 1, total: 3 });
	release();
	await new Promise(r => setTimeout(r, 0));
	assert.equal(jobs.get(a.job_id).status, 'done');
	assert.deepEqual(jobs.get(a.job_id).result, { imported: 3 });
	assert.equal(jobs.get(b.job_id).status, 'failed');
	assert.equal(jobs.get(b.job_id).error, 'offline');
	assert.ok(!jobs.busy('p1'));
});
