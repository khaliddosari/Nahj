import {
  courseByCode,
  coursePrerequisites,
  courseSections,
  listProgrammes,
  sourceFreshness,
  unlockedBy,
} from "@nahj/db";
import Link from "@/components/link";
import { notFound } from "next/navigation";

import { CohortNote } from "@/components/cohort";
import { Counted } from "@/components/counted";
import { Empty, Panel, Pill } from "@/components/panel";
import { PrerequisiteRules } from "@/components/prerequisites";
import { FreshnessBanner, Provenance } from "@/components/provenance";
import { SECTION } from "@/lib/arabic-count";
import { covered, PLAN_YEAR } from "@/lib/cohort";
import { db } from "@/lib/db";
import { byCampus, type Teacher } from "@/lib/sections";

export const revalidate = 3600;

// Empty, so each page is built on its first visit and then held, and the
// build never needs the database for it.
export function generateStaticParams() {
  return [];
}

const POOL_KIND_NAMES: Record<string, string> = {
  university_required: "متطلب جامعة",
  college_required: "متطلب كلية",
  program_required: "متطلب قسم",
  program_elective: "اختياري تخصص",
  free_elective: "اختياري حر",
};

function TeacherName({ teacher }: { teacher: Teacher }) {
  const count =
    teacher.sections > 1 ? (
      <span className="text-xs text-muted-foreground">
        {" · "}
        <Counted count={teacher.sections} noun={SECTION} />
      </span>
    ) : null;
  return teacher.id === null ? (
    <span className="rounded-lg bg-muted/60 px-2 py-0.5">
      {teacher.name}
      {count}
    </span>
  ) : (
    <Link
      href={`/instructors/${teacher.id}`}
      className="rounded-lg bg-card px-2 py-0.5 underline-offset-2 ring-1 ring-(--glass-edge) hover:underline"
    >
      {teacher.name}
      {count}
    </Link>
  );
}

export async function generateMetadata({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  const course = await courseByCode(db(), decodeURIComponent(code));
  if (!course) return { title: "مقرر غير معروف" };
  return {
    title: `${course.code} ${course.titleAr ?? ""}`.trim(),
    description: `أين يقع ${course.code} في الخطط الدراسية، ومتطلباته السابقة`,
  };
}

export default async function CoursePage({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  const handle = db();
  const course = await courseByCode(handle, decodeURIComponent(code));
  if (!course) notFound();
  const [sources, rules, unlocks, terms, programmes] = await Promise.all([
    sourceFreshness(handle),
    coursePrerequisites(handle, course.code).then(covered),
    unlockedBy(handle, course.code).then(covered),
    courseSections(handle, course.code),
    listProgrammes(handle).then(covered),
  ]);
  const placements = covered(course.placements);
  const teaching = terms.map((term) => ({ term, campuses: byCampus(term.sections) }));
  const printedOnly = teaching.some(({ campuses }) =>
    campuses.some((campus) => campus.teachers.some((teacher) => teacher.id === null)),
  );
  // A catalog holding the course but carrying no rules is the honest gap: it
  // is not "no prerequisites", it is nobody having recorded any for that
  // cohort, and the two must not render the same.
  const withRules = new Set(rules.map((entry) => entry.catalogId));
  const withoutRules = placements
    .filter((placement) => !withRules.has(placement.catalogId))
    .filter(
      (placement, index, all) =>
        all.findIndex((other) => other.catalogId === placement.catalogId) === index,
    );

  const required = placements.filter((placement) => placement.poolNameAr === null);
  const optional = placements.filter((placement) => placement.poolNameAr !== null);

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
        <CohortNote />
      </header>

      <div className="flex flex-col gap-5">
        <Panel
          title="أين يقع هذا المقرر"
          caption="المقرر نفسه قد يكون إجبارياً في خطة واختيارياً في أخرى"
        >
          {placements.length === 0 ? (
            <Empty>
              هذا المقرر غير مدرج في خطة{" "}
              <span dir="ltr" className="font-mono tabular-nums">{PLAN_YEAR}</span> لأي برنامج.
            </Empty>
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
                          {placement.programCode} · خطة{" "}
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
                          {placement.programCode} · خطة{" "}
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

        <Panel
          title="المتطلبات السابقة"
          caption="قد تختلف باختلاف البرنامج، فاقرأ سطر برنامجك أنت"
        >
          {/* P1. A catalog with no recorded rules is listed separately rather
              than rendered as an empty requirement list: "nobody told us" and
              "there are none" are different claims, and only one of them is
              safe in front of someone about to register. */}
          {rules.length === 0 ? (
            <Empty>
              لم تُسجَّل متطلبات سابقة لهذا المقرر في أي خطة. هذا لا يعني أنه بلا متطلبات، بل أن
              نهج لا يعرفها. راجع القسم قبل التسجيل.
            </Empty>
          ) : (
            <div className="flex flex-col gap-3">
              {rules.map((catalogue) => (
                <PrerequisiteRules
                  key={catalogue.catalogId}
                  catalogue={catalogue}
                  courseCode={course.code}
                />
              ))}
            </div>
          )}

          {withoutRules.length > 0 ? (
            <p className="text-xs text-muted-foreground">
              لم تُسجَّل متطلبات هذا المقرر بعد في:{" "}
              {withoutRules
                .map((placement) => `${placement.programNameAr} (${placement.programCode})`)
                .join("، ")}
              . لا يعني ذلك أنه بلا متطلبات فيها.
            </p>
          ) : null}
        </Panel>

        {unlocks.length > 0 ? (
          <Panel
            title="ماذا يفتح لك هذا المقرر"
            caption="مقررات تشترط اجتيازه"
          >
            <ul className="flex flex-wrap gap-2">
              {unlocks.map((entry) => (
                <li key={`${entry.code}-${entry.admissionYear}`}>
                  <a
                    href={`/courses/${encodeURIComponent(entry.code)}`}
                    className="inline-flex items-baseline gap-1.5 rounded-lg bg-muted/60 px-2 py-1 text-sm"
                  >
                    <span dir="ltr" className="font-mono text-xs tabular-nums text-primary">
                      {entry.code}
                    </span>
                    {entry.titleAr ?? ""}
                  </a>
                </li>
              ))}
            </ul>
          </Panel>
        ) : null}

        <Panel title="كيف هو المقرر فعلاً" caption="من وصف الطلاب الذين أخذوه">
          {/* S3. This is the part of the product that does not exist yet, and
              the one the whole thing is for. Saying so is better than a page
              that looks finished and is empty. */}
          <Empty>
            لا يوجد وصف بعد. هذا هو الجزء الذي لا يوجد في أي مكان آخر، ويُكتب بمساهمة من أخذوا
            المقرر.
          </Empty>
        </Panel>

        <Panel title="من يدرّسه" caption="من قائمة شعب كل فصل في بانر">
          {teaching.length === 0 ? (
            <Empty>لم تُستورد بيانات الشعب بعد، فلا يُعرف من يدرّس هذا المقرر ولا في أي فصل.</Empty>
          ) : (
            <div className="flex flex-col gap-4">
              {teaching.map(({ term, campuses }) => (
                <div key={term.termCode}>
                  <h3 className="mb-1 text-sm font-semibold">{term.termNameAr ?? term.termCode}</h3>
                  {campuses.length === 0 ? (
                    <p className="text-sm text-muted-foreground">
                      لا تذكر قائمة شعب هذا الفصل أي شعبة لهذا المقرر.
                    </p>
                  ) : (
                    <ul className="flex flex-col gap-3 text-sm">
                      {campuses.map((campus) => (
                        <li key={campus.campus ?? ""} className="flex flex-col gap-1.5">
                          <div className="flex flex-wrap items-baseline gap-2">
                            <span className="font-medium">{campus.campus ?? "مقر غير مسجّل"}</span>
                            <Pill tone="idle">
                              <Counted count={campus.sections} noun={SECTION} />
                            </Pill>
                          </div>
                          <div className="flex flex-wrap items-baseline gap-1.5">
                            {campus.teachers.map((teacher) => (
                              <TeacherName
                                key={teacher.id === null ? `name:${teacher.name}` : `id:${teacher.id}`}
                                teacher={teacher}
                              />
                            ))}
                            {campus.unnamed > 0 ? (
                              <span className="text-xs text-muted-foreground">
                                <Counted count={campus.unnamed} noun={SECTION} /> بلا مدرّس مسجّل
                              </span>
                            ) : null}
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              ))}
              {printedOnly ? (
                <p className="text-xs text-muted-foreground">
                  الاسم المرتبط يقود إلى صفحة المدرّس. ما سواه مكتوب كما طبعه بانر، ولم يُحسم بعد لمن هو.
                </p>
              ) : null}
            </div>
          )}
        </Panel>
      </div>

      <Provenance
        source="banner_catalog"
        capturedAt={programmes.find((programme) => programme.capturedAt)?.capturedAt ?? null}
        note="موقع المقرر في الخطط مأخوذ من تقرير الخطط الدراسية الرسمي. ما لم يُسجَّل بعد مكتوب أعلاه كما هو."
      />
      {terms.map((term) => (
        <Provenance
          key={term.termCode}
          source="banner_sections"
          capturedAt={term.capturedAt}
          note={`شعب ${term.termNameAr ?? term.termCode} من قائمة بانر، نُسخت يدوياً واستُوردت كملف مؤرّخ.`}
        />
      ))}
    </main>
  );
}
