import { ResourceBody, ResourceType } from '@stezhka/shared';
import { type HydratedDocumentFromSchema, Schema, model } from 'mongoose';
import { z } from 'zod';

const resourceSchema = new Schema(
  {
    course: { type: Schema.Types.ObjectId, ref: 'Course', required: true, index: true },
    module: { type: Schema.Types.ObjectId, ref: 'Module', required: true },
    order: { type: Number, required: true },
    type: { type: String, enum: ResourceType.options, required: true },
    objectives: { type: [String], default: [] },
    content: { type: Schema.Types.Mixed, required: true },
    version: { type: Number, required: true, default: 1 },
  },
  // minimize off: empty objects are legitimate JSON values in code test args/expected
  { timestamps: true, minimize: false },
);
resourceSchema.index({ module: 1, order: 1 }, { unique: true });

// The same schema that validates model output guards the stored document (thesis 3.6).
// Only document saves are checked: change content through doc.save(), not update queries.
resourceSchema.pre('validate', function () {
  const result = ResourceBody.safeParse({ type: this.type, content: this.content });
  if (result.success) this.content = result.data.content;
  else this.invalidate('content', z.prettifyError(result.error));
});

export const Resource = model('Resource', resourceSchema);
export type ResourceDoc = HydratedDocumentFromSchema<typeof resourceSchema>;
