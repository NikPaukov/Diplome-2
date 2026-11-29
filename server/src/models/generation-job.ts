import { JobStatus, JobStepStatus } from '@stezhka/shared';
import { type HydratedDocumentFromSchema, Schema, model } from 'mongoose';

const stepSchema = new Schema(
  {
    name: { type: String, required: true },
    status: { type: String, enum: JobStepStatus.options, required: true, default: 'pending' },
    attempts: { type: Number, required: true, default: 0 },
    error: String,
    // Return value of a finished step, handed back when the job re-runs (NFR-13); small and JSON-serialisable.
    result: Schema.Types.Mixed,
  },
  { _id: false },
);

const generationJobSchema = new Schema(
  {
    course: { type: Schema.Types.ObjectId, ref: 'Course', required: true, index: true },
    // Who started the job; set by jobs.enqueue.
    user: { type: Schema.Types.ObjectId, ref: 'User' },
    type: {
      type: String,
      enum: ['topics', 'sourceSearch', 'indexing', 'diagnostic', 'syllabus', 'content', 'remediation', 'regenerate', 'explain', 'demo'],
      required: true,
    },
    status: { type: String, enum: JobStatus.options, required: true, default: 'queued' },
    steps: { type: [stepSchema], default: [] },
    progress: { type: new Schema({ done: Number, total: Number, label: String }, { _id: false }) },
    payload: Schema.Types.Mixed,
    cost: { type: Number, required: true, default: 0 },
    costLimit: { type: Number, required: true },
    error: String,
  },
  { timestamps: true },
);
generationJobSchema.index({ status: 1 });
// Admin job list: newest first, optionally by status (the index above) or type.
generationJobSchema.index({ createdAt: -1 });
// One remediation job per evaluated module, ever: a repeated or concurrent "reinforce" finds the existing job, and a
// failed one is retried rather than duplicated (modules/mastery/adaptation.ts).
generationJobSchema.index(
  { course: 1, 'payload.moduleId': 1 },
  { name: 'one_remediation_per_module', unique: true, partialFilterExpression: { type: 'remediation', 'payload.moduleId': { $exists: true } } },
);

export const GenerationJob = model('GenerationJob', generationJobSchema);
export type GenerationJobDoc = HydratedDocumentFromSchema<typeof generationJobSchema>;
