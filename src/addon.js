// Lifecycle of the running plugin. UI goes through official plugin APIs (Zotero 10); internal Zotero APIs live in
// src/zotero/ so each Zotero version can be checked by the specs in test/zotero/.
import { createJobs } from './jobs.js';
import { importBatch } from './services.js';
import { ADDON_ID, FTL_FILE } from './constants.js';
import {
	clearProjectAnnotations, copyClaudeCommand, createProject, deleteProject, exportManifest, getFulltext, judgeCitation, openAnnotationNote,
	writeAnnotations,
} from './commands.js';
import { createReaderHook } from './ui/reader-hook.js';
import { PREF_PREFIX } from './constants.js';
import { cleanLegacyEvidenceComments, migrateProjects, tidyProjectFolders, tidyRecords } from './zotero/record.js';
import { resultLabels } from './zotero/language.js';
import { agentSettings, exportCitingText, installBridge, withdrawCitingTexts } from './zotero/export.js';
import { agentProjects, allowProjectForAgents, ensureTokenFile, mcpClientConfig, mcpEnabled, mcpToken, mcpURL, mcpWriteAllowed, projectAllowedForAgents, registerMCPEndpoint } from './zotero/mcp-host.js';
import { mineruCommand, mineruHome, mineruSkillPath } from './zotero/ocr.js';
import { MINERU_SUPPORTED } from './lib/mineru.js';
import { registerMenus } from './menus.js';
import { closeImportWindows } from './ui/import-window.js';
import { registerSection } from './ui/section.js';
import { projectIdOf } from './lib/project-model.js';
import { loadProject, projectsRoot, rememberRoot } from './zotero/project.js';

const PROJECT_DIR_RE = /^p_(\d+)_([A-Z0-9]{8})$/;

export function createAddon() {
	let initialized = false;
	let rootURI = '';
	let version = '';
	let l10n = null;
	const cleanups = [];
	/** "libraryID/itemKey" of every paper that has a project (from the project folders' names). */
	const projectIndex = new Set();
	const sectionRefreshers = new Set();
	/** project_id → import batch of this session (live or finished), so its window can be reopened. */
	const batches = new Map();
	/** Clicks on Cite Check's highlights and their context menu (src/ui/reader-hook.js). */
	let readerHook = null;
	let bridgePath = '';
	/** Steps started by agents; the lock also keeps the item pane's buttons off a project an agent is working on. */
	let jobRefresh = null;
	const jobs = createJobs({
		// The item pane shows what an agent is doing; progress repaints it at most once a second.
		onChange: () => {
			if (jobRefresh) return;
			jobRefresh = Zotero.Promise.delay(1000).then(() => {
				jobRefresh = null;
				for (const refresh of sectionRefreshers) Promise.resolve().then(refresh).catch(e => Zotero.logError(e));
			});
		},
	});

	function insertFTL(win) {
		win.MozXULElement.insertFTLIfNeeded(FTL_FILE);
	}

	function removeFTL(win) {
		win.document.querySelector(`link[rel="localization"][href="${FTL_FILE}"]`)?.remove();
	}

	async function scanProjects() {
		projectIndex.clear();
		try {
			const root = projectsRoot();
			if (!(await IOUtils.exists(root))) return;
			for (const child of await IOUtils.getChildren(root)) {
				const m = PathUtils.filename(child).match(PROJECT_DIR_RE);
				if (m) projectIndex.add(m[1] + '/' + m[2]);
			}
		}
		catch (e) {
			Zotero.logError(e);
		}
	}

	const actions = {
		getFulltext: project => getFulltext(addon, project),
		exportManifest: project => exportManifest(addon, project),
		copyClaudeCommand: project => copyClaudeCommand(addon, project),
		agentLabel: () => agentSettings().label,
		runningJob: project => jobs.running(project.project_id),
		writeAnnotations: project => writeAnnotations(addon, project),
		openAnnotationNote: project => openAnnotationNote(project),
		clearAnnotations: project => clearProjectAnnotations(addon, project),
		deleteProject: project => deleteProject(addon, project),
		judgeCitation: (projectId, citeIDs) => judgeCitation(addon, projectId, citeIDs),
		/** The Zotero MCP server: whether it is on, whether agents may use this project, and switching that. */
		mcpAccess: project => ({ enabled: mcpEnabled(), allowed: projectAllowedForAgents(project.project_id), writeAll: mcpWriteAllowed() }),
		setMCPAccess: (project, allowed) => {
			allowProjectForAgents(project.project_id, allowed);
			addon.projectChanged(project);
		},

		reparse: (project) => {
			const item = Zotero.Items.getByLibraryAndKey(project.library_id, project.citing_item);
			if (item) createProject(addon, item);
		},
		/** Import window of the project: the live batch, or one rebuilt from project.json (retry still works). */
		openImport: (project, filter = 'all') => importBatch(addon, project).open(filter),
		openFolder: (project) => {
			const dir = PathUtils.join(projectsRoot(), project.project_id);
			Zotero.File.reveal(PathUtils.join(dir, 'project.json'));
		},
		selectItem: (project, ref) => {
			const item = Zotero.Items.getByLibraryAndKey(project.library_id, ref.item_key);
			if (item) Zotero.getActiveZoteroPane()?.selectItem(item.id);
		},
	};

	const addon = {
		id: ADDON_ID,
		sectionRefreshers,
		get initialized() {
			return initialized;
		},
		get version() {
			return version;
		},
		get rootURI() {
			return rootURI;
		},
		get readerHook() {
			return readerHook;
		},
		jobs,

		async onStartup(data) {
			rootURI = data.rootURI;
			version = data.version;
			await Promise.all([Zotero.initializationPromise, Zotero.unlockPromise, Zotero.uiReadyPromise]);
			await scanProjects();

			const paneID = await Zotero.PreferencePanes.register({
				pluginID: ADDON_ID,
				src: rootURI + 'preferences.xhtml',
				scripts: [rootURI + 'content/preferences.js'],
				image: rootURI + 'icon.svg',
			});
			cleanups.push(() => Zotero.PreferencePanes.unregister(paneID));

			for (const menuID of registerMenus(addon)) {
				cleanups.push(() => Zotero.MenuManager.unregisterMenu(menuID));
			}

			const sectionID = registerSection(addon, actions);
			if (sectionID) cleanups.push(() => Zotero.ItemPaneManager.unregisterSection(sectionID));

			// MCP server inside Zotero (src/zotero/mcp-host.js), and the stdio bridge for agents without HTTP.
			cleanups.push(registerMCPEndpoint(version, addon));

			// "Give agents the full text of the paper" turned off (now, or while Cite Check was not running): take the
			// paper's text out of every project folder, not only the next one exported.
			// Turned off now: what could not be cleaned is listed. At start: cleaned again quietly (a disk that was not
			// mounted, a folder that failed before).
			const withdraw = (report) => {
				if (!exportCitingText()) {
					withdrawCitingTexts().then(({ failed, unavailable }) => {
						const left = [...failed, ...unavailable];
						if (report && left.length) addon.alert('cite-check-withdraw-failed', { count: left.length, folders: left.join('\n') });
					}).catch(e => Zotero.logError(e));
				}
			};
			const citingObserver = Zotero.Prefs.registerObserver(`${PREF_PREFIX}.exportCitingText`, () => withdraw(true), true);
			cleanups.push(() => Zotero.Prefs.unregisterObserver(citingObserver));
			withdraw(false);
			installBridge().then((path) => {
				bridgePath = path;
			}).catch(e => Zotero.logError(e));

			// Settings of 0.15 (signing the project folder's records) that the check record made unnecessary.
			for (const old of ['annotationMapSecret', 'annotationMapsSigned', 'humanVerdictsSigned']) Zotero.Prefs.clear(`${PREF_PREFIX}.${old}`, true);

			readerHook = createReaderHook(addon, actions);
			// After updating: projects of older versions move to check records (only those written back before, with what
			// that write-back had; see migrateProjects), their folders and records are tidied (once). Old evidence comments
			// lose the paper's text: searched in the whole database at every start, so highlights that sync in later or
			// belong to moved folders are covered too.
			const MIGRATION = 3;
			(async () => {
				rememberRoot();
				if ((Zotero.Prefs.get(`${PREF_PREFIX}.migrationLevel`, true) || 0) < MIGRATION) {
					await migrateProjects();
					await tidyProjectFolders();
					await tidyRecords();
					Zotero.Prefs.set(`${PREF_PREFIX}.migrationLevel`, MIGRATION, true);
					Zotero.Prefs.clear(`${PREF_PREFIX}.recordMigrated`, true);
				}
				const { changed } = await cleanLegacyEvidenceComments(resultLabels());
				await readerHook?.reload();
				if (changed) addon.alert('cite-check-migrated-evidence', { count: changed });
			})().catch(e => Zotero.logError(e));
			cleanups.push(() => {
				readerHook.destroy();
				readerHook = null;
			});

			for (const win of Zotero.getMainWindows()) addon.onMainWindowLoad(win);
			initialized = true;
			Zotero.debug(`Cite Check ${version}: started`);
		},

		onMainWindowLoad(win) {
			insertFTL(win);
		},

		onMainWindowUnload(win) {
			removeFTL(win);
		},

		async onShutdown() {
			initialized = false;
			for (const f of cleanups.splice(0).reverse()) {
				try {
					f();
				}
				catch (e) {
					Zotero.logError(e);
				}
			}
			for (const batch of batches.values()) batch.controller.cancel();
			batches.clear();
			closeImportWindows();
			sectionRefreshers.clear();
			for (const win of Zotero.getMainWindows()) removeFTL(win);
		},

		// ---- used by commands and UI ----------------------------------------------------------------------------

		createProject: item => createProject(addon, item),

		setBatch(projectId, batch) {
			batches.set(projectId, batch);
		},

		getBatch(libraryID, itemKey) {
			return batches.get(projectIdOf(libraryID, itemKey)) || null;
		},

		hasProject(libraryID, itemKey) {
			return projectIndex.has(libraryID + '/' + itemKey);
		},

		/** After a project was deleted: forget it and refresh the sections (the section hides itself). */
		projectRemoved(project) {
			projectIndex.delete(project.library_id + '/' + project.citing_item);
			batches.delete(project.project_id);
			for (const refresh of sectionRefreshers) {
				Promise.resolve().then(refresh).catch(e => Zotero.logError(e));
			}
		},

		/** After a project was saved: index it and refresh every visible project section. */
		projectChanged(project) {
			projectIndex.add(project.library_id + '/' + project.citing_item);
			for (const refresh of sectionRefreshers) {
				Promise.resolve().then(refresh).catch(e => Zotero.logError(e));
			}
		},

		// ---- MCP settings (preferences pane) --------------------------------------------------------------------

		mcpURL: () => mcpURL(),

		/** What the settings show about MinerU: the command, the official skill, the versions read, the home folder. */
		async mineruInfo() {
			return { command: await mineruCommand(), skill: await mineruSkillPath(), versions: MINERU_SUPPORTED.versions, home: mineruHome() };
		},

		/**
		 * Copies an MCP client configuration: "claude" (command), "stdio" (bridge), "json" (plain HTTP, only when the
		 * user allowed plain token requests). The bridge is (re)installed first and the configuration names it by its
		 * absolute path: a configuration that would make an agent run some other cite-check.mjs with the token is never
		 * handed out.
		 * @returns {Promise<{ ok: true, text: string } | { ok: false, reason: 'http-off'|'bridge', error?: string }>}
		 */
		async copyMCPConfig(kind) {
			let path;
			try {
				path = await installBridge();
			}
			catch (e) {
				Zotero.logError(e);
				return { ok: false, reason: 'bridge', error: e?.message || String(e) };
			}
			if (!path || !PathUtils.isAbsolute(path)) return { ok: false, reason: 'bridge', error: `not an absolute path: ${path}` };
			bridgePath = path;
			let tokenFile;
			try {
				tokenFile = await ensureTokenFile();
			}
			catch (e) {
				Zotero.logError(e);
				return { ok: false, reason: 'token', error: e?.message || String(e) };
			}
			const config = mcpClientConfig(path, tokenFile);
			if (kind === 'json' && !config.json) return { ok: false, reason: 'http-off' };
			const text = kind === 'claude' ? config.claude : JSON.stringify(kind === 'stdio' ? config.stdio : config.json, null, 2);
			Zotero.Utilities.Internal.copyTextToClipboard(text);
			return { ok: true, text };
		},

		/** Projects open to agents on the Zotero MCP server, with their titles (settings list). */
		async mcpAgentProjects() {
			const out = [];
			for (const id of agentProjects()) {
				const m = PROJECT_DIR_RE.exec(id);
				let title = id;
				try {
					const project = m && await loadProject(Number(m[1]), m[2], { mismatch: 'ignore' });
					if (project) title = project.short_title || title;
					else if (m) title = `${id} (?)`;
				}
				catch {
					// keep the id
				}
				out.push({ project_id: id, title });
			}
			return out;
		},

		revokeAgentProject(projectId) {
			allowProjectForAgents(projectId, false);
			for (const refresh of sectionRefreshers) Promise.resolve().then(refresh).catch(e => Zotero.logError(e));
		},

		renewMCPToken() {
			if (!Services.prompt.confirm(Zotero.getMainWindow(), 'Cite Check', addon.str('cite-check-confirm-renew-token'))) return false;
			mcpToken({ renew: true });
			ensureTokenFile().catch(e => Zotero.logError(e));
			return true;
		},

		/** Localized string (Localization is a window global, not one of the bootstrap scope). */
		str(id, args) {
			if (!l10n) l10n = new (Zotero.getMainWindow().Localization)([FTL_FILE], true);
			return l10n.formatValueSync(id, args) || id;
		},

		alert(id, args) {
			Services.prompt.alert(Zotero.getMainWindow(), 'Cite Check', addon.str(id, args));
		},
	};
	return addon;
}
