import Link from "@/components/link";

import { Empty, Panel, Pill } from "@/components/panel";
import { PlanNote } from "@/components/plan-note";
import { FreshnessBanner, Provenance } from "@/components/provenance";
import { cachedCourses, cachedPlans, cachedSourceFreshness } from "@/lib/cached";
import { planName } from "@/lib/plan-path";

export const metadata = {
  title: "المقررات",
  description: "المقررات المدرجة في الخطة الحالية لكل قسم، وأيها اختياري",
};

export default async function CoursesPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; department?: string; electives?: string }>;
}) {
  const { q = "", department = "", electives = "" } = await searchParams;
  // Electives are what a student is here to choose, so that is the default.
  const onlyElective = electives !== "0";

  const [plans, sources] = await Promise.all([cachedPlans(), cachedSourceFreshness()]);
  const chosen = plans.find((plan) => plan.department === department.toUpperCase()) ?? null;
  // A department the site does not show matches no plan, so it narrows to
  // nothing rather than quietly widening to every plan.
  const planId = department === "" ? undefined : (chosen?.planId ?? 0);
  const courses = await cachedCourses({ query: q, planId, onlyElective, limit: 200 });

  return (
    <main className="mx-auto w-full max-w-5xl px-4 py-8 sm:px-6 lg:py-12">
      <FreshnessBanner sources={sources} />

      <header className="mb-6">
        <h1 className="font-brand text-3xl font-black">المقررات</h1>
        <p className="mt-1 max-w-prose text-sm text-muted-foreground">
          المقرر الواحد قد يكون إجبارياً في خطة قسم واختيارياً في خطة قسم آخر، فاختر قسمك لترى وضعه
          في خطته.
        </p>
        <PlanNote />
      </header>

      <form className="mb-5 flex flex-wrap items-end gap-3" action="/courses">
        <label className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="text-xs text-muted-foreground">ابحث بالرمز أو الاسم</span>
          <input
            name="q"
            defaultValue={q}
            placeholder="مثال: تعلم الآلة"
            className="w-full rounded-lg border border-input bg-card px-3 py-2 text-sm"
          />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-xs text-muted-foreground">القسم</span>
          <select
            name="department"
            defaultValue={chosen?.department ?? department}
            className="rounded-lg border border-input bg-card px-3 py-2 text-sm"
          >
            <option value="">كل الأقسام</option>
            {plans.map((plan) => (
              <option key={plan.planId} value={plan.department}>
                {planName(plan)} ({plan.department})
              </option>
            ))}
          </select>
        </label>
        <label className="flex items-center gap-2 py-2 text-sm">
          <input
            type="checkbox"
            name="electives"
            value="1"
            defaultChecked={onlyElective}
            className="size-4"
          />
          الاختيارية فقط
        </label>
        <button
          type="submit"
          className="rounded-lg bg-primary px-3 py-2 text-sm font-medium text-primary-foreground"
        >
          ابحث
        </button>
      </form>

      {courses.length === 0 ? (
        <Empty>لا نتائج بهذه المرشّحات.</Empty>
      ) : (
        <Panel
          title="النتائج"
          aside={
            <Pill tone="idle">
              <span dir="ltr" className="font-mono tabular-nums">
                {courses.length}
              </span>
            </Pill>
          }
        >
          <ul className="flex flex-col">
            {courses.map((course) => (
              <li key={course.code} className="border-b border-border/50 last:border-0">
                <Link
                  href={`/courses/${encodeURIComponent(course.code)}`}
                  className="flex items-baseline gap-3 py-2.5"
                >
                  <span
                    dir="ltr"
                    className="w-24 shrink-0 text-start font-mono text-xs tabular-nums text-primary"
                  >
                    {course.code}
                  </span>
                  <span className="min-w-0 flex-1 text-sm">{course.titleAr ?? course.code}</span>
                  <span
                    dir="ltr"
                    className="shrink-0 font-mono text-xs tabular-nums text-muted-foreground"
                  >
                    {course.credits ?? "؟"}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </Panel>
      )}

      <Provenance
        source="banner_catalog"
        capturedAt={plans[0]?.capturedAt ?? null}
        note="قائمة المقررات مأخوذة من تقرير الخطط الدراسية الرسمي."
      />
    </main>
  );
}
