import assert from 'node:assert/strict';
import test from 'node:test';
import { agentCommand, agentFiles, PROMPT } from '../../src/lib/agents.js';

const dir = "/Users/me/Zotero/cite-check/p_1_ABCD1234";

test('built-in agents: interactive command with prompt and model', () => {
	assert.equal(agentCommand({ agent: 'claude', dir }), `cd '${dir}' && claude --model sonnet '${PROMPT}'`);
	assert.equal(agentCommand({ agent: 'claude', model: 'opus', dir }), `cd '${dir}' && claude --model opus '${PROMPT}'`);
	assert.equal(agentCommand({ agent: 'codex', dir }), `cd '${dir}' && codex '${PROMPT}'`);
	assert.equal(agentCommand({ agent: 'codex', model: 'gpt-6.2-sol', dir }), `cd '${dir}' && codex -m gpt-6.2-sol '${PROMPT}'`);
	assert.equal(agentCommand({ agent: 'gemini', model: 'flash', dir }), `cd '${dir}' && gemini -m flash -i '${PROMPT}'`);
	assert.equal(agentCommand({ agent: 'copilot', dir }), `cd '${dir}' && copilot -i '${PROMPT}'`);
	assert.equal(agentCommand({ agent: 'unknown', dir }), agentCommand({ agent: 'claude', dir }));
});

test('quoting: a quote in the path, Windows, and models that are not plain names', () => {
	assert.equal(agentCommand({ agent: 'codex', dir: "/a/it's" }), `cd '/a/it'\\''s' && codex '${PROMPT}'`);
	assert.equal(agentCommand({ agent: 'codex', dir: 'C:\\Zotero\\p', windows: true }), `cd /d "C:\\Zotero\\p" && codex "${PROMPT}"`);
	assert.equal(agentCommand({ agent: 'claude', model: 'opus; rm -rf ~', dir }), `cd '${dir}' && claude '${PROMPT}'`);
});

test('custom command template', () => {
	assert.equal(agentCommand({ agent: 'custom', template: 'opencode --prompt {prompt} -m {model}', model: 'anthropic/claude-sonnet-5-5', dir }),
		`cd '${dir}' && opencode --prompt '${PROMPT}' -m anthropic/claude-sonnet-5-5`);
	assert.equal(agentCommand({ agent: 'custom', template: 'aider --dir {dir}', dir }), `aider --dir '${dir}'`);
	assert.throws(() => agentCommand({ agent: 'custom', template: ' ', dir }), /empty/);
});

test('agent files: MCP configs for each agent, all pointing at the same server', () => {
	const tool = `${dir}/cite-check.mjs`;
	const files = Object.fromEntries(agentFiles(dir, tool).map(f => [f.path, f.content]));
	assert.equal(files['CLAUDE.md'], '@AGENTS.md\n');
	const args = [tool, 'mcp', '--dir', dir];
	assert.deepEqual(JSON.parse(files['.mcp.json']).mcpServers['cite-check'], { type: 'stdio', command: 'node', args });
	assert.deepEqual(JSON.parse(files['.cursor/mcp.json']).mcpServers['cite-check'].args, args);
	const gemini = JSON.parse(files['.gemini/settings.json']);
	assert.deepEqual(gemini.context.fileName, ['AGENTS.md']);
	assert.deepEqual(gemini.mcpServers['cite-check'].args, args);
	assert.equal(files['.codex/config.toml'], `[mcp_servers.cite-check]\ncommand = "node"\nargs = ${JSON.stringify(args).replace(/","/g, '", "')}\n`);
});
