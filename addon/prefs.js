/* Default preferences (read by Zotero on every startup). Keys are written out in full. */
// Agent that runs the check: "claude" (Claude Code), "codex", "gemini" (Gemini CLI), "copilot" (Copilot CLI), or
// "custom" (agentCommand, a template with {dir}, {prompt}, {model}). Every export also writes MCP configs for
// Claude Code, Codex, Gemini CLI, Copilot CLI, VS Code and Cursor, so any of them gets the cite-check tools.
pref("extensions.cite-check.agent", "claude");
// Model for the agent, as that agent names it. Empty: Sonnet for Claude Code (on MAMITA's 36 citations it agreed with
// Opus on 34 at about half the cost; Haiku missed real problems), the agent's own default for the others.
pref("extensions.cite-check.agentModel", "");
pref("extensions.cite-check.agentCommand", "");
// Folder for project files (manifest.json, citations.jsonl, results.jsonl, texts). Empty: <Zotero data directory>/cite-check.
pref("extensions.cite-check.projectsDir", "");
// Put the citing paper's full text into the project folder (text/citing.json; the read_citing_page tool). Off: agents
// get only the citation sentences and their context (citations.jsonl).
pref("extensions.cite-check.exportCitingText", true);
// Every folder that has held projects (set by Cite Check): turning the option above off cleans them all.
pref("extensions.cite-check.projectRoots", "[]");
// OpenAlex API key (free, https://openalex.org/settings/api). Empty: requests share OpenAlex's small free daily budget
// with everyone on the same IP address.
pref("extensions.cite-check.openalexApiKey", "");
// When neither Crossref nor OpenAlex finds a reference, create the item from the reference text (tagged 待核对).
pref("extensions.cite-check.createFromReference", false);
// MCP server inside Zotero (POST http://127.0.0.1:<port>/cite-check/mcp). Agents connect through the stdio bridge
// (cite-check.mjs mcp --zotero), which signs every request with mcpToken; the token never crosses the wire.
pref("extensions.cite-check.mcpEnabled", true);
// Tools that change the library (create projects and items, attach PDFs, write annotations) and library search, for
// agents; with it agents also reach every check project. Off by default: agents then reach only the projects in
// mcpProjects (those the user started a check for), read-only plus submitting results.
pref("extensions.cite-check.mcpAllowWrite", false);
pref("extensions.cite-check.mcpProjects", "[]");
// Accept "Authorization: Bearer <mcpToken>" over plain HTTP. Off by default: Zotero's debug output logs request
// headers and JSON bodies, so the token and paper text would end up in that log.
pref("extensions.cite-check.mcpAllowBearer", false);
// Created on first start (CSPRNG, 256 bits); "Renew" in the settings makes a new one (agents then need the new
// configuration). mcpTokenVersion: tokens of older versions are replaced once.
pref("extensions.cite-check.mcpToken", "");
pref("extensions.cite-check.mcpTokenVersion", 0);
// Who looks for PDFs in "Get Full Text": "auto" = the Fulltext Plus plugin when it runs (parallel, more sources,
// manual-download queue), else Zotero's Find Available PDF; "zotero" = always Zotero's.
pref("extensions.cite-check.fulltextFinder", "auto");
// Scanned PDFs: read MinerU's OCR result (from its local library, ~/.mineru) when an agent or the user has run MinerU
// on the file. Cite Check never runs MinerU and never uploads. mineruCommand: the command shown in instructions
// (empty: a "mineru" conda env is looked for, else "mineru"); mineruHome: MinerU's home folder (empty: ~/.mineru).
pref("extensions.cite-check.useMinerU", true);
pref("extensions.cite-check.mineruCommand", "");
pref("extensions.cite-check.mineruHome", "");
// Result language: what Cite Check writes into the library (annotation comments, the annotation note) and asks agents
// to write (claims, reasons). "auto" = Zotero's interface language; "zh"; "en". Stored verdicts stay as they are.
pref("extensions.cite-check.resultLanguage", "auto");
// Set by Cite Check: how far projects of older versions have been brought up to date (2: projects written back have
// their check record, old evidence comments carry no text of the paper). legacyHumanVerdicts: human verdicts of older
// projects never written back, kept on this computer until the first write-back or verdict creates the record.
pref("extensions.cite-check.migrationLevel", 0);
pref("extensions.cite-check.legacyHumanVerdicts", "{}");
