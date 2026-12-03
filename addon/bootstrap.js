/* Cite Check: bootstrap. Registers the chrome package (windows under content/), loads the bundled plugin
 * (content/scripts/cite-check.js, built from src/ by esbuild) and forwards Zotero's lifecycle hooks to it.
 * Everything the plugin registers is removed again in shutdown(). */

var chromeHandle = null;

function install() {}

async function startup({ id, version, rootURI }, reason) {
	const aomStartup = Cc['@mozilla.org/addons/addon-manager-startup;1'].getService(Ci.amIAddonManagerStartup);
	const manifestURI = Services.io.newURI(rootURI + 'manifest.json');
	chromeHandle = aomStartup.registerChrome(manifestURI, [['content', 'cite-check', rootURI + 'content/']]);

	// A fresh copy on every start, so an upgrade or a dev reload never runs cached code.
	const ctx = { rootURI };
	ctx._globalThis = ctx;
	Services.scriptloader.loadSubScriptWithOptions(rootURI + 'content/scripts/cite-check.js', {
		target: ctx,
		ignoreCache: true,
	});
	await Zotero.CiteCheck.onStartup({ id, version, rootURI, reason });
}

function onMainWindowLoad({ window }) {
	Zotero.CiteCheck?.onMainWindowLoad(window);
}

function onMainWindowUnload({ window }) {
	Zotero.CiteCheck?.onMainWindowUnload(window);
}

async function shutdown({ id, version, rootURI }, reason) {
	if (reason === APP_SHUTDOWN) return;
	try {
		await Zotero.CiteCheck?.onShutdown();
	}
	finally {
		delete Zotero.CiteCheck;
		chromeHandle?.destruct();
		chromeHandle = null;
		// Windows of the next version must not come from the chrome cache of this one.
		Services.obs.notifyObservers(null, 'chrome-flush-caches');
	}
}

function uninstall() {}
