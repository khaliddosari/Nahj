import { currentPlans, sourceFreshness } from "@nahj/db";
import Link from "@/components/link";

import { Empty, Panel, Pill } from "@/components/panel";
import { PlanNote } from "@/components/plan-note";
import { FreshnessBanner, Provenance } from "@/components/provenance";
import { db } from "@/lib/db";
import { planName, planPath } from "@/lib/plan-path";

export const revalidate = 3600;

export const metadata = {
  title: "الخطط الدراسية",
  description: "الخطة الدراسية الحالية لكل قسم في الكلية، بمقرراتها ومجموعاتها الاختيارية",
};

export default async function ProgrammesPage() {
  const handle = db();
  const [plans, sources] = await Promise.all([currentPlans(handle), sourceFreshness(handle)]);

  return (
    <main className="mx-auto w-full max-w-5xl px-4 py-8 sm:px-6 lg:py-12">
      <FreshnessBanner sources={sources} />

      <header className="mb-6">
        <p className="text-xs text-muted-foreground">كلية علوم الحاسب والمعلومات</p>
        <h1 className="font-brand text-3xl font-black">الخطط الدراسية</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          المتطلبات والمقررات الاختيارية تختلف باختلاف القسم، فاختر قسمك.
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
              <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-3">
                <div>
                  <dt className="text-xs text-muted-foreground">عدد المقررات</dt>
                  <dd dir="ltr" className="text-start font-mono tabular-nums">
                    {plan.courseCount}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-muted-foreground">مجموعات الاختيار</dt>
                  <dd dir="ltr" className="text-start font-mono tabular-nums">
                    {plan.poolCount}
                  </dd>
                </div>
              </dl>
              <Link
                href={planPath("programmes", plan)}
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
        capturedAt={plans[0]?.capturedAt ?? null}
        note="نُسخ التقرير يدوياً من بانر واستُورد كملف مؤرّخ. لا يسجّل نهج أي بيانات دخول للجامعة."
      />
    </main>
  );
}
