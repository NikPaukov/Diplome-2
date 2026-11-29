import { isDeepStrictEqual } from 'node:util';
import { Settings } from '@stezhka/shared';
import { Schema, type Types, model } from 'mongoose';

// Single document; the shared Zod schema is the source of truth for its shape and defaults.
const SettingsModel = model(
  'Settings',
  new Schema(
    {
      _id: String,
      value: { type: Schema.Types.Mixed, default: {} },
      // Who saved the settings last and which keys that save changed (shown in the admin area).
      lastChange: { user: { type: Schema.Types.ObjectId, ref: 'User' }, email: String, at: Date, keys: [String] },
    },
    { minimize: false, collection: 'settings' },
  ),
);
const ID = 'global';
let cached: Settings | undefined;

export async function getSettings(): Promise<Settings> {
  if (!cached) {
    const doc = await SettingsModel.findById(ID).lean();
    cached = Settings.parse(doc?.value ?? {});
  }
  return cached;
}

/**
 * Shallow-merges `patch` over the current settings; throws ZodError if the result is invalid.
 * `by` (an administrator) is recorded as the last change.
 */
export async function updateSettings(patch: Partial<Settings>, by?: { _id: Types.ObjectId; email: string }): Promise<Settings> {
  const current = await getSettings();
  const next = Settings.parse({ ...current, ...patch });
  const keys = (Object.keys(next) as (keyof Settings)[]).filter((k) => !isDeepStrictEqual(next[k], current[k]));
  const lastChange = by && { user: by._id, email: by.email, at: new Date(), keys };
  await SettingsModel.updateOne({ _id: ID }, { value: next, ...(lastChange && { lastChange }) }, { upsert: true });
  cached = next;
  return next;
}

export async function lastSettingsChange() {
  return (await SettingsModel.findById(ID, { lastChange: 1 }).lean())?.lastChange ?? undefined;
}
