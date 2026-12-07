import { currentPlans, sourceFreshness } from "@nahj/db";
import Link from "@/components/link";

import { Empty, Panel, Pill } from "@/components/panel";
import { PlanNote } from "@/components/plan-note";
import { FreshnessBanner } from "@/components/provenance";
import { db } from "@/lib/db";
import { planName, planPath } from "@/lib/plan-path";

export const revalidate = 3600;

export const metadata = {
  title: "ماذا أسجّل؟",
  description: "علّم ما اجتزته من خطة قسمك لترى ما يتاح لك في الفصل القادم",
};

export default async function PlanIndex() {
  const handle = db();
  const [plans, sources] = await Promise.all([currentPlans(handle), sourceFreshness(handle)]);

  return (
    <main className="mx-auto w-full max-w-5xl px-4 py-8 sm:px-6 lg:py-12">
      <FreshnessBanner sources={sources} />

      <header className="mb-6">
        <h1 className="font-brand text-3xl font-black">ماذا أسجّل؟</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          اختر قسمك، ثم علّم ما اجتزته وما تدرسه الآن لترى ما يتاح لك في الفصل القادم.
        </p>
        <PlanNote />
      </header>

      {plans.length === 0 ? (
        <Empty>لا توجد خطط مستوردة بعد.</Empty>
      ) : (
        <div className="flex flex-col gap-5">
          {plans.map((plan) => (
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
              <Link
                href={planPath("plan", plan)}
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
