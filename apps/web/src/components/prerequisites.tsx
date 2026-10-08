import type { CataloguePrerequisites, PrerequisiteGroupRow } from "@nahj/db";
import Link from "next/link";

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

function Option({ code, titleAr }: { code: string; titleAr: string | null }) {
  return (
    <Link
      href={`/courses/${encodeURIComponent(code)}`}
      className="inline-flex items-baseline gap-1.5 rounded-lg bg-card px-2 py-0.5 ring-1 ring-(--glass-edge)"
    >
      <span dir="ltr" className="font-mono text-xs tabular-nums text-primary">
        {code}
      </span>
      {titleAr ? <span className="text-sm">{titleAr}</span> : null}
    </Link>
  );
}

function Group({ group }: { group: PrerequisiteGroupRow }) {
  const thresholds: string[] = [];
  if (group.minCompletedCredits !== null) {
    thresholds.push(`اجتياز ${Number(group.minCompletedCredits)} ساعة`);
  }
  if (group.minLevel !== null) thresholds.push(`الوصول إلى المستوى ${group.minLevel}`);

  return (
    <li className="flex flex-wrap items-baseline gap-2 border-b border-border/50 py-2 last:border-0">
      {group.options.map((option, index) => (
        <span key={option.code} className="flex items-baseline gap-2">
          {index > 0 ? <span className="text-xs text-muted-foreground">أو</span> : null}
          <Option code={option.code} titleAr={option.titleAr} />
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

export function PrerequisiteRules({ catalogue }: { catalogue: CataloguePrerequisites }) {
  const sources = [...new Set(catalogue.groups.map((group) => group.derivedFrom))];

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
          {catalogue.programCode} · دفعة{" "}
          <span dir="ltr" className="font-mono tabular-nums">
            {catalogue.admissionYear}
          </span>
        </span>
      </div>

      {catalogue.groups.length > 1 ? (
        <p className="mt-1 text-xs text-muted-foreground">
          كل السطور التالية مطلوبة معاً، لا واحد منها.
        </p>
      ) : null}

      <ul className="mt-1">
        {catalogue.groups.map((group) => (
          <Group key={group.groupId} group={group} />
        ))}
      </ul>

      <p className="mt-2 text-xs text-muted-foreground">
        المصدر: {sources.map(sourceName).join("، ")}
      </p>
    </div>
  );
}
