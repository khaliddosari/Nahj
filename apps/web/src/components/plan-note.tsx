/**
 * Which plan a page of plan data reads. On every such page rather than the
 * home page alone, because a student lands on a course page from a search as
 * easily as from the menu, and a rule read against the wrong plan is a wrong
 * rule. P1.
 *
 * Nahj shows each department's current plan and keeps the ones it replaced as
 * history (Khalid, 2026-12-06). Whether a student who started under an older
 * plan is still held to it is a fact about the university that Nahj does not
 * have, so the page says the plan may differ, not that it does.
 */
export function PlanNote({ statedYear }: { statedYear?: number | null }) {
  return (
    <p className="mt-2 max-w-prose text-sm text-muted-foreground">
      {statedYear ? (
        <>
          هذه الخطة الحالية للقسم، خطة{" "}
          <span dir="ltr" className="font-mono tabular-nums">{statedYear}</span>.
        </>
      ) : (
        "يعرض نهج الخطة الحالية لكل قسم."
      )}{" "}
      إن كنت تدرس على خطة سابقة فقد تختلف مقرراتك ومتطلباتها، ونهج لا يعرضها.
    </p>
  );
}
