import type { SamePersonRuling } from "./unirate.js";

/**
 * Khalid's rulings on unirate profiles the department rule left in the queue.
 * Each says two pages are one person, so the second is merged onto the first
 * with its own rating, shown as its own card. Nothing is averaged: P3. The
 * five below predate his 2026-10-13 rule that a name in two departments is
 * one person, which now merges them on its own; they stay as his word.
 *
 * Data rather than a database flag, so a ruling survives a re-import and a
 * fresh database alike. Keyed on unirate's doctor keys, which are stable
 * across captures where the capture's order is not. Whether two profiles are
 * one person is Khalid's call, so only he adds to this list.
 */
export const UNIRATE_SAME_PERSON: readonly SamePersonRuling[] = [
  // 2026-10-11: every profile the queue held.
  { externalId: "6kKYErdag7", sameAs: "h3fGvYwNdd", name: "حازم مدخلي" },
  { externalId: "mCAjcV77iE", sameAs: "VN5VE789Ym", name: "محمد أحمد ولد سيداتي" },
  { externalId: "0w7FU6GTef", sameAs: "bXJpufOjHi", name: "مريم النمله" },
  { externalId: "PRZY4ukZue", sameAs: "bXJpufOjHi", name: "مريم النمله" },
  { externalId: "xZPH0YfL9f", sameAs: "bz3EkQE197", name: "نورة الداود" },
];
