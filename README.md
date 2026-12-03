<p align="center">
  <img src="addon/icon.svg" width="112" height="112" alt="Cite Check logo">
</p>

<h1 align="center">Cite Check</h1>

<p align="center">
  English · <a href="README.zh-CN.md">简体中文</a>
</p>

Cite Check is a Zotero plugin that checks whether a paper's citations are supported by the sources they cite. It collects every reference of the paper and finds each citation in the text. An AI agent that you choose then judges each citation against the cited text. The plugin writes the results back into both PDFs: click a citation in the paper and the passage it rests on opens in a read-only window.

## Features

- **Start a check in one step**: Right-click a paper and choose "Create Citation Check Project…".
  - The plugin reads the reference list. Numbered, author-year and `[Smi20]`-style labels all work.
  - It looks for each reference in your library first, then searches Crossref and OpenAlex and imports it into the collection you choose.
  - An import window shows every reference as it goes. References that were not found are listed with the title parsed from them and the reason.
  - For those, you can enter a DOI, add the item from a web address, or create it from the reference text (tagged "待核对").
  - A candidate that does not match the reference is not imported. A record of a whole proceedings volume or book series is never taken for the paper.
- **Get the full text**: When [Fulltext Plus](https://github.com/lartpang/zotero-fulltext-plus) is installed, it looks for the PDFs in parallel. Otherwise Zotero's own "Find Available PDF" does it. Every PDF is then checked:
  - A PDF without readable text is tagged "全文不可读".
  - A PDF whose first page does not carry the reference's title is tagged "全文待核对". It is probably another paper.
  - Neither kind is used for the check.
- **Find every citation**: Supported forms:
  - Bracketed numbers (`[3–7]`, `[2, 5]`), Science-style numbers in parentheses, and Nature-style superscripts.
  - Author-year, in parentheses or in running text. This includes a/b suffixes and several years for one author.
  - A combined citation is split by reference. For each citation the plugin keeps the page, the position, the sentence and the context.
- **Judged by an AI agent**: Claude Code, Codex, Gemini CLI, Copilot CLI, or a command of your own. For each citation the agent gives:
  - a verdict: supported, partly supported, not supported, no evidence found, or not checkable (no full text);
  - the kind of content cited, and why it is cited;
  - one checkable claim, with the reasoning.
  - It also flags citations that probably point to the wrong reference.
- **Evidence must be quoted word for word**: The plugin checks that every quoted passage occurs in the cited PDF's text. Line breaks and hyphenation may differ. A "supported" verdict without such a quote becomes "no evidence found".
- **Written back into both PDFs**:
  - In the paper, every citation gets a highlight. The citation marker itself is left out, so clicking it still jumps to the reference.
  - In the cited PDF, every piece of evidence gets a highlight. Colours follow the verdict. Its comment says only how many citations use the passage and the verdict. No text of the paper goes onto the cited PDF.
  - An annotation note under the paper lists each citation in reading order, with its verdict, reasoning and evidence. Its highlights jump straight to the passages in both PDFs.
  - A "Cite Check record" attachment under the paper keeps the results and your verdicts. It syncs with the paper.
- **Click to see the source**: Click a citation highlight in the paper. The cited PDF opens in a read-only preview window at the evidence. Click an evidence highlight in a cited PDF to list every citation in the paper that uses this passage, each with its analysis. From the list, open the paper at that citation.
- **Your verdict counts**: Right-click a highlight to change its verdict and add a note.
  - A changed verdict holds for the version of the citation you judged. If the sentence or the source text changes, you are asked to confirm it again.
  - Checking again never overwrites your verdicts.
- **Scanned PDFs (MinerU OCR)**: When the paper or a cited source is a scan, an agent runs MinerU on this computer, following the official MinerU skill ([MinerU](https://github.com/opendatalab/MinerU) 4.2.x).
  - Cite Check reads MinerU's result for that exact file, found by the PDF's SHA-256. Parsing the references, finding the citations, the check and the annotations then work as usual.
  - Cite Check itself never runs MinerU and never uploads anything.
  - Highlights on scans are placed approximately, and their comments say so.
- **Let an agent run the whole check (optional)**: An MCP server inside Zotero lets an agent go from creating the project to writing the annotations. The agent can also search the web for a DOI, a web page or an open-access PDF for references that were not found. Writing to Zotero is off until you turn it on.
- **Safe**: The plugin never deletes your items or attachments.
  - Writing the results again replaces only what this project made: the annotation note and the highlights it links. Highlights of other check projects on the same PDF stay, and so do your own annotations, even ones tagged `cite-check`. If you delete the note yourself, Cite Check leaves the highlights it linked alone.
  - The replacement happens all at once. If it fails or Zotero quits halfway, the old annotations stay, and the next run finds everything it has to replace.
  - Your verdicts are kept in the check record under the paper, never in the project folder that agents work in. Nothing an agent writes there counts as yours.

## Install

1. Download `cite-check-vX.Y.Z.xpi` from the [latest release](https://github.com/lartpang/zotero-cite-check/releases/latest).
2. In Zotero, open Tools → Plugins, click the gear icon and choose "Install Plugin From File…".

## Use

Once a paper has a check project, its item pane shows a "Citation Check" section with one row per step:

1. **References**: Right-click the paper → "Create Citation Check Project…" and confirm the target collection. The default is "核查/<short title>/参考文献". "Import Results…" opens the import window again at any time.
2. **Full text**: Click "Get Full Text". When it is done, the plugin finds the citations in the paper.
3. **Check**: Click "Start Check". The plugin copies a command; run it in a terminal to start your agent. The agent follows the instructions in the project folder. You can stop it at any time and continue later.
4. **Annotations**: Click "Write Annotations".
   - When the results change, this row asks you to write them again.
   - "Clear Annotations" removes every highlight and note of the project. The check record stays.

The section header has three more buttons: parse again, delete the check project, and open the project folder. Deleting a project removes its highlights, its note, its check record and its folder. The collection and the imported items stay.

Updating from a version before 0.16 moves each project into its check record. A project that was never written back puts nothing into the library: its human verdicts stay on this computer until you write annotations or change a verdict. Older evidence highlights lose the paper's text from their comments. Cite Check looks for them in the whole library at every start, so highlights that sync in later are covered too, and tells you how many it changed. A project written back before gets a record with what that write-back had; verdicts given since stay on this computer until you write back again. PDFs you exported or shared with their annotations before may still contain that text.

The project folder is a local workspace for agents, which Cite Check can rebuild at any time. To continue on another computer, let the paper and its check record sync, then create the check project there again. The results and your verdicts carry over, and nothing has to be checked again. You do not need to sync the project folder.

To let an agent run the whole check:

1. In Settings → Cite Check, turn on the MCP server and write access.
2. Copy the Claude Code command, or the stdio configuration for other agents. Agents connect through `cite-check.mjs`, which needs Node.js.
3. In Claude Code, run `/mcp__zotero-cite-check__check_paper <paper title>`.

## Settings

In Settings → Cite Check you can set:

- The agent for the check and its model. Choices are Claude Code, Codex, Gemini CLI, Copilot CLI, or a custom command template. Claude Code uses Sonnet by default: on a sample of 36 citations it agreed with Opus on 34, at about half the cost.
- The language of results and annotations: the same as Zotero's interface (default), Simplified Chinese or English. The annotations and the annotation note are written in it, and agents write claims and reasons in it.
- The folder for project files.
- Whether agents get the full text of the paper being checked. This is on by default. When it is off, agents see only the sentences with citations and their context. Turning it off removes the paper's text, and the path of its PDF, from every project folder.
- Whether to use Fulltext Plus for the full text when it is installed, or always Zotero's own lookup.
- Whether to create items from the reference text when nothing is found. This is off by default.
- An OpenAlex API key (optional). Without one, everyone on your network shares a small free daily budget.
- Scanned PDFs:
  - whether to use MinerU's results;
  - the MinerU command (by default, a conda env named mineru is looked for);
  - MinerU's home folder (default `~/.mineru`).
  - The settings show the command and the official skill that were found.
- The Zotero MCP server:
  - turn it on or off;
  - allow agents to write to Zotero (off by default);
  - copy the configuration;
  - renew the token;
  - also accept the token over plain HTTP, for agents without stdio support (off by default, see below).

## Privacy and safety

- **Looking up references**: The text of each reference (or the title parsed from it) is sent to Crossref and OpenAlex.
  - Requests use a generic User-Agent. They carry no cookies and do not include your e-mail address.
  - The OpenAlex key is only sent to api.openalex.org.
- **Web addresses**: A link you or an agent add is stored in the item only in its public form. User names, passwords and fragments are removed.
  - A link that looks like it carries access credentials is not stored at all. Examples are a signed download link, a token in the address, a long key-like part of the path, or a file-sharing link such as Google Drive or Dropbox.
  - Such a link is used once, to download the PDF. It is not passed to Zotero's downloaders, whose debug output records addresses.
  - A DOI or arXiv id is read only from the path of a link, never from what follows `?` or `#`.
  - In the reference text that agents see and that the annotation note shows, such links are replaced by "<link removed>". This includes `project.json` in the project folder. A DOI that was in such a link stays, as `doi:…`.
  - The project folder holds the path of a PDF only where an agent has to run OCR on it, never the path of the paper itself.
  - Some public pages with long IDs in their address are treated the same way. The item is then created without the link.
  - Web addresses in the reference text are left out of the Crossref and OpenAlex queries.
- **Scans**: MinerU runs only on this computer. Agents must not use MinerU's remote parsing without your consent: `--remote` uploads the file to mineru.net.
- **The check**: The project folder holds the full texts of the cited PDFs. By default it also holds the full text of the paper being checked. The agent sends what it reads to the model service it uses: citation sentences, cited passages and, when allowed, parts of the paper. Before checking a confidential manuscript, turn off "Give agents the full text of the paper being checked" and think about which agent and model service you use.
  - The setting controls what Cite Check hands out: the text in the project folders and the `read_citing_page` tool. It cannot stop an agent that may read other files on your computer from opening the PDF in Zotero's storage.
  - It cannot recall what an agent has already sent to its model service.
- **MCP server**: It only works on this computer, and requests from web pages are refused.
  - Agents connect through the stdio bridge in `cite-check.mjs`, which signs every request with the token. The configuration names the bridge by its full path. It can be copied only after the bridge is installed. The bridge reads the token from a file in Zotero's data directory that only you can read. The command and the configuration you copy contain only that file's path, never the token, so the token does not end up in your clipboard, your shell history or the agent's configuration. Renewing the token needs no new configuration. The token itself is never sent.
  - The token file must be readable by you only. Cite Check checks this and refuses to copy a configuration while it is not.
  - If you copied a command that contained the token (versions before 0.16.1), renew the token once in the settings. Updating does not do that for you. A signature cannot be reused, and Zotero's debug output records neither the token nor the paper text the server returns.
  - Without write access, agents reach only the projects you open to them. A switch in the project's Citation Check section opens a project, and Settings lists the open projects, each with a button to close it again. Agents can read these projects and submit results, but cannot search your library.
  - With write access they reach every check project and can search the library.
  - Access is shared by every agent configured with the token.
  - There is no tool that deletes items, and human verdicts are only ever yours, in Zotero.
  - "Accept the token over plain HTTP" is meant for agents that cannot run a stdio server. With it on, the token is sent in every request, and Zotero's debug output then records the token and the request contents.
- **Sync**: The highlights, the annotation note, the check record and the tags are ordinary Zotero items. They sync like any other, and in a group library every member sees them. The same goes for the items and PDFs that the import adds.
  - What the analysis says about the paper (its sentences, claims and reasons) is kept only under the paper: in the note, in the record and in the paper's own highlights.
  - Highlights on cited PDFs carry no text of the paper. So sharing a cited PDF, exporting it with its annotations, or reusing it in another project reveals nothing about the paper.
  - The default collection name, "核查/<short title>/参考文献", contains the paper's short title. In a shared library, choose another name.

## Limitations

- Only English papers are supported.
- Scans need MinerU first:
  - Cite Check reads local MinerU 4.2.x results (format docvortex.middle 2.x) and refuses other versions with a message.
  - OCR errors affect the word-for-word check.
  - Highlights on scans are placed only to the approximate line.
- Finding citations relies on layout and text patterns:
  - Footnote citations are not supported yet.
  - References that are only cited in tables may be missed.
  - When an author has several works from one year and the text gives no a/b suffix, the citation is marked ambiguous.
- Verdicts are hints; a person has the last word.
  - The word-for-word check proves that the evidence comes from the source, not that it supports the claim.
  - Models differ. Small models such as Haiku tend to miss real problems.
- The MCP server needs Zotero to be running.
- OpenCode gets no MCP configuration, because its configuration format differs between versions. It can still do the check from the instructions in the project folder.
- Running `cite-check.mjs` needs Node.js 18 or later.

## Compatibility

Cite Check requires Zotero 10. It relies on Zotero 10's structured document text. The internal Zotero interfaces it uses are checked again for each Zotero version before a release.

## License

AGPL-3.0-or-later
