import { COHORT, PLAN_YEAR } from "@/lib/cohort";

/**
 * Who a page of plan data is for. On every such page rather than the home page
 * alone, because a student from another cohort lands on a course page from a
 * search as easily as from the menu, and a rule read by the wrong cohort is a
 * wrong rule. P1.
 */
export function CohortNote() {
  return (
    <p className="mt-2 max-w-prose text-sm text-muted-foreground">
      يغطي نهج حالياً طلاب دفعة{" "}
      <span dir="ltr" className="font-mono tabular-nums">{COHORT}</span> وحدهم. لا خطة مستقلة لهذه
      الدفعة، فالقسم يطبّق عليها أحدث خطة منشورة، وهي خطة{" "}
      <span dir="ltr" className="font-mono tabular-nums">{PLAN_YEAR}</span>. إن قُبلت قبل{" "}
      <span dir="ltr" className="font-mono tabular-nums">{COHORT}</span> فقد تختلف خطتك ومتطلباتها،
      ونهج لا يغطيها بعد.
    </p>
  );
}
