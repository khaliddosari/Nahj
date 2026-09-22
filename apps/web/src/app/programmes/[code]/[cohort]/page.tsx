import { catalogByProgramme, electivePools, requiredCourses, sourceFreshness } from "@nahj/db";
import { notFound } from "next/navigation";

import { Empty, Panel, Pill } from "@/components/panel";
import { FreshnessBanner, Provenance } from "@/components/provenance";
import { db } from "@/lib/db";

export const dynamic = "force-dynamic";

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
  const programCode = decodeURIComponent(code);
  const admissionYear = Number(cohort);
  if (!Number.isFinite(admissionYear)) notFound();

  const handle = db();
  const programme = await catalogByProgramme(handle, programCode, admissionYear);
  if (!programme) notFound();

  const [courses, pools, sources] = await Promise.all([
    requiredCourses(handle, programme.catalogId),
    electivePools(handle, programme.catalogId),
    sourceFreshness(handle),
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
          {programme.programCode} · دفعة{" "}
          <span dir="ltr" className="font-mono tabular-nums">{programme.admissionYear}</span>
        </p>
        <h1 className="font-brand text-3xl font-black">{programme.programNameAr}</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          المتطلبات مرتبطة بدفعة القبول: طالب دفعة أخرى تنطبق عليه خطة أخرى.
        </p>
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
          {/* P1 and P6 together. The 1447 plan report carries no prerequisite
              column at all, so there is nothing to show, and showing nothing is
              the only honest option: an empty prerequisite list would read as
              "no prerequisites", which is what sends a student to a
              registration that rejects them. */}
          <Empty>
            لم تُسجَّل المتطلبات السابقة لهذه الدفعة بعد. تقرير الخطة لا يتضمّنها، فلا يعرض نهج
            هنا شيئاً حتى يصل مصدر موثوق. راجع القسم قبل التسجيل.
          </Empty>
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
