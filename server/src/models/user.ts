import { Language, Role } from '@stezhka/shared';
import { type HydratedDocumentFromSchema, Schema, model } from 'mongoose';

const userSchema = new Schema(
  {
    sub: { type: String, required: true, unique: true }, // Auth0 subject
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    emailVerified: { type: Boolean, required: true, default: false },
    name: { type: String, required: true },
    picture: String,
    role: { type: String, enum: Role.options, required: true, default: 'learner' },
    language: { type: String, enum: Language.options, required: true, default: 'uk' },
    emailNotifications: { type: Boolean, required: true, default: true },
  },
  { timestamps: true },
);

export const User = model('User', userSchema);
export type UserDoc = HydratedDocumentFromSchema<typeof userSchema>;
