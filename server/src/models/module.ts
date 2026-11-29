import { ModuleKind, ModuleStatus } from '@stezhka/shared';
import { type HydratedDocumentFromSchema, Schema, model } from 'mongoose';

const objectiveSchema = new Schema(
  { id: { type: String, required: true }, text: { type: String, required: true }, topic: { type: String, required: true } },
  { _id: false },
);

const moduleSchema = new Schema(
  {
    course: { type: Schema.Types.ObjectId, ref: 'Course', required: true },
    order: { type: Number, required: true },
    title: { type: String, required: true },
    objectives: { type: [objectiveSchema], default: [] },
    kind: { type: String, enum: ModuleKind.options, required: true, default: 'main' },
    status: { type: String, enum: ModuleStatus.options, required: true, default: 'locked' },
    // The learner answered the reinforce offer after this module with "continue" (modules/mastery/adaptation.ts).
    continued: Boolean,
  },
  { timestamps: true },
);
moduleSchema.index({ course: 1, order: 1 });

export const Module = model('Module', moduleSchema);
export type ModuleDoc = HydratedDocumentFromSchema<typeof moduleSchema>;
