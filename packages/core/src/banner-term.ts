/**
 * What a Banner term code says about itself. 144810 is the first semester of
 * Hijri 1448: four digits of year, then a two digit suffix. Only the three
 * seasons the term table can hold are named. The supplementary, third and
 * clinical-year terms (suffixes 29, 30, 39, 00) have no season here, because
 * naming one would be a guess about a thing the schema cannot express.
 */
import { tidyText } from "./text.js";

export interface BannerTerm {
  readonly code: string;
  readonly hijriYear: number;
  readonly season: "first" | "second" | "summer" | null;
  readonly nameAr: string | null;
}

const SEASONS: Readonly<Record<string, BannerTerm["season"]>> = { "10": "first", "20": "second", "40": "summer" };

export function bannerTerm(code: string, description: string | null): BannerTerm {
  if (!/^\d{6}$/.test(code)) throw new Error(`a Banner term code is six digits, not ${JSON.stringify(code)}`);
  return {
    code,
    hijriYear: Number(code.slice(0, 4)),
    season: SEASONS[code.slice(4)] ?? null,
    nameAr: tidyText(description),
  };
}
