import { listProgrammes, sourceFreshness } from "@nahj/db";
import Link from "next/link";

import { CohortNote } from "@/components/cohort";
import { Empty, Panel, Pill } from "@/components/panel";
import { FreshnessBanner } from "@/components/provenance";
import { COHORT, covered } from "@/lib/cohort";
import { db } from "@/lib/db";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "ماذا أسجّل؟",
  description: `علّم ما اجتزته من خطتك لترى ما يتاح لك في الفصل القادم، لدفعة ${COHORT}`,
};

export default async function PlanIndex() {
  const handle = db();
  const [programmes, sources] = await Promise.all([
    listProgrammes(handle).then(covered),
    sourceFreshness(handle),
  ]);

  return (
    <main className="mx-auto w-full max-w-5xl px-4 py-8 sm:px-6 lg:py-12">
      <FreshnessBanner sources={sources} />

      <header className="mb-6">
        <h1 className="font-brand text-3xl font-black">ماذا أسجّل؟</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          اختر برنامجك، ثم علّم ما اجتزته وما تدرسه الآن لترى ما يتاح لك في الفصل القادم.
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
              <Link
                href={`/plan/${encodeURIComponent(programme.programCode)}/${programme.admissionYear}`}
                className="inline-flex w-fit rounded-lg bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground"
              >
                علّم مقرراتك
              </Link>
            </Panel>
          ))}
        </div>
      )}
    </main>
  );
}
