// The result language: what Cite Check writes into the library (annotation comments, the annotation note) and what
// the agents are asked to write (claims, reasons). Setting "resultLanguage": "auto" (Zotero's interface language),
// "zh" or "en".
import { PREF_PREFIX } from '../constants.js';
import { languageOf, outputLabels } from '../lib/labels.js';

export function resultLanguage() {
	const choice = String(Zotero.Prefs.get(`${PREF_PREFIX}.resultLanguage`, true) || 'auto');
	if (choice === 'zh' || choice === 'en') return choice;
	return languageOf(Zotero.locale);
}

export const resultLabels = () => outputLabels(resultLanguage());
