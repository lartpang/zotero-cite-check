// Cite Check settings pane: the MCP server's address and buttons to copy agent configurations / renew the token.
/* global Zotero, document, setTimeout */
(function () {
	const addon = Zotero.CiteCheck;
	if (!addon) return;
	const byId = id => document.getElementById(id);
	const show = (l10nId) => {
		const note = byId('cite-check-mcp-copied');
		if (note) document.l10n.setAttributes(note, l10nId);
	};
	const finder = byId('cite-check-fulltext-status');
	if (finder) {
		const fp = Zotero.FulltextPlus;
		if (fp && fp.apiVersion >= 1) document.l10n.setAttributes(finder, 'cite-check-pref-fulltext-found', { version: String(fp.version || '') });
		else document.l10n.setAttributes(finder, 'cite-check-pref-fulltext-missing');
	}
	const mineru = byId('cite-check-mineru-status');
	if (mineru && addon.mineruInfo) {
		addon.mineruInfo().then((info) => {
			document.l10n.setAttributes(mineru, 'cite-check-pref-mineru-status', {
				command: info.command, skill: info.skill || '-', versions: info.versions, home: info.home,
			});
		}).catch(() => {});
	}
	const url = byId('cite-check-mcp-url');
	if (url) url.textContent = addon.mcpURL();
	const on = (id, fn) => byId(id)?.addEventListener('command', fn);
	// Copying installs the bridge first; when that fails nothing is copied and the reason is shown (click to retry).
	const copy = kind => addon.copyMCPConfig(kind).then((r) => {
		if (r.ok) show('cite-check-pref-mcp-copied');
		else if (r.reason === 'http-off') show('cite-check-pref-mcp-http-off');
		else if (r.reason === 'token') {
			const note = byId('cite-check-mcp-copied');
			if (note) document.l10n.setAttributes(note, 'cite-check-pref-mcp-token-failed', { error: r.error || '' });
		}
		else {
			const note = byId('cite-check-mcp-copied');
			if (note) document.l10n.setAttributes(note, 'cite-check-pref-mcp-bridge-failed', { error: r.error || '' });
		}
	});
	on('cite-check-mcp-copy-claude', () => copy('claude'));
	on('cite-check-mcp-copy-json', () => copy('json'));
	// The plain HTTP configuration only while plain token requests are allowed.
	const bearer = byId('cite-check-pref-mcp-bearer');
	const json = byId('cite-check-mcp-copy-json');
	const sync = () => {
		if (json) json.disabled = !Zotero.Prefs.get('extensions.cite-check.mcpAllowBearer', true);
	};
	bearer?.addEventListener('command', () => setTimeout(sync, 0));
	sync();
	on('cite-check-mcp-copy-stdio', () => copy('stdio'));
	// Projects open to agents on the MCP server, each with a button that closes it again.
	const list = byId('cite-check-mcp-projects');
	const renderProjects = () => {
		if (!list || !addon.mcpAgentProjects) return;
		addon.mcpAgentProjects().then((projects) => {
			list.replaceChildren();
			if (!projects.length) {
				const none = document.createElement('span');
				none.className = 'description-secondary';
				document.l10n.setAttributes(none, 'cite-check-pref-mcp-projects-none');
				list.append(none);
				return;
			}
			for (const p of projects) {
				const row = document.createElement('div');
				row.style.cssText = 'display:flex;gap:6px;align-items:center';
				const name = document.createElement('span');
				name.textContent = p.title;
				name.title = p.project_id;
				const revoke = document.createElement('button');
				document.l10n.setAttributes(revoke, 'cite-check-pref-mcp-revoke');
				revoke.addEventListener('click', () => {
					addon.revokeAgentProject(p.project_id);
					renderProjects();
				});
				row.append(name, revoke);
				list.append(row);
			}
		}).catch(e => Zotero.logError(e));
	};
	renderProjects();
	on('cite-check-mcp-renew', () => {
		if (addon.renewMCPToken()) show('cite-check-pref-mcp-renewed');
	});
})();
