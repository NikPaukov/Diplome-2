import { Schema, model } from 'mongoose';

const chunkSchema = new Schema({
  course: { type: Schema.Types.ObjectId, ref: 'Course', required: true, index: true },
  source: { type: Schema.Types.ObjectId, ref: 'SourceDocument', required: true },
  order: { type: Number, required: true },
  text: { type: String, required: true },
  embedding: { type: [Number], default: undefined }, // unit-length vector
});
chunkSchema.index({ source: 1, order: 1 });

export const Chunk = model('Chunk', chunkSchema);
