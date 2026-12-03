// Long steps started by agents (lookups, finding PDFs) run as jobs: the tool call returns a job id at once and the
// agent asks for its progress (an MCP call may not wait minutes). One job per project at a time; the item pane's own
// buttons check the same lock, so an agent and a person never run two steps of one project at once.
export function createJobs({ keep = 50, onChange = null } = {}) {
	const changed = (projectId) => {
		try {
			onChange?.(projectId);
		}
		catch {
			// ignore
		}
	};
	const jobs = new Map();
	let seq = 0;
	const running = projectId => [...jobs.values()].find(j => j.projectId === projectId && j.status === 'running') || null;
	const view = j => j && {
		job_id: j.id, project_id: j.projectId, kind: j.kind, status: j.status, progress: j.progress,
		started_at: j.startedAt, finished_at: j.finishedAt, result: j.result, error: j.error,
	};
	return {
		busy: projectId => !!running(projectId),
		running: projectId => view(running(projectId)),
		get: id => view(jobs.get(id)),
		/**
		 * @param {string} projectId
		 * @param {string} kind
		 * @param {(progress: (p: object) => void) => Promise<any>} fn
		 * @param {() => void} [onEnd]
		 */
		start(projectId, kind, fn, onEnd) {
			const busy = running(projectId);
			if (busy) throw new Error(`project ${projectId} is busy with ${busy.kind} (job ${busy.id}); wait for it`);
			const job = { id: `job_${++seq}`, projectId, kind, status: 'running', progress: null, startedAt: new Date().toISOString(), finishedAt: null, result: null, error: null };
			jobs.set(job.id, job);
			changed(projectId);
			Promise.resolve()
				.then(() => fn((p) => {
					job.progress = p;
					changed(projectId);
				}))
				.then((result) => {
					job.status = 'done';
					job.result = result ?? null;
				}, (e) => {
					job.status = 'failed';
					job.error = String(e?.message || e);
				})
				.finally(() => {
					job.finishedAt = new Date().toISOString();
					while (jobs.size > keep) jobs.delete(jobs.keys().next().value);
					changed(projectId);
					try {
						onEnd?.();
					}
					catch {
						// ignore
					}
				});
			return view(job);
		},
	};
}
