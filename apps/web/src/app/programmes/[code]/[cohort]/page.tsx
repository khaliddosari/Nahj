import {
  catalogByProgramme,
  electivePools,
  prerequisiteCounts,
  requiredCourses,
  sourceFreshness,
} from "@nahj/db";
import Link from "@/components/link";
import { notFound } from "next/navigation";

import { CohortNote } from "@/components/cohort";
import { Counted } from "@/components/counted";
import { Empty, Panel, Pill } from "@/components/panel";
import { FreshnessBanner, Provenance } from "@/components/provenance";
import { RULE } from "@/lib/arabic-count";
import { COHORT, PLAN_YEAR } from "@/lib/cohort";
import { db } from "@/lib/db";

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

// Two programmes share a name, bachelor and تجسير, so the code goes beside it.
export async function generateMetadata({
  params,
}: {
  params: Promise<{ code: string; cohort: string }>;
}) {
  const { code, cohort } = await params;
  const programme = await load(code, cohort);
  if (!programme) return { title: "خطة غير معروفة" };
  return {
    title: `${programme.programNameAr} (${programme.programCode})`,
    description: `مقررات خطة ${programme.programNameAr} ومجموعاتها الاختيارية، كما يطبّقها القسم على دفعة ${COHORT}`,
  };
}

const KIND_NAMES: Record<string, string> = {
  university_required: "متطلب جامعة",
  college_required: "متطلب كلية",
  program_required: "متطلب قسم",
  program_elective: "اختياري تخصص",
  free_elective: "اختياري حر",
};

function Course({
  code,
  titleAr,
  credits,
}: {
  code: string;
  titleAr: string | null;
  credits: string | null;
}) {
  return (
    <li className="flex items-baseline gap-3 border-b border-border/50 py-2 last:border-0">
      <span dir="ltr" className="w-24 shrink-0 font-mono text-xs tabular-nums text-primary">
        {code}
      </span>
      <span className="min-w-0 flex-1">{titleAr ?? "بلا عنوان مسجّل"}</span>
      <span dir="ltr" className="shrink-0 font-mono text-xs tabular-nums text-muted-foreground">
        {credits === null ? "؟" : Number(credits)}
      </span>
    </li>
  );
}

export default async function CatalogPage({
  params,
}: {
  params: Promise<{ code: string; cohort: string }>;
}) {
  const { code, cohort } = await params;
  const programme = await load(code, cohort);
  if (!programme) notFound();

  const handle = db();

  const [courses, pools, sources, prerequisites] = await Promise.all([
    requiredCourses(handle, programme.catalogId),
    electivePools(handle, programme.catalogId),
    sourceFreshness(handle),
    prerequisiteCounts(handle, programme.catalogId),
  ]);

  const byLevel = new Map<number | null, typeof courses>();
  for (const course of courses) {
    byLevel.set(course.level, [...(byLevel.get(course.level) ?? []), course]);
  }
  const levels = [...byLevel.keys()].sort((a, b) => (a ?? 99) - (b ?? 99));

  return (
    <main className="mx-auto w-full max-w-5xl px-4 py-8 sm:px-6 lg:py-12">
      <FreshnessBanner sources={sources} />

      <header className="mb-6">
        <p className="text-xs text-muted-foreground">
          {programme.programCode} · خطة{" "}
          <span dir="ltr" className="font-mono tabular-nums">{programme.admissionYear}</span>
        </p>
        <h1 className="font-brand text-3xl font-black">{programme.programNameAr}</h1>
        <CohortNote />
      </header>

      <div className="flex flex-col gap-5">
        <Panel title="ما تختاره بنفسك" caption="هذه هي القرارات التي يوجد فيها خيار فعلي">
          {pools.length === 0 ? (
            <Empty>لا توجد مجموعات اختيارية في هذه الخطة.</Empty>
          ) : (
            <div className="flex flex-col gap-4">
              {pools.map((pool) => (
                <details key={pool.poolId} className="rounded-xl bg-muted/40 px-3 py-2">
                  <summary className="flex cursor-pointer flex-wrap items-center gap-2 text-sm font-medium">
                    <span className="min-w-0 flex-1">{pool.nameAr}</span>
                    {pool.kind ? <Pill tone="idle">{KIND_NAMES[pool.kind] ?? pool.kind}</Pill> : null}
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
                  </summary>
                  <ul className="mt-2 text-sm">
                    {pool.courses.map((course) => (
                      <Course key={course.code} {...course} />
                    ))}
                  </ul>
                </details>
              ))}
            </div>
          )}
        </Panel>

        <Panel title="المقررات المطلوبة" caption="مرتبة حسب المستوى كما وردت في الخطة">
          {courses.length === 0 ? (
            <Empty>لا توجد مقررات مطلوبة مسجّلة.</Empty>
          ) : (
            <div className="flex flex-col gap-4">
              {levels.map((level) => (
                <div key={String(level)}>
                  <h3 className="mb-1 text-sm font-semibold text-muted-foreground">
                    {level === null ? (
                      "بدون مستوى محدد"
                    ) : (
                      <>
                        المستوى <span dir="ltr" className="font-mono tabular-nums">{level}</span>
                      </>
                    )}
                  </h3>
                  <ul className="text-sm">
                    {byLevel.get(level)!.map((course) => (
                      <Course key={course.code} {...course} />
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          )}
        </Panel>

        <Panel title="المتطلبات السابقة" caption="ما الذي يجب اجتيازه قبل كل مقرر">
          {/* P1 and P6 together, and driven by the data rather than asserted.
              Zero groups means nobody has recorded any, which is not the claim
              "these courses have no prerequisites": only one of those is safe
              in front of someone about to register. */}
          {prerequisites.groups === 0 ? (
            <Empty>
              لم تُسجَّل المتطلبات السابقة لهذه الخطة بعد. هذا لا يعني أن المقررات بلا متطلبات،
              بل أن نهج لا يعرفها. راجع القسم قبل التسجيل.
            </Empty>
          ) : (
            <div className="flex flex-col items-start gap-2 text-sm">
              <p>
                مسجّلة: <Counted count={prerequisites.groups} noun={RULE} />
                {prerequisites.needsReview > 0 ? (
                  <>
                    ، منها{" "}
                    <span dir="ltr" className="font-mono tabular-nums">
                      {prerequisites.needsReview}
                    </span>{" "}
                    بحاجة إلى مراجعة
                  </>
                ) : null}
                .
              </p>
              <div className="flex flex-wrap gap-2">
                <Link
                  href={`/plan/${encodeURIComponent(programme.programCode)}/${programme.admissionYear}`}
                  className="inline-flex w-fit rounded-lg bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground"
                >
                  ماذا أسجّل منها؟
                </Link>
                <Link
                  href={`/prerequisites/${encodeURIComponent(programme.programCode)}/${programme.admissionYear}`}
                  className="inline-flex w-fit rounded-lg bg-card px-3 py-1.5 text-sm font-medium ring-1 ring-(--glass-edge)"
                >
                  استكشف متطلبات كل مقرر
                </Link>
              </div>
            </div>
          )}
        </Panel>
      </div>

      <Provenance
        source="banner_catalog"
        capturedAt={programme.capturedAt}
        note="جميع الأرقام أعلاه مأخوذة من تقرير الخطط الدراسية، ويطابق مجموعها ما يعلنه التقرير عن نفسه."
      />
    </main>
  );
}
