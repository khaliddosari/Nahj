import { instructorsOnSource } from "@nahj/db";
import Link from "@/components/link";

import { CohortNote } from "@/components/cohort";
import { Counted } from "@/components/counted";
import { Panel } from "@/components/panel";
import { INSTRUCTOR } from "@/lib/arabic-count";
import { db } from "@/lib/db";

// No fallback for a failed read: a rebuild that throws leaves the last good
// page in the cache, while one that caught the error would cache a worse one.
export const revalidate = 3600;

export default async function HomePage() {
  const instructors = await instructorsOnSource(db(), "unirate");

  return (
    <main className="mx-auto w-full max-w-5xl px-4 py-8 sm:px-6 lg:py-12">
      <header className="mb-6">
        <h1 className="font-brand text-4xl font-black">نهج</h1>
        <p className="mt-2 max-w-prose text-base">
          دليل غير رسمي وتطوعي يساعد طلاب كلية علوم الحاسب والمعلومات بجامعة الإمام محمد بن سعود
          الإسلامية على اختيار مقرراتهم الاختيارية.
        </p>
        <CohortNote />
      </header>

      <div className="flex flex-col gap-5">
        <Panel title="ماذا أسجّل في الفصل القادم؟" caption="دون حساب، وفي متصفحك وحده">
          <p className="text-sm text-muted-foreground">
            علّم ما اجتزته من مقررات خطتك وما تدرسه الآن، فيظهر لكل مقرر إن كان متاحاً لك، والقاعدة
            التي يقوم عليها ذلك.
          </p>
          <Link
            href="/plan"
            className="inline-flex w-fit rounded-lg bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground"
          >
            علّم مقرراتك
          </Link>
        </Panel>

        <Panel title="ابدأ من خطتك" caption="المتطلبات تختلف باختلاف البرنامج">
          <p className="text-sm text-muted-foreground">
            ستة برامج مستوردة من تقرير الخطط الدراسية الرسمي، لكل منها مقرراته ومجموعاته
            الاختيارية.
          </p>
          <Link
            href="/programmes"
            className="inline-flex w-fit rounded-lg bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground"
          >
            تصفّح الخطط
          </Link>
        </Panel>

        <Panel title="تقييمات المدرّسين" caption="كل مصدر على حدة، دون دمج">
          <p className="text-sm text-muted-foreground">
            {instructors === 0 ? (
              "لم تُستورد تقييمات unirate بعد."
            ) : (
              <>
                تقييمات <Counted count={instructors} noun={INSTRUCTOR} grammaticalCase="oblique" /> من
                unirate، بأرقام مصدرها نفسها. من لم يقيّمه أحد يظهر كذلك، لا بصفر.
              </>
            )}
          </p>
          <Link
            href="/instructors"
            className="inline-flex w-fit rounded-lg bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground"
          >
            ابحث عن مدرّس
          </Link>
        </Panel>

        <Panel title="ما الذي يعد به نهج" caption="وما الذي لا يعد به">
          <ul className="flex list-disc flex-col gap-2 ps-5 text-sm">
            <li>
              كل رقم هنا مأخوذ من مصدر معلن، ومكتوب تحته من أين جاء ومتى نُسخ. ما لا نعرف مصدره
              لا يُعرض.
            </li>
            <li>
              ما لا تتوفر عنه بيانات يظهر على أنه كذلك، لا كصفر ولا كتخمين.
            </li>
            <li>
              نهج لا يطلب اسم المستخدم أو كلمة المرور الجامعية، ولا يخزّنها، ولا يدخل إلى بانر
              نيابة عنك.
            </li>
            <li>
              نهج ليس جهة رسمية. راجع القسم قبل أي قرار تسجيل.
            </li>
          </ul>
        </Panel>
      </div>
    </main>
  );
}
