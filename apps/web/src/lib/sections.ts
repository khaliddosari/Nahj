import { sectionInstructors } from "@nahj/core";
import type { SectionRow } from "@nahj/db";

export interface Teacher {
  /** Set only for a linked first-listed name. */
  readonly id: number | null;
  readonly name: string;
  readonly sections: number;
}

export interface CampusTeaching {
  readonly campus: string | null;
  readonly sections: number;
  readonly teachers: readonly Teacher[];
  /** Sections whose listing names nobody. */
  readonly unnamed: number;
}

/**
 * One term's sections of a course, by campus, which is where Banner tells the
 * male and female sections apart. Only a section's first-listed name can carry
 * a link, because that is the only name the linking ruling covers: any other
 * name stays as printed, even one that matches a linked person elsewhere.
 */
export function byCampus(sections: readonly SectionRow[]): CampusTeaching[] {
  const campuses = new Map<string | null, { sections: number; unnamed: number; teachers: Map<string, Teacher> }>();
  for (const section of sections) {
    const entry = campuses.get(section.campus) ?? { sections: 0, unnamed: 0, teachers: new Map<string, Teacher>() };
    campuses.set(section.campus, entry);
    entry.sections += 1;

    const names = sectionInstructors(section.instructorRaw);
    if (names.length === 0) entry.unnamed += 1;
    names.forEach((printed, index) => {
      const id = index === 0 ? section.instructorId : null;
      const key = id === null ? `name:${printed}` : `id:${id}`;
      entry.teachers.set(key, {
        id,
        name: id === null ? printed : (section.instructorName ?? printed),
        sections: (entry.teachers.get(key)?.sections ?? 0) + 1,
      });
    });
  }

  return [...campuses.entries()]
    .map(([campus, entry]) => ({
      campus,
      sections: entry.sections,
      unnamed: entry.unnamed,
      teachers: [...entry.teachers.values()].sort(
        (a, b) => b.sections - a.sections || a.name.localeCompare(b.name, "ar"),
      ),
    }))
    .sort((a, b) => b.sections - a.sections);
}
