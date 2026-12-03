// OCR text of scanned PDFs from MinerU's local library (see src/lib/mineru.js). Cite Check never runs MinerU and never
// uploads anything: an agent (or the user) runs `mineru parse <pdf> --pages all` on this computer, and Cite Check reads
// the result MinerU stored for that exact file (found by the PDF's SHA-256).
import { PREF_PREFIX } from '../constants.js';
import { chooseParse, MINERU_SUPPORTED, mineruDocDir, pagesFromMinerU } from '../lib/mineru.js';

const pref = key => Zotero.Prefs.get(`${PREF_PREFIX}.${key}`, true);

export const mineruEnabled = () => pref('useMinerU') !== false;

/** MinerU's home folder: the setting, else ~/.mineru (MinerU's default). */
export function mineruHome() {
	const custom = String(pref('mineruHome') || '').trim();
	return custom || PathUtils.join(Services.dirsvc.get('Home', Components.interfaces.nsIFile).path, '.mineru');
}

/** The MinerU command for instructions: the setting, else a `mineru` found in a conda env, else "mineru". */
export async function mineruCommand() {
	const custom = String(pref('mineruCommand') || '').trim();
	if (custom) return custom;
	const home = Services.dirsvc.get('Home', Components.interfaces.nsIFile).path;
	for (const base of ['miniforge3', 'mambaforge', 'miniconda3', 'anaconda3']) {
		const path = PathUtils.join(home, base, 'envs', 'mineru', 'bin', 'mineru');
		if (await IOUtils.exists(path)) return path;
	}
	return 'mineru';
}

/** The official MinerU agent skill, when installed where agents look for shared skills. */
export async function mineruSkillPath() {
	const home = Services.dirsvc.get('Home', Components.interfaces.nsIFile).path;
	for (const dir of [['.agents', 'skills', 'mineru'], ['.claude', 'skills', 'mineru']]) {
		const path = PathUtils.join(home, ...dir, 'SKILL.md');
		if (await IOUtils.exists(path)) return path;
	}
	return null;
}

/** SHA-256 of a file, hex (MinerU names its results by it). */
export async function sha256File(path) {
	const bytes = await IOUtils.read(path);
	const hash = Components.classes['@mozilla.org/security/hash;1'].createInstance(Components.interfaces.nsICryptoHash);
	hash.init(hash.SHA256);
	hash.update(bytes, bytes.length);
	const raw = hash.finish(false);
	let hex = '';
	for (let i = 0; i < raw.length; i++) hex += raw.charCodeAt(i).toString(16).padStart(2, '0');
	return hex;
}

/** The command an agent runs for this PDF. */
export async function mineruParseCommand(pdfPath) {
	const cmd = await mineruCommand();
	const q = s => `"${String(s).replace(/(["\\$`])/g, '\\$1')}"`;
	return `${/\s/.test(cmd) ? q(cmd) : cmd} parse ${q(pdfPath)} --pages all --tier standard --wait 1800 --json`;
}

/**
 * MinerU's result for a PDF, as SDT-like pages.
 * @param {string} pdfPath
 * @param {number[][]} [pageSizes] [width, height] per page, when MinerU has none
 * @returns {Promise<{ ok: true, pages: object[][], heights: number[], tier: string, version: string, sha256: string }
 *   | { ok: false, reason: string, sha256?: string }>}
 */
export async function ocrPages(pdfPath, pageSizes = []) {
	if (!mineruEnabled()) return { ok: false, reason: 'MinerU is turned off in the settings' };
	const sha256 = await sha256File(pdfPath);
	const dir = mineruDocDir(mineruHome(), sha256);
	if (!(await IOUtils.exists(dir))) return { ok: false, sha256, reason: 'MinerU has not parsed this PDF' };
	const files = [];
	for (const tierDir of await IOUtils.getChildren(dir)) {
		const tier = PathUtils.filename(tierDir);
		if (!(await IOUtils.exists(tierDir)) || (await IOUtils.stat(tierDir)).type !== 'directory') continue;
		for (const file of await IOUtils.getChildren(tierDir)) {
			const name = PathUtils.filename(file);
			if (!name.endsWith('.json')) continue;
			try {
				const doc = await IOUtils.readJSON(file);
				doc.__stamp = Number((/_(\d+)\.json$/.exec(name) || [])[1] || 0);
				files.push({ tier, name, doc });
			}
			catch {
				// a file MinerU is still writing
			}
		}
	}
	const pick = chooseParse(files);
	if (!pick.ok) return { ok: false, sha256, reason: `${pick.reason} (Cite Check reads MinerU ${MINERU_SUPPORTED.versions})` };
	const { pages, heights } = pagesFromMinerU(pick.doc, { pageSizes });
	return { ok: true, pages, heights, tier: pick.tier, version: pick.version, sha256 };
}
