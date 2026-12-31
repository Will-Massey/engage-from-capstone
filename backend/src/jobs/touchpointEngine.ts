/**
 * Client Touchpoint Workflow Engine
 *
 * Responsibilities:
 * - React to lifecycle events (proposal accepted, AML complete, etc.)
 * - Schedule time-delay and deadline-driven touchpoints
 * - Run periodic job to send due touchpoints
 * - Respect human approval gates
 * - Respect per-client pause + marketing consent
 * - Escalate info chase (up to 3 reminders)
 * - Log everything via ActivityLog for audit
 *
 * Templates live in the DB (TouchpointTemplate) so non-technical staff can edit copy.
 */

import { prisma } from '../config/database.js';
import { getFrontendUrl } from '../config/urls.js';
import { tenantMailer } from '../services/tenantMailer.js';
import logger from '../config/logger.js';
import { PDFGenerator } from '../services/pdfGenerator.js';
import { createClientPortalLink } from '../services/proposalSharingService.js';
import {
  buildMergeContext,
  renderTouchpointSubject,
  renderTouchpointTemplate,
} from '../templates/touchpoint.js';
import { tryGenerateTouchpointEmail } from '../services/ai/lifecycleAiEmailService.js';
import { recordPracticeFirstWin } from '../services/firstWin.js';
import {
  findApprovalBySourceKey,
  heldTouchpointIdsForTenant,
  sendOrHoldAutomatedClientEmail,
} from '../services/clientEmailApprovals/queue.js';
import { requiresClientEmailApproval } from '../services/clientEmailApprovals/settings.js';
import {
  roundRobinTake,
  takeUnheldDue,
  TOUCHPOINT_PER_TENANT_BATCH,
  TOUCHPOINT_PER_TENANT_SCAN,
  TOUCHPOINT_RUN_CAP,
} from './touchpointDueSelection.js';

import type {
  ClientLifecycleStage,
  TouchpointStatus,
  TouchpointTriggerType,
  TouchpointChannel,
  TouchpointTone,
} from '@prisma/client';

// Re-export for consumers
export {
  ClientLifecycleStage,
  TouchpointStatus,
  TouchpointTriggerType,
  TouchpointChannel,
  TouchpointTone,
};

const TOUCHPOINT_ACTION_PREFIX = 'TOUCHPOINT_';

interface SendResult {
  success: boolean;
  error?: string;
}

/**
 * Main entry point for the background job.
 * Should be called on a schedule (e.g. every 15-60 minutes) + on demand for events.
 */
export async function runTouchpointEngine(): Promise<{
  checked: number;
  sent: number;
  skipped: number;
  errors: number;
  humanApprovalQueued: number;
}> {
  const stats = { checked: 0, sent: 0, skipped: 0, errors: 0, humanApprovalQueued: 0 };

  try {
    const due = await findDueTouchpoints();
    stats.checked = due.length;

    for (const tp of due) {
      const result = await processDueTouchpoint(tp);
      if (result.sent) stats.sent++;
      if (result.humanApproval) stats.humanApprovalQueued++;
      if (result.skipped) stats.skipped++;
      if (result.error) stats.errors++;
    }

    logger.info('Touchpoint engine run complete', stats);
    return stats;
  } catch (err) {
    logger.error('Touchpoint engine failed', err);
    throw err;
  }
}

async function findDueTouchpoints() {
  const now = new Date();

  const where = {
    status: 'PENDING' as const,
    scheduledFor: { lte: now },
    client: {
      touchpointsPaused: false,
      isActive: true,
    },
  };

  const include = {
    client: {
      select: {
        id: true,
        name: true,
        contactName: true,
        contactEmail: true,
        lifecycleStage: true,
        marketingConsent: true,
        touchpointsPaused: true,
        tenantId: true,
      },
    },
    template: true,
    tenant: { select: { id: true, name: true, settings: true } },
  };

  // Fetch a bounded slice per firm, skip that firm's held emails, then
  // round-robin. One firm's approval queue cannot occupy the run or make
  // the due query depend on every other firm's held items.
  const tenantGroups = await prisma.touchpoint.groupBy({
    by: ['tenantId'],
    where,
  });

  const perTenant = await Promise.all(
    tenantGroups.map(async (group) => {
      const [heldIds, candidates] = await Promise.all([
        heldTouchpointIdsForTenant(group.tenantId),
        prisma.touchpoint.findMany({
          where: { ...where, tenantId: group.tenantId },
          include,
          orderBy: { scheduledFor: 'asc' },
          take: TOUCHPOINT_PER_TENANT_SCAN,
        }),
      ]);
      return takeUnheldDue(candidates, heldIds, TOUCHPOINT_PER_TENANT_BATCH);
    })
  );

  return roundRobinTake(perTenant, TOUCHPOINT_RUN_CAP);
}

async function processDueTouchpoint(tp: Awaited<ReturnType<typeof findDueTouchpoints>>[number]) {
  const { client, template, tenant } = tp;

  // Per-client global pause
  if (client.touchpointsPaused) {
    await markSkipped(tp.id, 'Client has touchpoints paused');
    return { skipped: true };
  }

  // Marketing consent gate
  if (template?.isMarketing && !client.marketingConsent) {
    await markSkipped(tp.id, 'Marketing consent not granted');
    return { skipped: true };
  }

  // Approval-mode firms hold automatic client emails for an owner or admin.
  // Held touchpoints stay out of the due query so they cannot crowd out other firms.
  if (tp.channel === 'EMAIL' && requiresClientEmailApproval(tenant?.settings)) {
    const sourceKey = `touchpoint:${tp.id}`;
    const existing = await findApprovalBySourceKey(tp.tenantId, sourceKey);
    if (existing) {
      return { humanApproval: existing.status === 'PENDING' || existing.status === 'SENDING' };
    }
    const prepared = await prepareTouchpointMessage(tp);
    if (!prepared.ok) {
      logger.error(`Could not prepare touchpoint ${tp.id}: ${prepared.error}`);
      return { error: true };
    }
    const held = await sendOrHoldAutomatedClientEmail({
      tenantId: tp.tenantId,
      settingsJson: tenant?.settings,
      source: 'TOUCHPOINT',
      sourceKey,
      recipientEmail: client.contactEmail,
      recipientName: client.contactName || client.name,
      subject: prepared.subject,
      bodyText: prepared.textBody,
      bodyHtml: prepared.htmlBody,
      messageType: 'TOUCHPOINT',
      relatedClientId: client.id,
      relatedTouchpointId: tp.id,
      payload: { stage: tp.stage },
    });
    if (held.outcome === 'held' || held.outcome === 'already_handled') {
      await logActivity({
        tenantId: tp.tenantId,
        action: `${TOUCHPOINT_ACTION_PREFIX}AWAITING_APPROVAL`,
        entityType: 'TOUCHPOINT',
        entityId: tp.id,
        clientId: client.id,
        description: `Touchpoint awaiting approval: ${tp.stage}`,
      });
      return { humanApproval: true };
    }
    if (held.outcome === 'send_failed') {
      logger.error(`Touchpoint ${tp.id} did not send: ${held.error}`);
      return { error: true };
    }
    if (held.outcome === 'sent') {
      await prisma.touchpoint.update({
        where: { id: tp.id },
        data: { status: 'SENT', sentAt: new Date() },
      });
      return { sent: true };
    }
  }

  // Human approval gate
  if (tp.requiresHumanApproval) {
    // Leave as PENDING; the approval queue UI will handle sending
    await logActivity({
      tenantId: tp.tenantId,
      action: `${TOUCHPOINT_ACTION_PREFIX}AWAITING_APPROVAL`,
      entityType: 'TOUCHPOINT',
      entityId: tp.id,
      clientId: client.id,
      description: `Touchpoint awaiting human approval: ${tp.stage}`,
    });
    return { humanApproval: true };
  }

  // Send it
  const result = await sendTouchpoint(tp);

  if (result.success) {
    await prisma.touchpoint.update({
      where: { id: tp.id },
      data: {
        status: 'SENT',
        sentAt: new Date(),
      },
    });

    if (tp.stage === 'ENGAGEMENT_LETTER_SENT') {
      await stampEngagementLetterSent(tp.tenantId, client.id);
    }

    await logActivity({
      tenantId: tp.tenantId,
      action: `${TOUCHPOINT_ACTION_PREFIX}SENT`,
      entityType: 'TOUCHPOINT',
      entityId: tp.id,
      clientId: client.id,
      description: `Touchpoint sent via ${tp.channel}: ${tp.stage}`,
    });

    // Advance client stage if this was a terminal action for the stage
    const newStage = await maybeAdvanceLifecycle(client.id, tp.stage);

    // Fire external webhook if configured (for practice management sync)
    if (newStage) {
      await fireStageWebhook(tenant.id, client.id, tp.stage, newStage);
    }

    // For info chase escalation: flag human only after 3 sends
    if (tp.stage === 'INFO_REQUESTED') {
      await scheduleInfoChaseEscalation(client.id, tp);
    }

    return { sent: true };
  } else {
    logger.error(`Failed to send touchpoint ${tp.id}: ${result.error}`);
    return { error: true };
  }
}

async function prepareTouchpointMessage(
  tp: any
): Promise<
  { ok: true; subject: string; htmlBody: string; textBody: string } | { ok: false; error: string }
> {
  const { client, template, tenant, channel } = tp;

  if (!template) {
    return { ok: false, error: 'No template attached' };
  }

  const mergeExtras = await buildTouchpointMergeExtras(tp.stage, client.id, tp.tenantId);

  const context = buildMergeContext({
    client,
    tenant,
    nextStep: inferNextStep(tp.stage),
    dueDate: tp.scheduledFor,
    extra: mergeExtras,
  });

  let subject = renderTouchpointSubject(template.subject, context);
  let htmlBody = renderTouchpointTemplate(template.body, context);
  let textBody = htmlBody
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (channel === 'EMAIL') {
    const aiDraft = await tryGenerateTouchpointEmail(
      tp.tenantId,
      client.id,
      tp.stage,
      {
        next_step: context.next_step,
        due_date: context.due_date,
        aml_portal_link: context.aml_portal_link,
        portal_link: context.portal_link,
        notes: tp.notes || undefined,
        tone: template.tone,
      },
      tenant?.settings
    );

    if (aiDraft) {
      subject = aiDraft.subject;
      htmlBody = aiDraft.html || aiDraft.body;
      textBody = aiDraft.body;
      logger.info(`Using Clara touchpoint email for client ${client.id} (${tp.stage})`);
    }
  }

  return { ok: true, subject, htmlBody, textBody };
}

async function sendTouchpoint(
  tp: any,
  override?: { subject: string; bodyText: string }
): Promise<SendResult> {
  const { client, channel } = tp;

  const prepared = await prepareTouchpointMessage(tp);
  if (!prepared.ok) {
    return { success: false, error: prepared.error };
  }

  const subject = override?.subject || prepared.subject;
  const textBody = override?.bodyText || prepared.textBody;
  const htmlBody = override?.bodyText
    ? override.bodyText.replace(/\n/g, '<br>')
    : prepared.htmlBody;

  const attachments = await buildTouchpointAttachments(tp.stage, client.id, tp.tenantId);

  if (channel === 'EMAIL') {
    const res = await tenantMailer.send({
      tenantId: tp.tenantId,
      messageType: 'TOUCHPOINT',
      message: {
        to: client.contactEmail,
        subject,
        html: htmlBody,
        text: textBody,
        attachments,
      },
      relatedIds: {
        clientId: client.id,
        touchpointId: tp.id,
      },
    });

    return res.success ? { success: true } : { success: false, error: res.error };
  }

  if (channel === 'SMS') {
    const { sendTwilioSms } = await import('../utils/twilioSms.js');
    if (client.contactPhone) {
      const sent = await sendTwilioSms(
        client.contactPhone,
        `${subject}\n\n${textBody}`.slice(0, 1600)
      );
      if (sent) {
        logger.info(`[SMS] Sent touchpoint to ${client.contactPhone}`);
        return { success: true };
      }
    }
    logger.info(`[SMS] Skipped — no phone or Twilio not configured: ${subject}`);
    return { success: false, error: 'SMS delivery unavailable (missing phone or Twilio config)' };
  }

  if (channel === 'IN_APP') {
    // Future: create notification record for client portal
    logger.info(`[IN_APP] Touchpoint created for client portal: ${tp.stage}`);
    return { success: true };
  }

  return { success: false, error: `Unsupported channel: ${channel}` };
}

/* =====================
   EVENT TRIGGERS
   ===================== */

/**
 * Called when a proposal is accepted for a client.
 * Creates the welcome + AML pending touchpoints (in parallel as per spec).
 */
export async function triggerProposalAccepted(clientId: string, tenantId: string): Promise<void> {
  const client = await prisma.client.findUnique({
    where: { id: clientId },
    include: { tenant: { select: { id: true, name: true } } },
  });
  if (!client) return;

  // Update stage
  await prisma.client.update({
    where: { id: clientId },
    data: { lifecycleStage: 'PROPOSAL_ACCEPTED' },
  });

  // 1. Warm welcome (immediate, low friction)
  await createTouchpoint({
    clientId,
    tenantId,
    stage: 'PROPOSAL_ACCEPTED',
    triggerType: 'EVENT',
    scheduledFor: new Date(),
    requiresHumanApproval: false,
    channel: 'EMAIL',
    tone: 'WARM',
  });

  // 2. AML / ID verification (can run in parallel)
  await createTouchpoint({
    clientId,
    tenantId,
    stage: 'AML_PENDING',
    triggerType: 'EVENT',
    scheduledFor: new Date(Date.now() + 1000 * 60 * 10), // slight delay so welcome arrives first
    requiresHumanApproval: false,
    channel: 'EMAIL',
    tone: 'NEUTRAL',
  });

  await logActivity({
    tenantId,
    action: `${TOUCHPOINT_ACTION_PREFIX}TRIGGERED`,
    entityType: 'CLIENT',
    entityId: clientId,
    clientId,
    description: 'Proposal accepted — touchpoint sequence started',
  });
}

/**
 * Called when AML is marked complete (from UI or external system).
 */
export async function triggerAmlComplete(clientId: string, tenantId: string): Promise<void> {
  await prisma.client.update({
    where: { id: clientId },
    data: {
      lifecycleStage: 'AML_COMPLETE',
      amlCompletedAt: new Date(),
    },
  });

  // Queue engagement letter
  await createTouchpoint({
    clientId,
    tenantId,
    stage: 'ENGAGEMENT_LETTER_SENT',
    triggerType: 'EVENT',
    scheduledFor: new Date(),
    requiresHumanApproval: true, // often needs partner sign-off before sending
    channel: 'EMAIL',
    tone: 'NEUTRAL',
  });
}

/**
 * When client signs the engagement letter.
 */
export async function triggerEngagementLetterSigned(
  clientId: string,
  tenantId: string
): Promise<void> {
  await prisma.client.update({
    where: { id: clientId },
    data: {
      lifecycleStage: 'ENGAGEMENT_LETTER_SIGNED',
      engagementLetterSignedAt: new Date(),
    },
  });

  await logActivity({
    tenantId,
    action: `${TOUCHPOINT_ACTION_PREFIX}TRIGGERED`,
    entityType: 'CLIENT',
    entityId: clientId,
    clientId,
    description: 'Engagement letter signed — starting information request sequence',
  });

  await createInfoRequestSequence(clientId);
}

/**
 * Called when staff confirms client information has been received.
 */
export async function triggerInfoReceived(clientId: string, tenantId: string): Promise<void> {
  await prisma.touchpoint.updateMany({
    where: {
      clientId,
      stage: 'INFO_REQUESTED',
      status: 'PENDING',
    },
    data: { status: 'SKIPPED' },
  });

  await prisma.client.update({
    where: { id: clientId },
    data: { lifecycleStage: 'INFO_RECEIVED' },
  });

  await createTouchpoint({
    clientId,
    tenantId,
    stage: 'ONBOARDING_SETUP',
    triggerType: 'EVENT',
    scheduledFor: new Date(),
    requiresHumanApproval: false,
    channel: 'EMAIL',
    tone: 'WARM',
  });

  await createTouchpoint({
    clientId,
    tenantId,
    stage: 'KICKOFF_SENT',
    triggerType: 'TIME_DELAY',
    scheduledFor: new Date(Date.now() + 24 * 60 * 60 * 1000),
    requiresHumanApproval: false,
    channel: 'EMAIL',
    tone: 'WARM',
    notes: 'Kick-off email day after onboarding setup',
  });

  await logActivity({
    tenantId,
    action: 'CLIENT_INFO_RECEIVED',
    entityType: 'CLIENT',
    entityId: clientId,
    clientId,
    description: 'Information received — onboarding and kick-off touchpoints scheduled',
  });
}

/* =====================
   INFO CHASE + ESCALATION
   ===================== */

async function createInfoRequestSequence(clientId: string): Promise<void> {
  const client = await prisma.client.findUnique({
    where: { id: clientId },
    include: { tenant: true },
  });
  if (!client) return;

  const tenantId = client.tenantId;

  await prisma.client.update({
    where: { id: clientId },
    data: { lifecycleStage: 'INFO_REQUESTED' },
  });

  // First request
  await createTouchpoint({
    clientId,
    tenantId,
    stage: 'INFO_REQUESTED',
    triggerType: 'EVENT',
    scheduledFor: new Date(),
    requiresHumanApproval: false,
    channel: 'EMAIL',
    tone: 'WARM',
  });

  // Schedule two escalating reminders (time delay)
  const delays = [3, 7]; // days
  const tones: TouchpointTone[] = ['NEUTRAL', 'URGENT'];

  for (let i = 0; i < delays.length; i++) {
    const when = new Date(Date.now() + delays[i] * 24 * 60 * 60 * 1000);
    await createTouchpoint({
      clientId,
      tenantId,
      stage: 'INFO_REQUESTED',
      triggerType: 'TIME_DELAY',
      scheduledFor: when,
      requiresHumanApproval: false,
      channel: 'EMAIL',
      tone: tones[i],
      notes: `Escalation #${i + 1}`,
    });
  }
}

async function scheduleInfoChaseEscalation(clientId: string, previous: any) {
  const sentCount = await prisma.touchpoint.count({
    where: {
      clientId,
      stage: 'INFO_REQUESTED',
      status: 'SENT',
    },
  });

  if (sentCount < 3) return;

  const existingFlag = await prisma.touchpoint.findFirst({
    where: {
      clientId,
      stage: 'INFO_REQUESTED',
      requiresHumanApproval: true,
      status: 'PENDING',
    },
  });

  if (existingFlag) return;

  await createTouchpoint({
    clientId,
    tenantId: previous.tenantId,
    stage: 'INFO_REQUESTED',
    triggerType: 'EVENT',
    scheduledFor: new Date(),
    requiresHumanApproval: true,
    channel: 'IN_APP',
    tone: 'URGENT',
    notes: 'Info still outstanding after 3 attempts — needs human follow-up',
  });
}

/* =====================
   DEADLINE DRIVEN TOUCHPOINTS
   ===================== */

/**
 * Example: call this from a daily job or when client dates are updated.
 * Only creates if a due date is within the window and no active reminder exists.
 */
export async function scheduleDeadlineReminders(clientId: string, tenantId: string) {
  const client = await prisma.client.findUnique({ where: { id: clientId } });
  if (!client) return;

  const dates = [
    {
      stage: 'MILESTONE_CHECK_IN' as ClientLifecycleStage,
      date: client.nextVatDueDate,
      label: 'VAT',
    },
    {
      stage: 'MILESTONE_CHECK_IN' as ClientLifecycleStage,
      date: client.nextAccountsDueDate,
      label: 'Accounts',
    },
    {
      stage: 'MILESTONE_CHECK_IN' as ClientLifecycleStage,
      date: client.nextConfirmationStatementDue,
      label: 'Confirmation Statement',
    },
  ];

  for (const d of dates) {
    if (!d.date) continue;

    const due = new Date(d.date);
    // Schedule 14 days before (example window)
    const scheduled = new Date(due.getTime() - 14 * 24 * 60 * 60 * 1000);

    // Avoid duplicates
    const existing = await prisma.touchpoint.findFirst({
      where: {
        clientId,
        stage: d.stage,
        scheduledFor: { gte: new Date(scheduled.getTime() - 1000 * 60 * 60 * 24) },
        status: { in: ['PENDING', 'SENT'] },
      },
    });

    if (!existing) {
      await createTouchpoint({
        clientId,
        tenantId,
        stage: d.stage,
        triggerType: 'TIME_DELAY',
        scheduledFor: scheduled,
        requiresHumanApproval: false,
        channel: 'EMAIL',
        tone: 'NEUTRAL',
        notes: `${d.label} deadline reminder`,
      });
    }
  }
}

/* =====================
   PORTAL LINKS & ATTACHMENTS
   ===================== */

function frontendBaseUrl(): string {
  return getFrontendUrl();
}

async function ensureClientPortalToken(clientId: string): Promise<string> {
  const client = await prisma.client.findUnique({
    where: { id: clientId },
    select: { portalToken: true, portalEnabled: true, portalTokenExpiry: true },
  });

  if (
    client?.portalToken &&
    client.portalEnabled &&
    client.portalTokenExpiry &&
    client.portalTokenExpiry > new Date()
  ) {
    return client.portalToken;
  }

  const { token } = await createClientPortalLink(clientId, 90);
  return token;
}

async function buildTouchpointMergeExtras(
  stage: ClientLifecycleStage,
  clientId: string,
  _tenantId: string
): Promise<Record<string, string>> {
  const base = frontendBaseUrl();
  const needsPortal = stage === 'AML_PENDING' || stage === 'ENGAGEMENT_LETTER_SENT';

  if (!needsPortal) return {};

  const token = await ensureClientPortalToken(clientId);
  return {
    aml_portal_link: `${base}/onboarding/aml/${token}`,
    portal_link: `${base}/portal/${token}`,
  };
}

async function buildTouchpointAttachments(
  stage: ClientLifecycleStage,
  clientId: string,
  tenantId: string
) {
  if (stage !== 'ENGAGEMENT_LETTER_SENT') return undefined;

  const proposal = await prisma.proposal.findFirst({
    where: { clientId, tenantId, status: 'ACCEPTED' },
    orderBy: { acceptedAt: 'desc' },
    select: { id: true, reference: true },
  });

  if (!proposal) return undefined;

  try {
    const pdf = await PDFGenerator.generateProposal(proposal.id);
    return [
      {
        filename: `engagement-letter-${proposal.reference}.pdf`,
        content: pdf,
        contentType: 'application/pdf',
      },
    ];
  } catch (err) {
    logger.warn(`Could not attach engagement PDF for client ${clientId}`, err);
    return undefined;
  }
}

/* =====================
   HELPERS
   ===================== */

async function createTouchpoint(params: {
  clientId: string;
  tenantId: string;
  stage: ClientLifecycleStage;
  triggerType: TouchpointTriggerType;
  scheduledFor: Date;
  requiresHumanApproval?: boolean;
  channel?: TouchpointChannel;
  tone?: TouchpointTone;
  notes?: string;
}) {
  // Find or create a default template for the stage if none exists for tenant
  let template = await prisma.touchpointTemplate.findFirst({
    where: { tenantId: params.tenantId, stage: params.stage, isActive: true },
  });

  if (!template) {
    template = await ensureDefaultTemplate(params.tenantId, params.stage);
  }

  return prisma.touchpoint.create({
    data: {
      clientId: params.clientId,
      tenantId: params.tenantId,
      stage: params.stage,
      triggerType: params.triggerType,
      scheduledFor: params.scheduledFor,
      requiresHumanApproval: params.requiresHumanApproval ?? false,
      channel: params.channel ?? 'EMAIL',
      templateId: template?.id,
      notes: params.notes,
    },
  });
}

async function ensureDefaultTemplate(tenantId: string, stage: ClientLifecycleStage) {
  const { getDefaultTouchpointForStage } =
    await import('../services/touchpointTemplateSeedService.js');
  const def = getDefaultTouchpointForStage(stage);
  if (!def) return null;

  return prisma.touchpointTemplate.create({
    data: {
      tenantId,
      stage,
      subject: def.subject,
      body: def.body,
      tone: def.tone as TouchpointTone,
      isMarketing: def.isMarketing,
      isActive: true,
    },
  });
}

async function markSkipped(id: string, reason: string) {
  await prisma.touchpoint.update({
    where: { id },
    data: { status: 'SKIPPED' },
  });
  await logActivity({
    tenantId: (await prisma.touchpoint.findUnique({ where: { id }, select: { tenantId: true } }))!
      .tenantId,
    action: `${TOUCHPOINT_ACTION_PREFIX}SKIPPED`,
    entityType: 'TOUCHPOINT',
    entityId: id,
    description: reason,
  });
}

async function maybeAdvanceLifecycle(
  clientId: string,
  stage: ClientLifecycleStage
): Promise<ClientLifecycleStage | undefined> {
  const nextStageMap: Partial<Record<ClientLifecycleStage, ClientLifecycleStage>> = {
    PROPOSAL_ACCEPTED: 'AML_PENDING',
    ENGAGEMENT_LETTER_SENT: 'ENGAGEMENT_LETTER_SENT',
    INFO_REQUESTED: 'INFO_REQUESTED',
    ONBOARDING_SETUP: 'ONBOARDING_SETUP',
    KICKOFF_SENT: 'ONGOING',
  };

  const next = nextStageMap[stage];
  if (next) {
    await prisma.client.update({
      where: { id: clientId },
      data: { lifecycleStage: next },
    });
    return next;
  }
  return undefined;
}

async function logActivity(data: {
  tenantId: string;
  action: string;
  entityType: string;
  entityId?: string;
  clientId?: string;
  description?: string;
}) {
  await prisma.activityLog.create({
    data: {
      tenantId: data.tenantId,
      action: data.action,
      entityType: data.entityType,
      entityId: data.entityId,
      description: data.description,
      metadata: JSON.stringify({ clientId: data.clientId }),
    },
  });
}

/** Engagement letter email reached the client. Counts as a practice first win when it is the first send. */
async function stampEngagementLetterSent(tenantId: string, clientId: string): Promise<void> {
  const sentAt = new Date();
  await prisma.client.update({
    where: { id: clientId },
    data: { engagementLetterSentAt: sentAt },
  });
  await recordPracticeFirstWin(tenantId, 'engagement_letter', 'emailed', sentAt);
}

function inferNextStep(stage: ClientLifecycleStage): string {
  const map: Partial<Record<ClientLifecycleStage, string>> = {
    PROPOSAL_ACCEPTED: 'Complete AML verification',
    AML_PENDING: 'Submit ID documents',
    AML_COMPLETE: 'Sign engagement letter',
    ENGAGEMENT_LETTER_SENT: 'Return signed letter',
    INFO_REQUESTED: 'Provide requested information',
    ONBOARDING_SETUP: 'We are setting up your account',
    KICKOFF_SENT: 'Your kick-off call or welcome pack',
  };
  return map[stage] || 'Next step in onboarding';
}

/**
 * Admin helper: approve and immediately send a human-gated touchpoint
 */
export async function sendApprovedTouchpoint(
  touchpointId: string,
  tenantId: string,
  userId?: string,
  override?: { subject: string; bodyText: string }
): Promise<boolean> {
  const tp = await prisma.touchpoint.findFirst({
    where: { id: touchpointId, tenantId },
    include: { client: true, tenant: true, template: true },
  });
  if (!tp || tp.status !== 'PENDING') return false;

  const result = await sendTouchpoint(tp, override);
  if (result.success) {
    await prisma.touchpoint.update({
      where: { id: touchpointId },
      data: { status: 'SENT', sentAt: new Date() },
    });

    if (tp.stage === 'ENGAGEMENT_LETTER_SENT') {
      await stampEngagementLetterSent(tp.tenantId, tp.clientId);
    }

    const newStage = await maybeAdvanceLifecycle(tp.clientId, tp.stage);
    if (newStage) {
      await fireStageWebhook(tp.tenantId, tp.clientId, tp.stage, newStage);
    }

    if (tp.stage === 'INFO_REQUESTED') {
      await scheduleInfoChaseEscalation(tp.clientId, tp);
    }

    await logActivity({
      tenantId: tp.tenantId,
      action: `${TOUCHPOINT_ACTION_PREFIX}APPROVED_AND_SENT`,
      entityType: 'TOUCHPOINT',
      entityId: touchpointId,
      description: `Approved by user ${userId || 'unknown'}`,
    });
    return true;
  }
  return false;
}

export async function approveAndSendTouchpoint(
  touchpointId: string,
  tenantId: string,
  userId?: string
): Promise<boolean> {
  const queued = await findApprovalBySourceKey(tenantId, `touchpoint:${touchpointId}`);
  if (queued && (queued.status === 'PENDING' || queued.status === 'SENDING')) {
    return false;
  }

  const tp = await prisma.touchpoint.findFirst({
    where: { id: touchpointId, tenantId },
    select: { requiresHumanApproval: true, status: true },
  });
  if (!tp || tp.status !== 'PENDING' || !tp.requiresHumanApproval) return false;
  return sendApprovedTouchpoint(touchpointId, tenantId, userId);
}

/**
 * Resolve the stage-change webhook URL: the TOUCHPOINT_WEBHOOK_URL env var
 * takes precedence, falling back to the tenant's settings JSON.
 */
export function resolveStageWebhookUrl(
  envUrl: string | undefined,
  tenantSettings: string | null | undefined
): string | null {
  if (envUrl) return envUrl;
  try {
    return JSON.parse(tenantSettings || '{}').touchpointWebhookUrl || null;
  } catch {
    return null;
  }
}

/**
 * Fire a webhook when a lifecycle stage advances.
 * Configure via TENANT settings or env var TOUCHPOINT_WEBHOOK_URL for simplicity.
 */
async function fireStageWebhook(
  tenantId: string,
  clientId: string,
  fromStage: ClientLifecycleStage,
  toStage: ClientLifecycleStage
) {
  try {
    const envUrl = process.env.TOUCHPOINT_WEBHOOK_URL;
    const tenant = envUrl ? null : await prisma.tenant.findUnique({ where: { id: tenantId } });
    const webhookUrl = resolveStageWebhookUrl(envUrl, tenant?.settings);

    if (!webhookUrl) return;

    await fetch(webhookUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        event: 'client.lifecycle.stage_changed',
        tenantId,
        clientId,
        from: fromStage,
        to: toStage,
        timestamp: new Date().toISOString(),
      }),
    }).catch(() => {}); // fire and forget, don't block
  } catch (e) {
    logger.warn('Webhook fire failed (non-fatal)', e);
  }
}

export default {
  runTouchpointEngine,
  triggerProposalAccepted,
  triggerAmlComplete,
  triggerEngagementLetterSigned,
  triggerInfoReceived,
  scheduleDeadlineReminders,
  approveAndSendTouchpoint,
  fireStageWebhook,
};
