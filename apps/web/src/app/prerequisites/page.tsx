import { listProgrammes, prerequisiteCounts, sourceFreshness } from "@nahj/db";
import Link from "next/link";

import { Counted } from "@/components/counted";
import { Empty, Panel, Pill } from "@/components/panel";
import { FreshnessBanner } from "@/components/provenance";
import { RULE } from "@/lib/arabic-count";
import { db } from "@/lib/db";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "المتطلبات السابقة",
  description: "ما يتطلبه كل مقرر قبل تسجيله، لكل خطة ودفعة قبول",
};

export default async function PrerequisitesPage() {
  const handle = db();
  const [programmes, sources] = await Promise.all([listProgrammes(handle), sourceFreshness(handle)]);
  const counts = await Promise.all(
    programmes.map((programme) => prerequisiteCounts(handle, programme.catalogId)),
  );
  const newest = programmes.reduce((max, entry) => Math.max(max, entry.admissionYear), 0);

  return (
    <main className="mx-auto w-full max-w-5xl px-4 py-8 sm:px-6 lg:py-12">
      <FreshnessBanner sources={sources} />

      <header className="mb-6">
        <h1 className="font-brand text-3xl font-black">المتطلبات السابقة</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          القواعد مرتبطة بدفعة القبول: المقرر نفسه قد يتطلب شيئاً لدفعة ولا يتطلبه لأخرى. فاختر خطة
          دفعتك أنت.
        </p>
        {/* Cohorts newer than every published plan read the newest one, which
            is how the department assigns them. An older cohort is a different
            case: its rules may differ, so it is told not to borrow these. */}
        {newest > 0 ? (
          <p className="mt-2 text-sm text-muted-foreground">
            إن كانت دفعتك أحدث من{" "}
            <span dir="ltr" className="font-mono tabular-nums">{newest}</span> فاقرأ خطة{" "}
            <span dir="ltr" className="font-mono tabular-nums">{newest}</span>، فالقسم يطبّق أحدث
            خطة منشورة على الدفعة الجديدة. وإن كانت أقدم ولم تجدها هنا فلا تعتمد على خطة دفعة
            أخرى.
          </p>
        ) : null}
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
                    دفعة <span dir="ltr" className="font-mono tabular-nums">{programme.admissionYear}</span>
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
