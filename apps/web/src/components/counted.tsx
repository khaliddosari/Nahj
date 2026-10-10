import { type CountedNoun, countedNoun, showsNumeral } from "@/lib/arabic-count";

/** A count and its noun, with the numeral kept LTR and tabular like every other figure. */
export function Counted({ count, noun }: { count: number; noun: CountedNoun }) {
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
      {countedNoun(count, noun)}
    </>
  );
}
