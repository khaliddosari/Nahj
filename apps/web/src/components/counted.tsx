import { type CountedNoun, countedNoun, type GrammaticalCase, showsNumeral } from "@/lib/arabic-count";

/**
 * A count and its noun, with the numeral kept LTR and tabular like every other
 * figure. Pass `oblique` after a preposition: "من أصل مقررين".
 */
export function Counted({
  count,
  noun,
  grammaticalCase = "nominative",
}: {
  count: number;
  noun: CountedNoun;
  grammaticalCase?: GrammaticalCase;
}) {
  if (count === 1 && noun.one) return <>{noun.one}</>;
  return (
    <>
      {showsNumeral(count) ? (
        <>
          <span dir="ltr" className="font-mono tabular-nums">
            {count}
          </span>{" "}
        </>
      ) : null}
      {countedNoun(count, noun, grammaticalCase)}
    </>
  );
}
