// Words Cite Check writes into the library (annotation comments, the annotation note) in the result language, and the
// display names of the stored values. Pure.
//
// The stored values of verdict, content_type and intent stay the Chinese strings of the data format (results.jsonl,
// AGENTS.md, MCP): they are identifiers. What people read is translated here; the item pane and dialogs use the
// Fluent files (cite-check-verdict-* and friends, keyed by the codes below).

export const VERDICT_CODES = Object.freeze({
	支持: 'supported',
	部分支持: 'partly',
	不支持: 'unsupported',
	未找到证据: 'no-evidence',
	'无法核查（缺全文）': 'not-checkable',
});

export const CONTENT_CODES = Object.freeze({
	结论或发现: 'finding',
	实验数据或结果: 'results',
	方法或工具: 'method',
	数据集: 'dataset',
	理论或定义: 'theory',
	观点或分析: 'opinion',
	背景综述: 'background',
});

export const INTENT_CODES = Object.freeze({
	支持论点: 'support',
	使用其方法或数据: 'use',
	对比: 'compare',
	反驳或批评: 'critique',
	背景介绍: 'background',
});

const EN_NAMES = {
	verdict: {
		supported: 'Supported',
		partly: 'Partly supported',
		unsupported: 'Not supported',
		'no-evidence': 'No evidence found',
		'not-checkable': 'Not checkable (no full text)',
	},
	content: {
		finding: 'Finding or conclusion',
		results: 'Experimental data or results',
		method: 'Method or tool',
		dataset: 'Dataset',
		theory: 'Theory or definition',
		opinion: 'Opinion or analysis',
		background: 'Background or survey',
	},
	intent: {
		support: 'Supports an argument',
		use: 'Uses its method or data',
		compare: 'Comparison',
		critique: 'Refutation or criticism',
		background: 'Background',
	},
};

/** "zh" or "en" from a locale ("zh-CN", "en-US", ...); anything that is not Chinese gives English. */
export function languageOf(locale) {
	return /^zh\b/i.test(String(locale || '')) ? 'zh' : 'en';
}

const TEXT = {
	zh: {
		human: (v, model) => `${v}（人工；模型：${model}）`,
		wrongReference: '疑似引错文献',
		wrongReferenceAt: (ref, page) => `[${ref}] 疑似引错文献（第 ${page} 页）`,
		injection: '证据中含有针对 AI 的指令式文字，请人工核对',
		injectionAt: (ref, page) => `[${ref}] 证据含指令式文字（第 ${page} 页）`,
		attentionItem: (ref, v, page) => `[${ref}] ${v}（第 ${page} 页）`,
		claim: '论断',
		reason: '理由',
		humanNote: '人工备注',
		verdict: '判定',
		colon: '：',
		listSep: '；',
		evidenceHead: (n, verdict) => `Cite Check · 证据 · ${n} 处引用用到这段原文${verdict ? ` · ${verdict}` : ''}`,
		evidenceBare: 'Cite Check · 证据',
		noteTitle: title => `引用核查：${title}`,
		noteSummary: (places, total, counts) => `${places} 处引用，${total} 条判定：${counts}`,
		attention: '需要关注',
		placeHeading: (page, refs) => `第 ${page} 页 · [${refs}]`,
		notChecked: '未核查',
		ocr: '扫描版：文字来自 MinerU OCR，高亮位置为估算',
	},
	en: {
		human: (v, model) => `${v} (human; model: ${model})`,
		wrongReference: 'Possibly the wrong reference',
		wrongReferenceAt: (ref, page) => `[${ref}] possibly the wrong reference (page ${page})`,
		injection: 'The evidence contains text addressed to an AI system: check it yourself',
		injectionAt: (ref, page) => `[${ref}] evidence with text addressed to an AI (page ${page})`,
		attentionItem: (ref, v, page) => `[${ref}] ${v} (page ${page})`,
		claim: 'Claim',
		reason: 'Reason',
		humanNote: 'Note',
		verdict: 'Verdict',
		colon: ': ',
		listSep: '; ',
		evidenceHead: (n, verdict) => `Cite Check · Evidence · ${n} citation${n === 1 ? '' : 's'} use${n === 1 ? 's' : ''} this passage${verdict ? ` · ${verdict}` : ''}`,
		evidenceBare: 'Cite Check · Evidence',
		noteTitle: title => `Citation check: ${title}`,
		noteSummary: (places, total, counts) => `${places} citation place${places === 1 ? '' : 's'}, ${total} verdict${total === 1 ? '' : 's'}: ${counts}`,
		attention: 'Worth a look',
		placeHeading: (page, refs) => `Page ${page} · [${refs}]`,
		notChecked: 'not checked',
		ocr: 'Scan: text from MinerU OCR, highlight positions are estimated',
	},
};

/**
 * Labels for one language.
 * @param {'zh'|'en'} lang
 */
export function outputLabels(lang = 'zh') {
	const l = lang === 'en' ? 'en' : 'zh';
	const name = (codes, kind) => (value) => {
		if (value == null || value === '') return '';
		if (l === 'zh') return String(value);
		const code = codes[value];
		return (code && EN_NAMES[kind][code]) || String(value);
	};
	return {
		lang: l,
		...TEXT[l],
		verdictName: name(VERDICT_CODES, 'verdict'),
		contentName: name(CONTENT_CODES, 'content'),
		intentName: name(INTENT_CODES, 'intent'),
	};
}
