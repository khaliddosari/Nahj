import { Panel } from "@/components/panel";

export const metadata = {
  title: "السياسة والإزالة | نهج",
  description: "ما ينشره نهج، وما لا ينشره، وكيف تُزال صفحة عند الطلب",
};

/**
 * PLAN 4.19 asks for this page to exist during S2, before it is needed,
 * because a takedown request is far easier to answer from a policy than to
 * argue about once it arrives. The policy itself is the one recorded there:
 * remove what Nahj hosts, link to what it does not, and never argue.
 */
export default function PolicyPage() {
  return (
    <main className="mx-auto w-full max-w-5xl px-4 py-8 sm:px-6 lg:py-12">
      <header className="mb-6">
        <h1 className="font-brand text-3xl font-black">السياسة والإزالة</h1>
        <p className="mt-1 max-w-prose text-sm text-muted-foreground">
          كُتبت هذه الصفحة قبل أن تُطلب، حتى يكون الجواب معروفاً مسبقاً لا متنازعاً عليه.
        </p>
      </header>

      <div className="flex flex-col gap-5">
        <Panel title="ما هو نهج" caption="وما ليس هو">
          <ul className="flex list-disc flex-col gap-2 ps-5 text-sm">
            <li>
              نهج مشروع طلابي تطوعي غير ربحي، ولا يمثّل جامعة الإمام محمد بن سعود الإسلامية ولا
              أي جهة فيها، ولا يتحدث باسمها.
            </li>
            <li>
              نهج لا يطلب اسم المستخدم أو كلمة المرور الجامعية ولا يخزّنها ولا يدخل إلى بانر
              نيابة عن أحد. لا يوجد في قاعدة البيانات حقل لذلك أصلاً.
            </li>
            <li>
              ما يُعرض هنا مأخوذ من مصادر معلنة، ومكتوب تحت كل صفحة من أين جاء ومتى نُسخ. ما لا
              يُعرف مصدره لا يُعرض.
            </li>
          </ul>
        </Panel>

        <Panel title="التقييمات" caption="لماذا لا يوجد رقم واحد">
          <p className="text-sm">
            نهج لا ينشئ تقييمات للمدرّسين ولا يعدّلها. يعرض ما نشره كل موقع كما نشره، مع رابط
            الصفحة الأصلية وتاريخ قراءتها.
          </p>
          <p className="text-sm">
            ولا يدمج تقييمين في رقم واحد. المواقع تستخدم مقاييس مختلفة وتقيّمها فئات مختلفة من
            الطلاب، والمعدّل بينها رقم لم ينشره أحد ولا يمكن لأحد التحقق منه.
          </p>
        </Panel>

        <Panel title="طلب إزالة صفحة" caption="لمن يخصّه الأمر">
          <p className="text-sm">
            إن كنت مدرّساً وتريد إزالة صفحتك من نهج، تُزال دون نقاش ودون طلب سبب.
          </p>
          <ul className="flex list-disc flex-col gap-2 ps-5 text-sm">
            <li>
              يُزال ما يستضيفه نهج نفسه: الصفحة، وأي مراجعة كتبها طالب داخل نهج، وأي ملف تعريف
              مرتبط بك.
            </li>
            <li>
              أما التقييمات المنشورة على المواقع الأخرى فليست ملكاً لنهج ولا يستطيع حذفها. تبقى
              على مواقعها، ويتوقف نهج عن عرضها أو الربط إليها من صفحتك.
            </li>
            <li>
              الطلب لا يحتاج إثباتاً معقّداً ولا يُحال إلى الجامعة.
            </li>
          </ul>
          {/* Deliberately not filled in here. Inventing a contact address for
              Khalid would publish a channel he has not agreed to. PLAN 4.19. */}
          <p className="rounded-xl bg-muted/60 px-4 py-3 text-sm text-muted-foreground">
            وسيلة التواصل لم تُضَف بعد. تُكتب هنا قبل نشر الموقع للطلاب.
          </p>
        </Panel>
      </div>
    </main>
  );
}
