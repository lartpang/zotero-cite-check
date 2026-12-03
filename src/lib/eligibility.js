// Pure logic (no Zotero globals), unit-tested with node --test.

/**
 * A project starts from exactly one paper: a regular item with a PDF attachment, or a PDF attachment itself.
 * @param {Array<{ isRegularItem(): boolean, isPDFAttachment(): boolean, numPDFAttachments?(): number }>} items
 */
export function canCreateProject(items) {
	if (!Array.isArray(items) || items.length !== 1) return false;
	const item = items[0];
	if (!item) return false;
	if (item.isPDFAttachment()) return true;
	if (!item.isRegularItem()) return false;
	return typeof item.numPDFAttachments === 'function' ? item.numPDFAttachments() > 0 : false;
}
