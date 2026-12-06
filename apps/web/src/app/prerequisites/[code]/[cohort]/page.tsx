import { type GraphCourse, walkPrerequisites } from "@nahj/core";
import {
  catalogByProgramme,
  catalogPrerequisites,
  electivePools,
  prerequisiteCapture,
  requiredCourses,
  sourceFreshness,
} from "@nahj/db";
import Link from "@/components/link";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";

import { CohortNote } from "@/components/cohort";
import { Empty, Panel, Pill } from "@/components/panel";
import { Counted } from "@/components/counted";
import { CourseRow, type ExplorerCourse, QuietCourses } from "@/components/prerequisite-graph";
import { FreshnessBanner, Provenance } from "@/components/provenance";
import { COURSE } from "@/lib/arabic-count";
import { COHORT, PLAN_YEAR } from "@/lib/cohort";
import { db } from "@/lib/db";
import { toRule } from "@/lib/plan";

export const revalidate = 3600;

// Empty, so each page is built on its first visit and then held, and the
// build never needs the database for it.
export function generateStaticParams() {
  return [];
}

async function load(code: string, cohort: string) {
  const admissionYear = Number(cohort);
  if (admissionYear !== PLAN_YEAR) return null;
  return catalogByProgramme(db(), decodeURIComponent(code), admissionYear);
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ code: string; cohort: string }>;
}) {
  const { code, cohort } = await params;
  const programme = await load(code, cohort);
  if (!programme) return { title: "خطة غير معروفة" };
  return {
    title: `المتطلبات السابقة: ${programme.programNameAr} ${programme.admissionYear}`,
    description: `ما يتطلبه كل مقرر في خطة ${programme.programNameAr} لدفعة ${COHORT}، وما ينتظره`,
  };
}

interface Section {
  readonly id: string;
  readonly heading: ReactNode;
  readonly aside?: ReactNode;
  readonly codes: readonly string[];
}

export default async function PrerequisiteExplorer({
  params,
}: {
  params: Promise<{ code: string; cohort: string }>;
}) {
  const { code, cohort } = await params;
  const programme = await load(code, cohort);
  if (!programme) notFound();

  const handle = db();
  const [required, pools, sources, rules, capture] = await Promise.all([
    requiredCourses(handle, programme.catalogId),
    electivePools(handle, programme.catalogId),
    sourceFreshness(handle),
    catalogPrerequisites(handle, programme.catalogId),
    prerequisiteCapture(handle, programme.programCode, programme.admissionYear),
  ]);

  const titles = new Map<string, string | null>();
  for (const course of required) titles.set(course.code, course.titleAr);
  for (const pool of pools) {
    for (const course of pool.courses) if (!titles.has(course.code)) titles.set(course.code, course.titleAr);
  }
  // A rule for a course the plan does not list. The import reports these, so
  // there should be none, but if one arrives it is shown rather than dropped.
  const outsidePlan = [...rules.keys()].filter((entry) => !titles.has(entry)).sort();
  for (const entry of outsidePlan) titles.set(entry, null);

  // Corequisites are shown on the row but kept out of the walk: they are taken
  // alongside a course, not before it, so they add nothing to a chain.
  const graph: GraphCourse[] = [...titles.keys()].map((entry) => {
    const groups = rules.get(entry);
    return {
      code: entry,
      groups: groups ? groups.filter((group) => group.kind === "prerequisite").map(toRule) : null,
    };
  });
  const walk = walkPrerequisites(graph);
  const hrefFor = (target: string) =>
    titles.has(target) ? `#${target}` : `/courses/${encodeURIComponent(target)}`;

  const byLevel = new Map<number | null, string[]>();
  for (const course of required) byLevel.set(course.level, [...(byLevel.get(course.level) ?? []), course.code]);
  const levels = [...byLevel.keys()].sort((a, b) => (a ?? 99) - (b ?? 99));

  const electiveSections: Section[] = pools.map((pool) => ({
    id: `pool-${pool.poolId}`,
    heading: pool.nameAr,
    aside: (
      <Pill tone="running">
        اختر{" "}
        <span dir="ltr" className="font-mono tabular-nums">
          {pool.chooseCount ?? "؟"}
        </span>{" "}
        من{" "}
        <span dir="ltr" className="font-mono tabular-nums">
          {pool.courses.length}
        </span>
      </Pill>
    ),
    codes: pool.courses.map((course) => course.code),
  }));
  const levelSections: Section[] = levels.map((level) => ({
    id: level === null ? "level-none" : `level-${level}`,
    heading:
      level === null ? (
        "بدون مستوى محدد"
      ) : (
        <>
          المستوى <span dir="ltr" className="font-mono tabular-nums">{level}</span>
        </>
      ),
    codes: byLevel.get(level)!,
  }));

  // A course in two places gets its row in the first and a pointer in the
  // second, so every id on the page is unique and every link has one target.
  const placed = new Set<string>();
  const layout = (sections: readonly Section[]) =>
    sections.map((section) => {
      const own = section.codes.filter((entry) => !placed.has(entry));
      for (const entry of own) placed.add(entry);
      const repeated = section.codes.filter((entry) => !own.includes(entry));
      const course = (entry: string): ExplorerCourse => ({
        code: entry,
        titleAr: titles.get(entry) ?? null,
        groups: rules.get(entry) ?? null,
        position: walk.get(entry)!,
      });
      const speaks = (entry: string) =>
        (rules.get(entry)?.length ?? 0) > 0 || (walk.get(entry)?.requiredBy.length ?? 0) > 0;
      const silent = own.filter((entry) => !speaks(entry));
      return {
        ...section,
        rows: own.filter(speaks).map(course),
        none: silent.filter((entry) => rules.has(entry)),
        quiet: silent.filter((entry) => !rules.has(entry)),
        repeated,
      };
    });
  const electives = layout(electiveSections);
  const levelled = layout(levelSections);

  const recorded = [...titles.keys()].filter((entry) => rules.has(entry)).length;
  const total = titles.size;
  const cycles = [...walk.values()].filter((position) => position.cyclic).map((p) => p.code);

  const renderSection = (section: (typeof electives)[number]) => (
    <div key={section.id} id={section.id} className="scroll-mt-28">
      <div className="mb-1 flex flex-wrap items-center gap-2">
        <h3 className="min-w-0 flex-1 text-sm font-semibold text-muted-foreground">{section.heading}</h3>
        {section.aside}
      </div>
      {section.rows.length > 0 ? (
        <ul>
          {section.rows.map((course) => (
            <CourseRow key={course.code} course={course} hrefFor={hrefFor} />
          ))}
        </ul>
      ) : null}
      <QuietCourses codes={section.none} none />
      <QuietCourses codes={section.quiet} />
      {section.repeated.length > 0 ? (
        <p className="mt-2 flex flex-wrap items-center gap-1 text-xs text-muted-foreground">
          ومعها، مما ورد أعلاه:
          {section.repeated.map((entry) => (
            <a
              key={entry}
              href={hrefFor(entry)}
              dir="ltr"
              className="rounded-md bg-card px-1.5 py-0.5 font-mono tabular-nums text-primary ring-1 ring-(--glass-edge)"
            >
              {entry}
            </a>
          ))}
        </p>
      ) : null}
    </div>
  );

  return (
    <main className="mx-auto w-full max-w-5xl px-4 py-8 sm:px-6 lg:py-12">
      <FreshnessBanner sources={sources} />

      <header className="mb-6">
        <p className="text-xs text-muted-foreground">
          {programme.programCode} · خطة{" "}
          <span dir="ltr" className="font-mono tabular-nums">{programme.admissionYear}</span>
        </p>
        <h1 className="font-brand text-3xl font-black">المتطلبات السابقة</h1>
        <p className="mt-1 text-sm">
          <Link
            className="underline underline-offset-2"
            href={`/programmes/${encodeURIComponent(programme.programCode)}/${programme.admissionYear}`}
          >
            {programme.programNameAr}
          </Link>
        </p>
        <p className="mt-2 text-sm text-muted-foreground">
          لكل مقرر ما يتطلبه وما يشترطه. اضغط أي رمز للانتقال إلى سطره في هذه الصفحة، وهكذا تتبع
          السلسلة من أولها إلى آخرها.
        </p>
        <p className="mt-2 text-sm">
          <Link
            className="underline underline-offset-2"
            href={`/plan/${encodeURIComponent(programme.programCode)}/${programme.admissionYear}`}
          >
            علّم ما اجتزته لترى ما يتاح لك منها
          </Link>
        </p>
        <CohortNote />
      </header>

      {rules.size === 0 ? (
        <Empty>
          لم تُسجَّل المتطلبات السابقة لهذه الخطة بعد. هذا لا يعني أن المقررات بلا متطلبات، بل أن
          نهج لا يعرفها. راجع القسم قبل التسجيل.
        </Empty>
      ) : (
        <div className="flex flex-col gap-5">
          <p className="text-sm text-muted-foreground">
            سُجّلت قواعد{" "}
            <span dir="ltr" className="font-mono tabular-nums">{recorded}</span> من أصل{" "}
            <Counted count={total} noun={COURSE} grammaticalCase="oblique" /> في هذه الخطة. ما لم
            تُسجَّل قواعده مذكور بذلك، ولا يُفترض أنه بلا متطلبات.
          </p>

          {cycles.length > 0 ? (
            <div
              role="alert"
              className="rounded-xl border border-red-700/30 bg-red-500/10 px-4 py-3 text-sm text-red-900"
            >
              في القواعد المسجّلة حلقة: مقررات يشترط بعضها بعضاً، فلا يمكن تسجيل أي منها. هذا خطأ
              في المصدر لا في خطتك، فراجع القسم:{" "}
              <span dir="ltr" className="font-mono tabular-nums">{cycles.join(" ")}</span>
            </div>
          ) : null}

          <nav aria-label="أقسام الصفحة" className="flex flex-wrap gap-1.5 text-xs">
            {[...electives, ...levelled].map((section) => (
              <a
                key={section.id}
                href={`#${section.id}`}
                className="rounded-full bg-card px-2.5 py-1 ring-1 ring-(--glass-edge)"
              >
                {section.heading}
              </a>
            ))}
          </nav>

          {electives.length > 0 ? (
            <Panel title="ما تختاره بنفسك" caption="المقررات الاختيارية، وما يلزم قبل كل منها">
              <div className="flex flex-col gap-5">{electives.map(renderSection)}</div>
            </Panel>
          ) : null}

          <Panel title="المقررات المطلوبة" caption="مرتبة حسب المستوى كما وردت في الخطة">
            <div className="flex flex-col gap-5">{levelled.map(renderSection)}</div>
          </Panel>

          {outsidePlan.length > 0 ? (
            <Panel title="قواعد لمقررات ليست في الخطة" caption="سُجّلت لها قواعد ولا تذكرها الخطة">
              <ul>
                {outsidePlan.map((entry) => (
                  <CourseRow
                    key={entry}
                    course={{
                      code: entry,
                      titleAr: null,
                      groups: rules.get(entry) ?? null,
                      position: walk.get(entry)!,
                    }}
                    hrefFor={hrefFor}
                  />
                ))}
              </ul>
            </Panel>
          ) : null}
        </div>
      )}

      {capture || [...rules.values()].some((groups) => groups.length > 0) ? (
        <Provenance
          source={capture?.source ?? [...rules.values()].flat()[0]!.derivedFrom}
          capturedAt={capture?.fetchedAt ?? null}
          url={capture?.url ?? null}
          note={
            capture?.document === "banner"
              ? "القواعد من جدول المتطلبات السابقة في بانر، وهو ما يتحقق منه التسجيل. نُسخ يدوياً واستُورد كملف مؤرّخ."
              : capture?.document === "schedule"
                ? "القواعد من جدول الخطة الدراسية للفصلين، نُسخ يدوياً واستُورد كملف مؤرّخ."
                : capture?.document === "syllabus"
                  ? "القواعد من توصيفات المقررات المعتمدة (ABET)، نُسخت يدوياً واستُوردت كملف مؤرّخ."
                  : undefined
          }
        />
      ) : null}
      <Provenance
        source="banner_catalog"
        capturedAt={programme.capturedAt}
        note="المقررات ومستوياتها ومجموعات الاختيار من تقرير الخطط الدراسية."
      />
    </main>
  );
}
