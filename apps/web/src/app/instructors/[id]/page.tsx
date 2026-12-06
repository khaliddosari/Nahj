import { instructorById, instructorTeaching, sourceFreshness } from "@nahj/db";
import Link from "@/components/link";
import { notFound } from "next/navigation";

import { Counted } from "@/components/counted";
import { Empty, Panel } from "@/components/panel";
import { FreshnessBanner, Provenance } from "@/components/provenance";
import { RatingList } from "@/components/ratings";
import { SECTION } from "@/lib/arabic-count";
import { db } from "@/lib/db";

export const revalidate = 3600;

// Empty, so each page is built on its first visit and then held, and the
// build never needs the database for it.
export function generateStaticParams() {
  return [];
}

// Kept out of search results: the page carries a named person's rating
// republished from a site Nahj does not control. See robots.ts.
export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const instructor = Number.isInteger(Number(id)) ? await instructorById(db(), Number(id)) : null;
  return {
    title: instructor?.nameAr ?? "مدرّس غير معروف",
    robots: { index: false, follow: true },
  };
}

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
  const [sources, teaching] = await Promise.all([
    sourceFreshness(handle),
    instructorTeaching(handle, instructorId),
  ]);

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

        <Panel title="المقررات التي يدرّسها" caption="من قائمة شعب كل فصل في بانر">
          {teaching.length === 0 ? (
            <Empty>
              لم تُستورد بيانات الشعب بعد، فلا يعرف نهج ما الذي يدرّسه هذا المدرّس ولا في أي فصل.
            </Empty>
          ) : (
            <div className="flex flex-col gap-4">
              {teaching.map((term) => (
                <div key={term.termCode}>
                  <h3 className="mb-1 text-sm font-semibold">{term.termNameAr ?? term.termCode}</h3>
                  {term.courses.length === 0 ? (
                    <p className="text-sm text-muted-foreground">
                      لا شعبة في قائمة هذا الفصل مرتبطة بهذه الصفحة، ولا يعني ذلك أن صاحبها لا يدرّس
                      فيه.
                    </p>
                  ) : (
                    <ul className="flex flex-col text-sm">
                      {term.courses.map((course) => (
                        <li key={course.code} className="border-b border-border/50 py-2 last:border-0">
                          <Link
                            href={`/courses/${encodeURIComponent(course.code)}`}
                            className="flex items-baseline gap-3"
                          >
                            <span
                              dir="ltr"
                              className="w-24 shrink-0 text-start font-mono text-xs tabular-nums text-primary"
                            >
                              {course.code}
                            </span>
                            <span className="min-w-0 flex-1">{course.titleAr ?? course.code}</span>
                          </Link>
                          <p className="mt-0.5 text-xs text-muted-foreground sm:ps-27">
                            <Counted count={course.sections} noun={SECTION} />
                            {course.campuses.length > 0 ? ` · ${course.campuses.join("، ")}` : null}
                          </p>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              ))}
              <p className="text-xs text-muted-foreground">
                تظهر هنا الشعب التي رُبط اسمها الأول بهذه الصفحة. شعبة يأتي فيها هذا الاسم بعد اسم
                آخر لا تظهر، لأن الربط لم يشملها.
              </p>
            </div>
          )}
        </Panel>
      </div>

      {/* Linking Banner's sections made people of names no rating site lists,
          and their pages must not credit one. */}
      {instructor.ratings.length > 0 ? (
        <Provenance
          source="unirate"
          capturedAt={observed}
          note="نهج يعرض ما نشرته المصادر ولا يضيف تقييماً من عنده."
        />
      ) : null}
      {teaching.map((term) => (
        <Provenance
          key={term.termCode}
          source="banner_sections"
          capturedAt={term.capturedAt}
          note={`شعب ${term.termNameAr ?? term.termCode} من قائمة بانر، نُسخت يدوياً واستُوردت كملف مؤرّخ.`}
        />
      ))}
      <p className="mt-3 text-xs text-muted-foreground">
        لطلب إزالة هذه الصفحة، انظر{" "}
        <Link className="underline underline-offset-2" href="/policy">
          صفحة السياسة والإزالة
        </Link>
        .
      </p>
    </main>
  );
}
