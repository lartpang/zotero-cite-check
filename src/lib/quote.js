// Verbatim evidence check (F6 rule): an evidence quote must occur in the cited PDF's text. Differences that only come
// from the text layer are tolerated: line breaks and spacing (also spaces the PDF lost: "Table4reports"), hyphenation,
// ligatures (NFKC), typographic quotes and dashes, case. Everything else must match. Pure, no Zotero globals.

const QUOTES = /[‘’‚‛′`´]/g;
const DQUOTES = /[“”„‟″«»]/g;
const DASHES = /[-‐‑‒–—―−­]/g;

/**
 * Comparable form of a text, plus for every kept character the index in the original string.
 * @param {string} text
 * @returns {{ key: string, map: number[] }}
 */
export function matchKey(text) {
	let key = '';
	const map = [];
	const src = String(text || '');
	for (let i = 0; i < src.length; i++) {
		const norm = src[i].normalize('NFKC').replace(QUOTES, "'").replace(DQUOTES, '"').replace(DASHES, '').toLowerCase();
		for (const c of norm) {
			if (/\s/.test(c)) continue;
			key += c;
			map.push(i);
		}
	}
	return { key, map };
}

/**
 * Finds a quote in page texts (also across a page break).
 * @param {string[]} pages page texts (pages[0] = page 1)
 * @param {string} quote
 * @param {number|null} [hintPage] 1-based page to try first
 * @returns {{ page: number, start: number, end: number, text: string }|null} start/end index into pages[page-1]
 */
export function findQuote(pages, quote, hintPage = null) {
	const q = matchKey(quote).key;
	if (q.length < 12) return null; // too short to prove anything
	const order = pages.map((_, i) => i);
	if (hintPage && hintPage >= 1 && hintPage <= pages.length) {
		order.splice(hintPage - 1, 1);
		order.unshift(hintPage - 1);
	}
	for (const i of order) {
		const { key, map } = matchKey(pages[i]);
		const at = key.indexOf(q);
		if (at >= 0) {
			const start = map[at];
			const end = map[at + q.length - 1] + 1;
			return { page: i + 1, start, end, text: pages[i].slice(start, end) };
		}
	}
	// Across a page break: the end of page i joined with the start of page i+1.
	for (let i = 0; i + 1 < pages.length; i++) {
		const joined = pages[i] + '\n' + pages[i + 1];
		const { key, map } = matchKey(joined);
		const at = key.indexOf(q);
		if (at >= 0) {
			const start = map[at];
			const end = map[at + q.length - 1] + 1;
			return { page: i + 1, start, end, text: joined.slice(start, end) };
		}
	}
	return null;
}

export const VERDICTS = ['支持', '部分支持', '不支持', '未找到证据', '无法核查（缺全文）'];
export const CONTENT_TYPES = ['结论或发现', '实验数据或结果', '方法或工具', '数据集', '理论或定义', '观点或分析', '背景综述'];
export const INTENTS = ['支持论点', '使用其方法或数据', '对比', '反驳或批评', '背景介绍'];
const NEEDS_EVIDENCE = new Set(['支持', '部分支持']);

/**
 * Checks one analyzer result against the cited texts: every quote is looked up (page corrected, `matched` set);
 * a "支持" / "部分支持" without any matched quote becomes "未找到证据" (the model's verdict is kept in model_verdict).
 * @param {object} result results.jsonl line
 * @param {(attachmentKey: string) => string[]|null} pagesOf page texts of a cited PDF
 * @returns {{ result: object, problems: string[] }}
 */
export function verifyResult(result, pagesOf) {
	const problems = [];
	const out = { ...result, evidence: [] };
	if (!VERDICTS.includes(out.verdict)) problems.push(`unknown verdict "${out.verdict}"`);
	if (out.content_type != null && !CONTENT_TYPES.includes(out.content_type)) problems.push(`unknown content_type "${out.content_type}"`);
	if (out.intent != null && !INTENTS.includes(out.intent)) problems.push(`unknown intent "${out.intent}"`);
	for (const ev of result.evidence || []) {
		const pages = ev.attachment_key ? pagesOf(ev.attachment_key) : null;
		const hit = pages ? findQuote(pages, ev.quote, ev.page) : null;
		if (!hit) problems.push(`quote not found in ${ev.attachment_key} p.${ev.page}: "${String(ev.quote).slice(0, 80)}…"`);
		else if (hit.page !== ev.page) problems.push(`quote is on p.${hit.page}, not p.${ev.page}`);
		out.evidence.push({ ...ev, page: hit ? hit.page : ev.page, matched: !!hit });
	}
	if (NEEDS_EVIDENCE.has(out.verdict) && !out.evidence.some(e => e.matched)) {
		out.model_verdict = out.verdict;
		out.verdict = '未找到证据';
		out.reason = `${out.reason || ''}（证据未能在原文中逐字找到，自动改判为“未找到证据”；模型原判：${out.model_verdict}）`;
		problems.push(`no verbatim evidence: ${out.model_verdict} → 未找到证据`);
	}
	return { result: out, problems };
}
