cite-check-menu-new-project =
    .label = Create Citation Check Project…
cite-check-not-ready = This step is not implemented yet.

cite-check-pref-analyzer-title = Agent for the check
cite-check-pref-agent = Agent
cite-check-pref-agent-custom =
    .label = Custom command
cite-check-pref-agent-model = Model (as the agent names it; empty: Sonnet for Claude Code, the agent’s default otherwise)
cite-check-pref-agent-command = Custom command template (for “Custom command”; may use {"{"}dir{"}"}, {"{"}prompt{"}"}, {"{"}model{"}"})
cite-check-pref-agent-help = “Start Check” copies a command built from these. Every export also writes AGENTS.md and project-level MCP configs for Claude Code, Codex, Gemini CLI, Copilot CLI, VS Code and Cursor into the project folder, so these agents get the cite-check tools when started there (the first time they may ask you to approve the server or trust the folder). Other agents that read AGENTS.md can do the check with the files and cite-check.mjs.
cite-check-pref-projects-dir = Folder for project files (empty: “cite-check” in the Zotero data directory)
cite-check-pref-citing-text =
    .label = Give agents the full text of the paper being checked
cite-check-pref-citing-text-help = The project folder holds the full texts of the cited PDFs and, with this on, of the paper itself, so the agent can read more context around a citation. The agent sends what it reads to its model service. Turn this off for a confidential manuscript: agents then see only the sentences with citations and their context. Applies from the next export.
cite-check-pref-fulltext-title = Getting the full text
cite-check-pref-fulltext-auto =
    .label = Use Fulltext Plus when installed (parallel lookups, more sources, manual-download queue), else Zotero’s own
cite-check-pref-fulltext-zotero =
    .label = Always use Zotero’s “Find Available PDF”
cite-check-pref-fulltext-found = Fulltext Plus { $version } found.
cite-check-pref-fulltext-missing = Fulltext Plus not found (0.2.0 or later, enabled); Zotero’s own lookup is used.
cite-check-pref-ocr-title = Scanned PDFs (MinerU OCR)
cite-check-pref-use-mineru =
    .label = For scanned PDFs, use the text MinerU recognized on this computer
cite-check-pref-mineru-command = MinerU command (empty: look for a conda env named mineru)
cite-check-pref-mineru-home = MinerU home folder (empty: ~/.mineru)
cite-check-pref-mineru-status = Command: { $command } · Official skill: { $skill } · Reads MinerU { $versions } results · Home: { $home }. Cite Check never runs MinerU or uploads files: an agent runs it on this computer following the official skill, and Cite Check reads the result by the PDF's SHA-256.
cite-check-pref-import-title = Importing references
cite-check-pref-from-reference =
    .label = Create items from the reference text when nothing is found
cite-check-pref-from-reference-help = When neither Crossref nor OpenAlex knows a reference (e.g. a proceedings preface), its title, authors, venue and year are taken from the reference itself. These items are tagged “待核对” (to check). Not used when a lookup failed because of the network.
cite-check-pref-openalex-title = OpenAlex
cite-check-pref-openalex-key = API key (optional)
cite-check-pref-openalex-help = Used for looking up references that Crossref does not know. Without a key, everyone on your network shares a small free daily allowance; a free key from openalex.org/settings/api has its own. The key is stored in Zotero’s settings and sent only to api.openalex.org.

## Creating a project

cite-check-prompt-collection = Collection for the cited references (use “/” for sub-collections):
cite-check-progress-create = Create check project
cite-check-progress-reading = Reading the paper’s text…
cite-check-progress-resolving = Processing references: { $done } / { $total }
cite-check-progress-created = Done: { $existing } already in the library, { $imported } imported, { $unresolved } not recognised.
cite-check-progress-fulltext = Get full text
cite-check-progress-fulltext-done = Full text (found by { $finder ->
    [fulltext-plus] Fulltext Plus
   *[other] Zotero
}): { $found } usable, { $missing } without a PDF (“缺全文”){ $needsManual ->
    [0] {""}
   *[other] , { $needsManual } of them need a manual download (Fulltext Plus’s manual-download queue)
}{ $unreadable ->
    [0] {""}
   *[other] , { $unreadable } without readable text (“全文不可读”)
}{ $mismatch ->
    [0] {""}
   *[other] , { $mismatch } PDFs may be another paper (“全文待核对”)
}.

cite-check-error-no-pdf = Select a paper that has a PDF.
cite-check-error-collection-path = The collection path is empty.
cite-check-error-scanned = This PDF has no text layer (scanned?). The MinerU command for it is on the clipboard: run it in a terminal (recognition happens on this computer), then create the project again.
cite-check-error-no-bibliography = No reference list was found in this PDF.
cite-check-error-sdt = Zotero could not read the PDF’s text ({ $reason }).
cite-check-error-generic = Something went wrong: { $reason }

## Item pane section

cite-check-section-header =
    .label = Citation Check
cite-check-section-sidenav =
    .tooltiptext = Citation Check
cite-check-section-loading = Loading…
cite-check-button-fulltext = Get Full Text
cite-check-section-unresolved = { $count } references were not found or created:
cite-check-button-show-unresolved = Show Not Found…
cite-check-button-import-window = Import Results…
cite-check-progress-parsed = Found { $total } references; looking them up in the import window.
cite-check-error-identifier = Enter a DOI (10.…), a doi.org link or an arXiv id.
cite-check-error-row-busy = This reference is still being processed.
cite-check-error-url = Enter a web address starting with http:// or https://.
cite-check-progress-reading-pdfs = Reading PDF text: { $done } / { $total }
cite-check-progress-export = Export for checking
cite-check-progress-export-done = Found { $places } citation places ({ $citations } citations of { $cited } / { $references } references); { $notCheckable } cannot be checked (no full text). The files are in the project folder.
cite-check-step-references = References
cite-check-step-references-detail = { $total } ({ $style }) · { $existing } in library · { $new } imported · { $unresolved } not recognised
cite-check-step-fulltext = Full text
cite-check-step-fulltext-detail = { $found } / { $total } usable{ $unreadable ->
    [0] {""}
   *[other] {" · "}{ $unreadable } without readable text
}{ $mismatch ->
    [0] {""}
   *[other] {" · "}{ $mismatch } PDFs may be another paper (tagged “全文待核对”)
}
cite-check-step-citations = Citations
cite-check-step-citations-detail = { $places } places · { $citations } citations · { $cited } / { $references } cited · { $notCheckable } not checkable{ $uncited ->
    [0] {""}
   *[other] {" · "}{ $uncited } never cited in the text
}
cite-check-step-citations-none = located automatically after the full text
cite-check-status-tip-existing =
    .title = Already in the library
cite-check-status-tip-new =
    .title = Imported
cite-check-status-tip-unresolved =
    .title = Not recognised
cite-check-status-tip-cancelled =
    .title = Cancelled
cite-check-section-button-reparse =
    .tooltiptext = Parse Again…
cite-check-section-button-folder =
    .tooltiptext = Show Project Files
cite-check-step-check = Check
cite-check-step-check-detail = { $done } / { $total } checked · { $supported } supported · { $partly } partly · { $unsupported } not supported · { $noEvidence } no evidence · { $notCheckable } not checkable{ $wrongReference ->
    [0] {""}
   *[other] {" · "}{ $wrongReference } possibly wrong reference
}{ $human ->
    [0] {""}
   *[other] {" · "}{ $human } reviewed by a human, { $agree } agree with the model
}
cite-check-step-check-none = { $total ->
    [0] Get the full text first, then start the check
   *[other] { $total } citations to check: click “Start Check” and paste the command into a terminal
}
cite-check-button-claude = Start Check (Copy { $agent } Command)
cite-check-progress-command = Command copied
cite-check-progress-command-copied = The project was exported again and the { $agent } command copied. Paste it into a terminal: the agent checks the citations as described in AGENTS.md in the project folder. Then come back here and write the annotations. What the agent reads (citation sentences, cited texts and, if allowed in the settings, the paper's full text) goes to its model service.
cite-check-step-annotate = Annotations
cite-check-step-annotate-detail = { $citing } citation highlights in the paper, { $evidence } evidence highlights in the cited sources, annotation note created
cite-check-step-annotate-none = not written yet
cite-check-button-annotate = Write Annotations
cite-check-button-annotate-again = Write Again
cite-check-button-note = Open Annotation Note
cite-check-progress-annotate = Write annotations
cite-check-progress-annotate-places = Writing: { $done } / { $total } citation places
cite-check-progress-annotate-done = Wrote { $citing } citation highlights, { $evidence } evidence highlights and the annotation note{ $missing ->
    [0] .
   *[other] ; { $missing } evidence quotes could not be located in the PDF.
}
cite-check-menu-open = Cite Check: Open the Cited Source
cite-check-menu-judge = Cite Check: Change Verdict…
cite-check-judge-which = This place cites several references. Which one?
cite-check-judge-current = { $verdict } (current)
cite-check-judge-reset = Remove the human verdict (back to the model’s: { $verdict })
cite-check-judge-prompt = [{ $ref }] Model verdict: { $verdict }
    { $claim }
    Choose your verdict:
cite-check-judge-note = Note (optional):
cite-check-step-annotate-stale = The results changed since the annotations were written: write them again
cite-check-button-clear = Clear Annotations
cite-check-confirm-clear = Delete every highlight this project created in the paper and the cited PDFs, and the annotation note? Your own annotations stay.
cite-check-confirm-delete = Delete this check project? This removes the highlights and annotation note it created and its project folder (results and human verdicts are lost). The collection and the imported references stay.
cite-check-section-button-delete =
    .tooltiptext = Delete Check Project…
cite-check-pref-mcp-title = Zotero MCP server (let agents drive Cite Check)
cite-check-pref-mcp-enabled =
    .label = Turn on the MCP server
cite-check-pref-mcp-write =
    .label = Allow agents to write to Zotero (create projects, import items, attach PDFs, write annotations)
cite-check-pref-mcp-help = The address only works on this computer. Agents connect through the stdio bridge, which signs every request with the token. The bridge reads the token from a file in Zotero’s data directory: the configuration you copy contains only that file’s path, and the token itself is never sent. Without write access, agents only reach the projects you open to them (a switch in each project’s Citation Check section; listed below), can read them and submit results, and cannot search your library. With write access they reach every check project and can search the library, create projects and items, attach PDFs and write annotations. Human verdicts are only ever yours, in Zotero.
cite-check-pref-mcp-bearer =
    .label = Also accept the token over plain HTTP (for agents without stdio; the token and paper text then appear in Zotero’s debug output)
cite-check-pref-mcp-http-off = Turn on plain HTTP above to copy this configuration
cite-check-pref-mcp-bridge-failed = The stdio bridge could not be installed, so nothing was copied: { $error }. Fix the cause (for example the folder for project files) and click again.
cite-check-pref-mcp-projects =
    .value = Projects open to agents (without write access, agents reach only these):
cite-check-pref-mcp-projects-none = None yet. Open a project in its Citation Check section.
cite-check-pref-mcp-revoke = Close
cite-check-step-check-mcp = Agents on the Zotero MCP server may use this project (read it, submit results). This holds for every agent configured with the token.
cite-check-step-check-mcp-all = Agents on the Zotero MCP server may use every project, because writing to Zotero is allowed in the settings.
cite-check-pref-mcp-copy-claude =
    .label = Copy Claude Code Command
cite-check-pref-mcp-copy-json =
    .label = Copy MCP Config (Plain HTTP)
cite-check-pref-mcp-copy-stdio =
    .label = Copy MCP Config (stdio Bridge)
cite-check-pref-mcp-renew =
    .label = Renew Token…
cite-check-pref-mcp-copied = Copied to the clipboard
cite-check-pref-mcp-renewed = New token created. Agents set up with the bridge keep working; a plain HTTP configuration needs to be copied again.
cite-check-confirm-renew-token = Create a new token? Agents set up with the bridge read it from the token file and keep working; a plain HTTP configuration has to be copied again.
cite-check-error-agent-busy = An agent is working on this project; wait until it has finished.
cite-check-agent-running = An agent is working on this project: { $kind ->
    [import] looking up and importing references
    [fulltext] getting full texts and locating citations
   *[other] { $kind }
}{ $total ->
    [0] {""}
   *[other] {" "}({ $done } / { $total })
}. Please leave this project alone until it has finished.
cite-check-verdict-supported = Supported
cite-check-verdict-partly = Partly supported
cite-check-verdict-unsupported = Not supported
cite-check-verdict-no-evidence = No evidence found
cite-check-verdict-not-checkable = Not checkable (no full text)
cite-check-verdict-unknown = Unknown verdict
cite-check-pref-result-language = Language of results and annotations
cite-check-pref-result-language-auto =
    .label = Same as Zotero’s interface
cite-check-pref-result-language-help = The annotations and the annotation note are written in this language, and agents are asked to write claims and reasons in it. A change applies to new checks and to annotations written again; text an agent already wrote is not translated.
cite-check-evidence-title = { $count ->
    [one] One citation of “{ $title }” uses this passage
   *[other] { $count } citations of “{ $title }” use this passage
}
cite-check-evidence-place = Page { $page } [{ $ref }] · { $verdict }
cite-check-evidence-place-human = Page { $page } [{ $ref }] · { $verdict } (yours; model: { $model })
cite-check-evidence-not-checked = not checked
cite-check-evidence-claim = Claim:
cite-check-evidence-reason = Reason:
cite-check-evidence-note = Your note:
cite-check-evidence-open = Show in the Paper
cite-check-migrated-evidence = Cite Check removed the paper’s text (title, citing sentences, analysis) from { $count } evidence highlights in cited PDFs that an earlier version wrote. PDFs you exported or shared with their annotations before may still contain it.
cite-check-withdraw-failed = The paper’s text could not be removed from, or checked in, { $count } project folders (see below; a folder that is not there now, e.g. on a disk that is not connected, is tried again at every start). Remove text/citing.json there yourself, or delete those folders.
    
    { $folders }
cite-check-pref-mcp-token-failed = The token file is not private, so nothing was copied: { $error }
