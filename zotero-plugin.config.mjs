// zotero-plugin-scaffold configuration: one toolchain for development, tests in Zotero and release builds.
//   npm start            separate Zotero (profile and library in .scaffold/), plugin installed from source, hot reload
//   npm run build        build/cite-check.xpi + build/update.json (a published GitHub release builds and attaches them)
//   npm run test:zotero  mocha specs in test/zotero/ run inside a real Zotero
//
// Local settings (ZOTERO_PLUGIN_ZOTERO_BIN_PATH, ...) live in .local/.env (git-ignored, see .local.env.example).
// Variables already set in the shell win.
import { existsSync } from 'node:fs';
import process from 'node:process';
import { defineConfig } from 'zotero-plugin-scaffold';
import { ADDON_ID, ADDON_INSTANCE, ADDON_NAME, PREF_PREFIX } from './src/constants.js';

const LOCAL_ENV = '.local/.env';
if (existsSync(LOCAL_ENV)) process.loadEnvFile(LOCAL_ENV);

export default defineConfig({
	source: ['src', 'addon'],
	dist: 'build',
	name: ADDON_NAME,
	id: ADDON_ID,
	namespace: 'cite-check',
	xpiName: 'cite-check',
	// Releases (.github/workflows/release.yml) carry cite-check.xpi and update.json. Installed builds check the
	// update.json of the latest release, so publishing a newer release makes Zotero offer the update; each version's
	// entry points at the XPI of its own release.
	updateURL: 'https://github.com/{{owner}}/{{repo}}/releases/latest/download/{{updateJson}}',
	xpiDownloadLink: 'https://github.com/{{owner}}/{{repo}}/releases/download/v{{version}}/{{xpiName}}.xpi',

	build: {
		assets: ['addon/**/*.*'],
		// IDs, file names and preference keys are written out in full in the sources (official advice: prefix
		// everything that lands in a shared document). Scaffold's rewriting and generated typings are off, so what
		// the code says is what Zotero sees.
		fluent: { prefixLocaleFiles: false, prefixFluentMessages: false, dts: false },
		prefs: { prefixPrefKeys: false, prefix: PREF_PREFIX, dts: false },
		// addon/manifest.json is the template; scaffold adds name, version, id and update_url.
		makeManifest: { enable: true },
		esbuildOptions: [
			{
				entryPoints: ['src/index.js'],
				bundle: true,
				format: 'iife',
				target: 'firefox140',
				charset: 'utf8',
				legalComments: 'inline',
				outfile: 'build/addon/content/scripts/cite-check.js',
			},
			// The analyzer tool copied into each exported project folder (run by Claude Code / Codex with Node).
			{
				entryPoints: ['src/analyzer/cli.js'],
				bundle: true,
				platform: 'node',
				format: 'esm',
				target: 'node18',
				charset: 'utf8',
				banner: { js: '#!/usr/bin/env node' },
				define: { __VERSION__: JSON.stringify(process.env.npm_package_version || '0') },
				outfile: 'build/addon/content/analyzer/cite-check.mjs',
			},
		],
	},

	server: {
		// Browser Toolbox opens with Zotero (devtools for the main window and the reader iframes).
		devtools: true,
		// Zotero.debug() output goes to .scaffold/logs/.
		debugOutputFile: true,
	},

	test: {
		entries: ['test/zotero'],
		waitForPlugin: `() => Zotero.${ADDON_INSTANCE}?.initialized`,
		mocha: { timeout: 30000 },
	},
});
