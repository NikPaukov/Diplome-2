import { Schema, model } from 'mongoose';

const stepSchema = new Schema(
  {
    name: { type: String, required: true },
    status: { type: String, enum: ['pending', 'running', 'done', 'failed'], required: true, default: 'pending' },
    attempts: { type: Number, required: true, default: 0 },
    error: String,
  },
  { _id: false },
);

const generationJobSchema = new Schema(
  {
    course: { type: Schema.Types.ObjectId, ref: 'Course', required: true, index: true },
    type: {
      type: String,
      enum: ['sourceSearch', 'indexing', 'diagnostic', 'syllabus', 'content', 'remediation', 'regenerate'],
      required: true,
    },
    status: { type: String, enum: ['queued', 'running', 'done', 'stopped', 'failed'], required: true, default: 'queued' },
    steps: { type: [stepSchema], default: [] },
    payload: Schema.Types.Mixed,
    cost: { type: Number, required: true, default: 0 },
    costLimit: { type: Number, required: true },
    error: String,
  },
  { timestamps: true },
);
generationJobSchema.index({ status: 1 });

export const GenerationJob = model('GenerationJob', generationJobSchema);
