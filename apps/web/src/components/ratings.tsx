import type { InstructorRatingRow } from "@nahj/db";

import { countedNoun, REVIEW, showsNumeral } from "@/lib/arabic-count";

import { sourceName } from "./provenance";

/**
 * P3, as a component.
 *
 * One card per source, each with its own figure, its own scale, its own
 * review count and its own link. They sit side by side and are never
 * combined. unirate publishing 90.8% over 87 reviews and qeeem publishing
 * something over 22 are different measurements of different populations, and
 * an average of them is a number nobody published and nobody can check.
 *
 * There is deliberately no "overall" anywhere in this file.
 */

function formatDate(value: Date): string {
  return new Intl.DateTimeFormat("ar-SA-u-ca-gregory-nu-latn", {
    year: "numeric",
    month: "short",
    day: "numeric",
  }).format(value);
}

function Bar({ percent }: { percent: number }) {
  return (
    <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-primary/12">
      <div className="h-full rounded-full bg-primary" style={{ inlineSize: `${percent}%` }} />
    </div>
  );
}

export function RatingCard({
  rating,
  ordinal,
}: {
  rating: InstructorRatingRow;
  /** Set when the source holds more than one profile for this person. */
  ordinal?: number;
}) {
  const rated = rating.scorePercent !== null;

  return (
    <article className="rounded-xl border border-border/70 bg-muted/40 px-4 py-3">
      <div className="flex items-baseline gap-2">
        <h3 className="text-sm font-semibold">
          {sourceName(rating.source)}
          {ordinal ? (
            <span className="ms-1 font-normal text-muted-foreground">
              · صفحة{" "}
              <span dir="ltr" className="font-mono tabular-nums">
                {ordinal}
              </span>
            </span>
          ) : null}
        </h3>
        {rating.url ? (
          <a
            className="text-xs text-muted-foreground underline underline-offset-2"
            href={rating.url}
            rel="noreferrer nofollow"
            target="_blank"
          >
            الصفحة الأصلية
          </a>
        ) : null}
      </div>

      {rated ? (
        <>
          <p className="mt-1 flex items-baseline gap-1.5">
            <span dir="ltr" className="font-mono text-2xl font-bold tabular-nums">
              {rating.scorePercent}%
            </span>
            <span className="text-xs text-muted-foreground">
              على{" "}
              {showsNumeral(rating.reviewCount ?? 0) ? (
                <>
                  <span dir="ltr" className="font-mono tabular-nums">
                    {rating.reviewCount ?? 0}
                  </span>{" "}
                </>
              ) : null}
              {countedNoun(rating.reviewCount ?? 0, REVIEW, "oblique")}
            </span>
          </p>
          <Bar percent={rating.scorePercent!} />
        </>
      ) : (
        // P6. A 0% printed beside zero reviews is not a score of zero, and
        // drawing it as an empty bar would say it was.
        <p className="mt-1 text-sm text-muted-foreground">
          مُدرج في هذا المصدر ولم يقيّمه أحد بعد.
        </p>
      )}

      <p className="mt-2 text-xs text-muted-foreground">
        {rating.rawScale === "percent" ? "المقياس: نسبة مئوية" : `المقياس: ${rating.rawScale ?? "غير معلن"}`}
        {rating.rawScore ? (
          <>
            {" · "}
            نشر المصدر:{" "}
            <span dir="ltr" className="font-mono tabular-nums">
              {rating.rawScore}
            </span>
          </>
        ) : null}
        {rating.observedAt ? (
          <>
            {" · "}
            قُرئ في{" "}
            <span dir="ltr" className="font-mono tabular-nums">
              {formatDate(rating.observedAt)}
            </span>
          </>
        ) : null}
      </p>
    </article>
  );
}

export function RatingList({ ratings }: { ratings: readonly InstructorRatingRow[] }) {
  if (ratings.length === 0) {
    return (
      <p className="rounded-xl bg-muted/60 px-4 py-6 text-center text-sm text-muted-foreground">
        لا يوجد هذا المدرّس في أي مصدر تقييم نعرفه.
      </p>
    );
  }
  // A source can hold more than one profile for one person, so the key is
  // the profile and the cards are numbered. Two cards is the honest render:
  // two pages exist, each with its own score and its own review count, and
  // averaging them would invent a figure neither page publishes.
  const perSource = new Map<string, number>();
  for (const rating of ratings) {
    perSource.set(rating.source, (perSource.get(rating.source) ?? 0) + 1);
  }
  const seen = new Map<string, number>();

  return (
    <div className="flex flex-col gap-3">
      {[...perSource].some(([, count]) => count > 1) ? (
        <p className="text-xs text-muted-foreground">
          لهذا المدرّس أكثر من صفحة على المصدر نفسه. كل صفحة معروضة بأرقامها، دون جمعها.
        </p>
      ) : null}
      <div className="grid gap-3 sm:grid-cols-2">
        {ratings.map((rating) => {
          const index = (seen.get(rating.source) ?? 0) + 1;
          seen.set(rating.source, index);
          return (
            <RatingCard
              key={`${rating.source}:${rating.externalId ?? index}`}
              rating={rating}
              ordinal={(perSource.get(rating.source) ?? 1) > 1 ? index : undefined}
            />
          );
        })}
      </div>
    </div>
  );
}
