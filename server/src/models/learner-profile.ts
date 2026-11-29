import { Language, Level } from '@stezhka/shared';
import { Schema, model } from 'mongoose';

/** Questionnaire a course was generated from (FR-3). */
const learnerProfileSchema = new Schema(
  {
    user: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    topic: { type: String, required: true },
    goal: { type: String, required: true },
    level: { type: String, enum: Level.options, required: true },
    hoursPerWeek: { type: Number, required: true, min: 1, max: 80 },
    weeks: { type: Number, required: true, min: 1, max: 52 },
    language: { type: String, enum: Language.options, required: true },
  },
  { timestamps: true },
);

export const LearnerProfile = model('LearnerProfile', learnerProfileSchema);
