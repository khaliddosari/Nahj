import type { SourceFreshness } from "@nahj/db";

/**
 * P2 and P6, as components, used on every page from the first page.
 *
 * Provenance is trivial as a habit and impossible as a retrofit, so these
 * exist before there are many pages to put them on. The rule they encode: if
 * a page cannot say where a figure came from and when it was captured, the
 * figure does not belong on the page.
 */

const SOURCE_NAMES: Record<string, string> = {
  banner_catalog: "تقرير الخطط الدراسية من بانر",
  banner_prerequisites: "جدول المتطلبات السابقة في بانر",
  banner_sections: "قوائم الشعب من بانر",
  banner_terms: "الفصول الدراسية من بانر",
  sharepoint_plan: "صفحة الخطة الدراسية",
  sharepoint_announcement: "إعلانات القسم",
  unirate: "unirate",
  qeeem: "qeeem",
  box: "Box",
  manual: "إدخال يدوي",
};

export function sourceName(source: string): string {
  return SOURCE_NAMES[source] ?? source;
}

/** Hijri-free, Gregorian, explicit. A date on a page is never relative only. */
function formatDate(value: Date): string {
  return new Intl.DateTimeFormat("ar-SA-u-ca-gregory-nu-latn", {
    year: "numeric",
    month: "long",
    day: "numeric",
  }).format(value);
}

export function Provenance({
  source,
  capturedAt,
  url,
  note,
}: {
  source: string;
  capturedAt: Date | null;
  url?: string | null;
  note?: string;
}) {
  return (
    <footer className="mt-6 rounded-xl border border-border/70 bg-muted/50 px-4 py-3 text-xs text-muted-foreground">
      <p>
        المصدر: {url ? (
          <a className="underline underline-offset-2" href={url} rel="noreferrer">
            {sourceName(source)}
          </a>
        ) : (
          sourceName(source)
        )}
        {capturedAt ? (
          <>
            {" · "}
            نُسخت البيانات في <span dir="ltr" className="font-mono tabular-nums">{formatDate(capturedAt)}</span>
          </>
        ) : (
          " · تاريخ النسخ غير مسجل"
        )}
      </p>
      {note ? <p className="mt-1">{note}</p> : null}
    </footer>
  );
}

const STALE_AFTER_DAYS = 30;

/**
 * Reads `source_freshness`, which is built on `scrape_run` and answers "is the
 * pipeline still alive". Deliberately not `fetched_at`, which answers "when
 * did this content last change": a plan page that is correct and has not
 * changed all semester would otherwise be flagged.
 */
export function FreshnessBanner({ sources }: { sources: readonly SourceFreshness[] }) {
  const now = Date.now();
  const stale = sources.filter((entry) => {
    if (!entry.lastSuccess) return true;
    return now - entry.lastSuccess.getTime() > STALE_AFTER_DAYS * 24 * 60 * 60 * 1000;
  });
  if (stale.length === 0) return null;

  return (
    <div
      role="status"
      className="mb-5 rounded-xl border border-amber-600/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-900"
    >
      لم تُحدَّث بعض المصادر منذ أكثر من {STALE_AFTER_DAYS} يوماً:{" "}
      {stale.map((entry) => sourceName(entry.source)).join("، ")}. قد تكون البيانات المعروضة قديمة.
    </div>
  );
}
