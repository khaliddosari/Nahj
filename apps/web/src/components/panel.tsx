import type { ReactNode } from "react";

/**
 * The unit of layout: a glass panel over the wash.
 *
 * All four of ring, shadow, blur and saturate together. The ring is the lit
 * top edge, the saturate keeps colour in what shows through the blur, and the
 * shadow is navy-tinted rather than black. Drop one and it stops reading as
 * glass and starts reading as a white box.
 */
export function Panel({
  title,
  caption,
  aside,
  children,
}: {
  title: string;
  caption?: string;
  aside?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section
      data-slot="panel"
      className="flex flex-col rounded-2xl bg-card text-card-foreground shadow-(--glass-shadow)
                 ring-1 ring-(--glass-edge) backdrop-blur-xl backdrop-saturate-150"
    >
      <div className="shrink-0 border-b border-primary/15 px-4 pt-3 pb-2.5 sm:px-5">
        <div className="flex items-center gap-2">
          <h2 className="min-w-0 flex-1 text-base font-semibold">{title}</h2>
          {aside}
        </div>
        {caption ? <p className="mt-0.5 text-xs text-muted-foreground">{caption}</p> : null}
      </div>
      <div className="flex flex-col gap-3 p-4 sm:p-5">{children}</div>
    </section>
  );
}

/**
 * Four states, each a colour and a word, so colour is never the only cue.
 * Domain states map onto these rather than adding a fifth.
 */
const TONES = {
  idle: "bg-slate-500/12 text-slate-700 ring-slate-600/25",
  running: "bg-blue-500/12 text-blue-800 ring-blue-600/25",
  done: "bg-emerald-500/12 text-emerald-800 ring-emerald-700/25",
  malfunction: "bg-red-500/12 text-red-800 ring-red-700/25",
} as const;

export function Pill({
  tone = "idle",
  children,
}: {
  tone?: keyof typeof TONES;
  children: ReactNode;
}) {
  return (
    <span
      data-slot="badge"
      className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-0.5
                  text-xs font-medium ring-1 ${TONES[tone]}`}
    >
      <span className="size-1.5 rounded-full bg-current" aria-hidden />
      {children}
    </span>
  );
}

/** No data is rendered as no data, never as a confident guess. P6. */
export function Empty({ children }: { children: ReactNode }) {
  return (
    <p
      data-slot="empty-title"
      className="rounded-xl bg-muted/60 px-4 py-6 text-center text-sm text-muted-foreground"
    >
      {children}
    </p>
  );
}
