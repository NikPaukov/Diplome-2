import { Settings } from '@stezhka/shared';
import mongoose, { Types } from 'mongoose';
import { describe, expect, it } from 'vitest';
import { Attempt } from '../src/models/attempt';
import { Chunk } from '../src/models/chunk';
import { Course } from '../src/models/course';
import { Explanation } from '../src/models/explanation';
import { GenerationJob } from '../src/models/generation-job';
import { LearnerProfile } from '../src/models/learner-profile';
import { Mastery } from '../src/models/mastery';
import { Module } from '../src/models/module';
import { Resource } from '../src/models/resource';
import { getSettings, updateSettings } from '../src/models/settings';
import { SourceDocument } from '../src/models/source-document';
import { User } from '../src/models/user';
import { deleteCourse } from '../src/modules/courses/service';
import { seedFixtureCourse } from '../src/seed';

const owned = [Module, Resource, Mastery, SourceDocument, Chunk, Explanation, GenerationJob, Attempt] as mongoose.Model<any>[];
const countFor = (course: Types.ObjectId) => Promise.all(owned.map((m) => m.countDocuments({ course })));

describe('Resource.content', () => {
  const resource = (type: string, content: unknown) =>
    new Resource({ course: new Types.ObjectId(), module: new Types.ObjectId(), order: 1, type, content });
  const mcq = { question: 'Q?', options: ['a', 'b'], correct: [0], multiple: false, explanation: 'Because' };

  it('accepts valid content and strips unknown keys', async () => {
    const doc = resource('mcq', { ...mcq, extra: 1 });
    await doc.validate();
    expect(doc.content).not.toHaveProperty('extra');
  });

  it.each([
    ['answer index out of range', 'mcq', { ...mcq, correct: [2] }],
    ['two answers on a single-choice question', 'mcq', { ...mcq, correct: [0, 1] }],
    ['content of another type', 'open', mcq],
    ['lecture citation with a bad chunk id', 'lecture', { markdown: 'x', citations: [{ n: 1, chunkId: 'nope' }] }],
    ['code task without hidden tests', 'code', {
      statement: 's', language: 'python', entrypoint: 'f', starterCode: '', solution: 'def f(): pass',
      tests: [1, 2, 3].map((i) => ({ name: `t${i}`, args: [i], expected: i, hidden: false })),
    }],
  ])('rejects %s', async (_name, type, content) => {
    await expect(resource(type, content).save()).rejects.toThrow(mongoose.Error.ValidationError);
  });
});

describe('uniqueness', () => {
  it('enforces the unique indexes of thesis 3.6', async () => {
    const user = await User.create({ sub: 'a|1', email: 'u@example.com', name: 'U' });
    await expect(User.create({ sub: 'a|2', email: 'U@example.com', name: 'U2' })).rejects.toMatchObject({ code: 11000 });

    const course = new Types.ObjectId();
    await Mastery.create({ user: user._id, course, topic: 't1', probability: 0.5 });
    await expect(Mastery.create({ user: user._id, course, topic: 't1', probability: 0.4 })).rejects.toMatchObject({ code: 11000 });

    const lecture = { course, module: new Types.ObjectId(), order: 1, type: 'lecture' as const, content: { markdown: 'x', citations: [] } };
    await Resource.create(lecture);
    await expect(Resource.create(lecture)).rejects.toMatchObject({ code: 11000 });

    const profile = new Types.ObjectId();
    const base = { owner: user._id, profile, title: 'C', language: 'uk' as const };
    await Course.create([{ ...base, shareToken: 'abc' }, base, base]); // unset tokens do not collide
    await expect(Course.create({ ...base, shareToken: 'abc' })).rejects.toMatchObject({ code: 11000 });
  });
});

describe('deleteCourse', () => {
  it('removes the course and everything that belongs to it, and nothing else', async () => {
    const owner = await User.create({ sub: 'a|del', email: 'del@example.com', name: 'Del' });
    const doomed = await seedFixtureCourse(owner._id);
    const kept = await seedFixtureCourse(owner._id);
    const lecture = await Resource.findOne({ course: doomed._id, type: 'lecture' }).orFail();
    const mcq = await Resource.findOne({ course: doomed._id, type: 'mcq' }).orFail();
    await Explanation.create({ user: owner._id, course: doomed._id, resource: lecture._id, mode: 'simpler', markdown: 'Simpler' });
    await Attempt.create({ user: owner._id, course: doomed._id, resource: mcq._id, answer: { selected: [0] }, status: 'graded', score: 0 });
    await GenerationJob.create({ course: doomed._id, type: 'content', costLimit: 1 });
    expect((await countFor(doomed._id)).every((n) => n > 0)).toBe(true);
    const keptCounts = await countFor(kept._id);

    await deleteCourse(doomed._id);

    expect(await Course.exists({ _id: doomed._id })).toBeNull();
    expect(await LearnerProfile.exists({ _id: doomed.profile })).toBeNull();
    expect(await countFor(doomed._id)).toEqual(owned.map(() => 0));
    expect(await countFor(kept._id)).toEqual(keptCounts);
    expect(await LearnerProfile.exists({ _id: kept.profile })).not.toBeNull();
  });
});

describe('settings', () => {
  it('serves defaults, persists updates and rejects invalid values', async () => {
    expect(await getSettings()).toEqual(Settings.parse({}));
    expect((await getSettings()).maxGradingsPerTask).toBe(5);

    await updateSettings({ maxGradingsPerTask: 7 });
    expect((await getSettings()).maxGradingsPerTask).toBe(7);
    const stored = await mongoose.connection.collection('settings').findOne({});
    expect(stored?.value.maxGradingsPerTask).toBe(7);

    await expect(updateSettings({ skipThreshold: 2 })).rejects.toThrow();
    expect((await getSettings()).skipThreshold).toBe(0.95);
  });
});
