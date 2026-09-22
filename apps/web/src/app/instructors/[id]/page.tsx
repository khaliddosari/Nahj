import { instructorById, sourceFreshness } from "@nahj/db";
import { notFound } from "next/navigation";

import { Empty, Panel } from "@/components/panel";
import { FreshnessBanner, Provenance } from "@/components/provenance";
import { RatingList } from "@/components/ratings";
import { db } from "@/lib/db";

export const dynamic = "force-dynamic";

// Kept out of search results: the page carries a named person's rating
// republished from a site Nahj does not control. See robots.ts.
export const metadata = { robots: { index: false, follow: true } };

export default async function InstructorPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const instructorId = Number(id);
  if (!Number.isInteger(instructorId)) notFound();

  const handle = db();
  const instructor = await instructorById(handle, instructorId);
  if (!instructor) notFound();
  const sources = await sourceFreshness(handle);

  const observed = instructor.ratings.find((rating) => rating.observedAt)?.observedAt ?? null;

  return (
    <main className="mx-auto w-full max-w-5xl px-4 py-8 sm:px-6 lg:py-12">
      <FreshnessBanner sources={sources} />

      <header className="mb-6">
        <p className="text-xs text-muted-foreground">
          {instructor.department ?? "قسم غير مسجّل"}
          {/* college_code is null for every scraped instructor on purpose: the
              sources give a department and never a college, and guessing one
              would be a fact we invented. */}
          {instructor.collegeCode ? ` · ${instructor.collegeCode}` : " · الكلية غير مسجّلة"}
        </p>
        <h1 className="font-brand text-3xl font-black">{instructor.nameAr}</h1>
      </header>

      <div className="flex flex-col gap-5">
        <Panel
          title="التقييمات حسب كل مصدر"
          caption="كل رقم كما نشره مصدره. لا يوجد رقم مجمّع، ولن يوجد."
        >
          <RatingList ratings={instructor.ratings} />
        </Panel>

        {instructor.unconfirmedAliases.length > 0 ? (
          <Panel
            title="ملفات أخرى بالاسم نفسه"
            caption="لم يُؤكَّد بعد أنها للشخص نفسه"
          >
            {/* Two profiles whose names fold to one key may be one person with
                a duplicate profile or two people who share a name. Nahj does
                not decide that, and does not carry the second profile's rating
                onto this page while it is undecided. */}
            <p className="text-sm text-muted-foreground">
              يوجد في المصدر ملف آخر بالاسم نفسه بعد توحيد صيغة الكتابة. قد يكون تكراراً لنفس
              الشخص وقد يكون شخصاً آخر يحمل الاسم ذاته، ولم يُراجَع بعد. تقييم ذلك الملف غير
              معروض هنا تجنّباً لنسبته إلى الشخص الخطأ.
            </p>
            <ul className="mt-1 flex flex-col gap-1 text-sm">
              {instructor.unconfirmedAliases.map((alias, index) => (
                <li key={`${alias.rawName}-${index}`} className="text-muted-foreground">
                  {alias.rawName} <span className="text-xs">({alias.source})</span>
                </li>
              ))}
            </ul>
          </Panel>
        ) : null}

        <Panel title="المقررات التي يدرّسها" caption="من بيانات الشعب لكل فصل">
          {/* Sections come from Banner, which is captured by hand and has not
              been imported yet. An empty list here would read as "teaches
              nothing". */}
          <Empty>
            لم تُستورد بيانات الشعب بعد، فلا يعرف نهج ما الذي يدرّسه هذا المدرّس ولا في أي فصل.
          </Empty>
        </Panel>
      </div>

      <Provenance
        source="unirate"
        capturedAt={observed}
        note="نهج يعرض ما نشرته المصادر ولا يضيف تقييماً من عنده. لطلب إزالة هذه الصفحة، انظر صفحة السياسة والإزالة."
      />
    </main>
  );
}
