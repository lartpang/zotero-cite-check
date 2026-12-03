// Agents that can run the check in a project folder: the command that starts one, and the project-level files that
// give each its instructions (AGENTS.md) and the cite-check MCP server. Pure.
//
// Sources (read 2026-12-03): code.claude.com/docs (cli-reference, memory, mcp); learn.chatgpt.com/docs (Codex CLI,
// agents-md, mcp); geminicli.com/docs (cli-reference, gemini-md, mcp-server); docs.github.com Copilot CLI reference
// and add-mcp-servers; code.visualstudio.com/docs/agents/reference/mcp-configuration; docs.grok.com/build (Cursor's
// Agents Window, .cursor/mcp.json). OpenCode has no MCP file here: its V1 and V2 config shapes differ; it reads
// AGENTS.md and can work with the files and cite-check.mjs.

export const PROMPT = 'Check the citations of this project as described in AGENTS.md';

/** Built-in agents. `model` is passed as given; empty means the agent's own default. */
export const AGENTS = {
	claude: { label: 'Claude Code', defaultModel: 'sonnet', build: (m, p) => `claude${m ? ` --model ${m}` : ''} ${p}` },
	codex: { label: 'Codex', defaultModel: '', build: (m, p) => `codex${m ? ` -m ${m}` : ''} ${p}` },
	gemini: { label: 'Gemini CLI', defaultModel: '', build: (m, p) => `gemini${m ? ` -m ${m}` : ''} -i ${p}` },
	copilot: { label: 'Copilot CLI', defaultModel: '', build: (m, p) => `copilot${m ? ` --model=${m}` : ''} -i ${p}` },
};

const SAFE_MODEL = /^[\w.:/@-]+$/;

/** Shell quoting for the user's platform. */
export function quote(s, windows = false) {
	return windows ? `"${String(s).replace(/"/g, '\\"')}"` : `'${String(s).replace(/'/g, "'\\''")}'`;
}

/**
 * The command that starts the agent in the project folder.
 * @param {{ agent: string, model?: string, template?: string, dir: string, windows?: boolean }} o
 *   agent "custom" uses `template`, with {dir}, {prompt}, {model} (dir and prompt are inserted quoted).
 */
export function agentCommand({ agent, model = '', template = '', dir, windows = false }) {
	const cd = windows ? `cd /d ${quote(dir, true)}` : `cd ${quote(dir)}`;
	const prompt = quote(PROMPT, windows);
	if (agent === 'custom') {
		const body = String(template || '').trim();
		if (!body) throw new Error('the custom agent command is empty (Cite Check settings)');
		const line = body.replace(/\{dir\}/g, quote(dir, windows)).replace(/\{prompt\}/g, prompt).replace(/\{model\}/g, model || '');
		return /\{dir\}/.test(body) ? line : `${cd} && ${line}`;
	}
	const profile = AGENTS[agent] || AGENTS.claude;
	const m = String(model || profile.defaultModel || '').trim();
	return `${cd} && ${profile.build(SAFE_MODEL.test(m) ? m : '', prompt)}`;
}

const tomlString = s => JSON.stringify(String(s));

/**
 * Project-level files that make agents load the cite-check MCP server (and read AGENTS.md), written on every export.
 * @param {string} dir absolute project folder
 * @param {string} tool absolute path of cite-check.mjs
 * @returns {{ path: string, content: string }[]} paths relative to the project folder
 */
export function agentFiles(dir, tool) {
	const args = [tool, 'mcp', '--dir', dir];
	const stdio = { type: 'stdio', command: 'node', args };
	const json = o => JSON.stringify(o, null, 2) + '\n';
	return [
		// Claude Code reads AGENTS.md only without a CLAUDE.md; the import keeps one source.
		{ path: 'CLAUDE.md', content: '@AGENTS.md\n' },
		// Claude Code, VS Code (agent mode), Copilot CLI, Grok Build.
		{ path: '.mcp.json', content: json({ mcpServers: { 'cite-check': stdio } }) },
		// Cursor.
		{ path: '.cursor/mcp.json', content: json({ mcpServers: { 'cite-check': stdio } }) },
		// Gemini CLI: AGENTS.md as its context file, and the server (stdio servers need a trusted folder).
		{ path: '.gemini/settings.json', content: json({ context: { fileName: ['AGENTS.md'] }, mcpServers: { 'cite-check': { command: 'node', args, timeout: 600000 } } }) },
		// Codex (project config is read for trusted projects).
		{ path: '.codex/config.toml', content: `[mcp_servers.cite-check]\ncommand = "node"\nargs = [${args.map(tomlString).join(', ')}]\n` },
	];
}
