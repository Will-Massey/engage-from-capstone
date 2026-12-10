/**
 * Tenant-scoped share management, tracking, and signature audit routes
 * (authenticated /:id routes)
 */

import { Router } from 'express';
import { z } from 'zod';
import { formatProposalDateLabel } from '@uk-proposal-platform/shared';
import { prisma } from '../../config/database.js';
import { asyncHandler, ApiError } from '../../middleware/errorHandler.js';
import { authenticate } from '../../middleware/auth.js';
import { requireActiveSubscriptionOrTrial } from '../../middleware/tierLimits.js';
import {
  createShareableLink,
  revokeShareableLink,
  getProposalViewStats,
  getProposalSignatures,
  getSignatureAuditRecord,
  generateComplianceAuditTrail,
  generateProposalPdfUrl,
} from '../../services/proposalSharingService.js';
import { tenantMailer } from '../../services/tenantMailer.js';
import PDFGenerator from '../../services/pdfGenerator.js';
import { assertProposalSendable } from '../proposals/shared.js';
import { assertTenantCanSendProposals } from '../../services/subscriptionService.js';
import { firstWinKindForProposal, recordPracticeFirstWin } from '../../services/firstWin.js';

const router = Router();

// Create shareable link for proposal
router.post(
  '/:id/share',
  authenticate,
  asyncHandler(async (req, res) => {
    const schema = z.object({
      expiryDays: z.number().min(1).max(90).default(30),
    });

    const { expiryDays } = schema.parse(req.body);
    const { id } = req.params;
    const tenantId = req.tenantId!;
    const tenant = (req as any).tenant;

    // Verify proposal exists and belongs to tenant
    const proposal = await prisma.proposal.findFirst({
      where: {
        id,
        tenantId,
      },
      include: {
        client: true,
        tenant: true,
      },
    });

    if (!proposal) {
      throw new ApiError('PROPOSAL_NOT_FOUND', 'Proposal not found', 404);
    }

    const { token, shareUrl, expiresAt } = await createShareableLink(
      id,
      expiryDays,
      tenant.subdomain
    );

    // Log activity
    await prisma.activityLog.create({
      data: {
        tenantId,
        userId: req.user!.id,
        action: 'PROPOSAL_SHARE_LINK_CREATED',
        entityType: 'PROPOSAL',
        entityId: id,
        description: `Shareable link created for proposal ${proposal.reference}`,
        metadata: JSON.stringify({
          expiresAt,
          shareUrl,
        }),
        ipAddress: req.ip,
        userAgent: req.headers['user-agent'],
      },
    });

    // Sharing the link IS a send: a DRAFT the practice copies to a client
    // should move to SENT (and start being tracked/chased), subject to the
    // same guards as the email-send path — approval, AML, and subscription.
    if (proposal.status === 'DRAFT') {
      assertProposalSendable(proposal, req.user!.role);
      await assertTenantCanSendProposals(tenantId);

      const sentAt = new Date();
      await prisma.proposal.update({
        where: { id },
        data: { status: 'SENT', sentAt },
      });
      await recordPracticeFirstWin(
        tenantId,
        firstWinKindForProposal(proposal.customFields),
        'link_copied',
        sentAt
      );

      await prisma.activityLog.create({
        data: {
          tenantId,
          userId: req.user!.id,
          action: 'PROPOSAL_SENT',
          entityType: 'PROPOSAL',
          entityId: id,
          description: `Proposal ${proposal.reference} sent to ${proposal.client.name} (link shared)`,
          proposalId: id,
          ipAddress: req.ip,
          userAgent: req.headers['user-agent'],
        },
      });
    }

    res.json({
      success: true,
      data: {
        token,
        shareUrl,
        expiresAt,
        pdfUrl: generateProposalPdfUrl(token, tenant.subdomain),
      },
    });
  })
);

// Revoke shareable link
router.delete(
  '/:id/share',
  authenticate,
  asyncHandler(async (req, res) => {
    const { id } = req.params;
    const tenantId = req.tenantId!;

    const proposal = await prisma.proposal.findFirst({
      where: {
        id,
        tenantId,
      },
    });

    if (!proposal) {
      throw new ApiError('PROPOSAL_NOT_FOUND', 'Proposal not found', 404);
    }

    await revokeShareableLink(id);

    // Log activity
    await prisma.activityLog.create({
      data: {
        tenantId,
        userId: req.user!.id,
        action: 'PROPOSAL_SHARE_LINK_REVOKED',
        entityType: 'PROPOSAL',
        entityId: id,
        description: `Shareable link revoked for proposal ${proposal.reference}`,
        ipAddress: req.ip,
        userAgent: req.headers['user-agent'],
      },
    });

    res.json({
      success: true,
      message: 'Shareable link revoked',
    });
  })
);

// Send proposal via email
router.post(
  '/:id/email',
  authenticate,
  requireActiveSubscriptionOrTrial,
  asyncHandler(async (req, res) => {
    const schema = z.object({
      to: z.string().email().optional(),
      cc: z.array(z.string().email()).optional(),
      subject: z.string().optional(),
      message: z.string().optional(),
      includePdf: z.boolean().default(true),
    });

    const { to: toOverride, cc, subject, message, includePdf } = schema.parse(req.body);
    const { id } = req.params;
    const tenantId = req.tenantId!;
    const tenant = (req as any).tenant;

    // Get proposal
    const proposal = await prisma.proposal.findFirst({
      where: {
        id,
        tenantId,
      },
      include: {
        client: true,
        createdBy: {
          select: {
            firstName: true,
            lastName: true,
            email: true,
            role: true,
            jobTitle: true,
          },
        },
        tenant: {
          select: {
            name: true,
          },
        },
      },
    });

    if (!proposal) {
      throw new ApiError('PROPOSAL_NOT_FOUND', 'Proposal not found', 404);
    }

    if (proposal.validUntil && new Date() > proposal.validUntil) {
      throw new ApiError(
        'PROPOSAL_EXPIRED',
        'This proposal has expired. Extend the valid-until date, then send it again.',
        410
      );
    }

    const to = toOverride || proposal.client.contactEmail;
    if (!to) {
      throw new ApiError(
        'NO_CLIENT_EMAIL',
        'Client does not have an email address — add one on the client record or pass a "to" address',
        400
      );
    }

    const daysUntilValid = proposal.validUntil
      ? Math.ceil((new Date(proposal.validUntil).getTime() - Date.now()) / 86_400_000)
      : 30;
    const shareExpiryDays = Math.min(90, Math.max(30, daysUntilValid));
    const share = await createShareableLink(id, shareExpiryDays, tenant.subdomain);
    const shareUrl = share.shareUrl;

    // Generate PDF if needed
    let pdfAttachment: Buffer | undefined;
    if (includePdf) {
      pdfAttachment = await PDFGenerator.generateProposal(id);
    }

    // Send email via tenant mailer (platform Cloudflare or custom SMTP/OAuth)
    const senderName = Array.from(
      new Set([proposal.createdBy.firstName, proposal.createdBy.lastName].filter(Boolean))
    ).join(' ');
    const result = await tenantMailer.sendProposalEmail(
      tenant.id,
      {
        to,
        clientName: proposal.client.name,
        companyNumber: proposal.client.companyNumber,
        proposalTitle: proposal.title,
        proposalReference: proposal.reference,
        viewLink: shareUrl,
        senderName,
        senderPosition:
          proposal.createdBy.jobTitle?.trim() ||
          (proposal.createdBy.role
            ? proposal.createdBy.role
                .toLowerCase()
                .split('_')
                .map((w: string) => w.charAt(0).toUpperCase() + w.slice(1))
                .join(' ')
            : undefined),
        senderEmail: (proposal.createdBy as any).email,
        tenantName: (proposal as any).tenant?.name || tenant.name,
        quoteDate: formatProposalDateLabel(new Date(proposal.quoteDate)),
        validUntil: formatProposalDateLabel(new Date(proposal.validUntil)),
        attachment: pdfAttachment,
      },
      { proposalId: id, clientId: proposal.clientId }
    );

    if (!result.success) {
      throw new ApiError('EMAIL_FAILED', result.error || 'Failed to send email', 500);
    }

    // Update proposal email history
    const emailHistory = JSON.parse(proposal.emailHistory || '[]');
    emailHistory.push({
      sentAt: new Date().toISOString(),
      to,
      cc,
      subject:
        subject ||
        `Proposal: ${proposal.client.name}${
          proposal.client.companyNumber ? ` (${proposal.client.companyNumber})` : ''
        } - ${proposal.reference} - ${proposal.title}`,
      messageId: result.messageId,
    });

    const sentAt = new Date();
    const emailSentUpdate: {
      lastEmailedAt: Date;
      emailHistory: string;
      sentAt: Date;
      status?: 'SENT';
      expiredAt?: null;
    } = {
      lastEmailedAt: sentAt,
      emailHistory: JSON.stringify(emailHistory),
      sentAt,
    };
    // Resend must not downgrade ACCEPTED (or other terminal) proposals — only refresh email metadata.
    if (!['ACCEPTED', 'DECLINED', 'LOST', 'WITHDRAWN', 'ARCHIVED'].includes(proposal.status)) {
      emailSentUpdate.status = 'SENT';
      emailSentUpdate.expiredAt = null;
    }

    await prisma.proposal.update({
      where: { id },
      data: emailSentUpdate,
    });

    await recordPracticeFirstWin(
      tenantId,
      firstWinKindForProposal(proposal.customFields),
      'emailed',
      sentAt
    );

    // Log activity
    await prisma.activityLog.create({
      data: {
        tenantId,
        userId: req.user!.id,
        action: 'PROPOSAL_SENT',
        entityType: 'PROPOSAL',
        entityId: id,
        description: `Proposal sent to ${to}`,
        metadata: JSON.stringify({
          to,
          cc,
          messageId: result.messageId,
        }),
        ipAddress: req.ip,
        userAgent: req.headers['user-agent'],
      },
    });

    const { emitIntegrationEvent } = await import('../../services/integrationEvents.js');
    void emitIntegrationEvent(tenantId, id, 'proposal.sent');

    res.json({
      success: true,
      data: {
        messageId: result.messageId,
        shareUrl,
      },
      message: 'Proposal sent successfully',
    });
  })
);

// Get proposal view statistics
router.get(
  '/:id/views',
  authenticate,
  asyncHandler(async (req, res) => {
    const { id } = req.params;
    const tenantId = req.tenantId!;

    // Verify proposal exists and belongs to tenant
    const proposal = await prisma.proposal.findFirst({
      where: {
        id,
        tenantId,
      },
    });

    if (!proposal) {
      throw new ApiError('PROPOSAL_NOT_FOUND', 'Proposal not found', 404);
    }

    const stats = await getProposalViewStats(id);

    res.json({
      success: true,
      data: stats,
    });
  })
);

// Get compliance audit trail
router.get(
  '/:id/audit-trail',
  authenticate,
  asyncHandler(async (req, res) => {
    const { id } = req.params;
    const tenantId = req.tenantId!;

    // Verify proposal exists and belongs to tenant
    const proposal = await prisma.proposal.findFirst({
      where: {
        id,
        tenantId,
      },
    });

    if (!proposal) {
      throw new ApiError('PROPOSAL_NOT_FOUND', 'Proposal not found', 404);
    }

    const auditTrail = await generateComplianceAuditTrail(id);

    res.json({
      success: true,
      data: auditTrail,
    });
  })
);

// Download signature certificate PDF (tenant-scoped forensic export)
router.get(
  '/:id/signatures/:signatureId/certificate',
  authenticate,
  asyncHandler(async (req, res) => {
    const { id, signatureId } = req.params;
    const tenantId = req.tenantId!;

    const proposal = await prisma.proposal.findFirst({
      where: { id, tenantId },
      select: { id: true, reference: true },
    });

    if (!proposal) {
      throw new ApiError('PROPOSAL_NOT_FOUND', 'Proposal not found', 404);
    }

    const signature = await prisma.proposalSignature.findFirst({
      where: { id: signatureId, proposalId: id },
      select: { id: true },
    });

    if (!signature) {
      throw new ApiError('SIGNATURE_NOT_FOUND', 'Signature not found', 404);
    }

    const { PDFGenerator } = await import('../../services/pdfGenerator.js');
    const pdfBuffer = await PDFGenerator.generateSignatureCertificate(id, signatureId);

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="signature-certificate-${proposal.reference}-${signatureId.slice(0, 8)}.pdf"`
    );
    res.send(pdfBuffer);
  })
);

// Get signature audit record as JSON (tenant-scoped forensic export)
router.get(
  '/:id/signatures/:signatureId/audit',
  authenticate,
  asyncHandler(async (req, res) => {
    const { id, signatureId } = req.params;
    const tenantId = req.tenantId!;

    const auditRecord = await getSignatureAuditRecord(id, signatureId, tenantId);

    if (!auditRecord) {
      throw new ApiError('SIGNATURE_NOT_FOUND', 'Signature not found', 404);
    }

    res.json({
      success: true,
      data: auditRecord,
    });
  })
);

// Get proposal signatures
router.get(
  '/:id/signatures',
  authenticate,
  asyncHandler(async (req, res) => {
    const { id } = req.params;
    const tenantId = req.tenantId!;

    // Verify proposal exists and belongs to tenant
    const proposal = await prisma.proposal.findFirst({
      where: {
        id,
        tenantId,
      },
    });

    if (!proposal) {
      throw new ApiError('PROPOSAL_NOT_FOUND', 'Proposal not found', 404);
    }

    const signatures = await getProposalSignatures(id);

    res.json({
      success: true,
      data: signatures,
    });
  })
);

export default router;
