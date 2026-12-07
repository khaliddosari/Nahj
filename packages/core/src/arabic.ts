/**
 * Cross-source instructor identity: folding a raw name into a comparison
 * key, and scoring how likely two keys refer to the same person.
 *
 * The same professor is written three different ways across Banner, qeeem
 * and unirate: with and without titles, with and without بن, with different
 * alef and ya forms, sometimes transliterated. This module only does the
 * pure folding and scoring; looking candidates up and writing an alias is
 * database work and lives in packages/pipeline.
 *
 * Two traps already bitten this codebase, both worth restating here:
 *   - JavaScript's \b is defined over [A-Za-z0-9_], so \bو\b and \bعبد never
 *     match Arabic and silently no-op. Anchor on (^|\s) instead.
 *   - The Arabic comma (U+060C) lives inside the Arabic block, so a "keep
 *     everything Arabic" filter lets it through and breaks name matching.
 *     \p{L} correctly excludes it (it is General_Category=Po, not L).
 */

// Thresholds tuned to prefer a missed match over a wrong one.
export const AUTO_MATCH_THRESHOLD = 92;
export const REVIEW_THRESHOLD = 82;

const TASHKEEL_RE = /[ً-ْٰـ]/g;
const NON_NAME_RE = /[^\p{L}\p{N}_\s]/gu;
const ABD_JOIN_RE = /(^|\s)عبد\s+/g;

const ALEF_FORMS: Record<string, string> = { أ: "ا", إ: "ا", آ: "ا", ٱ: "ا" };
const LETTER_FOLD: Record<string, string> = { ى: "ي", ة: "ه", ؤ: "و", ئ: "ي" };

// 'الشيخ' is not one of them: it is also a family name, آل الشيخ above all.
const TITLES = [
  "الاستاذ الدكتور", "استاذ دكتور", "الدكتوره", "الدكتور", "دكتوره", "دكتور",
  "الاستاذه", "الاستاذ", "استاذه", "استاذ", "المهندسه", "المهندس", "مهندسه",
  "مهندس", "المعلمه", "المعلم", "أ.د", "ا.د", "د.", "أ.", "ا.", "م.",
  "professor", "prof.", "prof", "dr.", "dr", "mr.", "mrs.", "ms.", "eng.",
];

// 'بن' and 'بنت' are dropped because sources are inconsistent about
// including them. 'ال' is kept: dropping it collapses too many distinct
// family names.
const DROP_TOKENS = new Set(["بن", "بنت", "ابن", "ابنه", "عبد"]);

function translate(text: string, table: Record<string, string>): string {
  let out = "";
  for (const ch of text) out += table[ch] ?? ch;
  return out;
}

export function stripDiacritics(text: string): string {
  return text.normalize("NFKC").replace(TASHKEEL_RE, "");
}

function foldTitle(title: string): string {
  return translate(translate(title, ALEF_FORMS), LETTER_FOLD)
    .replace(NON_NAME_RE, " ")
    .trim();
}

/** Fold a name into a comparison key. Idempotent. */
export function normalizeName(raw: string | null | undefined): string {
  if (!raw) return "";

  let text = stripDiacritics(String(raw)).trim().toLowerCase();
  text = translate(translate(text, ALEF_FORMS), LETTER_FOLD);

  // 'عبد الله' and 'عبدالله' are the same name written two ways.
  text = text.replace(ABD_JOIN_RE, "$1عبد");

  text = text.replace(NON_NAME_RE, " ");
  text = text.replace(/\s+/g, " ").trim();

  // Titles can appear anywhere, not just at the front.
  for (const title of TITLES) {
    const folded = foldTitle(title);
    if (!folded) continue;
    const pattern = new RegExp(`(?:^|\\s)${escapeRegExp(folded)}(?=\\s|$)`, "g");
    text = text.replace(pattern, " ");
  }

  const tokens = text.split(/\s+/).filter((t) => t.length > 1 && !DROP_TOKENS.has(t));
  return tokens.join(" ");
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** First and last token, used as the guard against plausible-but-wrong matches. */
export function nameTokens(key: string): [string, string] {
  const parts = key.split(/\s+/).filter(Boolean);
  if (parts.length === 0) return ["", ""];
  return [parts[0]!, parts[parts.length - 1]!];
}

function lcsLength(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  let prev = new Array<number>(n + 1).fill(0);
  for (let i = 1; i <= m; i++) {
    const cur = new Array<number>(n + 1).fill(0);
    for (let j = 1; j <= n; j++) {
      cur[j] = a[i - 1] === b[j - 1] ? prev[j - 1]! + 1 : Math.max(prev[j]!, cur[j - 1]!);
    }
    prev = cur;
  }
  return prev[n]!;
}

/** Normalised Indel similarity, 0..100. Matches rapidfuzz's fuzz.ratio. */
export function ratio(a: string, b: string): number {
  const total = a.length + b.length;
  if (total === 0) return 100;
  return (100 * 2 * lcsLength(a, b)) / total;
}

/** Token-sort ratio: tokens sorted alphabetically before scoring. */
export function tokenSortRatio(a: string, b: string): number {
  const sort = (s: string) => s.split(/\s+/).filter(Boolean).sort().join(" ");
  return ratio(sort(a), sort(b));
}

/**
 * Token-set similarity, but only if the given and family names agree.
 *
 * `scoreCutoff` mirrors rapidfuzz's early-exit parameter: below it, this
 * returns 0 instead of the real score.
 */
export function guardedSimilarity(a: string, b: string, scoreCutoff?: number): number {
  const [aFirst, aLast] = nameTokens(a);
  const [bFirst, bLast] = nameTokens(b);
  if (!aFirst || !bFirst) return 0;

  let base = tokenSortRatio(a, b);
  const firstOk = ratio(aFirst, bFirst) >= 85;
  const lastOk = ratio(aLast, bLast) >= 85;
  if (!(firstOk && lastOk)) {
    // Cap so token overlap on the given name alone can never reach
    // auto-match. Two different professors sharing a first name is the
    // failure mode this guard exists for.
    base = Math.min(base, REVIEW_THRESHOLD - 1);
  }

  if (scoreCutoff != null && base < scoreCutoff) return 0;
  return base;
}
