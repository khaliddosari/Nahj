/**
 * Reconstructing the plan table from a PDF's text geometry.
 *
 * Banner emits the study plan as two independent four-column tables sitting
 * side by side on every page, and a PDF carries no table structure at all:
 * what survives is a bag of strings with coordinates, ordered by font run
 * rather than by row. Everything below is pure arithmetic over those
 * coordinates, which is why it lives here and not in the pipeline. Feeding
 * it means reading a PDF; testing it does not.
 *
 * Three rules matter, all three learned from the real document.
 *
 * A block is delimited by its own column header, not by its label. Every
 * block repeats the م / رمز المقرر / اسم المقرر / الوحدات row, and the two
 * tables do not stay in step: on page 1 the right table starts blocks at
 * y 598, 503, 407 while the left starts at 598, 516, 448. Keying off the
 * labels instead misses every block whose label is not a level, which is all
 * of the elective and university-requirement blocks, and silently feeds
 * their rows to whichever block was open.
 *
 * Columns are found, never assumed. The header row states where every column
 * is, so a page that shifts by a few points still parses, and a page whose
 * header cannot be read yields nothing rather than a plausible misreading.
 *
 * Arabic titles are right-aligned, so a title's left edge moves with its
 * length while no other column's does. Assigning a cell to the nearest
 * column centre therefore drifts a long title into the credits column.
 * Cells are assigned by their right edge instead, which is the edge that
 * stays put.
 */

import { type Cell, clusterRows, type PositionedText, toCells } from "./geometry.js";
import { normaliseDigits } from "./prereq.js";
import { courseCode } from "./subjects.js";

export type { PositionedText };

export interface PlanCourse {
  readonly serial: number | null;
  readonly rawCode: string;
  /** Canonical code, or null when the subject is not in the alias map. */
  readonly code: string | null;
  readonly titleAr: string;
  readonly credits: number | null;
}

export interface PlanBlock {
  /**
   * The block label exactly as printed: 'ف١' for a level, and otherwise the
   * requirement group's own name, such as 'اختياري-الأمن السيبراني' or
   * 'متطلب جامعي اجباري'. Empty when the block header carried no label,
   * which also raises a warning.
   */
  readonly label: string;
  /** Level, when the label is ف followed by a number. Null otherwise. */
  readonly level: number | null;
  /** المقررات المطلوبة: how many of the listed courses the block requires. */
  readonly requiredCourses: number | null;
  /** الوحدات المطلوبة: how many credits those required courses carry. */
  readonly requiredCredits: number | null;
  /**
   * Whether the block requires everything it lists.
   *
   * 'all' is a level: three courses listed, three required. 'choose' is an
   * elective pool, and the document states the choice outright: five courses
   * listed above a header reading المقررات المطلوبة ١, الوحدات المطلوبة ٣.
   * That is elective_pool.choose_count and min_credits in migration 003,
   * read off the page rather than inferred. 'unknown' means the header did
   * not state its totals, so neither reading is safe.
   */
  readonly selection: "all" | "choose" | "unknown";
  readonly courses: readonly PlanCourse[];
  readonly warnings: readonly string[];
}

/**
 * The page header, which says which programme everything below it belongs to.
 *
 * The report puts six programmes in one file (bachelor and تجسير for each of
 * CS, IS and IT), so without this a course row does not know which plan it is
 * part of.
 */
export interface PlanHeader {
  /** The programme code the report prints, e.g. 'بكا-عال حاسب'. */
  readonly programCode: string;
  readonly programNameAr: string;
  readonly collegeNameAr: string;
  /**
   * The Hijri year the report's term heading prints: which edition of the plan
   * this is, never a student's admission year. Read off the page, never
   * inferred from a clock.
   */
  readonly statedYear: number | null;
  readonly totalCourses: number | null;
  readonly totalCredits: number | null;
}

const COLUMN_LABELS = ["م", "رمز المقرر", "اسم المقرر", "الوحدات"] as const;
const CODE_COLUMN_LABEL = "رمز المقرر";
const COURSES_LABEL = "المقررات";
const CREDITS_LABEL = "الوحدات";
const REQUIRED_LABEL = "المطلوبة";
const BLOCK_LABEL_RE = /^ف(\d{1,2})$/;
const CODE_RE = /^([A-Za-z]{2,4}|[ء-ي]{2,6})(\d{3,4})$/;
const INTEGER_RE = /^\d{1,3}$/;

// Course rows sit 13.5pt apart, so anything under that groups a row without
// merging two.
const ROW_TOLERANCE = 4;
// The block header sits in the 30pt of clear space above its column header.
// Course rows never fall inside it, because a block always opens with its
// header rather than continuing straight on from the block above.
const HEADER_BAND = 30;
// Half a column of slack, so a cell sitting just outside a header label
// still lands in that table rather than in no table at all.
const TABLE_MARGIN = 12;

interface Table {
  /** Right edges of the four columns, in the order of COLUMN_LABELS. */
  readonly anchors: readonly number[];
  readonly left: number;
  readonly right: number;
}

/**
 * Split a header row into tables. The four labels repeat in a fixed
 * right-to-left order, so each consecutive run of four is one table. A run
 * that does not match the expected sequence is dropped rather than guessed.
 */
function tablesFrom(headerRow: readonly Cell[]): Table[] {
  const labels: readonly string[] = COLUMN_LABELS;
  const labelled = headerRow.filter((cell) => labels.includes(cell.text));
  const out: Table[] = [];
  for (let i = 0; i + COLUMN_LABELS.length <= labelled.length; i += COLUMN_LABELS.length) {
    const run = labelled.slice(i, i + COLUMN_LABELS.length);
    if (!run.every((cell, index) => cell.text === COLUMN_LABELS[index])) continue;
    out.push({
      anchors: run.map((cell) => cell.right),
      left: run[COLUMN_LABELS.length - 1]!.x - TABLE_MARGIN,
      right: run[0]!.right + TABLE_MARGIN,
    });
  }
  return out;
}

function inTable(cell: Cell, table: Table): boolean {
  return cell.x >= table.left && cell.x <= table.right;
}

function columnOf(cell: Cell, table: Table): number {
  let best = 0;
  let bestDistance = Number.POSITIVE_INFINITY;
  table.anchors.forEach((anchor, index) => {
    const distance = Math.abs(cell.right - anchor);
    if (distance < bestDistance) {
      bestDistance = distance;
      best = index;
    }
  });
  return best;
}

function integer(text: string): number | null {
  const value = normaliseDigits(text);
  return INTEGER_RE.test(value) ? parseInt(value, 10) : null;
}

function isCodeShaped(text: string): boolean {
  return CODE_RE.test(normaliseDigits(text).replace(/\s+/g, ""));
}

function toCourse(cells: readonly Cell[], table: Table): PlanCourse | null {
  const columns: Cell[][] = COLUMN_LABELS.map(() => []);
  for (const cell of cells) columns[columnOf(cell, table)]!.push(cell);

  const codeCell = columns[1]![0];
  if (!codeCell) return null;
  const match = CODE_RE.exec(normaliseDigits(codeCell.text).replace(/\s+/g, ""));
  if (!match) return null;

  const serialCell = columns[0]![0];
  const creditsCell = columns[3]![0];
  return {
    serial: serialCell ? integer(serialCell.text) : null,
    rawCode: codeCell.text,
    code: courseCode(match[1]!, match[2]!),
    titleAr: columns[2]!.map((cell) => cell.text).join(" ").trim(),
    credits: creditsCell ? integer(creditsCell.text) : null,
  };
}

const PROGRAM_LABEL = "البرنامج";
const DEPARTMENT_LABEL = "القسم";
const TOTAL_COURSES_LABEL = "إجمالي مقررات البرنامج";
const TOTAL_CREDITS_LABEL = "إجمالي وحدات البرنامج";
const TERM_RE = /الفصل\s+الدراسي.*?(\d{4})\s*$/;

/**
 * Read the programme header off a page. Values sit to the left of their
 * label, because the page is right to left, so each label takes the nearest
 * cell on its left within the same row.
 */
export function readPlanHeader(items: readonly PositionedText[]): PlanHeader | null {
  const cells = toCells(items);
  const rows = clusterRows(cells, ROW_TOLERANCE);

  const valueLeftOf = (label: string): string => {
    for (const row of rows) {
      const index = row.findIndex((cell) => cell.text === label);
      if (index < 0) continue;
      // Rows are sorted x descending, so the next entry is the one to the left.
      const value = row[index + 1];
      if (value) return value.text;
    }
    return "";
  };

  const programCode = valueLeftOf(PROGRAM_LABEL);
  if (!programCode) return null;

  const term = cells.map((cell) => normaliseDigits(cell.text)).find((text) => TERM_RE.test(text));
  const totals = rows.find((row) => row.some((cell) => cell.text === TOTAL_CREDITS_LABEL));
  // The two totals sit on the row below their labels, each under its own.
  const totalsRow = totals ? rows[rows.indexOf(totals) + 1] : undefined;
  const numberUnder = (label: string): number | null => {
    if (!totals || !totalsRow) return null;
    const anchor = totals.find((cell) => cell.text === label);
    if (!anchor) return null;
    let best: number | null = null;
    let bestDistance = Number.POSITIVE_INFINITY;
    for (const cell of totalsRow) {
      const value = parseInt(normaliseDigits(cell.text), 10);
      if (Number.isNaN(value)) continue;
      const distance = Math.abs(cell.x - anchor.x);
      if (distance < bestDistance) {
        bestDistance = distance;
        best = value;
      }
    }
    return best;
  };

  return {
    programCode,
    programNameAr: valueLeftOf(DEPARTMENT_LABEL),
    collegeNameAr: rows[0]?.[0]?.text ?? "",
    statedYear: term ? parseInt(TERM_RE.exec(term)![1]!, 10) : null,
    totalCourses: numberUnder(TOTAL_COURSES_LABEL),
    totalCredits: numberUnder(TOTAL_CREDITS_LABEL),
  };
}

interface BlockHeader {
  readonly label: string;
  readonly level: number | null;
  readonly requiredCourses: number | null;
  readonly requiredCredits: number | null;
}

/**
 * Read the block header sitting above a column header. It carries the
 * block's name and the two totals it claims, which are the only independent
 * check the document offers: المقررات المطلوبة and الوحدات المطلوبة, each
 * with its number beneath it.
 */
function readBlockHeader(headerY: number, table: Table, cells: readonly Cell[]): BlockHeader {
  const band = cells.filter(
    (cell) => inTable(cell, table) && cell.y > headerY + ROW_TOLERANCE && cell.y <= headerY + HEADER_BAND,
  );

  const coursesLabel = band.find((cell) => cell.text === COURSES_LABEL);
  const creditsLabel = band.find((cell) => cell.text === CREDITS_LABEL);

  let requiredCourses: number | null = null;
  let requiredCredits: number | null = null;
  if (coursesLabel && creditsLabel) {
    for (const cell of band) {
      const value = integer(cell.text);
      if (value == null) continue;
      if (Math.abs(cell.x - coursesLabel.x) <= Math.abs(cell.x - creditsLabel.x)) {
        requiredCourses ??= value;
      } else {
        requiredCredits ??= value;
      }
    }
  }

  // Whatever is left once the structural words, the totals and anything
  // code-shaped are removed is the block's own name. Rightmost wins, because
  // the label is right-aligned at the head of its table.
  const structural = [COURSES_LABEL, CREDITS_LABEL, REQUIRED_LABEL];
  const label =
    band
      .filter(
        (cell) =>
          !structural.includes(cell.text) && integer(cell.text) == null && !isCodeShaped(cell.text),
      )
      .sort((a, b) => b.x - a.x)[0]?.text ?? "";

  const levelMatch = BLOCK_LABEL_RE.exec(normaliseDigits(label));
  return {
    label,
    level: levelMatch ? parseInt(levelMatch[1]!, 10) : null,
    requiredCourses,
    requiredCredits,
  };
}

function selectionOf(header: BlockHeader, courses: readonly PlanCourse[]): PlanBlock["selection"] {
  if (header.requiredCourses == null) return "unknown";
  return header.requiredCourses < courses.length ? "choose" : "all";
}

/**
 * The stated totals are the only independent check the document offers, so
 * they are checked against the rows in the way each kind of block warrants.
 *
 * A block that lists fewer rows than it requires has lost rows, which is a
 * parser failure and always a warning. A block that lists more is an
 * elective pool, and its credits are the credits of the choice rather than
 * of the list, so only the impossible case is worth flagging: a choice that
 * costs more credits than every listed course put together.
 */
function reconcile(
  header: BlockHeader,
  courses: readonly PlanCourse[],
  selection: PlanBlock["selection"],
): string[] {
  const warnings: string[] = [];
  if (!header.label) warnings.push("block header carried no label");
  if (header.requiredCourses != null && header.requiredCourses > courses.length) {
    warnings.push(
      `block requires ${header.requiredCourses} courses, only ${courses.length} rows parsed`,
    );
  }
  if (header.requiredCredits == null) return warnings;

  if (courses.some((course) => course.credits == null)) {
    warnings.push("a row has no credits, so the credits total cannot be checked");
    return warnings;
  }
  const sum = courses.reduce((total, course) => total + (course.credits ?? 0), 0);
  if (selection === "all" && sum !== header.requiredCredits) {
    warnings.push(`block requires ${header.requiredCredits} credits, rows sum to ${sum}`);
  }
  if (selection === "choose" && header.requiredCredits > sum) {
    warnings.push(
      `block requires ${header.requiredCredits} credits, but its ${courses.length} rows only offer ${sum}`,
    );
  }
  return warnings;
}

/**
 * Parse one page of a plan PDF into its blocks, ordered right to left across
 * the page and top to bottom within a table. A page with no readable column
 * header returns nothing: there is no safe way to guess where the columns
 * were.
 */
export function parsePlanPage(items: readonly PositionedText[]): PlanBlock[] {
  const cells = toCells(items);
  const rows = clusterRows(cells, ROW_TOLERANCE);

  const headerRows = rows.filter((row) => row.some((cell) => cell.text === CODE_COLUMN_LABEL));
  if (headerRows.length === 0) return [];

  // Any header row states the geometry; the widest one is the safest to read
  // it from, since a row is only complete when both tables start together.
  const widest = headerRows.reduce((best, row) =>
    row.filter((cell) => (COLUMN_LABELS as readonly string[]).includes(cell.text)).length >
    best.filter((cell) => (COLUMN_LABELS as readonly string[]).includes(cell.text)).length
      ? row
      : best,
  );
  const tables = tablesFrom(widest);
  if (tables.length === 0) return [];

  const out: PlanBlock[] = [];
  for (const table of tables) {
    // The two tables do not start their blocks at the same heights, so each
    // one is sliced on its own column headers.
    const boundaries = headerRows
      .filter((row) => row.some((cell) => cell.text === CODE_COLUMN_LABEL && inTable(cell, table)))
      .map((row) => row[0]!.y)
      .sort((a, b) => b - a);

    boundaries.forEach((headerY, index) => {
      const floor = boundaries[index + 1] ?? Number.NEGATIVE_INFINITY;
      const header = readBlockHeader(headerY, table, cells);
      const courses = rows
        .filter((row) => row[0]!.y < headerY - ROW_TOLERANCE && row[0]!.y > floor)
        .map((row) => toCourse(row.filter((cell) => inTable(cell, table)), table))
        .filter((course): course is PlanCourse => course !== null);

      const selection = selectionOf(header, courses);
      out.push({
        label: header.label,
        level: header.level,
        requiredCourses: header.requiredCourses,
        requiredCredits: header.requiredCredits,
        selection,
        courses,
        warnings: reconcile(header, courses, selection),
      });
    });
  }
  return out;
}
