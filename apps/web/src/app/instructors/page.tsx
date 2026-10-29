import { instructorDepartments, searchInstructors, sourceFreshness } from "@nahj/db";
import Link from "next/link";

import { Empty, Panel, Pill } from "@/components/panel";
import { FreshnessBanner, Provenance } from "@/components/provenance";
import { db } from "@/lib/db";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "المدرّسون",
  description: "تقييمات المدرّسين كما نشرها كل مصدر على حدة، دون دمج",
  // Kept out of search results: the page carries a named person's rating
  // republished from a site Nahj does not control. See robots.ts.
  robots: { index: false, follow: true },
};

export default async function InstructorsPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; dept?: string }>;
}) {
  const { q = "", dept = "" } = await searchParams;
  const handle = db();
  const [instructors, departments, sources] = await Promise.all([
    searchInstructors(handle, { query: q, department: dept, limit: 40 }),
    instructorDepartments(handle),
    sourceFreshness(handle),
  ]);

  const observed = instructors.flatMap((i) => i.ratings).find((r) => r.observedAt)?.observedAt ?? null;

  return (
    <main className="mx-auto w-full max-w-5xl px-4 py-8 sm:px-6 lg:py-12">
      <FreshnessBanner sources={sources} />

      <header className="mb-6">
        <p className="text-xs text-muted-foreground">جامعة الإمام محمد بن سعود الإسلامية</p>
        <h1 className="font-brand text-3xl font-black">المدرّسون</h1>
        <p className="mt-1 max-w-prose text-sm text-muted-foreground">
          التقييمات معروضة كما نشرها كل موقع، كل مصدر على حدة. لا يجمع نهج تقييمين في رقم واحد:
          المقاييس مختلفة والفئات التي قيّمت مختلفة.
        </p>
      </header>

      <form className="mb-5 flex flex-wrap items-end gap-3" action="/instructors">
        <label className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="text-xs text-muted-foreground">ابحث بالاسم</span>
          <input
            name="q"
            defaultValue={q}
            placeholder="مثال: محمد العتيبي"
            className="w-full rounded-lg border border-input bg-card px-3 py-2 text-sm"
          />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-xs text-muted-foreground">القسم</span>
          <select
            name="dept"
            defaultValue={dept}
            className="rounded-lg border border-input bg-card px-3 py-2 text-sm"
          >
            <option value="">كل الأقسام</option>
            {departments.map((department) => (
              <option key={department.name} value={department.name}>
                {department.name} ({department.count})
              </option>
            ))}
          </select>
        </label>
        <button
          type="submit"
          className="rounded-lg bg-primary px-3 py-2 text-sm font-medium text-primary-foreground"
        >
          ابحث
        </button>
      </form>

      {instructors.length === 0 ? (
        <Empty>لا نتائج. جرّب اسماً أقصر، فالبحث يطابق الاسم بعد توحيد صيغته.</Empty>
      ) : (
        <Panel
          title="النتائج"
          caption="مرتبة حسب قرب الاسم ثم حسب عدد التقييمات"
          aside={
            <Pill tone="idle">
              <span dir="ltr" className="font-mono tabular-nums">
                {instructors.length}
              </span>
            </Pill>
          }
        >
          <ul className="flex flex-col">
            {instructors.map((instructor) => {
              const rated = instructor.ratings.filter((r) => r.scorePercent !== null);
              return (
                <li key={instructor.id} className="border-b border-border/50 py-2.5 last:border-0">
                  <Link
                    href={`/instructors/${instructor.id}`}
                    className="flex flex-wrap items-baseline gap-x-3 gap-y-1"
                  >
                    <span className="min-w-0 flex-1 text-sm font-medium">{instructor.nameAr}</span>
                    <span className="text-xs text-muted-foreground">
                      {instructor.department ?? "قسم غير مسجّل"}
                    </span>
                    {rated.length === 0 ? (
                      <span className="text-xs text-muted-foreground">بلا تقييم</span>
                    ) : (
                      rated.map((rating, index) => (
                        <span
                          key={`${rating.source}:${rating.externalId ?? index}`}
                          className="text-xs text-muted-foreground"
                        >
                          <span dir="ltr" className="font-mono tabular-nums">
                            {rating.scorePercent}%
                          </span>{" "}
                          على {rating.source}
                        </span>
                      ))
                    )}
                  </Link>
                </li>
              );
            })}
          </ul>
        </Panel>
      )}

      <Provenance
        source="unirate"
        capturedAt={observed}
        note="التقييمات من unirate، نُسخت يدوياً واستُوردت كملف مؤرّخ. نهج لا ينشئ تقييمات ولا يعدّلها."
      />
    </main>
  );
}
