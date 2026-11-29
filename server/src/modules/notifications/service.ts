import { randomBytes } from 'node:crypto';
import { SignJWT, jwtVerify } from 'jose';
import { Types } from 'mongoose';
import { config } from '../../config';
import { AppError } from '../../lib/http';
import { logger } from '../../lib/logger';
import { Course } from '../../models/course';
import type { GenerationJobDoc } from '../../models/generation-job';
import { getSettings } from '../../models/settings';
import { User, type UserDoc } from '../../models/user';
import { onJobFinished } from '../jobs/service';
import { type MailKind, composeMail, sendMail } from './mail';

const DAY = 86_400_000;
const REMINDER_INTERVAL_DAYS = 7;

// Unsubscribe links are HS256 tokens bound to their purpose by the audience claim; they carry only the user id.
const key = config.mailSecret ? new TextEncoder().encode(config.mailSecret) : randomBytes(32);
const AUDIENCE = 'unsubscribe';

export const unsubscribeToken = (userId: string) =>
  new SignJWT({}).setProtectedHeader({ alg: 'HS256' }).setSubject(userId).setAudience(AUDIENCE).setIssuedAt().sign(key);

/** Turns notifications off for the user named by a valid unsubscribe token; no login needed. */
export async function unsubscribe(token: string): Promise<void> {
  let sub: string | undefined;
  try {
    ({ payload: { sub } } = await jwtVerify(token, key, { algorithms: ['HS256'], audience: AUDIENCE }));
  } catch {
    // invalid below
  }
  if (!sub || !Types.ObjectId.isValid(sub)) throw new AppError(400, 'INVALID_UNSUBSCRIBE_LINK', 'The link is invalid');
  await User.updateOne({ _id: sub }, { emailNotifications: false });
}

async function notify(user: UserDoc, kind: MailKind, course: { _id: unknown; title: string }, days = 0) {
  if (!user.emailNotifications) return;
  const prefix = `${config.appBaseUrl}${user.language === 'uk' ? '' : `/${user.language}`}`;
  const unsubscribeUrl = `${prefix}/unsubscribe?token=${await unsubscribeToken(user.id)}`;
  const mail = composeMail(user.language, kind, {
    name: user.name,
    title: course.title,
    days,
    url: `${prefix}/courses/${course._id}`,
    unsubscribeUrl,
  });
  await sendMail(user.email, mail);
}

/** FR-40: the learner hears when content generation of their course ends, either way. */
async function onContentJobFinished(job: GenerationJobDoc) {
  if (job.type !== 'content') return;
  const [user, course] = await Promise.all([User.findById(job.user), Course.findById(job.course, { title: 1 })]);
  if (user && course) await notify(user, job.status === 'done' ? 'ready' : 'failed', course);
}
onJobFinished(onContentJobFinished);

/**
 * Inactivity reminders (FR-40). Due: a ready course with an unfinished module, whose owner has notifications on, with
 * no activity (latest own attempt, or the course's own last update) for `reminderAfterDays`, and an owner who got no
 * reminder in 7 days. One mail per user, about the course touched most recently. A course is claimed atomically
 * before its mail, so concurrent runs (or servers) never send the same reminder twice. Returns the mails sent.
 */
export async function sendReminders(now = new Date()): Promise<number> {
  const idleSince = new Date(now.getTime() - (await getSettings()).reminderAfterDays * DAY);
  const weekAgo = new Date(now.getTime() - REMINDER_INTERVAL_DAYS * DAY);
  const remindable = { $or: [{ remindedAt: null }, { remindedAt: { $lte: weekAgo } }] };
  const due = await Course.aggregate<{ _id: Types.ObjectId; course: Types.ObjectId; lastActivity: Date }>([
    // index { status, updatedAt }: the last activity is at least the course's own last update
    { $match: { status: 'ready', updatedAt: { $lte: idleSince }, ...remindable } },
    {
      $lookup: {
        from: 'attempts', // index { course, user }
        localField: '_id',
        foreignField: 'course',
        let: { owner: '$owner' },
        pipeline: [{ $match: { $expr: { $eq: ['$user', '$$owner'] } } }, { $group: { _id: null, at: { $max: '$createdAt' } } }],
        as: 'attempts',
      },
    },
    { $set: { lastActivity: { $max: ['$updatedAt', { $first: '$attempts.at' }] } } },
    { $match: { lastActivity: { $lte: idleSince } } },
    {
      $lookup: {
        from: 'modules', // index { course, order }
        localField: '_id',
        foreignField: 'course',
        pipeline: [{ $match: { status: { $in: ['locked', 'open'] } } }, { $limit: 1 }, { $project: { _id: 1 } }],
        as: 'unfinished',
      },
    },
    { $match: { 'unfinished.0': { $exists: true } } },
    {
      $lookup: {
        from: 'users',
        localField: 'owner',
        foreignField: '_id',
        pipeline: [{ $match: { emailNotifications: true } }, { $project: { _id: 1 } }],
        as: 'subscribed',
      },
    },
    { $match: { 'subscribed.0': { $exists: true } } },
    { $sort: { lastActivity: -1 } },
    { $group: { _id: '$owner', course: { $first: '$_id' }, lastActivity: { $first: '$lastActivity' } } },
    // At most one reminder per user per 7 days, whichever course it was about (index { owner, createdAt }).
    {
      $lookup: {
        from: Course.collection.name,
        localField: '_id',
        foreignField: 'owner',
        pipeline: [{ $match: { remindedAt: { $gt: weekAgo } } }, { $limit: 1 }, { $project: { _id: 1 } }],
        as: 'recent',
      },
    },
    { $match: { recent: { $size: 0 } } },
  ]);

  let sent = 0;
  for (const { _id: owner, course, lastActivity } of due) {
    const claimed = await Course.findOneAndUpdate(
      { _id: course, ...remindable },
      { $set: { remindedAt: now } },
      { timestamps: false, projection: { title: 1 } },
    );
    const user = claimed && (await User.findById(owner));
    if (!user) continue;
    await notify(user, 'reminder', claimed, Math.floor((now.getTime() - lastActivity.getTime()) / DAY));
    sent++;
  }
  return sent;
}

/** Hourly reminder check, started at boot (not in tests); does not keep the process alive. */
export function startReminders() {
  setInterval(
    () => sendReminders().then((n) => n && logger.info(`Sent ${n} inactivity reminder(s)`), (err) => logger.error(`Reminders failed: ${err?.stack ?? err}`)),
    3_600_000,
  ).unref();
}
