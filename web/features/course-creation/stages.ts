import type { CourseStatus } from "@stezhka/shared";

/** Course statuses the creation wizard renders, in order; later ones belong to the course page. */
export const STAGES = [
  "draft",
  "sources",
  "diagnostic",
  "syllabus",
  "approved",
] as const satisfies readonly CourseStatus[];

export const isCreationStatus = (status: CourseStatus) =>
  (STAGES as readonly CourseStatus[]).includes(status);
