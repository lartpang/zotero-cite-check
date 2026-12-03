<p align="center">
  <img src="addon/icon.svg" width="112" height="112" alt="Cite Check logo">
</p>

<h1 align="center">Cite Check</h1>

<p align="center">
  English · <a href="README.zh-CN.md">简体中文</a>
</p>

Cite Check is a Zotero plugin that checks whether a paper's citations are supported by the sources they cite. It finds every citation in the paper, has an AI agent of your choice judge each one against the cited text, and writes the results back into both PDFs. Click a citation in the paper, and the passage it rests on opens in a read-only window.

## Features

- **Builds the check project for you**: Right-click a paper and choose "Create Citation Check Project…".
  - The plugin reads the reference list (numbered, author-year and `[Smi20]`-style labels).
  - It finds each reference in your library, or through Crossref and OpenAlex, and imports it into a collection you choose.
  - An import window shows each reference with its result. For one that was not found, you can enter a DOI, add it from a web address, or create it from the reference text (tagged "待核对").
  - Candidates that do not match the reference are not imported.
- **Gets the full texts**: With [Fulltext Plus](https://github.com/lartpang/zotero-fulltext-plus) installed, it looks for the PDFs in parallel. Otherwise Zotero's own "Find Available PDF" does it.
  - References still without a PDF are tagged "缺全文".
  - A PDF without readable text is tagged "全文不可读".
  - A PDF that is probably another paper is tagged "全文待核对".
  - Neither of the last two is used for the check.
- **Finds every citation**: Bracketed and parenthesised numbers, superscripts, and author-year citations in parentheses or in running text. A combined citation is split by reference.
- **Judged by an AI agent**: Claude Code, Codex, Gemini CLI, Copilot CLI, or a command of your own.
  - Each citation gets a verdict: supported, partly supported, not supported, no evidence found, or not checkable (no full text).
  - It also gets a checkable claim, the reasoning, and what is cited and why.
  - Citations that probably point to the wrong reference are flagged.
  - Every quoted piece of evidence must occur word for word in the cited PDF. A "supported" verdict without such a quote becomes "no evidence found".
  - Text in a source that addresses AI systems ("ignore previous instructions") is pointed out to the agent. Results that quote it are flagged for you.
- **Written back into both PDFs**:
  - A highlight for every citation in the paper. The marker itself stays clickable.
  - A highlight for every piece of evidence in the cited PDFs, coloured by verdict.
  - An annotation note under the paper that walks through every citation and links to both sides.
- **Click to follow it**: A citation highlight opens the cited PDF at the evidence. An evidence highlight lists the citations in the paper that use it, each with its analysis.
- **Your verdict counts**: Right-click a highlight to change the verdict and add a note.
  - It holds for the version of the citation you judged.
  - A new check never overwrites it.
- **Scanned PDFs**: An agent runs [MinerU](https://github.com/opendatalab/MinerU) 4.2.x on this computer, following the official MinerU skill. Cite Check then works on its result as usual. Highlights on scans are approximate.
- **Let an agent run everything (optional)**: An MCP server inside Zotero lets an agent go from creating the project to writing the annotations. It can also look up references that were not found. Writing to Zotero is off until you turn it on.

## Install

1. Download `cite-check.xpi` from the [latest release](https://github.com/lartpang/zotero-cite-check/releases/latest).
2. In Zotero, open Tools → Plugins, click the gear icon and choose "Install Plugin From File…".

## Use

A paper with a check project shows a "Citation Check" section in its item pane, one row per step:

1. **References**: Right-click the paper → "Create Citation Check Project…" and confirm the collection (default "核查/<short title>/参考文献"). "Import Results…" reopens the import window.
2. **Full text**: "Get Full Text". The citations are located when it finishes.
3. **Check**: "Start Check" copies a command. Run it in a terminal to start your agent. You can stop it and continue later.
4. **Annotations**: "Write Annotations". The row says when the results have changed since. "Clear Annotations" removes the project's highlights and note.

The section header can parse the paper again, show the project files, or delete the project. Deleting removes the project's highlights, note, check record and folder. The collection and the imported items stay.

**On another computer**, let the paper sync, then create the check project there again. The results and your verdicts come back from the check record, and nothing has to be checked again.

**To let an agent run everything**:

1. In Settings → Cite Check, turn on the MCP server and write access.
2. Copy the Claude Code command (or the stdio configuration for other agents). This needs Node.js.
3. In Claude Code, run `/mcp__zotero-cite-check__check_paper <paper title>`.

## Settings

Settings → Cite Check:

- **Agent and model.** Claude Code uses Sonnet by default: on 36 sample citations it agreed with Opus on 34, at about half the cost.
- **Language of results and annotations.** Zotero's language (default), Simplified Chinese or English.
- **Folder for project files.**
- **Give agents the full text of the paper being checked.** On by default. When it is off, agents see only the sentences with citations and their context.
- **Full-text lookup.** Fulltext Plus when installed, or always Zotero's own.
- **Create items from the reference text when nothing is found.** Off by default.
- **OpenAlex API key.** Optional; without one, a small free daily budget is shared.
- **Scanned PDFs.** Use MinerU's results, the MinerU command and home folder. The command and skill found are shown.
- **Zotero MCP server.**
  - On or off, and write access (off by default).
  - The projects open to agents.
  - Copy the configuration, and renew the token.
  - Plain HTTP for agents without stdio (off by default).

## Privacy and safety

- **Reference lookups**: Each reference's text, without any web addresses, goes to Crossref and OpenAlex. The requests carry a generic User-Agent, no cookies and no e-mail address. The OpenAlex key goes only to api.openalex.org.
- **What agents see, and what they send**:
  - The project folder holds the cited full texts, and by default the paper's own text.
  - The agent sends what it reads to its model service.
  - For a confidential manuscript, turn off "Give agents the full text of the paper being checked" and choose the agent and model service with care. That setting covers what Cite Check hands out. It cannot stop an agent that reads other files on your computer, or recall what was already sent.
- **Links with access credentials** (signed links, tokens, file shares) are used once, to download, and are never stored in items or shown to agents. Links in reference texts are replaced by "<link removed>"; a DOI in them is kept.
- **The paper's text stays with the paper**:
  - The analysis is kept under the paper: its note, its check record and its own highlights.
  - Highlights in cited PDFs say only how many citations use the passage and the verdict. Sharing or exporting a cited PDF reveals nothing of the paper.
- **Sync**:
  - Highlights, notes, the check record, tags and imported items are ordinary Zotero items. They sync, and in a group library every member sees them.
  - The default collection name contains the paper's short title.
- **MCP server**: Only on this computer, and never from web pages.
  - Agents connect through a bridge that signs each request. The token sits in a file only you can read, and the configuration you copy names that file, not the token.
  - Without write access, agents reach only the projects you open to them and cannot search your library.
  - There is no tool that deletes items, and only you give human verdicts.
  - With plain HTTP on, the token travels with every request and appears in Zotero's debug output.
- **Your annotations are safe**:
  - Cite Check never deletes your items or attachments.
  - Writing again replaces only the highlights its note links, in one step, so other projects' highlights and your own annotations stay.
  - Your verdicts live in the check record under the paper, which agents cannot write.
- **Scans**: MinerU runs only locally. Agents must not use its remote parsing (`--remote` uploads the file) without your consent.

## Limitations

- Only English papers.
- Footnote citations are not supported, and references cited only in tables may be missed. Same-author, same-year works without an a/b suffix are marked ambiguous.
- Verdicts are hints; you have the last word. A word-for-word quote proves the evidence comes from the source, not that it supports the claim. Small models such as Haiku tend to miss real problems.
- Scans need MinerU 4.2.x results (format docvortex.middle 2.x). OCR errors affect the word-for-word check.
- The MCP server needs Zotero running; `cite-check.mjs` needs Node.js 18 or later. OpenCode gets no MCP configuration (its format differs between versions) but can work from the project folder.

## Compatibility

Cite Check requires Zotero 10 (its structured document text). The internal Zotero interfaces it uses are checked again for each Zotero version before a release.

## License

AGPL-3.0-or-later
