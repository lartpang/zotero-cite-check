// Single source for the plugin's identity. Imported by the bundled plugin code and by zotero-plugin.config.mjs.
export const ADDON_ID = 'cite-check@cite-check.local';
export const ADDON_NAME = 'Cite Check';
/** Global object the plugin exposes while it runs: Zotero.CiteCheck (tests wait for `.initialized`). */
export const ADDON_INSTANCE = 'CiteCheck';
/** Every preference key starts with this (written out in full in prefs.js and preferences.xhtml). */
export const PREF_PREFIX = 'extensions.cite-check';
/** Fluent file under addon/locale/<lang>/, registered automatically by Zotero. Message IDs start with "cite-check-". */
export const FTL_FILE = 'cite-check.ftl';
/** Tag on everything this tool creates (annotations, notes), so re-runs only replace its own objects. */
export const OWN_TAG = 'cite-check';
