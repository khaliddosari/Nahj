/**
 * Reading Banner's own prerequisite table: the one registration checks, so
 * the strongest source P1 can have.
 *
 * A course's page has two sections. "للدليل" holds the rules every student
 * registers under; "حسب البرنامج" holds any a programme adds. Each is either
 * a table, or a sentence saying there is nothing, and a section that is
 * neither is unreadable rather than empty.
 *
 * The table is a boolean expression one row at a time: a connector, any
 * opening brackets, one condition, any closing brackets. It is rewritten
 * into ANDed requirements of ORed options, the shape `evaluate()` reads,
 * and the rewrite is exact: (A and B) or C becomes (A or C) and (B or C).
 * What is never done is choosing an order for و and أو mixed without
 * brackets. Nothing on the page says which binds first, and a guess there
 * tells a student a rule is met when it is not.
 */
import { normaliseDigits } from "./prereq.js";
import { applyBannerRuling } from "./banner-rulings.js";
import { canonicalSubject } from "./subjects.js";
import { foldSourceText } from "./text.js";

export interface BannerCondition {
  readonly kind: "course" | "test";
  /** Canonical course code, or null when Banner's subject is one we cannot name. */
  readonly code: string | null;
  /** The subject as Banner prints it: a description such as علوم الحاسب, not a code. */
  readonly subject: string | null;
  readonly number: string | null;
  readonly level: string | null;
  /** Exactly as printed. */
  readonly minGrade: string | null;
  /**
   * The letter a printed minimum stands for, where one is known. A minimum
   * with no letter is a requirement of unknown strength, not a bare pass, and
   * must never be dropped or read as one.
   */
  readonly minGradeLetter: string | null;
  readonly test: string | null;
  readonly minScore: string | null;
}

export interface BannerGroup {
  /** ORed: any one satisfies the requirement. */
  readonly options: readonly BannerCondition[];
}

export interface BannerRuleSet {
  /**
   * rules: read into `groups`. none: the page states there are none, which
   * is Banner saying registration checks nothing. unreadable: kept for a
   * human, never read as none.
   */
  readonly state: "rules" | "none" | "unreadable";
  /** ANDed. Empty when the page states none, null when it could not be read. */
  readonly groups: readonly BannerGroup[] | null;
  /** The expression as the rows spell it, for whoever reviews it. */
  readonly expression: string;
  readonly warnings: readonly string[];
  /** Every row, in order, whatever the state. A reading given by a person is built from these. */
  readonly conditions: readonly BannerCondition[];
  /** Set when `groups` are a person's reading of a rule the parser refused, never when it read the rule itself. */
  readonly ruling: { readonly by: string; readonly on: string; readonly reading: string } | null;
}

export interface BannerPrerequisites {
  readonly catalog: BannerRuleSet;
  readonly programme: BannerRuleSet;
}

const CATALOG_HEADING = "المتطلبات السابقة للدليل";
const PROGRAMME_HEADING = "المتطلبات السابقة حسب البرنامج";
const NONE_SENTENCE = "لا توجد معلومات عن متطلبات سابقة";

// Banner names a subject by its description. Only descriptions seen in a real
// Banner response are mapped, the same rule the plan's alias map follows: one
// nobody has seen is kept with no code rather than guessed at.
//
// The value is the code Banner's own subject list gives that description, and
// it is turned into a canonical code by the same alias map every other source
// goes through, so this file holds no second opinion about what عال is.
const BANNER_SUBJECTS: Readonly<Record<string, string>> = {
  "علوم الحاسب": "عال",
  "نظم المعلومات": "نال",
  "تقنية المعلومات": "تال",
  "الرياضيات": "ريض",
  "إحصاء": "احص",
  "الفيزياء": "فيز",
  "محاسبة": "حسب",
  "التمويل والإستثمار": "مال",
  "تسويق": "تسق",
};

// Khalid, 2026-10-12: 60 is a D, which simply means passed. Every rule seen so
// far, 386 rows over 118 courses, asks for 60. This is his statement and not a
// university document, so no other number is translated on the strength of it.
const BANNER_GRADE_LETTERS: Readonly<Record<string, string>> = { "60": "D" };

const COLUMNS = {
  join: "و / أو",
  test: "الاختبار",
  score: "النتيجة",
  subject: "المادة",
  number: "رقم المقرر",
  level: "المرحلة",
  grade: "الدرجة",
} as const;

// A rule that still needs more than this many requirements after the repeats
// are removed is not one a person could read either, so it goes to a human.
const MAX_GROUPS = 64;
// Bounds the work of one rewrite step, before the repeats are removed.
const MAX_WORK = 20_000;

class TooLarge extends Error {}

function decode(text: string): string {
  return text
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec: string) => String.fromCodePoint(parseInt(dec, 10)))
    .replace(/&nbsp;/g, " ")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

function plain(html: string): string {
  return foldSourceText(decode(html.replace(/<[^>]*>/g, " ")))
    .replace(/\s+/g, " ")
    .trim();
}

function tagContents(html: string, tag: string): string[] {
  const pattern = new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)</${tag}>`, "gi");
  return [...html.matchAll(pattern)].map((match) => match[1]!);
}

/** The HTML between a section's heading and the next heading. */
function section(html: string, heading: string): string | null {
  for (const match of html.matchAll(/<h3\b[^>]*>([\s\S]*?)<\/h3>/gi)) {
    if (plain(match[1]!) !== heading) continue;
    const start = match.index! + match[0].length;
    const next = html.slice(start).search(/<h3\b/i);
    return next < 0 ? html.slice(start) : html.slice(start, start + next);
  }
  return null;
}

const unreadable = (
  expression: string,
  warning: string,
  conditions: readonly BannerCondition[] = [],
): BannerRuleSet => ({
  state: "unreadable",
  groups: null,
  expression,
  warnings: [warning],
  conditions,
  ruling: null,
});

type Node =
  | { readonly kind: "condition"; readonly condition: BannerCondition }
  | { readonly kind: "and" | "or"; readonly children: readonly Node[] };

type Token = "(" | ")" | "and" | "or" | BannerCondition;

/** Recursive descent over the row tokens; null when brackets or connectors do not hold together. */
function parseExpression(tokens: readonly Token[]): { node: Node } | { problem: string } {
  let at = 0;
  const operand = (): Node | string => {
    const token = tokens[at++];
    if (token === "(") {
      const inner = sequence();
      if (typeof inner === "string") return inner;
      if (tokens[at++] !== ")") return "a bracket is opened and never closed";
      return inner;
    }
    if (token === undefined || typeof token === "string") return "a condition is missing";
    return { kind: "condition", condition: token };
  };
  const sequence = (): Node | string => {
    const first = operand();
    if (typeof first === "string") return first;
    const children = [first];
    let joiner: "and" | "or" | null = null;
    while (tokens[at] === "and" || tokens[at] === "or") {
      const next = tokens[at++] as "and" | "or";
      if (joiner !== null && next !== joiner) return "و and أو mix without brackets";
      joiner = next;
      const child = operand();
      if (typeof child === "string") return child;
      children.push(child);
    }
    return joiner === null ? first : { kind: joiner, children };
  };
  const node = sequence();
  if (typeof node === "string") return { problem: node };
  if (at !== tokens.length) return { problem: "a bracket is closed that was never opened" };
  return { node };
}

const optionKey = (condition: BannerCondition): string =>
  [
    condition.kind,
    condition.code ?? `${condition.subject}|${condition.number}`,
    condition.level,
    condition.minGrade,
    condition.test,
    condition.minScore,
  ].join("\u0001");

/**
 * Removes what the rewrite repeats, and nothing else: an option listed twice in
 * one requirement, a requirement listed twice, and any requirement that holds
 * every option of another. That last one cannot fail while the smaller one
 * holds, so dropping it changes no student's answer. Options are compared as
 * printed, so CS1111 at 60 and CS1111 at 70 stay distinct.
 */
function simplify(groups: BannerCondition[][]): BannerCondition[][] {
  const tidy = groups.map((group) => {
    const seen = new Set<string>();
    return group.filter((option) => {
      const key = optionKey(option);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  });
  const keyed = tidy.map((group) => ({ group, keys: new Set(group.map(optionKey)) }));
  return keyed
    .filter(
      (entry, at) =>
        !keyed.some(
          (other, to) =>
            to !== at &&
            other.keys.size <= entry.keys.size &&
            [...other.keys].every((key) => entry.keys.has(key)) &&
            (other.keys.size < entry.keys.size || to < at),
        ),
    )
    .map((entry) => entry.group);
}

/** Exact conversion to ANDed requirements of ORed options. */
function requirements(node: Node): BannerCondition[][] {
  if (node.kind === "condition") return [[node.condition]];
  const parts = node.children.map(requirements);
  if (node.kind === "and") return simplify(parts.flat());
  return parts.reduce((left, right) => {
    if (left.length * right.length > MAX_WORK) throw new TooLarge(`${left.length * right.length} combinations`);
    return simplify(left.flatMap((a) => right.map((b) => [...a, ...b])));
  });
}

function spell(condition: BannerCondition): string {
  if (condition.kind === "test") return `${condition.test} ${condition.minScore ?? ""}`.trim();
  const course = condition.code ?? `${condition.subject} ${condition.number}`;
  return condition.minGrade ? `${course} (${condition.minGrade})` : course;
}

function readTable(table: string): BannerRuleSet {
  const headers = tagContents(tagContents(table, "thead")[0] ?? "", "th").map(plain);
  const index = Object.fromEntries(
    Object.entries(COLUMNS).map(([key, label]) => [key, headers.indexOf(label)]),
  ) as Record<keyof typeof COLUMNS, number>;
  const missing = Object.entries(index)
    .filter(([, position]) => position < 0)
    .map(([key]) => COLUMNS[key as keyof typeof COLUMNS]);
  const blanks = headers.flatMap((header, position) => (header === "" ? [position] : []));
  if (missing.length > 0 || blanks.length !== 2) {
    return unreadable(plain(table), `the table's columns are not the ones this reads: ${headers.join(" | ")}`);
  }
  const [open, close] = blanks as [number, number];

  const warnings: string[] = [];
  const tokens: Token[] = [];
  const spelled: string[] = [];
  const conditions: BannerCondition[] = [];
  const body = tagContents(table, "tbody")[0] ?? "";
  const rows = tagContents(body, "tr").map((row) => tagContents(row, "td").map(plain));
  if (rows.length === 0) return unreadable(plain(table), "the table has no rows");

  for (const [position, cells] of rows.entries()) {
    const cell = (column: number) => cells[column] ?? "";
    const join = cell(index.join);
    if (position === 0 && join !== "") return unreadable(plain(table), "the first row has a connector");
    if (position > 0) {
      const connector = join === "و" ? "and" : join === "أو" || join === "او" ? "or" : null;
      if (connector === null) return unreadable(plain(table), `row ${position + 1} has no و or أو`);
      tokens.push(connector);
      spelled.push(join);
    }

    const opening = cell(open);
    const closing = cell(close);
    if (/[^(\s]/.test(opening) || /[^)\s]/.test(closing)) {
      return unreadable(plain(table), `row ${position + 1} has something other than brackets in a bracket column`);
    }

    const subject = cell(index.subject) || null;
    const number = normaliseDigits(cell(index.number)) || null;
    const test = cell(index.test) || null;
    let condition: BannerCondition;
    if (subject !== null || number !== null) {
      const bannerCode = subject === null ? undefined : BANNER_SUBJECTS[subject];
      const prefix = bannerCode === undefined ? null : canonicalSubject(bannerCode);
      if (subject !== null && prefix === null) warnings.push(`no code is known for the subject ${subject}`);
      const minGrade = normaliseDigits(cell(index.grade)) || null;
      const minGradeLetter = minGrade === null ? null : (BANNER_GRADE_LETTERS[minGrade] ?? null);
      if (minGrade !== null && minGradeLetter === null) {
        const note = `no letter grade is known for a minimum of ${minGrade}`;
        if (!warnings.includes(note)) warnings.push(note);
      }
      condition = {
        kind: "course",
        code: prefix && number ? `${prefix}${number}` : null,
        subject,
        number,
        level: cell(index.level) || null,
        minGrade,
        minGradeLetter,
        test: null,
        minScore: null,
      };
    } else if (test !== null) {
      condition = {
        kind: "test",
        code: null,
        subject: null,
        number: null,
        level: null,
        minGrade: null,
        minGradeLetter: null,
        test,
        minScore: normaliseDigits(cell(index.score)) || null,
      };
    } else {
      return unreadable(plain(table), `row ${position + 1} names no course and no test`);
    }
    conditions.push(condition);

    const opens = (opening.match(/\(/g) ?? []).length;
    const closes = (closing.match(/\)/g) ?? []).length;
    for (let i = 0; i < opens; i++) tokens.push("(");
    tokens.push(condition);
    for (let i = 0; i < closes; i++) tokens.push(")");
    spelled.push(`${"(".repeat(opens)}${spell(condition)}${")".repeat(closes)}`);
  }

  const expression = spelled.join(" ");
  const parsed = parseExpression(tokens);
  if ("problem" in parsed) {
    return { ...unreadable(expression, parsed.problem, conditions), warnings: [parsed.problem, ...warnings] };
  }

  let groups: BannerCondition[][];
  try {
    groups = requirements(parsed.node);
  } catch (error) {
    if (!(error instanceof TooLarge)) throw error;
    return unreadable(expression, `the expression is too large to rewrite exactly (${error.message})`, conditions);
  }
  if (groups.length > MAX_GROUPS) {
    return unreadable(expression, `the expression expands to ${groups.length} requirements`, conditions);
  }
  return {
    state: "rules",
    groups: groups.map((options) => ({ options })),
    expression,
    warnings,
    conditions,
    ruling: null,
  };
}

function readSection(html: string, heading: string): BannerRuleSet {
  const content = section(html, heading);
  if (content === null) return unreadable("", `the page has no ${heading} section`);
  const tables = tagContents(content, "table");
  if (tables.length > 1) return unreadable(plain(content), "the section holds more than one table");
  if (tables.length === 1) return readTable(content);
  const text = plain(content).replace(/[.\s]+$/, "");
  if (text === NONE_SENTENCE) {
    return { state: "none", groups: [], expression: "", warnings: [], conditions: [], ruling: null };
  }
  return unreadable(text, "the section is neither a table nor the sentence that says there is none");
}

/**
 * `courseCode` is the canonical code of the course the page belongs to. It is
 * only used to look for a ruling on a rule the parser refused, so leaving it
 * out reads exactly what the page says and nothing more.
 */
export function parseBannerPrerequisites(html: string, courseCode?: string): BannerPrerequisites {
  const read = (heading: string) => {
    const rules = readSection(html, heading);
    return courseCode === undefined ? rules : applyBannerRuling(courseCode, rules);
  };
  return { catalog: read(CATALOG_HEADING), programme: read(PROGRAMME_HEADING) };
}
