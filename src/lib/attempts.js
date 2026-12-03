// Ways to get one resolved reference into Zotero, tried in order until one works (pure, no Zotero).
// Any single route can fail for reasons outside our control (the arXiv API answers 403 when it rate-limits,
// some DOIs have no working translator), so a reference is only "not found" when every route failed.

const ARXIV_DOI = /^10\.48550\/arxiv\./i;

/**
 * @param {{ doi?: string|null, arxiv?: string|null, metadata?: object|null }} found
 * @returns {Array<{ doi: string }|{ arxiv: string }|{ metadata: object }>}
 *   1. the DOI of the published version, 2. the arXiv id (arXiv translator), 3. arXiv's DataCite DOI
 *   (doi.org, works when the arXiv API refuses), 4. item data from OpenAlex (no translator needed).
 */
export function importAttempts({ doi = null, arxiv = null, metadata = null } = {}) {
	const out = [];
	const seen = new Set();
	const add = (attempt, key) => {
		if (seen.has(key)) return;
		seen.add(key);
		out.push(attempt);
	};
	const d = doi ? String(doi).toLowerCase() : null;
	if (d && !ARXIV_DOI.test(d)) add({ doi: d }, 'doi:' + d);
	if (arxiv) add({ arxiv }, 'arxiv:' + arxiv);
	if (d && ARXIV_DOI.test(d)) add({ doi: d }, 'doi:' + d);
	if (arxiv) add({ doi: `10.48550/arxiv.${arxiv}`.toLowerCase() }, 'doi:' + `10.48550/arxiv.${arxiv}`.toLowerCase());
	if (metadata) add({ metadata }, 'metadata');
	return out;
}

/** Key that identifies the same paper across entries (two entries citing one paper import it once). */
export function attemptIdentity(attempts, fallbackTitle) {
	const first = attempts[0];
	if (!first) return `title:${fallbackTitle}`;
	if (first.doi) return `doi:${first.doi}`;
	if (first.arxiv) return `arxiv:${first.arxiv}`;
	return `title:${first.metadata?.fields?.title || fallbackTitle}`;
}

export function describeAttempt(a) {
	if (a.doi) return `DOI ${a.doi}`;
	if (a.arxiv) return `arXiv ${a.arxiv}`;
	return 'OpenAlex record';
}
