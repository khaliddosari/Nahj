/**
 * Writing Banner's course listing into `course`.
 *
 * The listing covers every college, so this fills in what the course table
 * never knew: which college and department a course belongs to, and what
 * Banner says it is worth. Idempotent, and safe to run for any term in any
 * order.
 *
 * A plan is the authority for a course's title and credits, so a course a plan
 * already described keeps both. Banner fills them only where they were empty,
 * and every disagreement is returned so a person can look at it: which of the
 * two is right is not something an import should decide.
 *
 * An older capture never overwrites a newer one. The comparison is on the term
 * code, which sorts the way terms happen, so importing 144820 and then 144810
 * leaves the later facts in place.
 */
import type { BannerCourseDraft } from "@nahj/core";
import { foldSourceText, normaliseDigits } from "@nahj/core";
import { inArray, sql } from "drizzle-orm";

import type { Database } from "./client.js";
import { course } from "./schema.js";

export interface BannerCatalogImportOptions {
  readonly term: string;
  /** When the listing was captured, which is not when it was imported. */
  readonly capturedAt: Date;
}

export interface Disagreement {
  readonly code: string;
  readonly plan: string;
  readonly banner: string;
}

export interface BannerCatalogImportResult {
  readonly inserted: number;
  readonly updated: number;
  /** Courses a newer capture had already described, left as they were. */
  readonly keptNewer: number;
  readonly creditDisagreements: readonly Disagreement[];
  readonly titleDisagreements: readonly Disagreement[];
}

const CHUNK = 1000;

// A plan prints ١ where Banner prints 1. That is one title, not two.
const comparable = (title: string): string => normaliseDigits(foldSourceText(title)).replace(/\s+/g, " ").trim();

export async function importBannerCatalog(
  db: Database,
  drafts: readonly BannerCourseDraft[],
  options: BannerCatalogImportOptions,
): Promise<BannerCatalogImportResult> {
  let inserted = 0;
  let updated = 0;
  let keptNewer = 0;
  const creditDisagreements: Disagreement[] = [];
  const titleDisagreements: Disagreement[] = [];

  for (let at = 0; at < drafts.length; at += CHUNK) {
    const chunk = drafts.slice(at, at + CHUNK);

    const existing = await db
      .select({ code: course.code, titleAr: course.titleAr, credits: course.credits })
      .from(course)
      .where(inArray(course.code, chunk.map((draft) => draft.code)));
    const known = new Map(existing.map((row) => [row.code, row]));
    for (const draft of chunk) {
      const row = known.get(draft.code);
      if (!row) continue;
      if (row.credits !== null && draft.credits !== null && Number(row.credits) !== draft.credits) {
        creditDisagreements.push({ code: draft.code, plan: String(Number(row.credits)), banner: String(draft.credits) });
      }
      if (row.titleAr !== null && draft.titleAr !== null && comparable(row.titleAr) !== comparable(draft.titleAr)) {
        titleDisagreements.push({ code: draft.code, plan: row.titleAr, banner: draft.titleAr });
      }
    }

    const rows = await db
      .insert(course)
      .values(
        chunk.map((draft) => ({
          code: draft.code,
          subject: draft.subject,
          number: draft.number,
          titleAr: draft.titleAr,
          credits: draft.credits === null ? null : String(draft.credits),
          collegeCode: draft.collegeCode,
          collegeNameAr: draft.collegeNameAr,
          departmentCode: draft.departmentCode,
          departmentNameAr: draft.departmentNameAr,
          bannerCreditHours: draft.credits === null ? null : String(draft.credits),
          bannerLectureHours: draft.lectureHours === null ? null : String(draft.lectureHours),
          bannerTerm: options.term,
          bannerFetchedAt: options.capturedAt,
        })),
      )
      .onConflictDoUpdate({
        target: course.code,
        set: {
          titleAr: sql`COALESCE(${course.titleAr}, excluded.title_ar)`,
          credits: sql`COALESCE(${course.credits}, excluded.credits)`,
          collegeCode: sql`excluded.college_code`,
          collegeNameAr: sql`excluded.college_name_ar`,
          departmentCode: sql`excluded.department_code`,
          departmentNameAr: sql`excluded.department_name_ar`,
          bannerCreditHours: sql`excluded.banner_credit_hours`,
          bannerLectureHours: sql`excluded.banner_lecture_hours`,
          bannerTerm: sql`excluded.banner_term`,
          bannerFetchedAt: sql`excluded.banner_fetched_at`,
          updatedAt: sql`now()`,
        },
        setWhere: sql`${course.bannerTerm} IS NULL OR ${course.bannerTerm} <= excluded.banner_term`,
      })
      .returning({ inserted: sql<boolean>`(xmax = 0)` });

    for (const row of rows) {
      if (row.inserted) inserted++;
      else updated++;
    }
    keptNewer += chunk.length - rows.length;
  }

  return { inserted, updated, keptNewer, creditDisagreements, titleDisagreements };
}
