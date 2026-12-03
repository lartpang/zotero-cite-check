// A link that carries access credentials (signed, shared, with a token): the PDF behind it is downloaded without the
// link reaching Zotero's downloaders, whose debug output records addresses, and the link is kept nowhere.
import { isPrivateURL } from '../../src/lib/security.js';
import { attachPDFFromPrivateURL } from '../../src/zotero/web.js';
import { makePdf } from './fixtures.js';

describe('private links', function () {
	this.timeout(60000);
	const PATH = '/cite-check-test/private-pdf';
	const token = 'aB3dE5gH7jK9mN1pQ3sT5vW7yZ9bC1dE3fGx';
	let parent;

	before(async function () {
		const Endpoint = function () {};
		Endpoint.prototype = {
			supportedMethods: ['GET'],
			// The download comes from a window (a browser User-Agent), which Zotero's server refuses by default.
			allowRequestsFromUnsafeWebContent: true,
			init: ({ searchParams }) => (searchParams.get('sig') === token ? [200, 'application/pdf', makePdf('A private copy of a paper.')] : [403, 'text/plain', 'no\n']),
		};
		Zotero.Server.Endpoints[PATH] = Endpoint;
		parent = new Zotero.Item('journalArticle');
		parent.setField('title', 'Private link fixture');
		await parent.saveTx();
	});

	after(async function () {
		delete Zotero.Server.Endpoints[PATH];
		await parent.eraseTx();
	});

	it('downloads the PDF, keeps no link, and the token never reaches the debug output', async function () {
		const url = `http://127.0.0.1:${Zotero.Prefs.get('httpServer.port')}${PATH}?sig=${token}`;
		assert.isTrue(isPrivateURL(url));
		const wasEnabled = Zotero.Debug.enabled;
		Zotero.Debug.setStore(true);
		try {
			const attachment = await attachPDFFromPrivateURL(url, { libraryID: parent.libraryID, parentItemID: parent.id });
			assert.isTrue(attachment.isPDFAttachment());
			assert.equal(attachment.getField('url'), '');
			assert.equal(attachment.parentItemID, parent.id);
			const log = await Zotero.Debug.get();
			assert.notInclude(log, token);
			let failed = null;
			try {
				await attachPDFFromPrivateURL(url.replace(token, 'x'.repeat(token.length)), { libraryID: parent.libraryID, parentItemID: parent.id });
			}
			catch (e) {
				failed = e.message;
			}
			assert.match(failed, /answered 403/);
			assert.notInclude(failed, 'xxxx', 'errors carry no link');
		}
		finally {
			Zotero.Debug.setStore(false);
			if (!wasEnabled) Zotero.Debug.enabled = false;
		}
	});
});
