// Cryptographic primitives in the bootstrap scope (no WebCrypto there): Mozilla's random generator and hash service.

const hex = bytes => Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');

/** n random bytes from the platform's CSPRNG, as hex. */
export function randomHex(n = 32) {
	const rng = Components.classes['@mozilla.org/security/random-generator;1'].getService(Components.interfaces.nsIRandomGenerator);
	return hex(rng.generateRandomBytes(n));
}

/** SHA-256 of bytes (Uint8Array), as a Uint8Array. */
export function sha256(bytes) {
	const ch = Components.classes['@mozilla.org/security/hash;1'].createInstance(Components.interfaces.nsICryptoHash);
	ch.init(ch.SHA256);
	ch.update(Array.from(bytes), bytes.length);
	const bin = ch.finish(false);
	const out = new Uint8Array(bin.length);
	for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
	return out;
}

