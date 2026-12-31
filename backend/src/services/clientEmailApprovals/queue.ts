import type { ClientEmailApprovalSource, EmailMessageType } from '@prisma/client';
import { prisma } from '../../config/database.js';
import { ApiError } from '../../middleware/errorHandler.js';
import { tenantMailer } from '../tenantMailer.js';
import { auditClientEmailEvent } from './audit.js';
import { summarisePendingQueue } from './age.js';
import { expiryDateFromNow, parseClientEmailApprovalSettings } from './settings.js';

export const SOURCE_JOB_LABELS: Record<ClientEmailApprovalSource, string> = {
  EMAIL_AUTOMATION: 'Daily proposal reminders',
  PROPOSAL_CHASE: 'Proposal chase',
  TOUCHPOINT: 'Client touchpoints',
  MAIL_AUTO_REPLY: 'Mailbox AI replies',
  DOCUMENT_REQUEST: 'Document request reminders',
};

export type QueueClientEmailInput = {
  tenantId: string;
  source: ClientEmailApprovalSource;
  sourceKey: string;
  recipientEmail: string;
  recipientName?: string | null;
  subject: string;
  bodyText: string;
  bodyHtml?: string | null;
  replyTo?: string | null;
  messageType: EmailMessageType | string;
  relatedProposalId?: string | null;
  relatedClientId?: string | null;
  relatedTouchpointId?: string | null;
  relatedMailDraftId?: string | null;
  relatedDocumentRequestId?: string | null;
  payload?: Record<string, unknown>;
};

export async function findApprovalBySourceKey(tenantId: string, sourceKey: string) {
  return prisma.clientEmailApproval.findUnique({
    where: { tenantId_sourceKey: { tenantId, sourceKey } },
  });
}

export async function queueAutomaticClientEmail(
  input: QueueClientEmailInput
): Promise<{ id: string; created: boolean }> {
  const existing = await findApprovalBySourceKey(input.tenantId, input.sourceKey);
  if (existing) return { id: existing.id, created: false };

  const tenant = await prisma.tenant.findUnique({
    where: { id: input.tenantId },
    select: { settings: true },
  });
  const settings = parseClientEmailApprovalSettings(tenant?.settings);
  const expiresAt = expiryDateFromNow(settings.expiryDays);

  try {
    const row = await prisma.clientEmailApproval.create({
      data: {
        tenantId: input.tenantId,
        source: input.source,
        sourceJob: SOURCE_JOB_LABELS[input.source],
        sourceKey: input.sourceKey,
        recipientEmail: input.recipientEmail.trim(),
        recipientName: input.recipientName || null,
        subject: input.subject,
        bodyText: input.bodyText,
        bodyHtml: input.bodyHtml || null,
        replyTo: input.replyTo || null,
        messageType: String(input.messageType),
        relatedProposalId: input.relatedProposalId || null,
        relatedClientId: input.relatedClientId || null,
        relatedTouchpointId: input.relatedTouchpointId || null,
        relatedMailDraftId: input.relatedMailDraftId || null,
        relatedDocumentRequestId: input.relatedDocumentRequestId || null,
        payloadJson: JSON.stringify(input.payload || {}),
        expiresAt,
      },
    });
    await auditClientEmailEvent({
      tenantId: input.tenantId,
      action: 'CLIENT_EMAIL_QUEUED',
      itemId: row.id,
      extra: { source: input.source, sourceJob: row.sourceJob },
    });
    return { id: row.id, created: true };
  } catch (err: any) {
    if (err?.code === 'P2002') {
      const raced = await findApprovalBySourceKey(input.tenantId, input.sourceKey);
      if (raced) return { id: raced.id, created: false };
    }
    throw err;
  }
}

export async function listPendingApprovals(tenantId: string) {
  await expireOverdueApprovals(tenantId);
  return prisma.clientEmailApproval.findMany({
    where: { tenantId, status: 'PENDING' },
    orderBy: { createdAt: 'asc' },
  });
}

export async function getApprovalSummary(tenantId: string, now = new Date()) {
  await expireOverdueApprovals(tenantId, now);
  const pending = await prisma.clientEmailApproval.findMany({
    where: { tenantId, status: 'PENDING' },
    select: { createdAt: true },
    orderBy: { createdAt: ascOrder },
  });
  return summarisePendingQueue(pending, now);
}

const ascOrder = 'asc' as const;

export async function getApprovalForTenant(tenantId: string, id: string) {
  const item = await prisma.clientEmailApproval.findFirst({
    where: { id, tenantId },
  });
  if (!item) throw new ApiError('NOT_FOUND', 'That email is not in this practice queue', 404);
  return item;
}

async function markTouchpointSkipped(touchpointId: string | null | undefined, tenantId: string) {
  if (!touchpointId) return;
  await prisma.touchpoint.updateMany({
    where: { id: touchpointId, tenantId, status: 'PENDING' },
    data: { status: 'SKIPPED' },
  });
}

async function sendApprovedItem(
  item: Awaited<ReturnType<typeof getApprovalForTenant>>,
  userId: string,
  subject: string,
  bodyText: string
): Promise<void> {
  if (item.source === 'MAIL_AUTO_REPLY' && item.relatedMailDraftId) {
    const { approveDraft } = await import('../mailAutoReply/index.js');
    const result = await approveDraft(item.tenantId, item.relatedMailDraftId, userId, bodyText);
    if (!result.sent) {
      throw new ApiError(
        'SEND_UNAVAILABLE',
        'The email did not go out. Please try again.',
        502
      );
    }
    return;
  }

  if (item.source === 'TOUCHPOINT' && item.relatedTouchpointId) {
    const { sendApprovedTouchpoint } = await import('../../jobs/touchpointEngine.js');
    const ok = await sendApprovedTouchpoint(item.relatedTouchpointId, item.tenantId, userId, {
      subject,
      bodyText,
    });
    if (!ok) {
      throw new ApiError(
        'SEND_UNAVAILABLE',
        'The email did not go out. Please try again.',
        502
      );
    }
    return;
  }

  if (item.source === 'DOCUMENT_REQUEST' && item.relatedDocumentRequestId) {
    const edited = subject !== item.subject || bodyText !== item.bodyText;
    if (!edited) {
      const { resendDocumentRequest } = await import('../documentRequestService.js');
      await resendDocumentRequest({
        tenantId: item.tenantId,
        requestId: item.relatedDocumentRequestId,
        actorId: userId,
      });
      return;
    }
  }

  const html = item.bodyHtml && subject === item.subject && bodyText === item.bodyText
    ? item.bodyHtml
    : bodyText.replace(/\n/g, '<br>');

  const result = await tenantMailer.send({
    tenantId: item.tenantId,
    messageType: (item.messageType as EmailMessageType) || 'FOLLOW_UP',
    message: {
      to: item.recipientEmail,
      subject,
      text: bodyText,
      html,
      replyTo: item.replyTo || undefined,
    },
    relatedIds: {
      proposalId: item.relatedProposalId || undefined,
      clientId: item.relatedClientId || undefined,
      touchpointId: item.relatedTouchpointId || undefined,
    },
  });

  if (!result.success) {
    throw new ApiError('SEND_UNAVAILABLE', 'The email did not go out. Please try again.', 502);
  }

  if (item.source === 'EMAIL_AUTOMATION' && item.relatedProposalId) {
    const payload = safePayload(item.payloadJson);
    await prisma.activityLog.create({
      data: {
        tenantId: item.tenantId,
        userId,
        action: 'FOLLOW_UP_SENT',
        entityType: 'PROPOSAL',
        entityId: item.relatedProposalId,
        proposalId: item.relatedProposalId,
        description: `Approved reminder sent (${payload.actionTag || 'follow-up'})`,
        metadata: JSON.stringify({
          kind: payload.kind || null,
          actionTag: payload.actionTag || null,
          approvalId: item.id,
        }),
      },
    });
  }

  if (item.source === 'PROPOSAL_CHASE' && item.relatedProposalId) {
    const payload = safePayload(item.payloadJson);
    const proposal = await prisma.proposal.findFirst({
      where: { id: item.relatedProposalId, tenantId: item.tenantId },
      select: { emailHistory: true },
    });
    const emailHistory = JSON.parse(proposal?.emailHistory || '[]') as Array<Record<string, unknown>>;
    emailHistory.push({
      type: 'CHASE',
      chaseDay: payload.chaseDay || null,
      sentAt: new Date().toISOString(),
      approvalId: item.id,
    });
    await prisma.proposal.update({
      where: { id: item.relatedProposalId },
      data: { lastEmailedAt: new Date(), emailHistory: JSON.stringify(emailHistory) },
    });
    await prisma.activityLog.create({
      data: {
        tenantId: item.tenantId,
        userId,
        action: 'PROPOSAL_CHASE_SENT',
        entityType: 'PROPOSAL',
        entityId: item.relatedProposalId,
        proposalId: item.relatedProposalId,
        description: `Approved chase reminder sent (day ${payload.chaseDay || '?'})`,
        metadata: JSON.stringify({
          chaseDay: payload.chaseDay || null,
          approvalId: item.id,
        }),
      },
    });
  }
}

function safePayload(raw: string): Record<string, any> {
  try {
    const parsed = JSON.parse(raw || '{}');
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export async function approveAndSendApproval(opts: {
  tenantId: string;
  id: string;
  userId: string;
  subject?: string;
  bodyText?: string;
}): Promise<void> {
  const item = await getApprovalForTenant(opts.tenantId, opts.id);
  if (item.status !== 'PENDING') {
    throw new ApiError('ALREADY_DECIDED', 'This email has already been decided', 409);
  }
  if (item.expiresAt.getTime() <= Date.now()) {
    await expireOne(item);
    throw new ApiError('EXPIRED', 'This email expired before it was approved, so it was not sent', 409);
  }

  const subject = (opts.subject ?? item.subject).trim();
  const bodyText = (opts.bodyText ?? item.bodyText).trim();
  if (subject.length < 1 || bodyText.length < 1) {
    throw new ApiError('VALIDATION_ERROR', 'Subject and body are required', 400);
  }

  const claimed = await prisma.clientEmailApproval.updateMany({
    where: { id: item.id, tenantId: opts.tenantId, status: 'PENDING' },
    data: {
      subject,
      bodyText,
      decidedAt: new Date(),
      decidedById: opts.userId,
    },
  });
  if (claimed.count === 0) {
    throw new ApiError('ALREADY_DECIDED', 'This email has already been decided', 409);
  }

  try {
    await sendApprovedItem(item, opts.userId, subject, bodyText);
  } catch (err) {
    await prisma.clientEmailApproval.updateMany({
      where: { id: item.id, tenantId: opts.tenantId, status: 'PENDING' },
      data: { decidedAt: null, decidedById: null },
    });
    throw err;
  }

  await prisma.clientEmailApproval.update({
    where: { id: item.id },
    data: { status: 'SENT', sentAt: new Date() },
  });

  await auditClientEmailEvent({
    tenantId: opts.tenantId,
    userId: opts.userId,
    action: 'CLIENT_EMAIL_APPROVED',
    itemId: item.id,
    extra: { source: item.source },
  });
  await auditClientEmailEvent({
    tenantId: opts.tenantId,
    userId: opts.userId,
    action: 'CLIENT_EMAIL_SENT',
    itemId: item.id,
    extra: { source: item.source },
  });
}

export async function rejectApproval(opts: {
  tenantId: string;
  id: string;
  userId: string;
  reason?: string;
}): Promise<void> {
  const item = await getApprovalForTenant(opts.tenantId, opts.id);
  if (item.status !== 'PENDING') {
    throw new ApiError('ALREADY_DECIDED', 'This email has already been decided', 409);
  }

  const claimed = await prisma.clientEmailApproval.updateMany({
    where: { id: item.id, tenantId: opts.tenantId, status: 'PENDING' },
    data: {
      status: 'REJECTED',
      decidedAt: new Date(),
      decidedById: opts.userId,
      rejectReason: opts.reason?.slice(0, 500) || null,
    },
  });
  if (claimed.count === 0) {
    throw new ApiError('ALREADY_DECIDED', 'This email has already been decided', 409);
  }

  if (item.source === 'MAIL_AUTO_REPLY' && item.relatedMailDraftId) {
    try {
      const { dismissDraft } = await import('../mailAutoReply/index.js');
      await dismissDraft(item.tenantId, item.relatedMailDraftId, opts.userId);
    } catch {
      /* draft may already have been dismissed in the inbox */
    }
  }
  if (item.source === 'TOUCHPOINT') {
    await markTouchpointSkipped(item.relatedTouchpointId, opts.tenantId);
  }

  await auditClientEmailEvent({
    tenantId: opts.tenantId,
    userId: opts.userId,
    action: 'CLIENT_EMAIL_REJECTED',
    itemId: item.id,
    extra: { source: item.source },
  });
}

async function expireOne(item: {
  id: string;
  tenantId: string;
  source: ClientEmailApprovalSource;
  relatedTouchpointId: string | null;
  relatedMailDraftId: string | null;
}): Promise<void> {
  const claimed = await prisma.clientEmailApproval.updateMany({
    where: { id: item.id, tenantId: item.tenantId, status: 'PENDING' },
    data: { status: 'EXPIRED', decidedAt: new Date() },
  });
  if (claimed.count === 0) return;
  if (item.source === 'TOUCHPOINT') {
    await markTouchpointSkipped(item.relatedTouchpointId, item.tenantId);
  }
  if (item.source === 'MAIL_AUTO_REPLY' && item.relatedMailDraftId) {
    await prisma.mailAiReplyDraft.updateMany({
      where: { id: item.relatedMailDraftId, tenantId: item.tenantId, status: 'pending' },
      data: { status: 'dismissed', decidedAt: new Date() },
    });
  }
  await auditClientEmailEvent({
    tenantId: item.tenantId,
    action: 'CLIENT_EMAIL_EXPIRED',
    itemId: item.id,
    extra: { source: item.source },
  });
}

export async function expireOverdueApprovals(tenantId?: string, now = new Date()): Promise<number> {
  const overdue = await prisma.clientEmailApproval.findMany({
    where: {
      status: 'PENDING',
      expiresAt: { lte: now },
      ...(tenantId ? { tenantId } : {}),
    },
    select: {
      id: true,
      tenantId: true,
      source: true,
      relatedTouchpointId: true,
      relatedMailDraftId: true,
    },
  });
  for (const item of overdue) {
    await expireOne(item);
  }
  return overdue.length;
}

export async function syncQueueAfterInboxDecision(opts: {
  tenantId: string;
  draftId: string;
  userId: string;
  outcome: 'sent' | 'rejected';
}): Promise<void> {
  const item = await prisma.clientEmailApproval.findFirst({
    where: {
      tenantId: opts.tenantId,
      relatedMailDraftId: opts.draftId,
      status: 'PENDING',
    },
  });
  if (!item) return;
  if (opts.outcome === 'sent') {
    await prisma.clientEmailApproval.update({
      where: { id: item.id },
      data: {
        status: 'SENT',
        decidedAt: new Date(),
        decidedById: opts.userId,
        sentAt: new Date(),
      },
    });
    await auditClientEmailEvent({
      tenantId: opts.tenantId,
      userId: opts.userId,
      action: 'CLIENT_EMAIL_SENT',
      itemId: item.id,
      extra: { source: item.source, via: 'inbox' },
    });
    return;
  }
  await prisma.clientEmailApproval.update({
    where: { id: item.id },
    data: {
      status: 'REJECTED',
      decidedAt: new Date(),
      decidedById: opts.userId,
    },
  });
  await auditClientEmailEvent({
    tenantId: opts.tenantId,
    userId: opts.userId,
    action: 'CLIENT_EMAIL_REJECTED',
    itemId: item.id,
    extra: { source: item.source, via: 'inbox' },
  });
}
