import { Schema, model } from 'mongoose';

const sourceDocumentSchema = new Schema(
  {
    course: { type: Schema.Types.ObjectId, ref: 'Course', required: true, index: true },
    origin: { type: String, enum: ['upload', 'web'], required: true },
    title: { type: String, required: true },
    url: String,
    summary: String,
    status: { type: String, enum: ['proposed', 'approved', 'rejected', 'indexed', 'failed'], required: true, default: 'proposed' },
    chunkCount: { type: Number, required: true, default: 0 },
  },
  { timestamps: true },
);

export const SourceDocument = model('SourceDocument', sourceDocumentSchema);
