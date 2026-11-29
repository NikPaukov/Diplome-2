import { LlmStep } from '@stezhka/shared';
import { Schema, model } from 'mongoose';

/** One model request (FR-36). Kept when a course is deleted: it is the cost history. */
const llmCallSchema = new Schema(
  {
    user: { type: Schema.Types.ObjectId, ref: 'User' },
    course: { type: Schema.Types.ObjectId, ref: 'Course', index: true },
    job: { type: Schema.Types.ObjectId, ref: 'GenerationJob', index: true },
    step: { type: String, enum: LlmStep.options, required: true },
    provider: { type: String, required: true },
    model: { type: String, required: true },
    inputTokens: { type: Number, required: true, default: 0 },
    outputTokens: { type: Number, required: true, default: 0 },
    durationMs: { type: Number, required: true },
    cost: { type: Number, required: true, default: 0 },
    // 'provider' when the provider reported the cost itself (claude CLI), 'formula' for formula 3.9
    costSource: { type: String, enum: ['provider', 'formula'], required: true, default: 'formula' },
    attempt: { type: Number, required: true },
    outcome: { type: String, enum: ['ok', 'schemaError', 'validationError', 'providerError'], required: true },
    error: String,
  },
  { timestamps: true },
);
llmCallSchema.index({ createdAt: -1 });

export const LlmCall = model('LlmCall', llmCallSchema);
