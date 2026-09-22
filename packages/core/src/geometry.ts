/**
 * Turning a PDF's bag of positioned strings back into rows.
 *
 * Both official sources are forms rendered to PDF, and neither carries any
 * table structure: what survives extraction is a list of strings with
 * coordinates, ordered by font run rather than by reading order. The plan
 * report and the ABET syllabi need the same first step, so it lives here
 * rather than twice.
 *
 * Nothing in this module knows what any document means. It does arithmetic
 * on coordinates, which is why it is pure and carries tests.
 */

import { foldSourceText } from "./text.js";

export interface PositionedText {
  readonly text: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
}

export interface Cell {
  readonly text: string;
  readonly x: number;
  readonly y: number;
  /** The right edge. Right-aligned columns keep this fixed while x moves. */
  readonly right: number;
}

/** Fold the source text, drop anything that folds to nothing, keep the geometry. */
export function toCells(items: readonly PositionedText[]): Cell[] {
  return items
    .map((item) => ({
      text: foldSourceText(item.text).replace(/\s+/g, " ").trim(),
      x: item.x,
      y: item.y,
      right: item.x + item.width,
    }))
    .filter((cell) => cell.text.length > 0);
}

// Below this, two cells were one word that the PDF split into separate text
// runs. Measured rather than picked: in the ABET syllabi a mid-token split
// measures 0.00pt ('CS 1' followed by '323' in CS 1323), the narrowest real
// word space measures 2.76pt, and a column boundary is 14pt or more.
const SAME_WORD_GAP = 1;

/**
 * Join cells laid out left to right, putting a space only where the page has
 * one. Joining on a space unconditionally invents one: 'CS 1' and '323' are
 * two text runs of a single course number, and 'CS 1 323' resolves to no
 * course at all.
 */
export function joinLeftToRight(cells: readonly Cell[], sameWordGap = SAME_WORD_GAP): string {
  const ordered = [...cells].sort((a, b) => a.x - b.x);
  let out = "";
  let previous: Cell | null = null;
  for (const cell of ordered) {
    if (previous && cell.x - previous.right > sameWordGap) out += " ";
    out += cell.text;
    previous = cell;
  }
  return out.replace(/\s+/g, " ").trim();
}

/**
 * Cluster cells into rows by y, seeded from the highest y downward so the
 * result does not depend on the order the PDF happened to list them in.
 * Each row is returned sorted by x descending, which is Arabic reading
 * order; a left-to-right caller reverses it.
 */
export function clusterRows(cells: readonly Cell[], tolerance: number): Cell[][] {
  const sorted = [...cells].sort((a, b) => b.y - a.y);
  const out: Cell[][] = [];
  let current: Cell[] = [];
  let seed = Number.POSITIVE_INFINITY;
  for (const cell of sorted) {
    if (cell.y < seed - tolerance) {
      if (current.length) out.push(current);
      current = [];
      seed = cell.y;
    }
    current.push(cell);
  }
  if (current.length) out.push(current);
  return out.map((row) => [...row].sort((a, b) => b.x - a.x));
}
