// The plugin starts in a real Zotero and registers its UI through the official APIs.
describe('startup', function () {
	it('exposes Zotero.CiteCheck and finishes initialising', function () {
		assert.isOk(Zotero.CiteCheck, 'Zotero.CiteCheck');
		assert.isTrue(Zotero.CiteCheck.initialized);
		assert.equal(Zotero.CiteCheck.id, 'cite-check@cite-check.local');
	});

	it('loads its Fluent strings', async function () {
		const l10n = new Localization(['cite-check.ftl']);
		const value = await l10n.formatValue('cite-check-not-ready');
		assert.isString(value);
		assert.notEqual(value, 'cite-check-not-ready');
	});
});
