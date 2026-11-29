import type { Language } from '@stezhka/shared';
import { createTransport } from 'nodemailer';
import { config } from '../../config';
import { logger } from '../../lib/logger';

export type Mail = { subject: string; text: string; html: string };

/** SMTP when SMTP_URL is set; otherwise mails are only logged. Tests replace it with a capturing transport. */
export const mailer: { transport?: Pick<ReturnType<typeof createTransport>, 'sendMail'> } = {
  transport: config.smtpUrl ? createTransport(config.smtpUrl) : undefined,
};

/** Never throws: a mail that cannot be sent is logged and dropped. */
export async function sendMail(to: string, mail: Mail): Promise<void> {
  if (!mailer.transport) {
    logger.info(`Mail not sent (SMTP_URL is not set): "${mail.subject}" to ${to}`);
    return;
  }
  try {
    // Subjects are fixed strings: untrusted text (course titles, names) only ever goes into the body.
    await mailer.transport.sendMail({ from: config.mailFrom, to, ...mail });
  } catch (err) {
    logger.error(`Mail "${mail.subject}" to ${to} failed: ${err instanceof Error ? err.message : err}`);
  }
}

const escapeHtml = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

function ukDays(n: number) {
  const [d, dd] = [n % 10, n % 100];
  return d === 1 && dd !== 11 ? 'день' : d >= 2 && d <= 4 && (dd < 12 || dd > 14) ? 'дні' : 'днів';
}

export type MailKind = 'ready' | 'failed' | 'reminder';
type Vars = { name: string; title: string; days: number };

const strings: Record<Language, Record<MailKind, { subject: string; body: (v: Vars) => string; action: string }> & {
  hello: (name: string) => string;
  footer: string;
  unsubscribe: string;
}> = {
  uk: {
    hello: (name) => `Вітаємо, ${name}!`,
    ready: {
      subject: 'Ваш курс готовий',
      body: (v) => `Наповнення курсу «${v.title}» згенеровано. Можна починати навчання.`,
      action: 'Відкрити курс',
    },
    failed: {
      subject: 'Генерацію курсу не завершено',
      body: (v) => `Генерацію наповнення курсу «${v.title}» не завершено. Стан курсу можна переглянути на його сторінці.`,
      action: 'Переглянути курс',
    },
    reminder: {
      subject: 'Продовжте навчання',
      body: (v) => `Ви не поверталися до курсу «${v.title}» вже ${v.days} ${ukDays(v.days)}. Продовжте з того місця, де зупинилися.`,
      action: 'Продовжити навчання',
    },
    footer: 'Ви отримали цей лист, бо в профілі «Стежки» ввімкнено сповіщення електронною поштою.',
    unsubscribe: 'Вимкнути сповіщення',
  },
  en: {
    hello: (name) => `Hello, ${name}!`,
    ready: {
      subject: 'Your course is ready',
      body: (v) => `The content of your course “${v.title}” has been generated. You can start learning.`,
      action: 'Open the course',
    },
    failed: {
      subject: 'Course generation did not finish',
      body: (v) => `Generating the content of your course “${v.title}” did not finish. The course page shows its state.`,
      action: 'View the course',
    },
    reminder: {
      subject: 'Continue learning',
      body: (v) => `You have not come back to “${v.title}” for ${v.days} ${v.days === 1 ? 'day' : 'days'}. Pick up where you left off.`,
      action: 'Continue learning',
    },
    footer: 'You received this e-mail because notifications are turned on in your Stezhka profile.',
    unsubscribe: 'Turn off notifications',
  },
};

/** Plain text and minimal HTML of one notification; `vars` are untrusted and escaped in the HTML. */
export function composeMail(language: Language, kind: MailKind, vars: Vars & { url: string; unsubscribeUrl: string }): Mail {
  const s = strings[language];
  const { subject, body, action } = s[kind];
  const hello = s.hello(vars.name);
  const text = `${hello}\n\n${body(vars)}\n\n${action}: ${vars.url}\n\n--\n${s.footer}\n${s.unsubscribe}: ${vars.unsubscribeUrl}\n`;
  const html =
    `<p>${escapeHtml(hello)}</p>\n<p>${escapeHtml(body(vars))}</p>\n` +
    `<p><a href="${escapeHtml(vars.url)}">${action}</a></p>\n` +
    `<p style="color:#777;font-size:12px">${s.footer} <a href="${escapeHtml(vars.unsubscribeUrl)}">${s.unsubscribe}</a></p>\n`;
  return { subject, text, html };
}
