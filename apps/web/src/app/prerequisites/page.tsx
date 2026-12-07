import { currentPlans, prerequisiteCounts, sourceFreshness } from "@nahj/db";
import Link from "@/components/link";

import { Counted } from "@/components/counted";
import { Empty, Panel, Pill } from "@/components/panel";
import { PlanNote } from "@/components/plan-note";
import { FreshnessBanner } from "@/components/provenance";
import { RULE } from "@/lib/arabic-count";
import { db } from "@/lib/db";
import { planName, planPath } from "@/lib/plan-path";

export const revalidate = 3600;

export const metadata = {
  title: "المتطلبات السابقة",
  description: "ما يتطلبه كل مقرر قبل تسجيله، في الخطة الحالية لكل قسم",
};

export default async function PrerequisitesPage() {
  const handle = db();
  const [plans, sources] = await Promise.all([currentPlans(handle), sourceFreshness(handle)]);
  const counts = await Promise.all(plans.map((plan) => prerequisiteCounts(handle, plan.planId)));

  return (
    <main className="mx-auto w-full max-w-5xl px-4 py-8 sm:px-6 lg:py-12">
      <FreshnessBanner sources={sources} />

      <header className="mb-6">
        <h1 className="font-brand text-3xl font-black">المتطلبات السابقة</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          اختر قسمك لترى ما يتطلبه كل مقرر في خطته.
        </p>
        <PlanNote />
      </header>

      {plans.length === 0 ? (
        <Empty>لا توجد خطط مستوردة بعد.</Empty>
      ) : (
        <div className="flex flex-col gap-5">
          {plans.map((plan, index) => {
            const count = counts[index]!;
            return (
              <Panel
                key={plan.planId}
                title={planName(plan)}
                caption={plan.department}
                aside={
                  <Pill tone="done">
                    خطة <span dir="ltr" className="font-mono tabular-nums">{plan.statedYear}</span>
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
                  href={planPath("prerequisites", plan)}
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
