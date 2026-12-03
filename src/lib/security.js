// Small security helpers, pure (the SHA-256 is passed in: Node's crypto in cite-check.mjs, nsICryptoHash in Zotero).
//
// Signed MCP requests: the stdio bridge (cite-check.mjs mcp --zotero) never sends the token itself. Each request
// carries "X-Cite-Check-Auth: v1 ts=<ms> nonce=<hex> sig=<hex>" with
//   sig = HMAC-SHA256(token, "v1\n" + ts + "\n" + nonce + "\n" + hex(SHA-256(body)))
// so Zotero's debug log (which records request headers) never holds the token, and a logged header cannot be
// replayed: the server accepts a timestamp within SIGNATURE_WINDOW_MS and each nonce once.

export const SIGNATURE_HEADER = 'x-cite-check-auth';
export const SIGNATURE_WINDOW_MS = 60_000;
/** Content type the bridge sends: not one Zotero logs request bodies for (it logs text/plain and application/json). */
export const SIGNED_CONTENT_TYPE = 'application/vnd.cite-check.mcp+json';

const enc = s => new TextEncoder().encode(String(s));
const hex = bytes => Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');

/**
 * HMAC-SHA256 (RFC 2104) on top of a SHA-256 function.
 * @param {(bytes: Uint8Array) => Uint8Array} sha256
 */
export function hmacSha256(sha256, key, message) {
	let k = typeof key === 'string' ? enc(key) : key;
	if (k.length > 64) k = sha256(k);
	const block = new Uint8Array(64);
	block.set(k);
	const inner = new Uint8Array(64);
	const outer = new Uint8Array(64);
	for (let i = 0; i < 64; i++) {
		inner[i] = block[i] ^ 0x36;
		outer[i] = block[i] ^ 0x5c;
	}
	const msg = typeof message === 'string' ? enc(message) : message;
	const innerHash = sha256(concat(inner, msg));
	return sha256(concat(outer, innerHash));
}

function concat(a, b) {
	const out = new Uint8Array(a.length + b.length);
	out.set(a);
	out.set(b, a.length);
	return out;
}

export function sha256Hex(sha256, text) {
	return hex(sha256(enc(text)));
}

/** The signature header for one request body. */
export function signRequest(sha256, token, body, { ts = Date.now(), nonce }) {
	const sig = hex(hmacSha256(sha256, token, `v1\n${ts}\n${nonce}\n${sha256Hex(sha256, body)}`));
	return `v1 ts=${ts} nonce=${nonce} sig=${sig}`;
}

/** Constant-time comparison of two hex strings. */
function sameHex(a, b) {
	if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
	let diff = 0;
	for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
	return diff === 0;
}

/**
 * Checks a signature header. `seen` remembers nonces (Map nonce → expiry); pass the same map for every request.
 * @returns {{ ok: true } | { ok: false, reason: string }}
 */
export function verifyRequest(sha256, token, body, header, seen, now = Date.now()) {
	const m = /^v1 ts=(\d{10,16}) nonce=([0-9a-f]{16,64}) sig=([0-9a-f]{64})$/.exec(String(header || '').trim());
	if (!m) return { ok: false, reason: 'missing or malformed signature' };
	const ts = Number(m[1]);
	if (Math.abs(now - ts) > SIGNATURE_WINDOW_MS) return { ok: false, reason: 'signature too old (check the clock)' };
	for (const [n, expiry] of seen) if (expiry < now) seen.delete(n);
	if (seen.has(m[2])) return { ok: false, reason: 'signature already used' };
	const expected = hex(hmacSha256(sha256, token, `v1\n${ts}\n${m[2]}\n${sha256Hex(sha256, body)}`));
	if (!sameHex(expected, m[3])) return { ok: false, reason: 'wrong signature' };
	seen.set(m[2], now + 2 * SIGNATURE_WINDOW_MS);
	return { ok: true };
}

// ---------- URLs ----------

// Query parameters that carry credentials or one-time access: signed links (S3, GCS, CloudFront, Azure SAS),
// tokens, session ids, API keys, passwords. Names are also matched by part (accessKey, X-Auth-Token, user_session).
const SECRET_PARAM = /^(?:x-amz-.*|x-goog-.*|awsaccesskeyid|signature|sig|sign|signed|se|sp|sv|sr|st|skoid|sktid|skt|ske|sks|skv|policy|key-pair-id|expires|exp|token|.*_token|token_.*|access[_-]?token|auth.*|session.*|sess|sid|jsessionid|phpsessid|key|apikey|api_key|api-key|secret|password|passwd|pass|pwd|credential.*|hmac|hash|code|state|ticket|jwt|bearer)$/i;
const SECRET_PART = /key|token|secret|passw|auth|cred|session|sig|ticket|jwt|bearer|hmac|otp|nonce/i;
// Hosts whose links are shares ("anyone with the link"): the link itself is the credential.
const SHARE_HOST = /(?:^|\.)(?:drive\.google\.com|docs\.google\.com|dropbox\.com|dropboxusercontent\.com|1drv\.ms|onedrive\.live\.com|sharepoint\.com|box\.com|app\.box\.com|wetransfer\.com|we\.tl|pan\.baidu\.com|mega\.nz|icloud\.com|quark\.cn|aliyundrive\.com|alipan\.com|weiyun\.com|jianguoyun\.com)$/i;

/** A value that looks like a key or token: long, and either mixed-case with digits or a long hex string. */
function looksSecret(value) {
	const v = String(value || '');
	if (v.length < 32 || !/^[\w\-+/=%.~]+$/.test(v)) return false;
	return (/[a-z]/.test(v) && /[A-Z]/.test(v) && /\d/.test(v)) || /^[0-9a-f]{32,}$/i.test(v);
}

/**
 * A link that is safe to keep in an item, a record or a message: no user name or password, no fragment, and nothing
 * that looks like access credentials (a credential-like query parameter name or value, a token-like path segment, a
 * file-sharing host). When the link carries credentials it is probably not usable without them, and it should not be
 * shared: `url` is then empty (store nothing). The link may still be used once, to download (see isPrivateURL).
 * @returns {{ url: string, removed: string[] }}
 */
export function publicURL(raw) {
	let u;
	try {
		u = new URL(String(raw || '').trim());
	}
	catch {
		return { url: '', removed: ['unparsable'] };
	}
	if (u.protocol !== 'http:' && u.protocol !== 'https:') return { url: '', removed: ['protocol'] };
	const removed = [];
	if (u.username || u.password) removed.push('userinfo');
	for (const [name, value] of u.searchParams) {
		if (SECRET_PARAM.test(name) || SECRET_PART.test(name) || looksSecret(value)) removed.push(`query:${name}`);
	}
	if (SHARE_HOST.test(u.hostname)) removed.push('share-host');
	for (const segment of u.pathname.split('/')) {
		let seg = segment;
		try {
			seg = decodeURIComponent(segment);
		}
		catch {
			// keep it encoded
		}
		if (looksSecret(seg.replace(/\.[a-z0-9]{1,5}$/i, ''))) {
			removed.push('path-token');
			break;
		}
	}
	if (removed.some(r => r !== 'userinfo')) return { url: '', removed };
	u.username = '';
	u.password = '';
	u.hash = '';
	return { url: u.toString(), removed };
}

/** Whether a link carries credentials (it is then used only to download, never stored, logged or passed on). */
export function isPrivateURL(raw) {
	const { url, removed } = publicURL(raw);
	return !url || removed.length > 0;
}

/**
 * Free text that is about to leave this computer (a bibliographic query): without web addresses, which may carry
 * access credentials (private data or supplement links in a reference), and cut to `max` characters.
 */
export function withoutLinks(text, max = Infinity) {
	return String(text ?? '')
		.replace(/\b(https?):\s+\/\//gi, '$1://')
		.replace(/\b(?:https?:\/\/|www\.)[^\s<>"]+/gi, ' ')
		.replace(/\s+/g, ' ')
		.trim()
		.slice(0, max);
}

/**
 * Text with every web address in it reduced to its public form; a link with credentials is replaced by what
 * `onPrivate` returns for it (by default "<link removed>").
 */
export function redactURLs(text, onPrivate = () => '<link removed>') {
	return String(text ?? '').replace(/https?:\/\/[^\s"'<>)]+/g, m => publicURL(m).url || onPrivate(m));
}

/**
 * The only addresses the stdio bridge sends signed requests to: Zotero's MCP endpoint on this computer.
 * @returns {{ ok: true, url: string } | { ok: false, reason: string }}
 */
export function checkBridgeTarget(raw, path = '/cite-check/mcp') {
	let u;
	try {
		u = new URL(String(raw || ''));
	}
	catch {
		return { ok: false, reason: 'not a URL' };
	}
	if (u.protocol !== 'http:') return { ok: false, reason: 'only http:// on this computer' };
	if (!['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname)) return { ok: false, reason: `host ${u.hostname} is not this computer` };
	if (u.username || u.password) return { ok: false, reason: 'no user name or password in the address' };
	if (u.pathname !== path || u.search || u.hash) return { ok: false, reason: `the path must be ${path}` };
	return { ok: true, url: u.toString() };
}
