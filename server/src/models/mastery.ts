import { Schema, model } from 'mongoose';

const masterySchema = new Schema(
  {
    user: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    course: { type: Schema.Types.ObjectId, ref: 'Course', required: true },
    topic: { type: String, required: true },
    probability: { type: Number, required: true, min: 0, max: 1 },
    history: {
      type: [
        new Schema(
          {
            at: { type: Date, required: true },
            // Absent for a diagnostic answer; for a task, the graded attempt that caused the change (FR-28).
            resource: { type: Schema.Types.ObjectId, ref: 'Resource' },
            attempt: { type: Schema.Types.ObjectId, ref: 'Attempt' },
            score: Number,
            correct: Boolean,
            probability: { type: Number, required: true },
          },
          { _id: false },
        ),
      ],
      default: [],
    },
    remediations: { type: Number, required: true, default: 0 },
  },
  { timestamps: true },
);
masterySchema.index({ user: 1, course: 1, topic: 1 }, { unique: true });
masterySchema.index({ course: 1 });

export const Mastery = model('Mastery', masterySchema);
