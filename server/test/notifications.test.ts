import { SignJWT } from 'jose';
import { Types } from 'mongoose';
import { createTransport } from 'nodemailer';
import request from 'supertest';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { app } from '../src/app';
import { Attempt } from '../src/models/attempt';
import { Course } from '../src/models/course';
import { GenerationJob } from '../src/models/generation-job';
import { Module } from '../src/models/module';
import { updateSettings } from '../src/models/settings';
import { User, type UserDoc } from '../src/models/user';
import { enqueue, register, resumeJobs } from '../src/modules/jobs/service';
import { CostLimitExceeded } from '../src/modules/llm/service';
import { composeMail, mailer, sendMail } from '../src/modules/notifications/mail';
import { sendReminders, unsubscribeToken } from '../src/modules/notifications/service';
import { bearer } from './auth';

type Sent = { to: string; subject: string; text: string; html: string; raw: string };
const sent: Sent[] = [];
// A real nodemailer transport that builds the whole message but delivers nowhere.
const stream = createTransport({ streamTransport: true, buffer: true });
mailer.transport = {
  sendMail: async (msg) => {
    const info = await stream.sendMail(msg);
    sent.push({ ...(msg as Omit<Sent, 'raw'>), raw: (info.message as Buffer).toString() });
    return info;
  },
};
const headersOf = (raw: string) => raw.slice(0, raw.indexOf('\r\n\r\n'));

const DAY = 86_400_000;
let n = 0;
async function makeUser(fields: Partial<{ language: 'uk' | 'en'; emailNotifications: boolean; name: string }> = {}) {
  return User.create({ sub: `auth0|n${++n}`, email: `n${n}@example.com`, emailVerified: true, name: `User ${n}`, ...fields });
}
const makeCourse = (owner: UserDoc, title = 'Основи Python', status: 'ready' | 'generating' = 'ready') =>
  Course.create({ owner: owner._id, profile: new Types.ObjectId(), title, language: 'uk', status });

beforeEach(() => {
  sent.length = 0;
});

describe('job completion mails', () => {
  let outcome: 'done' | 'failed' | 'stopped' = 'done';
  beforeAll(() =>
    register('content', async () => {
      if (outcome === 'failed') throw new Error('provider down');
      if (outcome === 'stopped') throw new CostLimitExceeded();
    }),
  );
  const finish = async (user: UserDoc, course: { _id: Types.ObjectId }, result: typeof outcome) => {
    outcome = result;
    const job = await enqueue('content', { courseId: course._id, userId: user._id });
    await vi.waitFor(async () => expect((await GenerationJob.findById(job.id).orFail()).status).toBe(result));
    return job;
  };
  const settle = () => new Promise((r) => setTimeout(r, 100));

  it('sends "course ready" once with a link, also after the job is read again', async () => {
    const user = await makeUser({ name: 'Олена' });
    const course = await makeCourse(user);
    const job = await finish(user, course, 'done');
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toMatchObject({ to: user.email, subject: 'Ваш курс готовий' });
    expect(sent[0].text).toContain('Вітаємо, Олена!');
    expect(sent[0].text).toContain('«Основи Python»');
    expect(sent[0].text).toContain(`http://localhost:3000/courses/${course.id}`);
    expect(sent[0].html).toContain(`href="http://localhost:3000/courses/${course.id}"`);
    expect(sent[0].text).toMatch(/\/unsubscribe\?token=[\w.-]+/);

    const auth = await bearer({ sub: user.sub, email: user.email, email_verified: true });
    await request(app).get(`/api/jobs/${job.id}`).set('Authorization', auth).expect(200);
    await settle();
    expect(sent).toHaveLength(1);
  });

  it.each(['failed', 'stopped'] as const)('sends "did not finish" when the job is %s, without promising a fix', async (result) => {
    const user = await makeUser({ language: 'en' });
    const course = await makeCourse(user, 'Graphs');
    await finish(user, course, result);
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toMatchObject({ subject: 'Course generation did not finish' });
    expect(sent[0].text).toContain('“Graphs”');
    expect(sent[0].text).toContain(`http://localhost:3000/en/courses/${course.id}`);
    expect(sent[0].text).not.toMatch(/retry|try again|limit/i);
  });

  it('mails a job resumed after a restart once, and not again on the next boot', async () => {
    const user = await makeUser();
    const course = await makeCourse(user);
    outcome = 'done';
    await GenerationJob.create({ course: course._id, user: user._id, type: 'content', status: 'running', costLimit: 4, steps: [{ name: 'm1', status: 'done', attempts: 1 }] });
    expect(await resumeJobs()).toBe(1);
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    expect(await resumeJobs()).toBe(0);
    await settle();
    expect(sent).toHaveLength(1);
  });

  it('sends nothing when notifications are off or the job is not content generation', async () => {
    const off = await makeUser({ emailNotifications: false });
    await finish(off, await makeCourse(off), 'done');
    const on = await makeUser();
    register('regenerate', async () => {});
    const job = await enqueue('regenerate', { courseId: (await makeCourse(on))._id, userId: on._id });
    await vi.waitFor(async () => expect((await GenerationJob.findById(job.id).orFail()).status).toBe('done'));
    await settle();
    expect(sent).toHaveLength(0);
  });
});

describe('mail content', () => {
  it('escapes untrusted text in HTML and never lets it reach the headers', async () => {
    const evil = 'Hacked\r\nBcc: victim@evil.test\r\n\r\n<script>alert(1)</script> & "x"';
    const mail = composeMail('en', 'ready', { name: '<b>Eve</b>\nCc: cc@evil.test', title: evil, days: 0, url: 'https://app/c?a=1&b=2', unsubscribeUrl: 'https://app/u' });
    expect(mail.html).not.toContain('<script>');
    expect(mail.html).not.toContain('<b>');
    expect(mail.html).toContain('&lt;script&gt;alert(1)&lt;/script&gt; &amp; &quot;x&quot;');
    expect(mail.html).toContain('href="https://app/c?a=1&amp;b=2"');

    await sendMail('to@example.com', mail);
    const headers = headersOf(sent[0].raw);
    expect(headers).not.toMatch(/^(bcc|cc):/im);
    expect(headers).not.toContain('evil.test');
    expect(headers).toMatch(/^Subject: Your course is ready$/m);
  });

  it('logs instead of sending without SMTP and never throws when delivery fails', async () => {
    const transport = mailer.transport;
    try {
      mailer.transport = undefined;
      await expect(sendMail('a@example.com', composeMail('uk', 'reminder', { name: 'A', title: 'T', days: 3, url: 'u', unsubscribeUrl: 'v' }))).resolves.toBeUndefined();
      mailer.transport = { sendMail: async () => Promise.reject(new Error('SMTP down')) };
      await expect(sendMail('a@example.com', composeMail('uk', 'ready', { name: 'A', title: 'T', days: 0, url: 'u', unsubscribeUrl: 'v' }))).resolves.toBeUndefined();
    } finally {
      mailer.transport = transport;
    }
  });

  it('writes every template in both languages', () => {
    const vars = { name: 'N', title: 'T', days: 3, url: 'u', unsubscribeUrl: 'v' };
    for (const kind of ['ready', 'failed', 'reminder'] as const) {
      const [uk, en] = [composeMail('uk', kind, vars), composeMail('en', kind, vars)];
      expect(uk.subject).not.toBe(en.subject);
      expect(uk.text).toContain('Вимкнути сповіщення: v');
      expect(en.text).toContain('Turn off notifications: v');
    }
    expect(composeMail('uk', 'reminder', { ...vars, days: 3 }).text).toContain('3 дні');
    expect(composeMail('uk', 'reminder', { ...vars, days: 5 }).text).toContain('5 днів');
    expect(composeMail('uk', 'reminder', { ...vars, days: 21 }).text).toContain('21 день');
    expect(composeMail('en', 'reminder', { ...vars, days: 1 }).text).toContain('for 1 day.');
  });
});

describe('inactivity reminders', () => {
  const now = new Date('2027-03-10T12:00:00Z');
  const ago = (ms: number) => new Date(now.getTime() - ms);

  /** A ready course of `owner` last touched at `touched`, with one module in `moduleStatus`. */
  async function idleCourse(owner: UserDoc, touched: Date, { moduleStatus = 'open' as 'open' | 'completed', title = 'Idle course' } = {}) {
    const course = await makeCourse(owner, title);
    await Module.create({ course: course._id, order: 1, title: 'M1', status: moduleStatus });
    await Course.collection.updateOne({ _id: course._id }, { $set: { updatedAt: touched } });
    return course;
  }
  const attemptAt = (user: UserDoc, course: { _id: Types.ObjectId }, at: Date) =>
    Attempt.collection.insertOne({ user: user._id, course: course._id, resource: new Types.ObjectId(), answer: {}, status: 'graded', createdAt: at, updatedAt: at });

  beforeEach(async () => {
    await updateSettings({ reminderAfterDays: 3 });
    await Promise.all([Course.deleteMany({}), Module.deleteMany({}), Attempt.deleteMany({})]);
  });

  it('reminds at exactly N days of inactivity, not a millisecond before', async () => {
    const due = await makeUser();
    const early = await makeUser();
    const course = await idleCourse(due, ago(3 * DAY));
    await idleCourse(early, ago(3 * DAY - 1));
    expect(await sendReminders(now)).toBe(1);
    expect(sent.map((m) => m.to)).toEqual([due.email]);
    expect(sent[0]).toMatchObject({ subject: 'Продовжте навчання' });
    expect(sent[0].text).toContain('вже 3 дні');
    expect(sent[0].text).toContain(`/courses/${course.id}`);
    expect((await Course.findById(course._id).orFail()).updatedAt).toEqual(ago(3 * DAY)); // a reminder is not activity
  });

  it('uses the latest attempt as the last activity', async () => {
    const user = await makeUser();
    const course = await idleCourse(user, ago(10 * DAY));
    await attemptAt(user, course, ago(2 * DAY));
    expect(await sendReminders(now)).toBe(0);
    await attemptAt(user, course, ago(4 * DAY)); // older attempts do not matter
    expect(await sendReminders(new Date(now.getTime() + DAY))).toBe(1);
  });

  it('reminds again only after 7 days', async () => {
    const user = await makeUser();
    await idleCourse(user, ago(30 * DAY));
    expect(await sendReminders(now)).toBe(1);
    expect(await sendReminders(new Date(now.getTime() + 7 * DAY - 1))).toBe(0);
    expect(await sendReminders(new Date(now.getTime() + 7 * DAY))).toBe(1);
    expect(sent).toHaveLength(2);
  });

  it('skips finished, not ready and unsubscribed courses', async () => {
    const user = await makeUser();
    await idleCourse(user, ago(30 * DAY), { moduleStatus: 'completed' });
    const generating = await idleCourse(user, ago(30 * DAY));
    await Course.collection.updateOne({ _id: generating._id }, { $set: { status: 'generating' } });
    const off = await makeUser({ emailNotifications: false });
    await idleCourse(off, ago(30 * DAY));
    expect(await sendReminders(now)).toBe(0);
  });

  it('sends one mail per user per 7 days, about the course with the most recent activity', async () => {
    const user = await makeUser({ language: 'en' });
    await idleCourse(user, ago(20 * DAY), { title: 'Old' });
    await idleCourse(user, ago(5 * DAY), { title: 'Recent' });
    expect(await sendReminders(now)).toBe(1);
    expect(sent[0].text).toContain('“Recent” for 5 days');
    // The other idle course does not bring a second mail before 7 days have passed.
    expect(await sendReminders(new Date(now.getTime() + 3_600_000))).toBe(0);
    expect(await sendReminders(new Date(now.getTime() + 7 * DAY - 1))).toBe(0);
    expect(await sendReminders(new Date(now.getTime() + 7 * DAY))).toBe(1);
  });

  it('sends one mail when two runs overlap', async () => {
    const user = await makeUser();
    await idleCourse(user, ago(30 * DAY));
    const counts = await Promise.all([sendReminders(now), sendReminders(now)]);
    expect(counts.sort()).toEqual([0, 1]);
    expect(sent).toHaveLength(1);
  });
});

describe('unsubscribe', () => {
  const post = (token: string) => request(app).post('/api/unsubscribe').send({ token });
  const subscribed = async (user: UserDoc) => (await User.findById(user._id).orFail()).emailNotifications;

  it('turns notifications off with the link from a mail, without login', async () => {
    const user = await makeUser();
    await idleCourse(user);
    await sendReminders(new Date(Date.now() + 30 * DAY));
    const mail = sent.find((m) => m.to === user.email)!;
    const token = new URL(mail.text.match(/https?:\/\/\S+\/unsubscribe\?token=\S+/)![0]).searchParams.get('token')!;

    await request(app).get(`/api/unsubscribe?token=${token}`).expect(404);
    expect(await subscribed(user)).toBe(true); // a prefetched GET changes nothing
    await post(token).expect(204);
    expect(await subscribed(user)).toBe(false);
    await post(token).expect(204); // idempotent
  });

  it('rejects tampered, foreign-key and wrong-purpose tokens', async () => {
    const user = await makeUser();
    const token = await unsubscribeToken(user.id);
    const [header, payload, signature] = token.split('.');
    const otherUser = Buffer.from(JSON.stringify({ sub: new Types.ObjectId().toString(), aud: 'unsubscribe' })).toString('base64url');
    const sign = (key: string, aud: string) =>
      new SignJWT({}).setProtectedHeader({ alg: 'HS256' }).setSubject(user.id).setAudience(aud).sign(new TextEncoder().encode(key));

    for (const bad of [
      `${header}.${otherUser}.${signature}`,
      `${header}.${payload}.${signature.slice(0, -2)}xx`,
      await sign(process.env.MAIL_SECRET!, 'login'),
      await sign('another-secret-of-at-least-32-characters!!', 'unsubscribe'),
      'garbage',
    ]) {
      expect((await post(bad)).body.code).toBe('INVALID_UNSUBSCRIBE_LINK');
    }
    expect((await post('')).status).toBe(400);
    expect(await subscribed(user)).toBe(true);
    await post(token).expect(204);
  });

  async function idleCourse(owner: UserDoc) {
    const course = await makeCourse(owner);
    await Module.create({ course: course._id, order: 1, title: 'M1', status: 'open' });
  }
});
