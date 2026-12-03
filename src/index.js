// Entry point bundled by esbuild into addon/content/scripts/cite-check.js and loaded by bootstrap.js.
import { ADDON_INSTANCE } from './constants.js';
import { createAddon } from './addon.js';

Zotero[ADDON_INSTANCE] = createAddon();
