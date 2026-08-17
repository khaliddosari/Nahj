/**
 * The contract for every structured LLM output. If the model returns
 * something that does not validate, it never reaches the database. That is
 * the whole defence against a model inventing a course code that looks
 * plausible.
 */
import { z } from "zod";

// --- transcript extraction ---------------------------------------------

export const TranscriptCourseSchema = z.object({
  rawCode: z.string().describe("Course code exactly as printed, e.g. 'عال 1110' or 'CS1110'"),
  title: z.string().nullable().optional().describe("Course title as printed"),
  term: z.string().nullable().optional().describe("Term label as printed, e.g. '1445-1'"),
  grade: z.string().nullable().optional().describe("Letter grade as printed, e.g. 'A+', 'ج'"),
  credits: z.number().nullable().optional().describe("Credit hours"),
  status: z
    .enum(["completed", "in_progress", "withdrawn", "failed", "transferred"])
    .default("completed"),
});
export type TranscriptCourse = z.infer<typeof TranscriptCourseSchema>;

export const TranscriptExtractionSchema = z.object({
  admissionYear: z.number().int().nullable().optional().describe("Hijri year the student joined, e.g. 1445"),
  programName: z.string().nullable().optional().describe("Major as printed"),
  gpa: z.number().nullable().optional(),
  gpaScale: z.number().nullable().optional().describe("4.0 or 5.0"),
  completedCredits: z.number().nullable().optional(),
  currentLevel: z.number().int().nullable().optional(),
  courses: z.array(TranscriptCourseSchema).default([]),
  extractionNotes: z.string().nullable().optional().describe("Anything unclear or unreadable in the document"),
});
export type TranscriptExtraction = z.infer<typeof TranscriptExtractionSchema>;

// --- recommendation ------------------------------------------------------

export const ElectiveRecommendationSchema = z.object({
  courseCode: z.string().describe("Must be one of the eligible course codes provided"),
  rank: z.number().int().min(1).describe("1 is the strongest recommendation"),
  fitReasonAr: z.string().describe("Why this suits this specific student, in Arabic"),
  difficultyNoteAr: z
    .string()
    .nullable()
    .optional()
    .describe("Honest note on workload, grounded in the review data given"),
  cautionAr: z.string().nullable().optional().describe("Anything the student should know before registering"),
});
export type ElectiveRecommendation = z.infer<typeof ElectiveRecommendationSchema>;

export const SemesterPlanSchema = z.object({
  courseCodes: z.array(z.string()).describe("A workable combination for one semester"),
  rationaleAr: z.string(),
  combinedLoadNoteAr: z.string().nullable().optional(),
});
export type SemesterPlan = z.infer<typeof SemesterPlanSchema>;

export const RecommendationResultSchema = z.object({
  recommendations: z.array(ElectiveRecommendationSchema),
  suggestedSemester: SemesterPlanSchema.nullable().optional(),
  dataGapsAr: z
    .string()
    .nullable()
    .optional()
    .describe("What the recommendation could not account for because data was missing"),
});
export type RecommendationResult = z.infer<typeof RecommendationResultSchema>;

// --- messy document normalisation ----------------------------------------

export const PrereqRuleOptionSchema = z.object({
  courseCodes: z.array(z.string()).describe("Codes that satisfy this clause; any one is enough"),
});

export const PrereqRuleSchema = z.object({
  courseCode: z.string(),
  allOf: z.array(PrereqRuleOptionSchema).default([]).describe("Every clause must be satisfied"),
  minCompletedCredits: z.number().nullable().optional(),
  minLevel: z.number().int().nullable().optional(),
  confidence: z.number().min(0).max(1),
  note: z.string().nullable().optional(),
});
export type PrereqRule = z.infer<typeof PrereqRuleSchema>;

export const PrereqExtractionSchema = z.object({
  admissionYear: z.number().int().nullable().optional(),
  programHint: z.string().nullable().optional(),
  rules: z.array(PrereqRuleSchema).default([]),
});
export type PrereqExtraction = z.infer<typeof PrereqExtractionSchema>;
