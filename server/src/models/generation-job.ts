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
      enum: ['topics', 'sourceSearch', 'indexing', 'diagnostic', 'syllabus', 'content', 'remediation', 'regenerate', 'demo'],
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

export const GenerationJob = model('GenerationJob', generationJobSchema);
export type GenerationJobDoc = HydratedDocumentFromSchema<typeof generationJobSchema>;
