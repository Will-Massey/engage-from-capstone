import { ApprovalStatus, ProposalStatus, UserRole } from '@prisma/client';
import { formatProposalDateLabel } from '@uk-proposal-platform/shared';
import { prisma } from '../../config/database.js';
import logger from '../../config/logger.js';
import { ApiError } from '../../middleware/errorHandler.js';
import { firstWinKindForProposal, recordPracticeFirstWin } from '../firstWin.js';
import { penceToPounds } from '../../utils/proposalPricing.js';
import { proposalMoneyForApi } from '../../utils/proposalServiceSnapshot.js';
import { getProposalSettings } from '../../utils/tenantProposalSettings.js';
import {
  canOverrideApproval,
  canSendProposal,
  resolveSenderPosition,
} from '../../routes/proposals/shared.js';

/**
 * The practice send path: email the client the proposal PDF and mark it SENT.
 * POST /api/proposals/:id/send and the Grok connector both call this.
 * It does not decide whether a bot is allowed to send. That gate sits in front.
 */
export type SendDraftActor = {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
  role: UserRole;
};

export type SendDraftBody = {
  aiSubject?: string;
  aiText?: string;
  aiHtml?: string;
  overrideAml?: boolean;
};

export async function sendDraftProposal(input: {
  proposalId: string;
  tenantId: string;
  user: SendDraftActor;
  body: SendDraftBody;
}): Promise<{ success: true; data: Record<string, unknown>; message: string }> {
  const { proposalId, tenantId, user, body: sendBody } = input;

  const proposal = await prisma.proposal.findFirst({
    where: {
      id: proposalId,
      tenantId,
    },
    include: {
      client: true,
      services: true,
      tenant: true,
    },
  });

  if (!proposal) {
    throw new ApiError('NOT_FOUND', 'Proposal not found', 404);
  }

  if (proposal.status !== 'DRAFT') {
    throw new ApiError('INVALID_STATUS', 'Proposal must be in draft status to send', 400);
  }

  const userRole = user.role;
  const overrideApproval = canOverrideApproval(userRole);

  if (proposal.approvalStatus === 'PENDING' && !overrideApproval) {
    throw new ApiError(
      'APPROVAL_PENDING',
      'This proposal is awaiting partner approval and cannot be sent yet',
      403
    );
  }

  if (proposal.approvalStatus === 'REJECTED' && !overrideApproval) {
    throw new ApiError(
      'APPROVAL_REJECTED',
      'This proposal was rejected. Revise and resubmit for partner approval before sending',
      403
    );
  }

  if (!canSendProposal(userRole, proposal.approvalStatus)) {
    throw new ApiError(
      'APPROVAL_REQUIRED',
      'Partner approval is required before this proposal can be sent',
      403
    );
  }

  // R2.3 — configurable AML gate: block sending until the client is CLEAR.
  // overrideAml mirrors the approval override: partner-level roles only.
  const proposalSettings = getProposalSettings(proposal.tenant.settings);
  const clientAmlStatus = proposal.client.amlStatus;
  const { AML_PARTNER_CHECKS_ENABLED } = await import('../../config/amlPartnerChecks.js');
  const amlBlocked =
    AML_PARTNER_CHECKS_ENABLED &&
    proposalSettings.blockSendUntilAmlCleared &&
    clientAmlStatus !== 'CLEAR';
  const amlOverrideUsed = amlBlocked && sendBody.overrideAml === true && overrideApproval;

  if (amlBlocked && !amlOverrideUsed) {
    throw new ApiError(
      'AML_NOT_CLEARED',
      `AML clearance is required before sending. The client's AML status is ${clientAmlStatus}.`,
      409
    );
  }

  if (!proposal.client.contactEmail) {
    throw new ApiError('NO_CLIENT_EMAIL', 'Client does not have an email address', 400);
  }

  const tenantSubdomain = proposal.tenant.subdomain;

  const { PDFGenerator } = await import('../pdfGenerator.js');
  const { tenantMailer } = await import('../tenantMailer.js');
  const { createShareableLink } = await import('../proposalSharingService.js');

  const pdfBuffer = await PDFGenerator.generateProposal(proposalId);
  const pdfHeader = pdfBuffer.subarray(0, 5).toString('ascii');
  if (!pdfHeader.startsWith('%PDF')) {
    logger.warn(
      `Proposal ${proposalId} PDF generation returned invalid header — attachment will be omitted`
    );
  }

  const frontendUrl = (process.env.FRONTEND_URL || 'https://capstonesoftware.co.uk/engage').replace(
    /\/$/,
    ''
  );
  let viewToken = proposal.shareToken;
  const tokenExpiry = proposal.shareTokenExpiry;
  if (
    !viewToken ||
    !tokenExpiry ||
    new Date(tokenExpiry).getTime() < Date.now() ||
    !proposal.publicAccessEnabled
  ) {
    const link = await createShareableLink(proposalId, 30, tenantSubdomain);
    viewToken = link.token;
  }
  const viewLink = `${frontendUrl}/proposals/view/${viewToken}`;

  const totalAmount = new Intl.NumberFormat('en-GB', {
    style: 'currency',
    currency: 'GBP',
  }).format(penceToPounds(proposal.totalPence));

  const emailResult = await tenantMailer.sendProposalEmail(
    tenantId,
    {
      to: proposal.client.contactEmail,
      clientName: proposal.client.name,
      companyNumber: proposal.client.companyNumber,
      proposalTitle: proposal.title,
      proposalReference: proposal.reference,
      viewLink,
      senderName: Array.from(new Set([user.firstName, user.lastName].filter(Boolean))).join(' '),
      senderPosition: await resolveSenderPosition(user.id, user.role),
      senderEmail: user.email,
      quoteDate: formatProposalDateLabel(new Date(proposal.quoteDate)),
      validUntil: formatProposalDateLabel(new Date(proposal.validUntil)),
      tenantName: proposal.tenant.name,
      totalAmount,
      serviceCount: proposal.services.length,
      attachment: pdfBuffer,
      aiSubject: sendBody.aiSubject,
      aiText: sendBody.aiText,
      aiHtml: sendBody.aiHtml,
    },
    { proposalId, clientId: proposal.clientId }
  );

  if (!emailResult.success) {
    throw new ApiError('EMAIL_SEND_FAILED', `Failed to send email: ${emailResult.error}`, 500);
  }

  // Update status (partners/admins sending without prior approval are auto-approved)
  const sentAt = new Date();
  const sendUpdateData: {
    status?: ProposalStatus;
    sentAt: Date;
    approvalStatus?: ApprovalStatus;
    approvedAt?: Date;
    approvedById?: string;
  } = {
    sentAt,
  };

  if (!['ACCEPTED', 'DECLINED', 'LOST', 'WITHDRAWN'].includes(proposal.status)) {
    sendUpdateData.status = 'SENT';
  }

  if (overrideApproval && proposal.approvalStatus !== 'APPROVED') {
    sendUpdateData.approvalStatus = 'APPROVED';
    sendUpdateData.approvedAt = new Date();
    sendUpdateData.approvedById = user.id;
  }

  const updatedProposal = await prisma.proposal.update({
    where: { id: proposalId },
    data: sendUpdateData,
  });

  // This path returns only after the client email succeeds, so the send method is emailed.
  await recordPracticeFirstWin(
    tenantId,
    firstWinKindForProposal(proposal.customFields),
    'emailed',
    sentAt
  );

  await prisma.activityLog.create({
    data: {
      tenantId,
      userId: user.id,
      action: 'PROPOSAL_SENT',
      entityType: 'PROPOSAL',
      entityId: proposal.id,
      description: `Sent proposal "${proposal.title}" to ${proposal.client.name} via email`,
    },
  });

  if (amlOverrideUsed) {
    await prisma.activityLog.create({
      data: {
        tenantId,
        userId: user.id,
        action: 'PROPOSAL_AML_OVERRIDE',
        entityType: 'PROPOSAL',
        entityId: proposal.id,
        description: `Sent proposal "${proposal.title}" with the AML gate overridden (client AML status: ${clientAmlStatus})`,
        metadata: JSON.stringify({ clientId: proposal.clientId, amlStatus: clientAmlStatus }),
      },
    });
  }

  const { emitIntegrationEvent } = await import('../integrationEvents.js');
  void emitIntegrationEvent(tenantId, proposal.id, 'proposal.sent');

  return {
    success: true,
    data: { ...updatedProposal, ...proposalMoneyForApi(updatedProposal) },
    message: 'Proposal sent successfully',
  };
}
