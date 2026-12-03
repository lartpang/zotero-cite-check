// Test fixtures created inside the test profile (never the user's library).

/** A valid one-page PDF with a single line of text, as a string (Latin-1 only). */
export function makePdf(text) {
	const esc = String(text).replace(/[\\()]/g, m => '\\' + m);
	const stream = `BT /F1 12 Tf 72 400 Td (${esc}) Tj ET`;
	const objects = [
		'<< /Type /Catalog /Pages 2 0 R >>',
		'<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
		'<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
		`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
		'<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
	];
	let pdf = '%PDF-1.4\n';
	const offsets = [];
	objects.forEach((body, i) => {
		offsets.push(pdf.length);
		pdf += `${i + 1} 0 obj\n${body}\nendobj\n`;
	});
	const xref = pdf.length;
	pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
	for (const o of offsets) pdf += String(o).padStart(10, '0') + ' 00000 n \n';
	pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
	return pdf;
}

/** A regular item with an imported PDF attachment. Returns { parent, attachment }. */
export async function createPaperWithPdf(text = 'Cite Check test sentence for evidence matching.') {
	const parent = new Zotero.Item('journalArticle');
	parent.setField('title', 'Cite Check fixture');
	await parent.saveTx();
	const path = PathUtils.join(PathUtils.tempDir, `cite-check-fixture-${Date.now()}.pdf`);
	await IOUtils.writeUTF8(path, makePdf(text));
	const attachment = await Zotero.Attachments.importFromFile({ file: path, parentItemID: parent.id });
	await IOUtils.remove(path);
	return { parent, attachment };
}

/**
 * A PDF with several pages of text lines (Latin-1 only). A line is a string (12 pt) or { text, size, bold }.
 * @param {(string|{ text: string, size?: number, bold?: boolean })[][]} pages
 */
export function makePdfPages(pages) {
	const esc = s => String(s).replace(/[\\()]/g, m => '\\' + m);
	const objects = ['<< /Type /Catalog /Pages 2 0 R >>', null,
		'<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>', '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>'];
	const kids = [];
	for (const lines of pages) {
		let y = 740;
		const ops = lines.map((line) => {
			const { text, size = 11, bold = false } = typeof line === 'string' ? { text: line } : line;
			y -= size * 1.6;
			return `BT /${bold ? 'F2' : 'F1'} ${size} Tf 72 ${y.toFixed(1)} Td (${esc(text)}) Tj ET`;
		}).join('\n');
		objects.push(`<< /Length ${ops.length} >>\nstream\n${ops}\nendstream`);
		const contents = objects.length;
		objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents ${contents} 0 R /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> >>`);
		kids.push(`${objects.length} 0 R`);
	}
	objects[1] = `<< /Type /Pages /Kids [${kids.join(' ')}] /Count ${kids.length} >>`;
	let pdf = '%PDF-1.4\n';
	const offsets = [];
	objects.forEach((body, i) => {
		offsets.push(pdf.length);
		pdf += `${i + 1} 0 obj\n${body}\nendobj\n`;
	});
	const xref = pdf.length;
	pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
	for (const o of offsets) pdf += String(o).padStart(10, '0') + ' 00000 n \n';
	pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
	return pdf;
}

/** A regular item (title) with an imported PDF made by makePdfPages; null pages = no attachment. */
export async function createItemWithPdfPages(title, pages) {
	const parent = new Zotero.Item('journalArticle');
	parent.setField('title', title);
	await parent.saveTx();
	if (!pages) return { parent, attachment: null };
	const path = PathUtils.join(PathUtils.tempDir, `cite-check-fixture-${Date.now()}-${Math.random().toString(36).slice(2)}.pdf`);
	await IOUtils.writeUTF8(path, makePdfPages(pages));
	const attachment = await Zotero.Attachments.importFromFile({ file: path, parentItemID: parent.id });
	await IOUtils.remove(path);
	return { parent, attachment };
}
