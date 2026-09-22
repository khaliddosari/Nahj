import { courseByCode, sourceFreshness } from "@nahj/db";
import Link from "next/link";
import { notFound } from "next/navigation";

import { Empty, Panel, Pill } from "@/components/panel";
import { FreshnessBanner, Provenance } from "@/components/provenance";
import { db } from "@/lib/db";

export const dynamic = "force-dynamic";

const POOL_KIND_NAMES: Record<string, string> = {
  university_required: "متطلب جامعة",
  college_required: "متطلب كلية",
  program_required: "متطلب قسم",
  program_elective: "اختياري تخصص",
  free_elective: "اختياري حر",
};

export async function generateMetadata({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  const course = await courseByCode(db(), decodeURIComponent(code));
  if (!course) return { title: "مقرر غير معروف | نهج" };
  return {
    title: `${course.code} ${course.titleAr ?? ""} | نهج`.trim(),
    description: `أين يقع ${course.code} في الخطط الدراسية، ومتطلباته السابقة`,
  };
}

export default async function CoursePage({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  const handle = db();
  const course = await courseByCode(handle, decodeURIComponent(code));
  if (!course) notFound();
  const sources = await sourceFreshness(handle);

  const required = course.placements.filter((placement) => placement.poolNameAr === null);
  const optional = course.placements.filter((placement) => placement.poolNameAr !== null);

  return (
    <main className="mx-auto w-full max-w-5xl px-4 py-8 sm:px-6 lg:py-12">
      <FreshnessBanner sources={sources} />

      <header className="mb-6">
        <p dir="ltr" className="text-start font-mono text-xs tabular-nums text-muted-foreground">
          {course.code}
        </p>
        <h1 className="font-brand text-3xl font-black">{course.titleAr ?? course.code}</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          {course.credits === null ? (
            "عدد الوحدات غير مسجّل"
          ) : (
            <>
              <span dir="ltr" className="font-mono tabular-nums">
                {Number(course.credits)}
              </span>{" "}
              وحدات
            </>
          )}
        </p>
      </header>

      <div className="flex flex-col gap-5">
        <Panel
          title="أين يقع هذا المقرر"
          caption="المقرر نفسه قد يكون إجبارياً في خطة واختيارياً في أخرى"
        >
          {course.placements.length === 0 ? (
            <Empty>هذا المقرر غير مدرج في أي خطة مستوردة.</Empty>
          ) : (
            <div className="flex flex-col gap-4">
              {optional.length > 0 ? (
                <div>
                  <h3 className="mb-1 text-sm font-semibold">ضمن مجموعة اختيار</h3>
                  <ul className="flex flex-col gap-2 text-sm">
                    {optional.map((placement) => (
                      <li
                        key={`${placement.catalogId}-${placement.poolNameAr}`}
                        className="flex flex-wrap items-baseline gap-2"
                      >
                        <Link
                          className="underline underline-offset-2"
                          href={`/programmes/${encodeURIComponent(placement.programCode)}/${placement.admissionYear}`}
                        >
                          {placement.programNameAr}
                        </Link>
                        <span className="text-xs text-muted-foreground">
                          {placement.programCode} · دفعة{" "}
                          <span dir="ltr" className="font-mono tabular-nums">
                            {placement.admissionYear}
                          </span>
                        </span>
                        {placement.poolKind ? (
                          <Pill tone="idle">
                            {POOL_KIND_NAMES[placement.poolKind] ?? placement.poolKind}
                          </Pill>
                        ) : null}
                        <Pill tone="running">
                          اختر{" "}
                          <span dir="ltr" className="font-mono tabular-nums">
                            {placement.poolChooseCount ?? "؟"}
                          </span>{" "}
                          من{" "}
                          <span dir="ltr" className="font-mono tabular-nums">
                            {placement.poolSize ?? "؟"}
                          </span>
                        </Pill>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}

              {required.length > 0 ? (
                <div>
                  <h3 className="mb-1 text-sm font-semibold">مطلوب بذاته</h3>
                  <ul className="flex flex-col gap-2 text-sm">
                    {required.map((placement) => (
                      <li key={placement.catalogId} className="flex flex-wrap items-baseline gap-2">
                        <Link
                          className="underline underline-offset-2"
                          href={`/programmes/${encodeURIComponent(placement.programCode)}/${placement.admissionYear}`}
                        >
                          {placement.programNameAr}
                        </Link>
                        <span className="text-xs text-muted-foreground">
                          {placement.programCode} · دفعة{" "}
                          <span dir="ltr" className="font-mono tabular-nums">
                            {placement.admissionYear}
                          </span>
                        </span>
                        {placement.kind ? (
                          <Pill tone="done">
                            {POOL_KIND_NAMES[placement.kind] ?? placement.kind}
                          </Pill>
                        ) : null}
                        {placement.level === null ? null : (
                          <span className="text-xs text-muted-foreground">
                            المستوى{" "}
                            <span dir="ltr" className="font-mono tabular-nums">
                              {placement.level}
                            </span>
                          </span>
                        )}
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
            </div>
          )}
        </Panel>

        <Panel title="المتطلبات السابقة" caption="ما الذي يجب اجتيازه قبل هذا المقرر">
          {/* P1. Zero recorded groups means nobody has told us, which is not
              the same claim as "this course has no prerequisites". Rendering
              an empty list would make the second claim. */}
          {course.prerequisiteGroupCount === 0 ? (
            <Empty>
              لم تُسجَّل متطلبات سابقة لهذا المقرر. هذا لا يعني أنه بلا متطلبات، بل أن نهج لا
              يعرفها بعد. راجع القسم قبل التسجيل.
            </Empty>
          ) : (
            <Empty>
              توجد{" "}
              <span dir="ltr" className="font-mono tabular-nums">
                {course.prerequisiteGroupCount}
              </span>{" "}
              قاعدة مسجّلة، وعرضها لدفعة محددة لم يُبنَ بعد.
            </Empty>
          )}
        </Panel>

        <Panel title="كيف هو المقرر فعلاً" caption="من وصف الطلاب الذين أخذوه">
          {/* S3. This is the part of the product that does not exist yet, and
              the one the whole thing is for. Saying so is better than a page
              that looks finished and is empty. */}
          <Empty>
            لا يوجد وصف بعد. هذا هو الجزء الذي لا يوجد في أي مكان آخر، ويُكتب بمساهمة من أخذوا
            المقرر.
          </Empty>
        </Panel>

        <Panel title="من يدرّسه" caption="من بيانات الشعب لكل فصل">
          <Empty>لم تُستورد بيانات الشعب بعد، فلا يُعرف من يدرّس هذا المقرر ولا في أي فصل.</Empty>
        </Panel>
      </div>

      <Provenance
        source="banner_catalog"
        capturedAt={null}
        note="موقع المقرر في الخطط مأخوذ من تقرير الخطط الدراسية الرسمي. ما لم يُسجَّل بعد مكتوب أعلاه كما هو."
      />
    </main>
  );
}
