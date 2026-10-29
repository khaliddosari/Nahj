/**
 * Banner's section listing for a term, read into sections.
 *
 * The raw listing carries each instructor's Banner id and email address.
 * Nahj has no use for either and must not hold them, so `stripStaffIdentifiers`
 * runs before anything is stored, and the normaliser below never reads those
 * fields at all: a name is the only thing taken from an instructor, and it is
 * taken as printed. Whether a name is a person Nahj already knows is a ruling
 * for a human, not something to settle here.
 */
import { RejectionLog, type BannerRejection } from "./banner-catalog.js";
import { normaliseDigits } from "./prereq.js";
import { bannerSubject } from "./subjects.js";
import { tidyText } from "./text.js";

export interface BannerMeetingDraft {
  /** Banner's day letters, Sunday first: U M T W R F S. Empty when no day is stated. */
  readonly days: string | null;
  /** HH:MM. */
  readonly beginTime: string | null;
  readonly endTime: string | null;
  readonly building: string | null;
  readonly room: string | null;
  readonly meetingType: string | null;
}

export interface BannerSectionDraft {
  readonly term: string;
  readonly crn: string;
  readonly courseCode: string;
  readonly bannerSubject: string;
  readonly sectionNumber: string | null;
  /** As printed. */
  readonly campus: string | null;
  /** Read from the campus name, which is the only place Banner writes it. */
  readonly gender: "male" | "female" | null;
  readonly seatsCapacity: number | null;
  readonly seatsTaken: number | null;
  readonly seatsAvailable: number | null;
  readonly status: "open" | "closed" | null;
  /** Every name Banner lists, primary first, as printed. Never matched to a person here. */
  readonly instructorRaw: string | null;
  readonly meetings: readonly BannerMeetingDraft[];
}

export interface BannerSectionsDraft {
  readonly sections: readonly BannerSectionDraft[];
  readonly rejected: readonly BannerRejection[];
  readonly warnings: readonly string[];
  /** Sections whose capacity is a "no limit set" marker, so no capacity is stored. */
  readonly placeholderCapacities: number;
}

type Row = Record<string, unknown>;

const isRow = (value: unknown): value is Row => typeof value === "object" && value !== null && !Array.isArray(value);
const text = (value: unknown): string | null => (typeof value === "string" && value.trim() !== "" ? value.trim() : null);
const count = (value: unknown): number | null => (typeof value === "number" && Number.isFinite(value) ? value : null);

// 906 lecture sections in the first capture state a capacity of exactly 1000,
// 5000 or 9999. Those mark "no limit set", and showing a student 9999 seats
// would be a lie. Nothing real is that large, and the three markers are all at
// or above this.
const PLACEHOLDER_CAPACITY = 1000;

const STAFF_IDENTIFIERS: ReadonlySet<string> = new Set(["bannerId", "emailAddress"]);

/** A copy of the capture with every instructor's Banner id and email address removed, wherever they sit. */
export function stripStaffIdentifiers<T>(value: T): T {
  if (Array.isArray(value)) return value.map((item) => stripStaffIdentifiers(item)) as T;
  if (isRow(value)) {
    return Object.fromEntries(
      Object.entries(value)
        .filter(([key]) => !STAFF_IDENTIFIERS.has(key))
        .map(([key, item]) => [key, stripStaffIdentifiers(item)]),
    ) as T;
  }
  return value;
}

const DAYS = [
  ["sunday", "U"],
  ["monday", "M"],
  ["tuesday", "T"],
  ["wednesday", "W"],
  ["thursday", "R"],
  ["friday", "F"],
  ["saturday", "S"],
] as const;

const clock = (value: unknown): string | null => {
  const match = typeof value === "string" ? /^([01]\d|2[0-3])([0-5]\d)$/.exec(value) : null;
  return match ? `${match[1]}:${match[2]}` : null;
};

function readMeetings(row: Row): BannerMeetingDraft[] {
  const entries = Array.isArray(row["meetingsFaculty"]) ? row["meetingsFaculty"] : [];
  const meetings: BannerMeetingDraft[] = [];
  for (const entry of entries) {
    const time = isRow(entry) && isRow(entry["meetingTime"]) ? entry["meetingTime"] : null;
    if (time === null) continue;
    const days = DAYS.filter(([name]) => time[name] === true)
      .map(([, letter]) => letter)
      .join("");
    const beginTime = clock(time["beginTime"]);
    const endTime = clock(time["endTime"]);
    if (days === "" && beginTime === null && endTime === null) continue;
    meetings.push({
      days: days === "" ? null : days,
      beginTime,
      endTime,
      building: tidyText(time["buildingDescription"]) ?? tidyText(time["building"]),
      room: tidyText(time["room"]),
      meetingType: tidyText(time["meetingTypeDescription"]) ?? tidyText(time["meetingType"]),
    });
  }
  return meetings;
}

const NAME_SEPARATOR = " | ";

function readInstructors(row: Row): string | null {
  const faculty = Array.isArray(row["faculty"]) ? row["faculty"] : [];
  const named = faculty
    .filter(isRow)
    .map((person) => ({ name: tidyText(person["displayName"]), primary: person["primaryIndicator"] === true }))
    .filter((person): person is { name: string; primary: boolean } => person.name !== null);
  const ordered = [...named.filter((person) => person.primary), ...named.filter((person) => !person.primary)];
  const names = [...new Set(ordered.map((person) => person.name))];
  return names.length === 0 ? null : names.join(NAME_SEPARATOR);
}

/** The names a section's `instructorRaw` holds, the primary first, as printed. */
export function sectionInstructors(instructorRaw: string | null): string[] {
  return instructorRaw === null ? [] : instructorRaw.split(NAME_SEPARATOR);
}

function readGender(campus: string | null): "male" | "female" | null {
  if (campus === null) return null;
  const female = campus.includes("طالبات");
  const male = campus.includes("طلاب");
  if (female === male) return null;
  return female ? "female" : "male";
}

export function normaliseBannerSections(rows: unknown, term: string): BannerSectionsDraft {
  if (!Array.isArray(rows)) throw new Error("a Banner section list is an array of sections");

  const sections: BannerSectionDraft[] = [];
  const seen = new Set<string>();
  const rejected = new RejectionLog();
  const warnings: string[] = [];
  let placeholderCapacities = 0;

  for (const row of rows) {
    const crn = isRow(row) ? text(row["courseReferenceNumber"]) : null;
    const subjectCode = isRow(row) ? text(row["subject"]) : null;
    const rawNumber = isRow(row) ? text(row["courseNumber"]) : null;
    if (!isRow(row) || crn === null || subjectCode === null || rawNumber === null) {
      rejected.add("not a section row", null, null);
      continue;
    }

    const number = normaliseDigits(rawNumber);
    const example = `${subjectCode} ${number} (CRN ${crn})`;
    const rowTerm = text(row["term"]);
    if (rowTerm !== null && rowTerm !== term) {
      rejected.add(`section belongs to term ${rowTerm}, not ${term}`, null, example);
      continue;
    }
    const subject = bannerSubject(subjectCode);
    if (subject === null) {
      rejected.add("subject is not in Banner's list", subjectCode, example);
      continue;
    }
    if (seen.has(crn)) {
      warnings.push(`CRN ${crn} appears more than once; the first row is kept`);
      continue;
    }
    seen.add(crn);

    const capacity = count(row["maximumEnrollment"]);
    const placeholder = capacity !== null && capacity >= PLACEHOLDER_CAPACITY;
    if (placeholder) placeholderCapacities++;
    const campus = tidyText(row["campusDescription"]);

    sections.push({
      term,
      crn,
      courseCode: `${subject}${number}`,
      bannerSubject: subjectCode,
      sectionNumber: text(row["sequenceNumber"]),
      campus,
      gender: readGender(campus),
      seatsCapacity: placeholder ? null : capacity,
      seatsTaken: count(row["enrollment"]),
      seatsAvailable: placeholder ? null : count(row["seatsAvailable"]),
      status: row["openSection"] === true ? "open" : row["openSection"] === false ? "closed" : null,
      instructorRaw: readInstructors(row),
      meetings: readMeetings(row),
    });
  }

  return { sections, rejected: rejected.list(), warnings, placeholderCapacities };
}
