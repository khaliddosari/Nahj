import type { CoursePosition } from "@nahj/core";
import type { PrerequisiteGroupRow } from "@nahj/db";
import Link from "@/components/link";

import { COURSE } from "@/lib/arabic-count";

import { Counted } from "./counted";
import { Pill } from "./panel";
import { RuleLine } from "./prerequisites";

/**
 * One course in the explorer, and every way into and out of it.
 *
 * The row's id is the course code, so a rule naming a course in the same
 * catalog links to that course's row rather than off the page, and following
 * the links walks the graph. `scroll-mt` keeps the target clear of the sticky
 * header, and `target:` marks which row the student just jumped to.
 */

type HrefFor = (code: string) => string;

function Chip({ code, hrefFor }: { code: string; hrefFor: HrefFor }) {
  return (
    <a
      href={hrefFor(code)}
      dir="ltr"
      className="rounded-md bg-card px-1.5 py-0.5 font-mono text-xs tabular-nums text-primary ring-1 ring-(--glass-edge)"
    >
      {code}
    </a>
  );
}

export interface ExplorerCourse {
  readonly code: string;
  readonly titleAr: string | null;
  /** Null when nothing is recorded for this course in this catalog. */
  readonly groups: readonly PrerequisiteGroupRow[] | null;
  readonly position: CoursePosition;
}

export function CourseRow({ course, hrefFor }: { course: ExplorerCourse; hrefFor: HrefFor }) {
  const { code, titleAr, groups, position } = course;
  const chain = position.chain ?? [];
  const ownFlag = groups?.some((group) => group.needsReview) ?? false;

  return (
    <li
      id={code}
      className="scroll-mt-28 border-b border-border/50 py-3 last:border-0 target:rounded-xl target:bg-primary/5 target:px-2 target:ring-1 target:ring-primary/30"
    >
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <Link
          href={`/courses/${encodeURIComponent(code)}`}
          dir="ltr"
          className="font-mono text-xs tabular-nums text-primary underline-offset-2 hover:underline"
        >
          {code}
        </Link>
        <span className="min-w-0 flex-1 text-sm font-medium">{titleAr ?? "بلا عنوان مسجّل"}</span>
        {/* A loop is a source error and nobody can take any course on it. It
            is reported, never quietly broken by dropping one of its rules. */}
        {position.cyclic ? <Pill tone="malfunction">حلقة: قواعده يشترط بعضها بعضاً</Pill> : null}
      </div>

      <div className="mt-1.5 flex flex-col gap-1.5 text-sm">
        {groups === null ? (
          <p className="text-xs text-muted-foreground">
            لم تُسجَّل متطلباته في هذه الخطة، وهذا لا يعني أنه بلا متطلبات.
          </p>
        ) : groups.length === 0 ? (
          <p className="text-xs text-muted-foreground">لا متطلبات سابقة له بحسب المصدر.</p>
        ) : (
          <div>
            <p className="text-xs text-muted-foreground">
              {groups.length > 1 ? "يتطلب كل ما يلي:" : "يتطلب:"}
            </p>
            <ul className="mt-1 border-s-2 border-primary/25 ps-2">
              {groups.map((group) => (
                <RuleLine key={group.groupId} group={group} hrefFor={hrefFor} nested />
              ))}
            </ul>
          </div>
        )}

        {chain.length > 1 ? (
          <div>
            <p className="text-xs text-muted-foreground">
              قبله {position.atLeast ? "على الأقل " : ""}
              <Counted count={chain.length} noun={COURSE} /> على التوالي، كلٌّ شرطٌ لما بعده:
            </p>
            <ol className="mt-1 flex flex-wrap items-center gap-1">
              {chain.map((step) => (
                <li key={step} className="flex items-center gap-1">
                  <Chip code={step} hrefFor={hrefFor} />
                  <span aria-hidden className="text-xs text-muted-foreground">
                    ←
                  </span>
                </li>
              ))}
              <li dir="ltr" className="font-mono text-xs tabular-nums">
                {code}
              </li>
            </ol>
          </div>
        ) : null}

        {position.requiredBy.length > 0 ? (
          <div className="flex flex-wrap items-center gap-1">
            <span className="text-xs text-muted-foreground">يشترطه:</span>
            {position.requiredBy.map((dependent) => (
              <Chip key={dependent} code={dependent} hrefFor={hrefFor} />
            ))}
          </div>
        ) : null}

        {position.blocks.length > 0 ? (
          <p className="text-xs text-muted-foreground">
            يتوقف عليه <Counted count={position.blocks.length} noun={COURSE} />، مباشرة أو عبر
            غيره.
          </p>
        ) : null}

        {position.unconfirmed && !ownFlag ? (
          <p>
            <Pill tone="malfunction">خلفه قاعدة بحاجة إلى مراجعة</Pill>
          </p>
        ) : null}
      </div>
    </li>
  );
}

/**
 * The courses with nothing to show: nothing in this catalog names them, and
 * either no rules are recorded or the source says there are none, which
 * `none` tells apart. One line of chips rather than a row each, so the page
 * stays readable, and each chip still carries its code as an id so a link to
 * it lands somewhere.
 */
export function QuietCourses({ codes, none = false }: { codes: readonly string[]; none?: boolean }) {
  if (codes.length === 0) return null;
  return (
    <div className="mt-2 rounded-xl bg-muted/40 px-3 py-2">
      <p className="text-xs text-muted-foreground">
        {none
          ? "لا متطلبات سابقة لهذه المقررات بحسب المصدر، ولا يشترطها مقرر فيها:"
          : "لم تُسجَّل متطلبات هذه المقررات في هذه الخطة، ولا يشترطها مقرر فيها:"}
      </p>
      <ul className="mt-1 flex flex-wrap gap-1">
        {codes.map((code) => (
          <li key={code} id={code} className="scroll-mt-28">
            <Link
              href={`/courses/${encodeURIComponent(code)}`}
              dir="ltr"
              className="rounded-md bg-card px-1.5 py-0.5 font-mono text-xs tabular-nums ring-1 ring-(--glass-edge)"
            >
              {code}
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
