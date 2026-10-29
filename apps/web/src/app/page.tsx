import Link from "next/link";

import { CohortNote } from "@/components/cohort";
import { Panel } from "@/components/panel";

export default function HomePage() {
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
            ٧١٤ مدرّساً من unirate، معروضين بأرقام مصدرهم نفسها. من لم يقيّمه أحد يظهر كذلك، لا
            بصفر.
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
