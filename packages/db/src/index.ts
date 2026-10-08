export * from "./schema.js";
export { loadEnv } from "./env.js";
export { loadMigrations, migrate, sha256, type Migration } from "./migrate.js";
export { connect, databaseUrl, type Connection, type Database } from "./client.js";
export {
  contentHash,
  finishRun,
  putSnapshot,
  startRun,
  type SnapshotResult,
  type SourceKindValue,
} from "./raw-layer.js";
export {
  importCatalog,
  type CatalogImportOptions,
  type CatalogImportResult,
} from "./catalog-import.js";
export {
  importUnirate,
  instructorsWithoutCollege,
  unconfirmedAliases,
  type InstructorImportResult,
} from "./instructor-import.js";
export {
  catalogByProgramme,
  catalogCourseCodes,
  electivePools,
  listProgrammes,
  requiredCourses,
  sourceFreshness,
  type CatalogCourseRow,
  type CatalogPoolRow,
  type ProgrammeSummary,
  type SourceFreshness,
} from "./catalog-queries.js";
export {
  instructorById,
  instructorDepartments,
  searchInstructors,
  type InstructorListRow,
  type InstructorProfile,
  type InstructorRatingRow,
} from "./instructor-queries.js";
export {
  courseByCode,
  coursePrerequisites,
  searchCourses,
  unlockedBy,
  type CourseDetail,
  type CoursePlacement,
  type CourseRow,
  type CourseSearchOptions,
  type CataloguePrerequisites,
  type PrerequisiteGroupRow,
} from "./course-queries.js";
export {
  findCatalog,
  importPrerequisites,
  prerequisiteCounts,
  type PrerequisiteImportResult,
} from "./prerequisite-import.js";
