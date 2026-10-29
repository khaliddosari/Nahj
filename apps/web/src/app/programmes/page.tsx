import { listProgrammes, sourceFreshness } from "@nahj/db";
import Link from "next/link";

import { CohortNote } from "@/components/cohort";
import { Empty, Panel, Pill } from "@/components/panel";
import { FreshnessBanner, Provenance } from "@/components/provenance";
import { COHORT, covered } from "@/lib/cohort";
import { db } from "@/lib/db";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "الخطط الدراسية",
  description: `خطط برامج الكلية الدراسية كما يطبّقها القسم على دفعة ${COHORT}`,
};

export default async function ProgrammesPage() {
  const handle = db();
  const [programmes, sources] = await Promise.all([
    listProgrammes(handle).then(covered),
    sourceFreshness(handle),
  ]);

  const captured = programmes.find((entry) => entry.capturedAt)?.capturedAt ?? null;

  return (
    <main className="mx-auto w-full max-w-5xl px-4 py-8 sm:px-6 lg:py-12">
      <FreshnessBanner sources={sources} />

      <header className="mb-6">
        <p className="text-xs text-muted-foreground">كلية علوم الحاسب والمعلومات</p>
        <h1 className="font-brand text-3xl font-black">الخطط الدراسية</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          المتطلبات والمقررات الاختيارية تختلف باختلاف البرنامج، فاختر برنامجك.
        </p>
        <CohortNote />
      </header>

      {programmes.length === 0 ? (
        <Empty>لا توجد خطط مستوردة بعد.</Empty>
      ) : (
        <div className="flex flex-col gap-5">
          {programmes.map((programme) => (
            <Panel
              key={programme.catalogId}
              title={programme.programNameAr}
              caption={programme.programCode}
              aside={
                <Pill tone="done">
                  خطة <span dir="ltr" className="font-mono tabular-nums">{programme.admissionYear}</span>
                </Pill>
              }
            >
              <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-3">
                <div>
                  <dt className="text-xs text-muted-foreground">عدد المقررات</dt>
                  <dd dir="ltr" className="text-start font-mono tabular-nums">
                    {programme.courseCount}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-muted-foreground">مجموعات الاختيار</dt>
                  <dd dir="ltr" className="text-start font-mono tabular-nums">
                    {programme.poolCount}
                  </dd>
                </div>
              </dl>
              <Link
                href={`/programmes/${encodeURIComponent(programme.programCode)}/${programme.admissionYear}`}
                className="inline-flex w-fit rounded-lg bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground"
              >
                افتح الخطة
              </Link>
            </Panel>
          ))}
        </div>
      )}

      <Provenance
        source="banner_catalog"
        capturedAt={captured}
        note="نُسخ التقرير يدوياً من بانر واستُورد كملف مؤرّخ. لا يسجّل نهج أي بيانات دخول للجامعة."
      />
    </main>
  );
}
