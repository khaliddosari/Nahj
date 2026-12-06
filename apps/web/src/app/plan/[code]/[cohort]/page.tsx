import {
  catalogByProgramme,
  catalogPrerequisites,
  type CatalogCourseRow,
  electivePools,
  prerequisiteCapture,
  requiredCourses,
  sourceFreshness,
} from "@nahj/db";
import Link from "@/components/link";
import { notFound } from "next/navigation";

import { CohortNote } from "@/components/cohort";
import { Empty } from "@/components/panel";
import { PlanTicker, type TickerCourse, type TickerSection } from "@/components/plan-ticker";
import { FreshnessBanner, Provenance } from "@/components/provenance";
import { COHORT, PLAN_YEAR } from "@/lib/cohort";
import { db } from "@/lib/db";
import { savedKey } from "@/lib/plan";

// Held like any other page: the ticks live in the browser, so the page it
// holds is the same for every student.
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
    title: `ماذا أسجّل: ${programme.programNameAr} ${programme.admissionYear}`,
    description: `علّم ما اجتزته من خطة ${programme.programNameAr} لترى ما يتاح لك في الفصل القادم، لدفعة ${COHORT}`,
  };
}

export default async function PlanPage({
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

  // A course in two places gets its row in the first and a pointer in the
  // second, so it carries one mark and every link has one target.
  const courses: TickerCourse[] = [];
  const place = (listed: readonly Pick<CatalogCourseRow, "code" | "titleAr" | "credits">[]) => {
    const own = listed.filter((course) => !courses.some((placed) => placed.code === course.code));
    for (const course of own) {
      courses.push({
        code: course.code,
        titleAr: course.titleAr,
        credits: course.credits === null ? null : Number(course.credits),
        groups: rules.get(course.code) ?? null,
      });
    }
    return {
      codes: own.map((course) => course.code),
      repeated: listed.filter((course) => !own.includes(course)).map((course) => course.code),
    };
  };

  const byLevel = new Map<number | null, CatalogCourseRow[]>();
  for (const course of required) byLevel.set(course.level, [...(byLevel.get(course.level) ?? []), course]);
  const sections: TickerSection[] = [
    ...[...byLevel.keys()]
      .sort((a, b) => (a ?? 99) - (b ?? 99))
      .map((level) => ({
        id: level === null ? "level-none" : `level-${level}`,
        kind: "level" as const,
        level,
        ...place(byLevel.get(level)!),
      })),
    ...pools.map((pool) => ({
      id: `pool-${pool.poolId}`,
      kind: "pool" as const,
      nameAr: pool.nameAr,
      chooseCount: pool.chooseCount,
      size: pool.courses.length,
      ...place(pool.courses),
    })),
  ];

  const programmePath = `${encodeURIComponent(programme.programCode)}/${programme.admissionYear}`;

  return (
    <main className="mx-auto w-full max-w-5xl px-4 py-8 sm:px-6 lg:py-12">
      <FreshnessBanner sources={sources} />

      <header className="mb-6">
        <p className="text-xs text-muted-foreground">
          {programme.programCode} · خطة{" "}
          <span dir="ltr" className="font-mono tabular-nums">{programme.admissionYear}</span>
        </p>
        <h1 className="font-brand text-3xl font-black">ماذا أسجّل؟</h1>
        <p className="mt-1 text-sm">
          <Link className="underline underline-offset-2" href={`/programmes/${programmePath}`}>
            {programme.programNameAr}
          </Link>
        </p>
        <p className="mt-2 max-w-prose text-sm text-muted-foreground">
          علّم ما اجتزته من مقررات خطتك وما تدرسه الآن، فيظهر لكل مقرر فيها إن كان متاحاً لك في
          الفصل القادم، والقاعدة التي يقوم عليها ذلك. ما تعلّمه يبقى في متصفحك ولا يُرسل إلى أي
          مكان، ولا يلزمك حساب.
        </p>
        <p className="mt-2 text-sm">
          <Link className="underline underline-offset-2" href={`/prerequisites/${programmePath}`}>
            سلاسل المتطلبات في هذه الخطة
          </Link>
        </p>
        <CohortNote />
      </header>

      {rules.size === 0 ? (
        <Empty>
          لم تُسجَّل المتطلبات السابقة لهذه الخطة بعد، فلا يستطيع نهج أن يقول ما يتاح لك منها. هذا
          لا يعني أن المقررات بلا متطلبات. راجع القسم قبل التسجيل.
        </Empty>
      ) : (
        <PlanTicker
          storageKey={savedKey(programme.programCode, programme.admissionYear)}
          courses={courses}
          sections={sections}
        />
      )}

      {rules.size > 0 ? (
        <Provenance
          source={capture?.source ?? [...rules.values()][0]![0]!.derivedFrom}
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
        note="المقررات ومستوياتها ومجموعات الاختيار وساعاتها من تقرير الخطط الدراسية."
      />
    </main>
  );
}
