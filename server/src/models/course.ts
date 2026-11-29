import { CourseStatus, DEFAULT_TARGET_MASTERY, Language, Visibility } from '@stezhka/shared';
import { type HydratedDocumentFromSchema, Schema, model } from 'mongoose';

const topicSchema = new Schema({ id: { type: String, required: true }, title: { type: String, required: true } }, { _id: false });

const courseSchema = new Schema(
  {
    owner: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    profile: { type: Schema.Types.ObjectId, ref: 'LearnerProfile', required: true },
    title: { type: String, required: true },
    language: { type: String, enum: Language.options, required: true },
    topics: { type: [topicSchema], default: [] },
    status: { type: String, enum: CourseStatus.options, required: true, default: 'draft' },
    targetMastery: { type: Number, required: true, min: 0.5, max: 0.95, default: DEFAULT_TARGET_MASTERY },
    grounded: { type: Boolean, required: true, default: false },
    visibility: { type: String, enum: Visibility.options, required: true, default: 'private' },
    shareToken: String,
    sourceCourse: { type: Schema.Types.ObjectId, ref: 'Course' },
    hiddenByAdmin: { type: Boolean, required: true, default: false },
    // Last inactivity reminder about this course (modules/notifications); not an activity, so set without timestamps.
    remindedAt: Date,
    // Last time the course became public; the catalogue lists newest first.
    publishedAt: Date,
    // Creation flow working data, shapes in modules/generation: diagnostic questions with their correct options and
    // the learner's answers; the proposed syllabus until approval turns it into Module documents.
    diagnostic: Schema.Types.Mixed,
    syllabus: Schema.Types.Mixed,
  },
  { timestamps: true },
);
courseSchema.index({ owner: 1, createdAt: -1 });
courseSchema.index({ shareToken: 1 }, { unique: true, partialFilterExpression: { shareToken: { $type: 'string' } } });
// Catalogue listing (modules/courses/sharing.ts) scans only public courses, in publication order.
courseSchema.index({ publishedAt: -1 }, { partialFilterExpression: { visibility: 'public' } });
// One copy of a course per learner: a repeated or concurrent join finds the existing copy.
courseSchema.index({ owner: 1, sourceCourse: 1 }, { unique: true, partialFilterExpression: { sourceCourse: { $exists: true } } });
// Inactivity reminders (modules/notifications) look for ready courses untouched for days.
courseSchema.index({ status: 1, updatedAt: 1 });

export const Course = model('Course', courseSchema);
export type CourseDoc = HydratedDocumentFromSchema<typeof courseSchema>;
