/**
 * The prerequisite graph of one catalog, walked rather than evaluated.
 *
 * `evaluate()` answers whether one student may take one course. This answers
 * the questions asked before that one, which have no student in them and so
 * the same answer for everyone in a cohort: what has to come first, and what
 * is waiting on this.
 *
 * Read with the semantics `evaluate()` uses. Groups are ANDed, so the longest
 * of them sets the wait. A group's options and thresholds are ORed, so the
 * quickest way through it is the one that counts, and a threshold is a way
 * through with no course in it. `null` rules mean nobody has said, which is
 * not the same as saying there are none: a chain that runs into one is a
 * floor, and is marked as one rather than shown as exact.
 */
import type { RuleGroup } from "./eligibility.js";

export interface GraphCourse {
  readonly code: string;
  readonly groups: readonly RuleGroup[] | null;
}

export interface CoursePosition {
  readonly code: string;
  /**
   * The longest run of courses that must be passed one after another before
   * this one, earliest first. Empty when nothing has to come first, and
   * `null` when the course is on a cycle and so cannot be taken at all.
   */
  readonly chain: readonly string[] | null;
  /** The real chain may be longer: behind this course is a rule nobody has recorded. */
  readonly atLeast: boolean;
  /** This course, or one behind it, carries a rule flagged for review. */
  readonly unconfirmed: boolean;
  /** Courses whose rules name this one. */
  readonly requiredBy: readonly string[];
  /**
   * Courses that cannot be taken without this one, directly or through
   * others. A group counts only when this course is its sole way through.
   */
  readonly blocks: readonly string[];
  /** On a loop of rules that require each other, which is a source error. */
  readonly cyclic: boolean;
}

interface Route {
  readonly courses: readonly string[];
  readonly atLeast: boolean;
}

const byCode = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

function hasThreshold(group: RuleGroup): boolean {
  return (group.minCredits ?? null) !== null || (group.minLevel ?? null) !== null;
}

function reachable(start: Iterable<string>, edges: ReadonlyMap<string, readonly string[]>): Set<string> {
  const seen = new Set<string>();
  const queue = [...start];
  while (queue.length > 0) {
    const next = queue.pop()!;
    if (seen.has(next)) continue;
    seen.add(next);
    queue.push(...(edges.get(next) ?? []));
  }
  return seen;
}

export function walkPrerequisites(courses: readonly GraphCourse[]): Map<string, CoursePosition> {
  const rules = new Map(courses.map((entry) => [entry.code, entry.groups]));

  const dependsOn = new Map<string, string[]>();
  const requiredBy = new Map<string, Set<string>>();
  const soleWayInto = new Map<string, string[]>();
  const add = <T>(map: Map<string, T[]>, key: string, value: T) =>
    map.set(key, [...(map.get(key) ?? []), value]);
  for (const [code, groups] of rules) {
    for (const group of groups ?? []) {
      const options = group.options ?? [];
      for (const option of options) {
        add(dependsOn, code, option);
        requiredBy.set(option, (requiredBy.get(option) ?? new Set()).add(code));
      }
      if (options.length === 1 && !hasThreshold(group)) add(soleWayInto, options[0]!, code);
    }
  }

  const behind = new Map<string, Set<string>>();
  for (const code of rules.keys()) behind.set(code, reachable(dependsOn.get(code) ?? [], dependsOn));
  const cyclic = (code: string): boolean => behind.get(code)?.has(code) ?? false;
  const flagged = (code: string): boolean =>
    (rules.get(code) ?? []).some((group) => group.needsReview === true);

  // Exact routes before floors, then a fixed order, so equal choices never
  // depend on the order the courses arrived in.
  const fewer = (a: Route, b: Route): number =>
    a.courses.length - b.courses.length ||
    Number(a.atLeast) - Number(b.atLeast) ||
    byCode(a.courses.join(","), b.courses.join(","));
  const more = (a: Route, b: Route): number =>
    b.courses.length - a.courses.length ||
    Number(a.atLeast) - Number(b.atLeast) ||
    byCode(a.courses.join(","), b.courses.join(","));

  const routes = new Map<string, Route>();
  // Never entered for a course on a cycle, which is what keeps this finite:
  // a course off every cycle cannot reach itself.
  const routeTo = (code: string): Route => {
    const known = routes.get(code);
    if (known) return known;

    const groups = rules.get(code) ?? null;
    let route: Route;
    if (groups === null) {
      route = { courses: [], atLeast: true };
    } else {
      const through = groups.map((group): Route => {
        if (hasThreshold(group)) return { courses: [], atLeast: false };
        const options = group.options ?? [];
        if (options.length === 0) return { courses: [], atLeast: true };
        return options
          .map((option): Route => {
            if (cyclic(option)) return { courses: [option], atLeast: true };
            const before = routeTo(option);
            return { courses: [...before.courses, option], atLeast: before.atLeast };
          })
          .sort(fewer)[0]!;
      });
      const longest = [...through].sort(more)[0] ?? { courses: [], atLeast: false };
      route = { courses: longest.courses, atLeast: through.some((entry) => entry.atLeast) };
    }
    routes.set(code, route);
    return route;
  };

  const walk = new Map<string, CoursePosition>();
  for (const code of rules.keys()) {
    const onCycle = cyclic(code);
    const route = onCycle ? null : routeTo(code);
    walk.set(code, {
      code,
      chain: route ? route.courses : null,
      atLeast: route ? route.atLeast : true,
      unconfirmed: flagged(code) || [...behind.get(code)!].some(flagged),
      requiredBy: [...(requiredBy.get(code) ?? [])].sort(byCode),
      blocks: [...reachable(soleWayInto.get(code) ?? [], soleWayInto)]
        .filter((entry) => entry !== code)
        .sort(byCode),
      cyclic: onCycle,
    });
  }
  return walk;
}
