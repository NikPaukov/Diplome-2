import { ExplainMode } from '@stezhka/shared';
import { Schema, model } from 'mongoose';

/** "Explain differently" output (FR-31): per learner, never overwrites the lecture. */
const explanationSchema = new Schema(
  {
    user: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    course: { type: Schema.Types.ObjectId, ref: 'Course', required: true, index: true },
    resource: { type: Schema.Types.ObjectId, ref: 'Resource', required: true },
    mode: { type: String, enum: ExplainMode.options, required: true },
    markdown: { type: String, required: true },
  },
  { timestamps: true },
);
explanationSchema.index({ user: 1, resource: 1, createdAt: -1 });

export const Explanation = model('Explanation', explanationSchema);
