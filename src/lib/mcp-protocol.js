// MCP over JSON-RPC 2.0, shared by the stdio server (src/analyzer/mcp.js) and the server inside Zotero
// (src/zotero/mcp-host.js). Pure. 2026-07-28 has no handshake: every request names its version in
// _meta["io.modelcontextprotocol/protocolVersion"] and clients may first call server/discover. Older versions open with
// initialize (the client's choice wins when it is one of them).
export const MODERN_VERSIONS = ['2026-07-28'];
export const LEGACY_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
export const PROTOCOL_VERSIONS = [...MODERN_VERSIONS, ...LEGACY_VERSIONS];
const VERSION_KEY = 'io.modelcontextprotocol/protocolVersion';

/**
 * Handles one JSON-RPC message; resolves to the response object, or null for notifications.
 * @param {object} message
 * @param {{ tools: object[], callTool: (name: string, args: object) => Promise<object>|object, name?: string,
 *   version?: string, instructions?: string }} server
 */
export async function handleMessage(message, server) {
	const { tools, callTool, name = 'cite-check', version = '0', instructions = '', prompts = [], getPrompt = null } = server;
	const capabilities = prompts.length ? { tools: {}, prompts: {} } : { tools: {} };
	const { id, method, params } = message || {};
	const isRequest = id !== undefined && id !== null;
	const requested = params?._meta?.[VERSION_KEY];
	const modern = typeof requested === 'string';
	const reply = result => (isRequest ? { jsonrpc: '2.0', id, result: modern ? { resultType: 'complete', ...result } : result } : null);
	const error = (code, msg, data) => (isRequest ? { jsonrpc: '2.0', id, error: { code, message: msg, ...(data ? { data } : {}) } } : null);
	if (modern && !MODERN_VERSIONS.includes(requested)) {
		return error(-32022, 'Unsupported protocol version', { supported: PROTOCOL_VERSIONS, requested });
	}
	switch (method) {
		case 'server/discover':
			return reply({
				supportedVersions: MODERN_VERSIONS,
				capabilities,
				instructions,
				_meta: { 'io.modelcontextprotocol/serverInfo': { name, version } },
			});
		case 'initialize': {
			const asked = params?.protocolVersion;
			return reply({
				protocolVersion: LEGACY_VERSIONS.includes(asked) ? asked : LEGACY_VERSIONS[0],
				capabilities: prompts.length ? { tools: { listChanged: false }, prompts: { listChanged: false } } : { tools: { listChanged: false } },
				serverInfo: { name, version },
				instructions,
			});
		}
		case 'ping':
			return reply({});
		case 'tools/list':
			return reply({ tools });
		case 'prompts/list':
			return reply({ prompts });
		case 'prompts/get': {
			const prompt = prompts.find(p => p.name === params?.name);
			if (!prompt || !getPrompt) return error(-32602, `unknown prompt: ${params?.name}`);
			return reply(await getPrompt(prompt.name, params.arguments || {}));
		}
		case 'tools/call':
			if (!params || typeof params.name !== 'string') return error(-32602, 'tools/call needs a tool name');
			if (!tools.some(t => t.name === params.name)) return error(-32602, `unknown tool: ${params.name}`);
			return reply(await callTool(params.name, params.arguments || {}));
		default:
			if (typeof method === 'string' && method.startsWith('notifications/')) return null;
			return error(-32601, `method not found: ${method}`);
	}
}
