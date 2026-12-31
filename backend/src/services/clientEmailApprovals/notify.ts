/**
 * Internal staff notices when client emails are waiting for approval.
 * These emails go to practice staff only, never to clients, and they are
 * exempt from the approvals queue.
 */
import { prisma } from '../../config/database.js';
import { tenantMailer } from '../tenantMailer.js';
import { getFrontendUrl } from '../../config/urls.js';
import logger from '../../config/logger.js';
import { summarisePendingQueue } from './age.js';
import { auditClientEmailEvent } from './audit.js';
import { staffNoticeRecipients } from './recipients.js';
import { parseClientEmailApprovalSettings, requiresClientEmailApproval } from './settings.js';
import { expireOverdueApprovals } from './queue.js';

export type StaffNoticeKind = 'summary' | 'reminder';

export function queuePageUrl(): string {
  return `${getFrontendUrl()}/email-approvals`;
}

export function buildStaffNoticeCopy(opts: {
  kind: StaffNoticeKind;
  pendingCount: number;
  oldestWaitLabel: string;
  practiceName: string;
}): { subject: string; text: string; html: string } {
  const noun = opts.pendingCount === 1 ? 'email' : 'emails';
  const link = queuePageUrl();
  if (opts.kind === 'summary') {
    const subject = `${opts.pendingCount} client ${noun} waiting for approval`;
    const text = [
      `${opts.practiceName}: ${opts.pendingCount} client ${noun} ${opts.pendingCount === 1 ? 'is' : 'are'} waiting for a person to approve before they go out.`,
      `The oldest has waited ${opts.oldestWaitLabel}.`,
      `Review the queue: ${link}`,
    ].join('\n\n');
    return {
      subject,
      text,
      html: `<p>${opts.practiceName}: <strong>${opts.pendingCount}</strong> client ${noun} ${opts.pendingCount === 1 ? 'is' : 'are'} waiting for a person to approve before they go out.</p><p>The oldest has waited ${opts.oldestWaitLabel}.</p><p><a href="${link}">Open the approvals queue</a></p>`,
    };
  }
  const subject = `Reminder: ${opts.pendingCount} client ${noun} still waiting for approval`;
  const text = [
    `${opts.practiceName}: ${opts.pendingCount} client ${noun} ${opts.pendingCount === 1 ? 'is' : 'are'} still waiting for approval.`,
    `The oldest has waited ${opts.oldestWaitLabel}.`,
    `Review the queue: ${link}`,
  ].join('\n\n');
  return {
    subject,
    text,
    html: `<p>${opts.practiceName}: <strong>${opts.pendingCount}</strong> client ${noun} ${opts.pendingCount === 1 ? 'is' : 'are'} still waiting for approval.</p><p>The oldest has waited ${opts.oldestWaitLabel}.</p><p><a href="${link}">Open the approvals queue</a></p>`,
  };
}

async function loadStaffAndClientEmails(tenantId: string) {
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
  return {
    staffEmails: users.map((u) => u.email),
    clientEmails: clients.map((c) => c.contactEmail),
  };
}

async function rememberNoticeTime(tenantId: string, settingsJson: string | null, at: Date) {
  let parsed: Record<string, unknown> = {};
  try {
    parsed = JSON.parse(settingsJson || '{}');
  } catch {
    parsed = {};
  }
  const current =
    parsed.clientEmailApprovals && typeof parsed.clientEmailApprovals === 'object'
      ? (parsed.clientEmailApprovals as Record<string, unknown>)
      : {};
  parsed.clientEmailApprovals = {
    ...current,
    lastStaffNoticeAt: at.toISOString(),
  };
  await prisma.tenant.update({
    where: { id: tenantId },
    data: { settings: JSON.stringify(parsed) },
  });
}

export async function notifyStaffOfWaitingApprovals(
  tenantId: string,
  kind: StaffNoticeKind,
  now = new Date()
): Promise<{ sent: boolean; recipientCount: number; pendingCount: number }> {
  await expireOverdueApprovals(tenantId, now);

  const tenant = await prisma.tenant.findUnique({
    where: { id: tenantId },
    select: { id: true, name: true, settings: true },
  });
  if (!tenant) return { sent: false, recipientCount: 0, pendingCount: 0 };
  if (!requiresClientEmailApproval(tenant.settings)) {
    return { sent: false, recipientCount: 0, pendingCount: 0 };
  }

  const pending = await prisma.clientEmailApproval.findMany({
    where: { tenantId, status: 'PENDING' },
    select: { createdAt: true },
  });
  const summary = summarisePendingQueue(pending, now);
  if (summary.pendingCount === 0 || !summary.oldestWaitLabel) {
    return { sent: false, recipientCount: 0, pendingCount: 0 };
  }

  const { staffEmails, clientEmails } = await loadStaffAndClientEmails(tenantId);
  const recipients = staffNoticeRecipients({ staffEmails, clientEmails });

  const copy = buildStaffNoticeCopy({
    kind,
    pendingCount: summary.pendingCount,
    oldestWaitLabel: summary.oldestWaitLabel,
    practiceName: tenant.name,
  });

  await prisma.activityLog.create({
    data: {
      tenantId,
      action: kind === 'summary' ? 'CLIENT_EMAIL_STAFF_SUMMARY' : 'CLIENT_EMAIL_STAFF_REMINDER',
      entityType: 'CLIENT_EMAIL_APPROVAL',
      entityId: tenantId,
      description:
        kind === 'summary'
          ? `${summary.pendingCount} client emails waiting for approval. Oldest waited ${summary.oldestWaitLabel}.`
          : `${summary.pendingCount} client emails still waiting for approval. Oldest waited ${summary.oldestWaitLabel}.`,
      metadata: JSON.stringify({
        pendingCount: summary.pendingCount,
        oldestWaitMs: summary.oldestWaitMs,
        recipientCount: recipients.length,
        kind,
      }),
    },
  });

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

  await rememberNoticeTime(tenantId, tenant.settings, now);
  await auditClientEmailEvent({
    tenantId,
    action: kind === 'summary' ? 'CLIENT_EMAIL_STAFF_SUMMARY' : 'CLIENT_EMAIL_STAFF_REMINDER',
    extra: {
      pendingCount: summary.pendingCount,
      recipientCount: recipients.length,
      emailed,
    },
  });

  logger.info('staff approval notice issued', {
    tenantId,
    kind,
    pendingCount: summary.pendingCount,
    recipientCount: recipients.length,
  });

  return { sent: true, recipientCount: recipients.length, pendingCount: summary.pendingCount };
}

/** One summary per firm for a job batch that queued at least one new item. */
export async function notifyStaffAfterBatch(
  tenantIds: Iterable<string>
): Promise<void> {
  const unique = [...new Set([...tenantIds].filter(Boolean))];
  for (const tenantId of unique) {
    try {
      await notifyStaffOfWaitingApprovals(tenantId, 'summary');
    } catch (err) {
      logger.warn('staff approval summary did not complete', { tenantId });
    }
  }
}

export function reminderIsDue(
  lastStaffNoticeAt: string | null,
  reminderHours: number,
  now = new Date()
): boolean {
  if (!lastStaffNoticeAt) return true;
  const last = new Date(lastStaffNoticeAt).getTime();
  if (Number.isNaN(last)) return true;
  return now.getTime() - last >= reminderHours * 60 * 60 * 1000;
}

export async function runApprovalReminderSweep(now = new Date()): Promise<{
  tenantsChecked: number;
  remindersSent: number;
}> {
  await expireOverdueApprovals(undefined, now);

  const pending = await prisma.clientEmailApproval.findMany({
    where: { status: 'PENDING' },
    select: { tenantId: true },
    distinct: ['tenantId'],
  });

  let remindersSent = 0;
  for (const row of pending) {
    const tenant = await prisma.tenant.findUnique({
      where: { id: row.tenantId },
      select: { settings: true },
    });
    const settings = parseClientEmailApprovalSettings(tenant?.settings);
    if (!reminderIsDue(settings.lastStaffNoticeAt, settings.reminderHours, now)) continue;
    const result = await notifyStaffOfWaitingApprovals(row.tenantId, 'reminder', now);
    if (result.sent) remindersSent++;
  }

  return { tenantsChecked: pending.length, remindersSent };
}
