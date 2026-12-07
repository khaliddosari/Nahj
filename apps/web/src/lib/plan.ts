/**
 * What the plan page passes `evaluate()`, and nothing more. Every verdict on
 * that page is `verdict()` over `evaluate()`; this only says which rule rows
 * become which groups, what a tick claims about a course, and how many hours
 * the ticks add up to. The right function given the wrong input is still P1.
 */
import {
  type CompletedCourse,
  type EligibilityResult,
  evaluate,
  type RuleGroup,
  type Verdict,
  verdict,
} from "@nahj/core";
import type { PrerequisiteGroupRow } from "@nahj/db";

export function toRule(group: PrerequisiteGroupRow): RuleGroup {
  return {
    options: group.options.map((option) => option.code),
    minGrades: group.options.map((option) => option.minGrade),
    minCredits: group.minCompletedCredits,
    minLevel: group.minLevel,
    note: group.noteAr,
    needsReview: group.needsReview,
  };
}

/**
 * Absent is `null`: no source has covered the course, and only that reading
 * cannot overstate. An empty list is a source saying the course has none,
 * which the database returns only for a course its coverage records.
 *
 * Corequisites are counted with the rest. They can be taken alongside the
 * course, so counting one as a prerequisite can understate what a student may
 * take and never overstates it. No 1447 plan records one.
 */
export function rulesFor(rows: readonly PrerequisiteGroupRow[] | null | undefined): RuleGroup[] | null {
  return rows ? rows.map(toRule) : null;
}

export type Tick = "passed" | "taking";

/**
 * The weakest pass, since a tick says the student passed and nothing more.
 * Every minimum Banner prints for the 1447 plans is 60, a D, so a tick meets
 * each of them, and a higher one would read as unmet until the page asks for
 * the grade.
 *
 * A course being taken now carries it too. `evaluate()` checks an in-progress
 * course against the minimum like any other, and no grade at all meets one,
 * so without it "taking now" would open nothing. The D is the "if you pass"
 * the page prints beside every verdict that rests on it.
 */
const TICKED_GRADE = "D";

export function completedCourses(ticks: ReadonlyMap<string, Tick>): CompletedCourse[] {
  return [...ticks].map(([code, tick]) => ({ code, grade: TICKED_GRADE, inProgress: tick === "taking" }));
}

export type Term = "now" | "next";

/**
 * It can only undercount: hours from outside the plan are not in it, and a
 * course with no credits recorded adds none.
 */
export function tickedHours(
  ticks: ReadonlyMap<string, Tick>,
  credits: ReadonlyMap<string, number | null>,
  term: Term,
): number {
  let hours = 0;
  for (const [code, tick] of ticks) {
    if (tick === "taking" && term === "now") continue;
    hours += credits.get(code) ?? 0;
  }
  return hours;
}

export interface Standing {
  readonly ticks: ReadonlyMap<string, Tick>;
  /** Null until the student gives one, and a level nobody gave meets no level rule. */
  readonly level: number | null;
}

type Options = NonNullable<Parameters<typeof evaluate>[2]>;

export interface Inputs {
  readonly completed: readonly CompletedCourse[];
  readonly now: Options;
  readonly next: Options;
}

export function inputsFor(standing: Standing, credits: ReadonlyMap<string, number | null>): Inputs {
  const currentLevel = standing.level ?? 0;
  return {
    completed: completedCourses(standing.ticks),
    now: { completedCredits: tickedHours(standing.ticks, credits, "now"), currentLevel, allowInProgress: false },
    next: { completedCredits: tickedHours(standing.ticks, credits, "next"), currentLevel, allowInProgress: true },
  };
}

export interface LineReading {
  readonly now: Verdict;
  readonly next: Verdict;
}

export interface Reading extends LineReading {
  /** Next term's, which is the registration being planned. */
  readonly result: EligibilityResult;
  /** Each group read on its own, in order. Null when no rules are recorded. */
  readonly lines: readonly LineReading[] | null;
}

export function read(groups: readonly RuleGroup[] | null, inputs: Inputs): Reading {
  const result = evaluate(groups, inputs.completed, inputs.next);
  return {
    now: verdict(evaluate(groups, inputs.completed, inputs.now)),
    next: verdict(result),
    result,
    lines:
      groups?.map((group) => ({
        now: verdict(evaluate([group], inputs.completed, inputs.now)),
        next: verdict(evaluate([group], inputs.completed, inputs.next)),
      })) ?? null,
  };
}

export interface Outlook {
  readonly verdict: Verdict;
  /** The verdict rests on passing what the student is taking now. */
  readonly ifPassed: boolean;
}

/**
 * Next term's verdict, marked when it differs from today's. Ticking "taking"
 * only ever adds a pass, so next term's is never the worse of the two.
 */
export function outlook(reading: LineReading): Outlook {
  return { verdict: reading.next, ifPassed: reading.now !== reading.next };
}

export interface Saved extends Standing {
  /** Ticks on courses this plan does not list. Written back as they are, never counted. */
  readonly unlisted: ReadonlyMap<string, Tick>;
}

/**
 * One key per department and not per plan, so a student's ticks carry over
 * when a new plan replaces the current one (Khalid, 2026-12-07), and never
 * reach another department's.
 */
export function savedKey(department: string): string {
  return `nahj:ticks:${department}`;
}

/**
 * What a browser hands back is untrusted: an older page wrote it, someone
 * edited it, or a new plan dropped a course. A tick on a course this plan does
 * not list is set aside rather than counted or thrown away: it is the
 * student's own record, and a later plan may list the course again. Anything
 * that is not a tick at all is dropped.
 */
export function parseSaved(raw: string | null, codes: ReadonlySet<string>): Saved {
  let value: unknown = null;
  try {
    value = raw === null ? null : JSON.parse(raw);
  } catch {
    value = null;
  }
  const { ticks, level } = (typeof value === "object" && value !== null ? value : {}) as {
    ticks?: unknown;
    level?: unknown;
  };

  const kept = new Map<string, Tick>();
  const unlisted = new Map<string, Tick>();
  if (typeof ticks === "object" && ticks !== null) {
    for (const [code, tick] of Object.entries(ticks)) {
      if (tick === "passed" || tick === "taking") (codes.has(code) ? kept : unlisted).set(code, tick);
    }
  }
  return {
    ticks: kept,
    level: typeof level === "number" && Number.isInteger(level) && level > 0 ? level : null,
    unlisted,
  };
}

export function serialiseSaved(saved: Saved): string {
  return JSON.stringify({ ticks: Object.fromEntries([...saved.unlisted, ...saved.ticks]), level: saved.level });
}
