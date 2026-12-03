// The tools a project folder offers over MCP (`node cite-check.mjs mcp`), for any agent that speaks MCP (Claude Code,
// Codex, Gemini CLI, OpenCode, Cursor, VS Code ...). Pure: the caller passes the project data and a way to save a
// result. A result is verified when it is submitted (src/lib/quote.js): a quote that is not verbatim, a value outside
// the lists, or a verdict that does not fit the full text is refused with the reason, so the agent fixes it at once.
import { mergeResults, pendingCitations, PROMPT_VERSION, summarize } from './analysis.js';
import { CONTENT_TYPES, INTENTS, VERDICTS } from './quote.js';
import { instructionLike, instructionLikePages, UNTRUSTED_TEXT_WARNING } from './injection.js';

const STOP = new Set('the a an and or of to in on for with by from as at is are was were be been this that these those it its their they we our which who whom than then also into over under such not no can may using use used based between both each other more most very'.split(' '));
const words = s => (String(s || '').toLowerCase().normalize('NFKC').match(/[\p{L}\p{N}]{3,}/gu) || []).filter(w => !STOP.has(w));

/** Passages of a document: its lines (layout blocks), long ones cut into ~600-character pieces at sentence ends. */
export function passages(pages) {
	const out = [];
	pages.forEach((text, i) => {
		for (const line of String(text || '').split('\n')) {
			if (!line.trim()) continue;
			if (line.length <= 800) {
				out.push({ page: i + 1, text: line });
				continue;
			}
			let rest = line;
			while (rest.length > 800) {
				const cut = rest.slice(0, 700).search(/[.!?]\s[^.!?]*$/);
				const at = cut > 200 ? cut + 1 : 700;
				out.push({ page: i + 1, text: rest.slice(0, at).trim() });
				rest = rest.slice(at);
			}
			if (rest.trim()) out.push({ page: i + 1, text: rest.trim() });
		}
	});
	return out;
}

/** BM25 ranking of passages for a query (plain words; no stemming). */
export function searchPassages(pages, query, limit = 6) {
	const list = passages(pages);
	const terms = [...new Set(words(query))];
	if (!terms.length || !list.length) return [];
	const docs = list.map(p => words(p.text));
	const avg = docs.reduce((s, d) => s + d.length, 0) / docs.length || 1;
	const df = new Map(terms.map(t => [t, docs.filter(d => d.includes(t)).length]));
	const scored = list.map((p, i) => {
		const d = docs[i];
		let score = 0;
		for (const t of terms) {
			const tf = d.filter(w => w === t).length;
			if (!tf) continue;
			const idf = Math.log(1 + (list.length - df.get(t) + 0.5) / (df.get(t) + 0.5));
			score += idf * (tf * 2.2) / (tf + 1.2 * (0.25 + 0.75 * d.length / avg));
		}
		return { ...p, score };
	});
	return scored.filter(p => p.score > 0).sort((a, b) => b.score - a.score).slice(0, limit)
		.map(p => ({ page: p.page, score: Math.round(p.score * 100) / 100, text: p.text }));
}

const MAX_PAGE_CHARS = 12000;
const text = obj => ({ content: [{ type: 'text', text: typeof obj === 'string' ? obj : JSON.stringify(obj, null, 1) }] });
const fail = message => ({ content: [{ type: 'text', text: message }], isError: true });

export const TOOLS = [
	{
		name: 'status',
		description: 'Counts of the check: citations in all, checked, pending, by verdict.',
		inputSchema: { type: 'object', properties: {}, additionalProperties: false },
	},
	{
		name: 'list_pending',
		description: 'Citations that still need a result (new ones, or ones whose input changed). Optionally only some references, or the first N.',
		inputSchema: {
			type: 'object',
			properties: {
				refs: { type: 'array', items: { type: 'string' }, description: 'Reference labels / keys, e.g. ["3", "12"]' },
				limit: { type: 'integer', minimum: 1 },
			},
			additionalProperties: false,
		},
	},
	{
		name: 'get_citation',
		description: 'One citation: its sentence and context in the citing paper, the bibliography entry of the cited reference, whether its full text is available (checkable), the other references cited at the same place.',
		inputSchema: { type: 'object', properties: { cite_id: { type: 'string' } }, required: ['cite_id'], additionalProperties: false },
	},
	{
		name: 'search_source',
		description: 'Search the cited reference\'s full text (the same text layer evidence is checked against) for passages related to a query. Returns pages and passage text to quote from.',
		inputSchema: {
			type: 'object',
			properties: { cite_id: { type: 'string' }, query: { type: 'string' }, limit: { type: 'integer', minimum: 1, maximum: 20 } },
			required: ['cite_id', 'query'],
			additionalProperties: false,
		},
	},
	{
		name: 'read_source_page',
		description: 'Text of one page (1-based) of the cited reference. Long pages come in parts: pass offset to continue.',
		inputSchema: {
			type: 'object',
			properties: { cite_id: { type: 'string' }, page: { type: 'integer', minimum: 1 }, offset: { type: 'integer', minimum: 0 } },
			required: ['cite_id', 'page'],
			additionalProperties: false,
		},
	},
	{
		name: 'read_citing_page',
		description: 'Text of one page (1-based) of the citing paper, for more context around a citation (unless the user keeps the citing paper\'s text out of the project folder).',
		inputSchema: {
			type: 'object',
			properties: { page: { type: 'integer', minimum: 1 }, offset: { type: 'integer', minimum: 0 } },
			required: ['page'],
			additionalProperties: false,
		},
	},
	{
		name: 'submit_result',
		description: 'Save the result for one citation. It is verified at once: every quote must occur verbatim on the given page of the cited text; 支持/部分支持 need at least one quote; a citation without full text must be 无法核查（缺全文）. A refused result is not saved: fix what the message says and submit again.',
		inputSchema: {
			type: 'object',
			properties: {
				cite_id: { type: 'string' },
				content_type: { type: 'string', enum: CONTENT_TYPES },
				intent: { type: 'string', enum: INTENTS },
				claim: { type: 'string', description: 'One sentence in the result language (AGENTS.md / the server instructions): what the paper says the source states' },
				verdict: { type: 'string', enum: VERDICTS },
				reason: { type: 'string', description: '1–3 sentences in the result language' },
				evidence: {
					type: 'array',
					items: {
						type: 'object',
						properties: { page: { type: 'integer', minimum: 1 }, quote: { type: 'string', description: 'Verbatim, 8–60 words, one contiguous span' } },
						required: ['page', 'quote'],
						additionalProperties: false,
					},
				},
				wrong_reference: { type: 'boolean' },
				wrong_reference_note: { type: 'string' },
				model: { type: 'string', description: 'Your model name' },
			},
			required: ['cite_id', 'content_type', 'intent', 'claim', 'verdict', 'reason', 'evidence'],
			additionalProperties: false,
		},
	},
];

// Problems that refuse a submitted result (the rest are notes).
const HARD = /^(?:quote not found|unknown |no verbatim evidence|not checkable|the full text is available|evidence from |wrong_reference must)/;

/**
 * @param {{ citations: object[], manifest: object, results: () => object[]|Promise<object[]>,
 *   pagesOf: (key: string) => string[]|null|Promise<string[]|null>, citingPages: () => string[]|Promise<string[]>,
 *   save: (row: object) => void|Promise<void>, now?: () => Date }} project  (sync or async accessors)
 * @returns {(name: string, args: object) => Promise<{ content: object[], isError?: boolean }>}
 */
export function createToolHandler(project) {
	const byId = new Map(project.citations.map(c => [c.cite_id, c]));
	const refs = new Map((project.manifest.references || []).map(r => [String(r.ref), r]));
	const cite = (id) => {
		const c = byId.get(String(id || ''));
		if (!c) throw new Error(`no citation ${id}: use list_pending for the ids`);
		return c;
	};
	const sourcePages = async (c) => {
		if (!c.checkable || !c.attachment_key) throw new Error(`${c.cite_id} has no full text (not checkable): its verdict is 无法核查（缺全文）`);
		const pages = await project.pagesOf(c.attachment_key);
		if (!pages) throw new Error(`the text of ${c.attachment_key} is missing from the project folder`);
		return pages;
	};
	const pageSlice = (pages, page, offset = 0) => {
		if (page < 1 || page > pages.length) throw new Error(`page ${page} does not exist (1–${pages.length})`);
		const t = pages[page - 1] || '';
		const part = t.slice(offset, offset + MAX_PAGE_CHARS);
		const next = offset + part.length < t.length ? offset + part.length : null;
		return flagged({ page, pages: pages.length, offset, next_offset: next, text: part }, part);
	};
	// Text that addresses an AI system is pointed out next to the text it came in (see src/lib/injection.js).
	const flagged = (out, textToScan) => {
		const found = instructionLike(textToScan);
		return found.length ? { ...out, suspicious_instructions: found, warning: UNTRUSTED_TEXT_WARNING } : out;
	};
	const sourceFlags = new Map();
	const sourceWarning = async (c) => {
		if (!c.checkable || !c.attachment_key) return null;
		if (!sourceFlags.has(c.attachment_key)) sourceFlags.set(c.attachment_key, instructionLikePages((await project.pagesOf(c.attachment_key)) || []));
		const found = sourceFlags.get(c.attachment_key);
		return found.length ? { suspicious_instructions: found, warning: UNTRUSTED_TEXT_WARNING } : null;
	};

	const handlers = {
		status: async () => text(summarize(project.citations, await project.results())),
		list_pending: async ({ refs: only, limit } = {}) => {
			let list = pendingCitations(project.citations, await project.results());
			if (Array.isArray(only) && only.length) {
				const set = new Set(only.map(String));
				list = list.filter(c => set.has(String(c.ref)));
			}
			const total = list.length;
			if (limit) list = list.slice(0, limit);
			return text({
				pending: total,
				listed: list.map(c => ({ cite_id: c.cite_id, ref: c.ref, marker: c.marker, page: c.page, checkable: !!c.checkable, sentence: c.sentence })),
			});
		},
		get_citation: async ({ cite_id }) => {
			const c = cite(cite_id);
			const r = refs.get(String(c.ref)) || {};
			return text({
				cite_id: c.cite_id, ref: c.ref, marker: c.marker, page: c.page, sentence: c.sentence, context: c.context,
				ambiguous: !!c.ambiguous, checkable: !!c.checkable,
				cited_together: project.citations.filter(x => x.group === c.group && x.cite_id !== c.cite_id).map(x => x.ref),
				reference: { title: r.title ?? null, entry: r.text ?? null, first_author: r.first_author ?? null, year: r.year ?? null, fulltext_status: r.fulltext_status ?? null },
				source_pages: c.checkable && c.attachment_key ? ((await project.pagesOf(c.attachment_key)) || []).length : 0,
				...((await sourceWarning(c)) ? { source_warning: await sourceWarning(c) } : {}),
			});
		},
		search_source: async ({ cite_id, query, limit }) => {
			const c = cite(cite_id);
			const results = searchPassages(await sourcePages(c), query, limit || 6);
			return text(flagged({ cite_id: c.cite_id, results }, results.map(r => r.text).join('\n')));
		},
		read_source_page: async ({ cite_id, page, offset }) => text(pageSlice(await sourcePages(cite(cite_id)), page, offset || 0)),
		read_citing_page: async ({ page, offset }) => {
			const pages = await project.citingPages();
			if (!pages.length) throw new Error('the citing paper\u2019s full text is not in the project folder (turned off in the Cite Check settings): work from the sentence and context of get_citation');
			return text(pageSlice(pages, page, offset || 0));
		},
		submit_result: async (args) => {
			const c = cite(args.cite_id);
			if (!String(args.claim || '').trim() || !String(args.reason || '').trim()) return fail('claim and reason must not be empty');
			const now = (project.now ? project.now() : new Date()).toISOString();
			const raw = {
				cite_id: c.cite_id,
				content_type: args.content_type,
				intent: args.intent,
				claim: args.claim,
				verdict: args.verdict,
				reason: args.reason,
				evidence: (args.evidence || []).map(e => ({ attachment_key: c.attachment_key, page: e.page, quote: e.quote })),
				model: args.model || null,
				prompt_version: PROMPT_VERSION,
				created_at: now,
			};
			if (args.wrong_reference != null) raw.wrong_reference = args.wrong_reference;
			if (args.wrong_reference_note) raw.wrong_reference_note = args.wrong_reference_note;
			const pages = c.checkable && c.attachment_key ? await project.pagesOf(c.attachment_key) : null;
			const { results, problems } = mergeResults([c], await project.results(), [raw], key => (key === c.attachment_key ? pages : null));
			const messages = problems.flatMap(p => p.messages);
			const hard = messages.filter(m => HARD.test(m));
			if (hard.length) return fail(`Not saved. Fix and submit again:\n- ${hard.join('\n- ')}`);
			await project.save(results[0]);
			const left = pendingCitations(project.citations, await project.results()).length;
			return text({ saved: c.cite_id, verdict: results[0].verdict, notes: messages, pending: left });
		},
	};

	return async (name, args) => {
		const handler = handlers[name];
		if (!handler) return fail(`unknown tool ${name}`);
		try {
			return await handler(args || {});
		}
		catch (e) {
			return fail(e.message || String(e));
		}
	};
}
