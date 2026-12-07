/**
 * Turning parsed syllabus courses into prerequisite_group and
 * prerequisite_option rows.
 *
 * The rule this module exists for is the one P1 turns on. In the parsed
 * shape, "this course has no prerequisites" is an empty list and "nobody
 * recorded any" is null, and `evaluate` treats them differently on purpose.
 * In the database both would be the same thing: no rows. So an unknown is
 * written as a group that carries no options, no credit threshold and no
 * level threshold, and `needs_review = true`. Nothing about it can be
 * satisfied, so a course whose prerequisites were never recorded can never
 * be reported as one a student is eligible for, and it sits in the review
 * queue until someone looks.
 *
 * A prerequisite that resolves to no course is recorded exactly as the
 * document states it and flagged. The transit syllabi require CS 393, which
 * that document never describes, and the nearest real course is CS 392. The
 * flag is the fix; changing the 3 to a 2 would be a guess written into the
 * one table that must never contain one.
 */

import { type BannerCondition, type BannerPrerequisites, type BannerRuleSet } from "./banner-prereq.js";
import { type PrereqGroup, parsePrerequisites } from "./prereq.js";
import { type ScheduleCourse } from "./schedule.js";
import { foldSearchText } from "./search.js";
import { type SyllabusCourse } from "./syllabus.js";

/** Mirrors the `prereq_kind` enum in migration 003. */
export type PrerequisiteKind = "prerequisite" | "corequisite" | "concurrent";

export interface PrerequisiteOptionDraft {
  readonly requiresCourseCode: string;
  readonly minGrade: string | null;
}

export interface PrerequisiteGroupDraft {
  readonly courseCode: string;
  readonly kind: PrerequisiteKind;
  readonly minCompletedCredits: number | null;
  readonly minLevel: number | null;
  /** The original text, whenever a human will need it to resolve the row. */
  readonly noteAr: string | null;
  readonly needsReview: boolean;
  readonly options: readonly PrerequisiteOptionDraft[];
}

export interface PrerequisiteDraft {
  readonly groups: readonly PrerequisiteGroupDraft[];
  readonly warnings: readonly string[];
}

const UNRECORDED_NOTE = "prerequisites were never recorded for this course";

function toOptions(group: PrereqGroup): PrerequisiteOptionDraft[] {
  // min_grade exists on the row but PrereqGroup cannot express one: a cell
  // carrying a grade qualifier is sent to review by the parser instead.
  return group.options.map((code) => ({ requiresCourseCode: code, minGrade: null }));
}

function groupsFor(
  course: { code: string | null; rawCode: string },
  kind: PrerequisiteKind,
  parsed: ReturnType<typeof parsePrerequisites>,
  dangling: readonly string[],
): PrerequisiteGroupDraft[] {
  const out: PrerequisiteGroupDraft[] = [];

  for (const group of parsed.groups) {
    const broken = group.options.filter((code) => dangling.includes(code));
    out.push({
      courseCode: course.code!,
      kind,
      minCompletedCredits: group.minCredits,
      minLevel: group.minLevel,
      noteAr:
        broken.length > 0
          ? `${broken.join(", ")} is required but described nowhere in the source`
          : null,
      needsReview: broken.length > 0,
      options: toOptions(group),
    });
  }

  if (parsed.unparsed !== null) {
    out.push({
      courseCode: course.code!,
      kind,
      minCompletedCredits: null,
      minLevel: null,
      noteAr: parsed.unparsed,
      needsReview: true,
      options: [],
    });
  }

  return out;
}

export function normaliseSyllabus(courses: readonly SyllabusCourse[]): PrerequisiteDraft {
  const groups: PrerequisiteGroupDraft[] = [];
  const warnings: string[] = [];

  for (const course of courses) {
    if (!course.code) {
      warnings.push(`skipped '${course.rawCode}', which is not a resolvable course code`);
      continue;
    }

    if (course.prerequisites === null) {
      groups.push({
        courseCode: course.code,
        kind: "prerequisite",
        minCompletedCredits: null,
        minLevel: null,
        noteAr: UNRECORDED_NOTE,
        needsReview: true,
        options: [],
      });
    } else {
      groups.push(
        ...groupsFor(course, "prerequisite", course.prerequisites, course.danglingPrerequisites),
      );
    }

    if (course.corequisitesRaw) {
      groups.push(
        ...groupsFor(
          course,
          "corequisite",
          parsePrerequisites(course.corequisitesRaw),
          course.danglingPrerequisites,
        ),
      );
    }
  }

  return { groups, warnings };
}

/**
 * The schedule sheet reaching the same tables.
 *
 * Its dangling list is per sheet rather than per course, because the sheet is
 * one document and a requirement either names a row in it or does not. The
 * 1447 sheet has none: 69 requirements, every one resolving.
 */
export function normaliseSchedule(
  courses: readonly ScheduleCourse[],
  dangling: readonly string[] = [],
): PrerequisiteDraft {
  const groups: PrerequisiteGroupDraft[] = [];
  const warnings: string[] = [];

  for (const course of courses) {
    if (!course.code) {
      warnings.push(`skipped '${course.rawCode}', which is not a resolvable course code`);
      continue;
    }
    if (course.prerequisites === null) {
      groups.push({
        courseCode: course.code,
        kind: "prerequisite",
        minCompletedCredits: null,
        minLevel: null,
        noteAr: UNRECORDED_NOTE,
        needsReview: true,
        options: [],
      });
      continue;
    }
    groups.push(
      ...groupsFor(
        { code: course.code, rawCode: course.rawCode },
        "prerequisite",
        course.prerequisites,
        dangling,
      ),
    );
  }

  return { groups, warnings };
}

export interface BannerCourseRules {
  readonly courseCode: string;
  readonly rules: BannerPrerequisites;
}

export interface BannerPrerequisiteDraft extends PrerequisiteDraft {
  /**
   * Every course of this catalog the capture states rules for, "none"
   * included, so an import replaces what an older source said about it even
   * where Banner writes no group.
   */
  readonly covered: readonly string[];
  /** Old numbers read as the plan's course of the same name, where a requirement offered no number of the plan. */
  readonly renumbered: readonly Renumbering[];
}

export interface Renumbering {
  readonly courseCode: string;
  readonly from: string;
  readonly to: string;
}

/**
 * Khalid's ruling of 2026-12-07: an old number under the same name as a course
 * of the plan is that course. The subject has to match too, and only one course
 * of the plan may carry the name, since two departments each have a ندوة.
 */
function sameNameIn(
  catalogCourses: ReadonlySet<string>,
  titles: ReadonlyMap<string, string | null>,
): (code: string) => string | null {
  const keyOf = (code: string) => {
    const name = foldSearchText(titles.get(code));
    return name === "" ? null : `${code.replace(/\d+$/, "")}|${name}`;
  };
  const held = new Map<string, string | null>();
  for (const code of catalogCourses) {
    const key = keyOf(code);
    if (key !== null) held.set(key, held.has(key) ? null : code);
  }
  return (code) => {
    const key = catalogCourses.has(code) ? null : keyOf(code);
    return key === null ? null : (held.get(key) ?? null);
  };
}

// The notes are shown to students as they are, so they are in Arabic.
const HELD_NOTE = "قيد التحقق: مصدر آخر لا يتفق مع بانر في متطلبات هذا المقرر";

function conditionProblem(condition: BannerCondition): string | null {
  if (condition.kind === "test") {
    return `اختبار ${condition.test ?? "غير مسمى"} بدرجة ${condition.minScore ?? "غير مذكورة"}، ولا يمكن التحقق منه هنا`;
  }
  if (condition.code === null) {
    return `${[condition.subject, condition.number].filter(Boolean).join(" ")}، مادة لا يُعرف رمزها هنا`;
  }
  if (condition.minGrade !== null && condition.minGradeLetter === null) {
    return `حد أدنى ${condition.minGrade} في ${condition.code}، ولا يُعرف التقدير المقابل له`;
  }
  return null;
}

function bannerGroups(
  courseCode: string,
  set: BannerRuleSet,
  catalogCourses: ReadonlySet<string>,
  fromProgramme: boolean,
  successorOf: (code: string) => string | null,
  renumbered: Renumbering[],
): PrerequisiteGroupDraft[] {
  if (set.state === "none") return [];
  if (set.state === "unreadable" || set.groups === null) {
    return [
      {
        courseCode,
        kind: "prerequisite",
        minCompletedCredits: null,
        minLevel: null,
        noteAr: `تعذّرت قراءة قاعدة بانر: ${set.expression}`,
        needsReview: true,
        options: [],
      },
    ];
  }

  // Never the ruling's author: the site names nobody.
  const reading = set.ruling
    ? `قراءة بشرية بتاريخ ${set.ruling.on}، لأن بانر يجمع «و» و«أو» هنا بلا أقواس`
    : null;

  const asked = set.groups.map((group) => new Set(group.options.map((option) => option.code)));
  return set.groups.map((group, index) => {
    const problems: string[] = [];
    if (fromProgramme) problems.push("قاعدة يضيفها بانر لبعض البرامج، والصفحة لا تذكر أيها");
    for (const condition of group.options) {
      const problem = conditionProblem(condition);
      if (problem) problems.push(problem);
    }
    const codes = group.options.map((option) => option.code).filter((code): code is string => code !== null);
    const offered = new Set(codes.filter((code) => catalogCourses.has(code)));
    const renamed: string[] = [];
    const options = new Map<string, PrerequisiteOptionDraft>();
    for (const option of group.options) {
      if (option.kind !== "course" || option.code === null) continue;
      let code = option.code;
      const successor = successorOf(code);
      if (successor !== null && successor !== courseCode) {
        if (offered.has(successor)) continue;
        // Never where it would loosen the rule: beside a number the plan already
        // holds, or into a course another requirement of the rule asks for. On
        // IS1497 that would leave IS1290 standing in for the seminar.
        if (offered.size === 0 && !asked.some((codes, i) => i !== index && codes.has(successor))) {
          renumbered.push({ courseCode, from: code, to: successor });
          renamed.push(`يذكر بانر ${code}، وعُرض بدلاً منه ${successor} لأن اسم المقررين واحد`);
          code = successor;
        }
      }
      if (!options.has(code)) {
        options.set(code, { requiresCourseCode: code, minGrade: option.minGradeLetter ?? option.minGrade });
      }
    }
    if (![...options.keys()].some((code) => catalogCourses.has(code))) {
      problems.push(
        `لا يحقق هذا الشرط كما كُتب أي مقرر في هذه الخطة، فبانر لا يذكر إلا ${codes.join("، ") || "ما لم يُعرف رمزه"}`,
      );
    }
    const notes = [reading, ...problems, ...renamed].filter((note): note is string => note !== null);

    return {
      courseCode,
      kind: "prerequisite",
      minCompletedCredits: null,
      minLevel: null,
      noteAr: notes.length > 0 ? notes.join("؛ ") : null,
      needsReview: problems.length > 0,
      options: [...options.values()],
    };
  });
}

/**
 * Banner's own table reaching the same tables, for one catalog.
 *
 * The table is per course rather than per cohort, so the caller passes the
 * same parsed capture for every catalog and this keeps the courses that
 * catalog holds. Each requirement is then checked against the catalog's own
 * courses: Banner still names old plans' numbers. `titles` is how one of those
 * is recognised as a course of this plan under the same name, and without it
 * none is. A requirement that still offers no course of the plan cannot be met
 * by its students as written, whatever registration does behind it, so it is
 * flagged and never trusted. "None" writes no group, which is the source
 * saying so; anything Banner printed that cannot be checked here is flagged
 * rather than dropped. A course `onHold` also gets a flagged requirement
 * nothing meets, whatever Banner says of it.
 */
export function normaliseBannerPrerequisites(
  courses: readonly BannerCourseRules[],
  catalogCourses: ReadonlySet<string>,
  titles: ReadonlyMap<string, string | null> = new Map(),
  onHold: ReadonlySet<string> = new Set(),
): BannerPrerequisiteDraft {
  const groups: PrerequisiteGroupDraft[] = [];
  const covered: string[] = [];
  const renumbered: Renumbering[] = [];
  const successorOf = sameNameIn(catalogCourses, titles);
  for (const { courseCode, rules } of courses) {
    if (!catalogCourses.has(courseCode)) continue;
    covered.push(courseCode);
    groups.push(
      ...bannerGroups(courseCode, rules.catalog, catalogCourses, false, successorOf, renumbered),
      ...bannerGroups(courseCode, rules.programme, catalogCourses, true, successorOf, renumbered),
    );
    if (onHold.has(courseCode)) {
      groups.push({
        courseCode,
        kind: "prerequisite",
        minCompletedCredits: null,
        minLevel: null,
        noteAr: HELD_NOTE,
        needsReview: true,
        options: [],
      });
    }
  }
  return { groups, warnings: [], covered, renumbered };
}
