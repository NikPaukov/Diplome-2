import { Settings } from '@stezhka/shared';
import { Schema, model } from 'mongoose';

// Single document; the shared Zod schema is the source of truth for its shape and defaults.
const SettingsModel = model(
  'Settings',
  new Schema({ _id: String, value: { type: Schema.Types.Mixed, default: {} } }, { minimize: false, collection: 'settings' }),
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

/** Shallow-merges `patch` over the current settings; throws ZodError if the result is invalid. */
export async function updateSettings(patch: Partial<Settings>): Promise<Settings> {
  const next = Settings.parse({ ...(await getSettings()), ...patch });
  await SettingsModel.updateOne({ _id: ID }, { value: next }, { upsert: true });
  cached = next;
  return next;
}
