/**
 * Staff notices when automatic client emails are waiting for approval.
 * Notices go to firm users only. The daily claim lives in client_email_notices,
 * never in tenant.settings, so a notice cannot overwrite a concurrent settings save.
 */
import { prisma } from '../../config/database.js';
import { tenantMailer } from '../tenantMailer.js';
import { getFrontendUrl } from '../../config/urls.js';
import logger from '../../config/logger.js';
import { londonNoticeDay } from './settings.js';

export function queuePageUrl(): string {
  return `${getFrontendUrl()}/email-approvals`;
}

export function buildStaffNoticeCopy(opts: { pendingCount: number; practiceName: string }): {
  subject: string;
  text: string;
  html: string;
} {
  const noun = opts.pendingCount === 1 ? 'email' : 'emails';
  const verb = opts.pendingCount === 1 ? 'is' : 'are';
  const link = queuePageUrl();
  const subject = 'Client communications are waiting';
  const text = [
    `${opts.practiceName}: ${opts.pendingCount} client ${noun} ${verb} waiting for approval.`,
    `Review the queue: ${link}`,
  ].join('\n\n');
  const html = `<p>${escapeHtml(opts.practiceName)}: <strong>${opts.pendingCount}</strong> client ${noun} ${verb} waiting for approval.</p><p><a href="${link}">Open the approvals queue</a></p>`;
  return { subject, text, html };
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function normaliseEmail(value: string | null | undefined): string | null {
  const trimmed = value?.trim().toLowerCase();
  return trimmed || null;
}

export async function staffNoticeRecipients(tenantId: string): Promise<string[]> {
  const [users, clients] = await Promise.all([
    prisma.user.findMany({
      where: { tenantId, isActive: true, deletedAt: null },
      select: { email: true },
    }),
    prisma.client.findMany({
      where: { tenantId },
      select: { contactEmail: true },
    }),
  ]);
  const clientEmails = new Set(
    clients.map((c) => normaliseEmail(c.contactEmail)).filter((e): e is string => !!e)
  );
  const recipients: string[] = [];
  const seen = new Set<string>();
  for (const user of users) {
    const email = normaliseEmail(user.email);
    if (!email || seen.has(email) || clientEmails.has(email)) continue;
    seen.add(email);
    recipients.push(user.email.trim());
  }
  return recipients;
}

async function claimDailyNotice(tenantId: string, now: Date): Promise<boolean> {
  try {
    await prisma.clientEmailNotice.create({
      data: { tenantId, noticeDay: londonNoticeDay(now) },
    });
    return true;
  } catch (err: any) {
    if (err?.code === 'P2002') return false;
    throw err;
  }
}

export async function notifyStaffOfWaitingApprovals(
  tenantId: string,
  now = new Date()
): Promise<{ notified: boolean; emailed: number; pendingCount: number }> {
  const pendingCount = await prisma.clientEmailApproval.count({
    where: { tenantId, status: { in: ['PENDING', 'SENDING'] } },
  });
  if (pendingCount === 0) {
    return { notified: false, emailed: 0, pendingCount: 0 };
  }

  const claimed = await claimDailyNotice(tenantId, now);
  if (!claimed) {
    return { notified: false, emailed: 0, pendingCount };
  }

  const tenant = await prisma.tenant.findUnique({
    where: { id: tenantId },
    select: { name: true },
  });
  if (!tenant) {
    return { notified: false, emailed: 0, pendingCount };
  }

  const noun = pendingCount === 1 ? 'email' : 'emails';
  await prisma.activityLog.create({
    data: {
      tenantId,
      action: 'CLIENT_EMAILS_WAITING',
      entityType: 'CLIENT_EMAIL_APPROVAL',
      entityId: tenantId,
      description: `${pendingCount} client ${noun} ${pendingCount === 1 ? 'is' : 'are'} waiting for approval.`,
      metadata: JSON.stringify({ pendingCount, noticeDay: londonNoticeDay(now) }),
    },
  });

  const recipients = await staffNoticeRecipients(tenantId);
  const copy = buildStaffNoticeCopy({ pendingCount, practiceName: tenant.name });
  let emailed = 0;
  for (const to of recipients) {
    const result = await tenantMailer.send({
      tenantId,
      messageType: 'OTHER',
      message: {
        to,
        subject: copy.subject,
        text: copy.text,
        html: copy.html,
      },
    });
    if (result.success) emailed++;
  }

  logger.info('Client email approval notice issued', {
    tenantId,
    pendingCount,
    recipientCount: recipients.length,
    emailed,
  });

  return { notified: true, emailed, pendingCount };
}
