import type { ClientEmailApprovalSource, EmailMessageType } from '@prisma/client';
import { prisma } from '../../config/database.js';
import { ApiError } from '../../middleware/errorHandler.js';
import { tenantMailer } from '../tenantMailer.js';
import { notifyStaffOfWaitingApprovals } from './notify.js';
import { requiresClientEmailApproval } from './settings.js';

export const SOURCE_JOB_LABELS: Record<ClientEmailApprovalSource, string> = {
  EMAIL_AUTOMATION: 'Daily proposal reminders',
  PROPOSAL_CHASE: 'Proposal chase',
  TOUCHPOINT: 'Client touchpoints',
  MAIL_AUTO_REPLY: 'Mailbox AI replies',
  DOCUMENT_REQUEST: 'Document request reminders',
};

const OPEN_STATUSES = ['PENDING', 'SENDING'] as const;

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

export type AutomatedDispatchResult =
  | { outcome: 'sent'; messageId?: string }
  | { outcome: 'held'; approvalId: string }
  | { outcome: 'already_handled'; approvalId: string; status: string }
  | { outcome: 'send_failed'; error?: string };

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
      },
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

/**
 * Send an automatic client email, or hold it when the firm requires approval.
 * An existing queue row is never sent just because the firm later switched
 * back to fully automated — a person still has to approve or reject it.
 */
export async function sendOrHoldAutomatedClientEmail(
  input: QueueClientEmailInput & { settingsJson?: string | null }
): Promise<AutomatedDispatchResult> {
  const existing = await findApprovalBySourceKey(input.tenantId, input.sourceKey);
  if (existing) {
    return { outcome: 'already_handled', approvalId: existing.id, status: existing.status };
  }

  let settingsJson = input.settingsJson;
  if (settingsJson === undefined) {
    const tenant = await prisma.tenant.findUnique({
      where: { id: input.tenantId },
      select: { settings: true },
    });
    settingsJson = tenant?.settings ?? null;
  }

  if (!requiresClientEmailApproval(settingsJson)) {
    const result = await tenantMailer.send({
      tenantId: input.tenantId,
      messageType: (input.messageType as EmailMessageType) || 'OTHER',
      message: {
        to: input.recipientEmail,
        subject: input.subject,
        text: input.bodyText,
        html: input.bodyHtml || input.bodyText.replace(/\n/g, '<br>'),
        replyTo: input.replyTo || undefined,
      },
      relatedIds: {
        proposalId: input.relatedProposalId || undefined,
        clientId: input.relatedClientId || undefined,
        touchpointId: input.relatedTouchpointId || undefined,
      },
    });
    if (!result.success) {
      return { outcome: 'send_failed', error: result.error };
    }
    return { outcome: 'sent', messageId: result.messageId };
  }

  const queued = await queueAutomaticClientEmail(input);
  if (queued.created) {
    await notifyStaffOfWaitingApprovals(input.tenantId);
  }
  return { outcome: 'held', approvalId: queued.id };
}

export async function listPendingApprovals(tenantId: string) {
  return prisma.clientEmailApproval.findMany({
    where: { tenantId, status: { in: [...OPEN_STATUSES] } },
    orderBy: { createdAt: 'asc' },
  });
}

export async function getApprovalSummary(tenantId: string) {
  const pendingCount = await prisma.clientEmailApproval.count({
    where: { tenantId, status: { in: [...OPEN_STATUSES] } },
  });
  return { pendingCount };
}

export async function getApprovalForTenant(tenantId: string, id: string) {
  const item = await prisma.clientEmailApproval.findFirst({
    where: { id, tenantId },
  });
  if (!item) {
    throw new ApiError('NOT_FOUND', 'That email is not in this practice queue', 404);
  }
  return item;
}

export async function heldTouchpointIdsForTenant(tenantId: string): Promise<Set<string>> {
  const rows = await prisma.clientEmailApproval.findMany({
    where: {
      tenantId,
      relatedTouchpointId: { not: null },
      status: { in: [...OPEN_STATUSES] },
    },
    select: { relatedTouchpointId: true },
  });
  return new Set(
    rows
      .map((row) => row.relatedTouchpointId)
      .filter((id): id is string => typeof id === 'string' && id.length > 0)
  );
}

function safePayload(raw: string): Record<string, any> {
  try {
    const parsed = JSON.parse(raw || '{}');
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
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
  userId: string
): Promise<void> {
  if (item.source === 'MAIL_AUTO_REPLY' && item.relatedMailDraftId) {
    const draft = await prisma.mailAiReplyDraft.findFirst({
      where: { id: item.relatedMailDraftId, tenantId: item.tenantId },
      select: { status: true },
    });
    if (draft?.status === 'sent') return;
    const { approveDraft } = await import('../mailAutoReply/index.js');
    const result = await approveDraft(
      item.tenantId,
      item.relatedMailDraftId,
      userId,
      item.bodyText
    );
    if (!result.sent) {
      throw new ApiError('SEND_UNAVAILABLE', 'The email could not be sent. Please try again.', 502);
    }
    return;
  }

  if (item.source === 'TOUCHPOINT' && item.relatedTouchpointId) {
    const { sendApprovedTouchpoint } = await import('../../jobs/touchpointEngine.js');
    const ok = await sendApprovedTouchpoint(item.relatedTouchpointId, item.tenantId, userId, {
      subject: item.subject,
      bodyText: item.bodyText,
    });
    if (!ok) {
      throw new ApiError('SEND_UNAVAILABLE', 'The email could not be sent. Please try again.', 502);
    }
    return;
  }

  if (item.source === 'DOCUMENT_REQUEST' && item.relatedDocumentRequestId) {
    const { resendDocumentRequest } = await import('../documentRequestService.js');
    await resendDocumentRequest({
      tenantId: item.tenantId,
      requestId: item.relatedDocumentRequestId,
      actorId: userId,
    });
    return;
  }

  const result = await tenantMailer.send({
    tenantId: item.tenantId,
    messageType: (item.messageType as EmailMessageType) || 'FOLLOW_UP',
    message: {
      to: item.recipientEmail,
      subject: item.subject,
      text: item.bodyText,
      html: item.bodyHtml || item.bodyText.replace(/\n/g, '<br>'),
      replyTo: item.replyTo || undefined,
    },
    relatedIds: {
      proposalId: item.relatedProposalId || undefined,
      clientId: item.relatedClientId || undefined,
      touchpointId: item.relatedTouchpointId || undefined,
    },
  });

  if (!result.success) {
    throw new ApiError('SEND_UNAVAILABLE', 'The email could not be sent. Please try again.', 502);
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
    const emailHistory = JSON.parse(proposal?.emailHistory || '[]') as Array<
      Record<string, unknown>
    >;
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

export async function approveAndSendApproval(opts: {
  tenantId: string;
  id: string;
  userId: string;
}): Promise<void> {
  const item = await getApprovalForTenant(opts.tenantId, opts.id);

  // Claim by moving PENDING -> SENDING. A second approver sees count 0 and
  // cannot send the same email again.
  const claimed = await prisma.clientEmailApproval.updateMany({
    where: { id: item.id, tenantId: opts.tenantId, status: 'PENDING' },
    data: {
      status: 'SENDING',
      decidedAt: new Date(),
      decidedById: opts.userId,
    },
  });
  if (claimed.count === 0) {
    throw new ApiError('ALREADY_DECIDED', 'This email has already been decided', 409);
  }

  try {
    await sendApprovedItem({ ...item, status: 'SENDING' }, opts.userId);
  } catch (err) {
    await prisma.clientEmailApproval.updateMany({
      where: { id: item.id, tenantId: opts.tenantId, status: 'SENDING' },
      data: { status: 'PENDING', decidedAt: null, decidedById: null },
    });
    throw err;
  }

  await prisma.clientEmailApproval.update({
    where: { id: item.id },
    data: { status: 'SENT', sentAt: new Date() },
  });

  await prisma.activityLog.create({
    data: {
      tenantId: opts.tenantId,
      userId: opts.userId,
      action: 'CLIENT_EMAIL_APPROVED',
      entityType: 'CLIENT_EMAIL_APPROVAL',
      entityId: item.id,
      description: `Approved client email to ${item.recipientEmail}`,
      metadata: JSON.stringify({
        source: item.source,
        decidedAt: new Date().toISOString(),
      }),
    },
  });
}

export async function rejectApproval(opts: {
  tenantId: string;
  id: string;
  userId: string;
  reason?: string;
}): Promise<void> {
  const item = await getApprovalForTenant(opts.tenantId, opts.id);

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

  await prisma.activityLog.create({
    data: {
      tenantId: opts.tenantId,
      userId: opts.userId,
      action: 'CLIENT_EMAIL_REJECTED',
      entityType: 'CLIENT_EMAIL_APPROVAL',
      entityId: item.id,
      description: `Rejected client email to ${item.recipientEmail}`,
      metadata: JSON.stringify({
        source: item.source,
        reason: opts.reason || null,
        decidedAt: new Date().toISOString(),
      }),
    },
  });
}
