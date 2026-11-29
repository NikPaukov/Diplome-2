import { Schema, model } from 'mongoose';

const attemptSchema = new Schema(
  {
    user: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    course: { type: Schema.Types.ObjectId, ref: 'Course', required: true },
    resource: { type: Schema.Types.ObjectId, ref: 'Resource', required: true },
    answer: { type: Schema.Types.Mixed, required: true },
    score: { type: Number, min: 0, max: 1 },
    feedback: Schema.Types.Mixed,
    status: { type: String, enum: ['pending', 'graded'], required: true, default: 'pending' },
    // Set while a model grading of this pending answer is in flight; a stale value (crash) expires by itself.
    gradingUntil: Date,
  },
  { timestamps: true, minimize: false },
);
attemptSchema.index({ user: 1, resource: 1, createdAt: -1 });
attemptSchema.index({ course: 1, user: 1 });
// At most one ungraded answer per learner and task: re-submitting reuses it, so a failed grading loses no text.
attemptSchema.index({ user: 1, resource: 1 }, { name: 'one_pending_per_task', unique: true, partialFilterExpression: { status: 'pending' } });

export const Attempt = model('Attempt', attemptSchema);
