"use client";

import type { RuleGroup, Verdict } from "@nahj/core";
import type { PrerequisiteGroupRow } from "@nahj/db";
import Link from "@/components/link";
import { type ReactNode, useEffect, useMemo, useState } from "react";

import { COURSE } from "@/lib/arabic-count";
import {
  inputsFor,
  type LineReading,
  outlook,
  parseSaved,
  read,
  type Reading,
  rulesFor,
  serialiseSaved,
  type Tick,
  tickedHours,
} from "@/lib/plan";

import { Counted } from "./counted";
import { Empty, Panel, Pill } from "./panel";
import { RuleLine } from "./prerequisites";

/**
 * The plan page's one interactive part. A student marks what they have passed
 * and what they are taking now, and every course of the plan is read again on
 * each change. Nothing leaves the browser: the marks live in this component and
 * in localStorage, and the page works the same when storage is blocked.
 */

export interface TickerCourse {
  readonly code: string;
  readonly titleAr: string | null;
  readonly credits: number | null;
  /** Null when nothing is recorded for this course in this plan. */
  readonly groups: readonly PrerequisiteGroupRow[] | null;
}

export type TickerSection = {
  readonly id: string;
  readonly codes: readonly string[];
  /** Placed in an earlier section, so pointed to rather than given a second row. */
  readonly repeated: readonly string[];
} & (
  | { readonly kind: "level"; readonly level: number | null }
  | { readonly kind: "pool"; readonly nameAr: string; readonly chooseCount: number | null; readonly size: number }
);

type Filter = Verdict | "all" | "ticked";

const FILTERS: readonly { readonly value: Filter; readonly label: string }[] = [
  { value: "all", label: "الكل" },
  { value: "eligible", label: "متاح" },
  { value: "uncertain", label: "غير مؤكد" },
  { value: "not_eligible", label: "غير متاح" },
  { value: "ticked", label: "علّمته" },
];

const Figure = ({ children }: { children: ReactNode }) => (
  <span dir="ltr" className="font-mono tabular-nums">
    {children}
  </span>
);

function VerdictPill({ reading }: { reading: LineReading }) {
  const { verdict, ifPassed } = outlook(reading);
  if (verdict === "eligible") {
    return ifPassed ? <Pill tone="running">متاح إن نجحت</Pill> : <Pill tone="done">متاح</Pill>;
  }
  // Loud on purpose, PLAN 4.18: a rule nobody could read is the one a student
  // must not register past without asking.
  if (verdict === "uncertain") return <Pill tone="malfunction">غير مؤكد</Pill>;
  return <Pill tone="idle">غير متاح</Pill>;
}

function LineMark({ reading }: { reading: LineReading }) {
  const { verdict, ifPassed } = outlook(reading);
  if (verdict === "eligible") {
    return ifPassed ? <Pill tone="running">يتحقق إن نجحت</Pill> : <Pill tone="done">متحقق</Pill>;
  }
  if (verdict === "uncertain") return <Pill tone="malfunction">غير مؤكد</Pill>;
  return <Pill tone="idle">لم يتحقق</Pill>;
}

function TickButton({
  pressed,
  onClick,
  children,
}: {
  pressed: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      onClick={onClick}
      className={`min-h-8 rounded-lg px-3 py-1 text-xs font-medium ring-1 ${
        pressed
          ? "bg-primary text-primary-foreground ring-primary"
          : "bg-card text-foreground ring-(--glass-edge) hover:bg-primary/5"
      }`}
    >
      {children}
    </button>
  );
}

function CourseRow({
  course,
  tick,
  reading,
  onTick,
  hrefFor,
}: {
  course: TickerCourse;
  tick: Tick | undefined;
  reading: Reading;
  onTick: (code: string, tick: Tick) => void;
  hrefFor: (code: string) => string;
}) {
  const { code, titleAr, groups } = course;
  return (
    <li
      id={code}
      className="scroll-mt-28 border-b border-border/50 py-3 last:border-0 target:rounded-xl target:bg-primary/5 target:px-2 target:ring-1 target:ring-primary/30"
    >
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <Link
          href={`/courses/${encodeURIComponent(code)}`}
          dir="ltr"
          className="font-mono text-xs tabular-nums text-primary underline-offset-2 hover:underline"
        >
          {code}
        </Link>
        <span className="min-w-0 flex-1 text-sm font-medium">{titleAr ?? "بلا عنوان مسجّل"}</span>
      </div>

      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1.5">
        {tick ? null : <VerdictPill reading={reading} />}
        <div role="group" aria-label={`حالك مع ${code}`} className="ms-auto flex gap-1.5">
          <TickButton pressed={tick === "passed"} onClick={() => onTick(code, "passed")}>
            اجتزته
          </TickButton>
          <TickButton pressed={tick === "taking"} onClick={() => onTick(code, "taking")}>
            أدرسه الآن
          </TickButton>
        </div>
      </div>

      {tick ? null : groups === null || reading.lines === null ? (
        <p className="mt-2 text-xs text-muted-foreground">
          لم تُسجَّل متطلباته في هذه الخطة، وهذا لا يعني أنه بلا متطلبات. تحقّق منها مع القسم قبل
          تسجيله.
        </p>
      ) : groups.length === 0 ? (
        <p className="mt-2 text-xs text-muted-foreground">لا متطلبات سابقة له بحسب المصدر.</p>
      ) : (
        <div className="mt-2">
          <p className="text-xs text-muted-foreground">
            {groups.length > 1 ? "يتطلب كل ما يلي:" : "يتطلب:"}
          </p>
          <ul className="mt-1 border-s-2 border-primary/25 ps-2">
            {groups.map((group, index) => (
              <RuleLine
                key={group.groupId}
                group={group}
                hrefFor={hrefFor}
                nested
                mark={<LineMark reading={reading.lines![index]!} />}
              />
            ))}
          </ul>
        </div>
      )}
    </li>
  );
}

function SectionHeading({ section }: { section: TickerSection }) {
  if (section.kind === "level") {
    return section.level === null ? (
      <>بدون مستوى محدد</>
    ) : (
      <>
        المستوى <Figure>{section.level}</Figure>
      </>
    );
  }
  return <>{section.nameAr}</>;
}

export function PlanTicker({
  storageKey,
  courses,
  sections,
}: {
  storageKey: string;
  courses: readonly TickerCourse[];
  sections: readonly TickerSection[];
}) {
  const byCode = useMemo(() => new Map(courses.map((course) => [course.code, course])), [courses]);
  const credits = useMemo(() => new Map(courses.map((course) => [course.code, course.credits])), [courses]);
  const rules = useMemo(
    () => new Map(courses.map((course) => [course.code, rulesFor(course.groups)])),
    [courses],
  );
  const levels = useMemo(() => {
    const listed = sections.flatMap((section) =>
      section.kind === "level" && section.level !== null ? [section.level] : [],
    );
    return [...new Set(listed)].sort((a, b) => a - b);
  }, [sections]);
  // Asked only where a rule reads them: none of the 1447 plans has one, and
  // a question no rule needs is a question a student answers for nothing.
  const anyRule = (has: (group: RuleGroup) => boolean) =>
    [...rules.values()].some((groups) => groups?.some(has) ?? false);
  const asksLevel = anyRule((group) => group.minLevel != null);
  const countsHours = anyRule((group) => group.minCredits != null);

  const [ticks, setTicks] = useState<ReadonlyMap<string, Tick>>(new Map());
  const [unlisted, setUnlisted] = useState<ReadonlyMap<string, Tick>>(new Map());
  const [level, setLevel] = useState<number | null>(null);
  const [restored, setRestored] = useState(false);
  const [filter, setFilter] = useState<Filter>("all");

  // Storage can be blocked or absent, in a private window or a locked-down
  // browser. The page then starts empty and forgets on reload, nothing worse.
  useEffect(() => {
    let raw: string | null = null;
    try {
      raw = window.localStorage.getItem(storageKey);
    } catch {
      raw = null;
    }
    const saved = parseSaved(raw, new Set(byCode.keys()));
    setTicks(saved.ticks);
    setUnlisted(saved.unlisted);
    setLevel(saved.level);
    setRestored(true);
  }, [storageKey, byCode]);

  useEffect(() => {
    if (!restored) return;
    try {
      if (ticks.size === 0 && unlisted.size === 0 && level === null) window.localStorage.removeItem(storageKey);
      else window.localStorage.setItem(storageKey, serialiseSaved({ ticks, unlisted, level }));
    } catch {
      // As above: the marks stay on the page for this visit.
    }
  }, [restored, storageKey, ticks, unlisted, level]);

  const inputs = useMemo(() => inputsFor({ ticks, level }, credits), [ticks, level, credits]);
  const readings = useMemo(
    () => new Map(courses.map((course) => [course.code, read(rules.get(course.code) ?? null, inputs)])),
    [courses, rules, inputs],
  );

  const shownAs = (code: string): Filter => (ticks.has(code) ? "ticked" : outlook(readings.get(code)!).verdict);
  const counts = new Map<Filter, number>(FILTERS.map(({ value }) => [value, 0]));
  for (const course of courses) {
    counts.set("all", counts.get("all")! + 1);
    const as = shownAs(course.code);
    counts.set(as, counts.get(as)! + 1);
  }
  const visible = (code: string) => filter === "all" || shownAs(code) === filter;

  const onTick = (code: string, tick: Tick) =>
    setTicks((current) => {
      const next = new Map(current);
      if (next.get(code) === tick) next.delete(code);
      else next.set(code, tick);
      return next;
    });
  const hrefFor = (code: string) => (byCode.has(code) ? `#${code}` : `/courses/${encodeURIComponent(code)}`);

  const recorded = courses.filter((course) => course.groups !== null).length;
  const shown = sections
    .map((section) => ({ section, codes: section.codes.filter(visible) }))
    .filter(({ codes }) => codes.length > 0 || filter === "all");

  const renderSection = ({ section, codes }: (typeof shown)[number]) => (
    <div key={section.id} id={section.id} className="scroll-mt-28">
      <div className="mb-1 flex flex-wrap items-center gap-2">
        <h3 className="min-w-0 flex-1 text-sm font-semibold text-muted-foreground">
          <SectionHeading section={section} />
        </h3>
        {section.kind === "pool" ? (
          <Pill tone="running">
            اختر <Figure>{section.chooseCount ?? "؟"}</Figure> من <Figure>{section.size}</Figure>
          </Pill>
        ) : null}
      </div>
      <ul>
        {codes.map((code) => (
          <CourseRow
            key={code}
            course={byCode.get(code)!}
            tick={ticks.get(code)}
            reading={readings.get(code)!}
            onTick={onTick}
            hrefFor={hrefFor}
          />
        ))}
      </ul>
      {section.repeated.length > 0 && filter === "all" ? (
        <p className="mt-2 flex flex-wrap items-center gap-1 text-xs text-muted-foreground">
          ومعها، مما ورد أعلاه:
          {section.repeated.map((code) => (
            <a
              key={code}
              href={`#${code}`}
              dir="ltr"
              className="rounded-md bg-card px-1.5 py-0.5 font-mono tabular-nums text-primary ring-1 ring-(--glass-edge)"
            >
              {code}
            </a>
          ))}
        </p>
      ) : null}
    </div>
  );

  const levelSections = shown.filter(({ section }) => section.kind === "level");
  const poolSections = shown.filter(({ section }) => section.kind === "pool");

  return (
    <div className="flex flex-col gap-5">
      <Panel title="ما يتاح لك في الفصل القادم" caption="بحسب ما علّمته، ويُحفظ في هذا المتصفح وحده">
        <p className="rounded-xl border border-amber-600/30 bg-amber-500/10 px-3 py-2 text-sm text-amber-900">
          قراءة غير رسمية لقواعد بانر، لا تُغني عن مرشدك الأكاديمي. تحقّق معه قبل التسجيل.
        </p>
        <p className="text-sm text-muted-foreground">
          علّم ما تدرسه هذا الفصل بـ«أدرسه الآن»، فيُحسب لك كأنك نجحت فيه للفصل القادم وحده، ويُذكر
          ذلك بجانب كل ما يتوقف عليه. سُجّلت قواعد <Figure>{recorded}</Figure> من أصل{" "}
          <Counted count={courses.length} noun={COURSE} grammaticalCase="oblique" /> في هذه الخطة، وما
          لم تُسجَّل قواعده يظهر غير مؤكد ولو كان بلا متطلبات.
        </p>

        {asksLevel ? (
          <label className="flex flex-wrap items-center gap-2 text-sm">
            مستواك الدراسي
            <select
              value={level ?? ""}
              onChange={(event) => setLevel(event.target.value === "" ? null : Number(event.target.value))}
              className="rounded-lg bg-card px-2 py-1 ring-1 ring-(--glass-edge)"
            >
              <option value="">لا أعرف</option>
              {levels.map((entry) => (
                <option key={entry} value={entry}>
                  {entry}
                </option>
              ))}
            </select>
            <span className="text-xs text-muted-foreground">مستوى لم تذكره لا يحقق شرط مستوى.</span>
          </label>
        ) : null}

        {countsHours ? (
          <p className="text-sm">
            الساعات المحتسبة مما علّمته من مقررات الخطة:{" "}
            <Figure>{tickedHours(ticks, credits, "now")}</Figure>، و
            <Figure>{tickedHours(ticks, credits, "next")}</Figure> إن نجحت فيما تدرسه. ما اجتزته
            خارج الخطة لا يدخل فيها.
          </p>
        ) : null}

        <div role="group" aria-label="اعرض" className="flex flex-wrap gap-1.5">
          {FILTERS.map(({ value, label }) => (
            <TickButton key={value} pressed={filter === value} onClick={() => setFilter(value)}>
              {label} <Figure>{counts.get(value)}</Figure>
            </TickButton>
          ))}
        </div>

        {ticks.size > 0 || level !== null ? (
          <button
            type="button"
            onClick={() => {
              setTicks(new Map());
              setUnlisted(new Map());
              setLevel(null);
            }}
            className="w-fit text-xs text-muted-foreground underline underline-offset-2"
          >
            امسح ما علّمته
          </button>
        ) : null}
      </Panel>

      {shown.length === 0 ? <Empty>لا مقررات هنا.</Empty> : null}

      {levelSections.length > 0 ? (
        <Panel title="المقررات المطلوبة" caption="مرتبة حسب المستوى كما وردت في الخطة">
          <div className="flex flex-col gap-5">{levelSections.map(renderSection)}</div>
        </Panel>
      ) : null}

      {poolSections.length > 0 ? (
        <Panel title="ما تختاره بنفسك" caption="المقررات الاختيارية، وما يلزم قبل كل منها">
          <div className="flex flex-col gap-5">{poolSections.map(renderSection)}</div>
        </Panel>
      ) : null}
    </div>
  );
}
