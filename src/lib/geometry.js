// Pure rectangle helpers in PDF user space: [x1, y1, x2, y2], origin bottom-left, x1 < x2, y1 < y2.

/** True when the two rectangles overlap (touching edges do not count). */
export function intersects(a, b) {
	return a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];
}

/**
 * Removes the horizontal extent of every `holes` rectangle from each line rectangle it overlaps, so a highlight over
 * a sentence never covers its citation marker. Pieces narrower than `minWidth` are dropped.
 * Zotero's reader follows a link on pointer-up whenever the pointer is over a link, even when the same click selected
 * an annotation there; keeping our highlights off the markers keeps "click the marker" (Zotero / Ref Peek: jump to
 * the reference) and "click the highlight" (Cite Check: open the cited source) apart.
 * @param {number[][]} rects line rectangles
 * @param {number[][]} holes rectangles to cut out (e.g. citation markers)
 * @param {number} [minWidth]
 * @returns {number[][]}
 */
export function subtractRects(rects, holes, minWidth = 2) {
	let out = [];
	for (let rect of rects) {
		let pieces = [rect.slice()];
		for (let hole of holes) {
			let next = [];
			for (let p of pieces) {
				if (!intersects(p, hole)) {
					next.push(p);
					continue;
				}
				if (hole[0] > p[0]) next.push([p[0], p[1], hole[0], p[3]]);
				if (hole[2] < p[2]) next.push([hole[2], p[1], p[2], p[3]]);
			}
			pieces = next;
		}
		for (let p of pieces) if (p[2] - p[0] >= minWidth) out.push(p);
	}
	return out;
}

/** True when the point (x, y) lies in any of the rectangles (same page). */
export function pointInRects(x, y, rects) {
	return rects.some(r => x >= r[0] && x <= r[2] && y >= r[1] && y <= r[3]);
}
