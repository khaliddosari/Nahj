import type { CataloguePrerequisites, PrerequisiteGroupRow } from "@nahj/db";
import Link from "@/components/link";
import type { ReactNode } from "react";

import { Pill } from "./panel";
import { sourceName } from "./provenance";

/**
 * Prerequisite rules, rendered per cohort because that is the only form in
 * which they have an answer: the same course is taken under different rules
 * by a 1444 student and a 1447 one.
 *
 * Groups are ANDed and options inside a group are ORed, which is the shape
 * migration 003 stores and the shape `evaluate()` reads. The words "و" and
 * "أو" carry that here rather than a diagram, because getting them the wrong
 * way round is the difference between needing one course and needing three.
 *
 * A group carrying `needs_review` is shown as such rather than hidden. A rule
 * nobody has checked is still a rule a student should know about, and hiding
 * it would make the page say there is one requirement fewer than there is.
 */

const coursePage = (code: string) => `/courses/${encodeURIComponent(code)}`;

function Option({ code, titleAr, href }: { code: string; titleAr: string | null; href: string }) {
  return (
    <Link
      href={href}
      className="inline-flex items-baseline gap-1.5 rounded-lg bg-card px-2 py-0.5 ring-1 ring-(--glass-edge)"
    >
      <span dir="ltr" className="font-mono text-xs tabular-nums text-primary">
        {code}
      </span>
      {titleAr ? <span className="text-sm">{titleAr}</span> : null}
    </Link>
  );
}

/**
 * One ANDed line. `hrefFor` lets a page that holds the whole graph send an
 * option to its own row rather than away to the course page. `nested` drops
 * the dividing rule for a list that sits inside a row which already has one,
 * where a second rule of the same weight reads as the start of the next row.
 * `mark` leads the line with what a page found when it read it.
 */
export function RuleLine({
  group,
  hrefFor = coursePage,
  nested = false,
  mark,
}: {
  group: PrerequisiteGroupRow;
  hrefFor?: (code: string) => string;
  nested?: boolean;
  mark?: ReactNode;
}) {
  const thresholds: string[] = [];
  if (group.minCompletedCredits !== null) {
    thresholds.push(`اجتياز ${Number(group.minCompletedCredits)} ساعة`);
  }
  if (group.minLevel !== null) thresholds.push(`الوصول إلى المستوى ${group.minLevel}`);

  return (
    <li
      className={`flex flex-wrap items-baseline gap-2 ${nested ? "py-1" : "border-b border-border/50 py-2 last:border-0"}`}
    >
      {mark}
      {group.options.map((option, index) => (
        <span key={option.code} className="flex items-baseline gap-2">
          {index > 0 ? <span className="text-xs text-muted-foreground">أو</span> : null}
          <Option code={option.code} titleAr={option.titleAr} href={hrefFor(option.code)} />
        </span>
      ))}
      {thresholds.map((threshold) => (
        <span key={threshold} className="text-sm">
          {group.options.length > 0 ? <span className="text-xs text-muted-foreground">أو </span> : null}
          {threshold}
        </span>
      ))}
      {group.kind === "corequisite" ? <Pill tone="idle">متزامن</Pill> : null}
      {group.needsReview ? (
        <Pill tone="malfunction">بحاجة إلى مراجعة</Pill>
      ) : null}
      {group.noteAr ? (
        <span className="w-full text-xs text-muted-foreground">{group.noteAr}</span>
      ) : null}
    </li>
  );
}

export function PrerequisiteRules({
  catalogue,
  courseCode,
}: {
  catalogue: CataloguePrerequisites;
  courseCode: string;
}) {
  const sources =
    catalogue.groups.length > 0
      ? [...new Set(catalogue.groups.map((group) => group.derivedFrom))]
      : catalogue.coveredBy
        ? [catalogue.coveredBy]
        : [];

  return (
    <div className="rounded-xl bg-muted/40 px-3 py-2">
      <div className="flex flex-wrap items-baseline gap-2">
        <Link
          className="text-sm font-medium underline underline-offset-2"
          href={`/programmes/${encodeURIComponent(catalogue.programCode)}/${catalogue.admissionYear}`}
        >
          {catalogue.programNameAr}
        </Link>
        <span className="text-xs text-muted-foreground">
          {catalogue.programCode} · خطة{" "}
          <span dir="ltr" className="font-mono tabular-nums">
            {catalogue.admissionYear}
          </span>
        </span>
      </div>

      {catalogue.groups.length === 0 ? (
        <p className="mt-1 text-sm">لا متطلبات سابقة لهذا المقرر في هذه الخطة.</p>
      ) : catalogue.groups.length > 1 ? (
        <p className="mt-1 text-xs text-muted-foreground">
          كل السطور التالية مطلوبة معاً، لا واحد منها.
        </p>
      ) : null}

      <ul className="mt-1">
        {catalogue.groups.map((group) => (
          <RuleLine key={group.groupId} group={group} />
        ))}
      </ul>

      <p className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
        <span>المصدر: {sources.map(sourceName).join("، ")}</span>
        <Link
          className="underline underline-offset-2"
          href={`/prerequisites/${encodeURIComponent(catalogue.programCode)}/${catalogue.admissionYear}#${courseCode}`}
        >
          سلسلته كاملة في هذه الخطة
        </Link>
      </p>
    </div>
  );
}
