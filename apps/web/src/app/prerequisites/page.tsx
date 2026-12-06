import { listProgrammes, prerequisiteCounts, sourceFreshness } from "@nahj/db";
import Link from "@/components/link";

import { CohortNote } from "@/components/cohort";
import { Counted } from "@/components/counted";
import { Empty, Panel, Pill } from "@/components/panel";
import { FreshnessBanner } from "@/components/provenance";
import { RULE } from "@/lib/arabic-count";
import { COHORT, covered } from "@/lib/cohort";
import { db } from "@/lib/db";

export const revalidate = 3600;

export const metadata = {
  title: "المتطلبات السابقة",
  description: `ما يتطلبه كل مقرر قبل تسجيله، في خطط دفعة ${COHORT}`,
};

export default async function PrerequisitesPage() {
  const handle = db();
  const [programmes, sources] = await Promise.all([
    listProgrammes(handle).then(covered),
    sourceFreshness(handle),
  ]);
  const counts = await Promise.all(
    programmes.map((programme) => prerequisiteCounts(handle, programme.catalogId)),
  );

  return (
    <main className="mx-auto w-full max-w-5xl px-4 py-8 sm:px-6 lg:py-12">
      <FreshnessBanner sources={sources} />

      <header className="mb-6">
        <h1 className="font-brand text-3xl font-black">المتطلبات السابقة</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          اختر برنامجك لترى ما يتطلبه كل مقرر في خطته.
        </p>
        <CohortNote />
      </header>

      {programmes.length === 0 ? (
        <Empty>لا توجد خطط مستوردة بعد.</Empty>
      ) : (
        <div className="flex flex-col gap-5">
          {programmes.map((programme, index) => {
            const count = counts[index]!;
            return (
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
                {count.groups === 0 ? (
                  <p className="text-sm text-muted-foreground">
                    لم تُسجَّل قواعد هذه الخطة بعد، وهذا لا يعني أن مقرراتها بلا متطلبات.
                  </p>
                ) : (
                  <p className="text-sm">
                    مسجّلة: <Counted count={count.groups} noun={RULE} />
                    {count.needsReview > 0 ? (
                      <>
                        ، منها{" "}
                        <span dir="ltr" className="font-mono tabular-nums">{count.needsReview}</span>{" "}
                        بحاجة إلى مراجعة
                      </>
                    ) : null}
                    .
                  </p>
                )}
                <Link
                  href={`/prerequisites/${encodeURIComponent(programme.programCode)}/${programme.admissionYear}`}
                  className="inline-flex w-fit rounded-lg bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground"
                >
                  استكشف المتطلبات
                </Link>
              </Panel>
            );
          })}
        </div>
      )}
    </main>
  );
}
