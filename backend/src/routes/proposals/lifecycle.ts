import { Router } from 'express';
import { z } from 'zod';
import { ProposalStatus } from '@prisma/client';
import { prisma } from '../../config/database.js';
import { proposalMoneyForApi } from '../../utils/proposalServiceSnapshot.js';
import { authenticate, authorize } from '../../middleware/auth.js';
import { requireActiveSubscription } from '../../middleware/subscription.js';
import { asyncHandler, ApiError } from '../../middleware/errorHandler.js';
import { PDFGenerator } from '../../services/pdfGenerator.js';
import logger from '../../config/logger.js';
import { revokeShareableLink } from '../../services/proposalSharingService.js';
import { DECLINE_REASONS } from '../../constants/declineReasons.js';
import { revertProposalToDraft } from '../../services/proposals/revertToDraft.js';
import { sendDraftProposal } from '../../services/proposals/sendDraftProposal.js';

const router = Router();

/**
 * POST /api/proposals/:id/send
 * Send proposal to client via email with PDF
 */
router.post(
  '/:id/send',
  authenticate,
  authorize('ADMIN', 'PARTNER', 'MANAGER', 'SENIOR'),
  requireActiveSubscription,
  asyncHandler(async (req, res) => {
    const sendBody = z
      .object({
        aiSubject: z.string().max(200).optional(),
        aiText: z.string().max(50_000).optional(),
        aiHtml: z.string().max(100_000).optional(),
        overrideAml: z.boolean().optional(),
      })
      .parse(req.body ?? {});

    const result = await sendDraftProposal({
      proposalId: req.params.id,
      tenantId: req.tenantId!,
      user: req.user!,
      body: sendBody,
    });
    res.json(result);
  })
);

/**
 * POST /api/proposals/:id/accept
 * Mark proposal as accepted
 */
export const acceptSchema = z.object({
  signature: z.string().min(100).max(500_000),
  acceptedBy: z.string().max(200).optional(),
  signatoryPosition: z.string().max(200).optional(),
  deviceInfo: z.string().max(2000).optional(),
});

router.post(
  '/:id/accept',
  authenticate,
  authorize('ADMIN', 'PARTNER', 'MANAGER', 'SENIOR'),
  asyncHandler(async (req, res) => {
    const { id } = req.params;
    const { acceptedBy, signature, signatoryPosition, deviceInfo } = acceptSchema.parse(
      req.body ?? {}
    );

    const proposal = await prisma.proposal.findFirst({
      where: { id, tenantId: req.tenantId },
      include: { services: true },
    });

    if (!proposal) {
      throw new ApiError('NOT_FOUND', 'Proposal not found', 404);
    }

    if (proposal.status !== 'SENT' && proposal.status !== 'VIEWED') {
      throw new ApiError('INVALID_STATUS', 'Proposal must be sent before accepting', 400);
    }

    const signerName =
      acceptedBy ||
      Array.from(new Set([req.user?.firstName, req.user?.lastName].filter(Boolean)))
        .join(' ')
        .trim();

    const { recordElectronicSignature } = await import('../../services/proposalSharingService.js');
    const {
      AGREEMENT_VERSION,
      DEFAULT_CONSENT_TEXT,
      hashProposalDocument,
      hashTerms,
      lookupGeoFromIp,
    } = await import('../../utils/signatureAudit.js');

    const ipAddress = req.ip || null;
    const result = await recordElectronicSignature({
      proposalId: proposal.id,
      signedBy: signerName,
      signedByRole: signatoryPosition || 'Authorised signatory',
      signerEmail: req.user?.email || null,
      signatureData: signature,
      ipAddress,
      userAgent: req.headers['user-agent'] || null,
      deviceInfo: deviceInfo || null,
      geoLocation: await lookupGeoFromIp(ipAddress),
      documentHash: hashProposalDocument(proposal),
      termsHash: hashTerms(proposal.terms),
      consentText: DEFAULT_CONSENT_TEXT,
      signatureType: 'SIMPLE_ELECTRONIC',
      agreementVersion: AGREEMENT_VERSION,
      tenantId: req.tenantId!,
      userId: req.user!.id,
    });

    if (!result.success) {
      throw new ApiError('SIGNATURE_FAILED', result.error || 'Failed to record signature', 500);
    }

    try {
      const { sendPracticeAcceptanceNotifications } =
        await import('../../services/acceptanceNotificationService.js');
      await sendPracticeAcceptanceNotifications({
        proposalId: proposal.id,
        tenantId: req.tenantId!,
        signatureId: result.signatureId!,
        signedBy: signerName,
        signedByRole: signatoryPosition || 'Authorised signatory',
        signerEmail: req.user?.email || null,
      });
    } catch (notifyErr) {
      logger.error('Failed to send practice acceptance notification:', notifyErr);
    }

    const updatedProposal = await prisma.proposal.findFirst({
      where: { id, tenantId: req.tenantId },
      include: { client: true, services: true },
    });

    if (!updatedProposal) {
      throw new ApiError('NOT_FOUND', 'Proposal not found', 404);
    }

    res.json({
      success: true,
      data: { ...updatedProposal, ...proposalMoneyForApi(updatedProposal) },
    });
  })
);

/**
 * POST /api/proposals/:id/withdraw
 * Rescind/withdraw a sent or viewed proposal (revokes client share link)
 */
router.post(
  '/:id/withdraw',
  authenticate,
  authorize('ADMIN', 'PARTNER', 'MD', 'MANAGER', 'SENIOR'),
  requireActiveSubscription,
  asyncHandler(async (req, res) => {
    const { id } = req.params;

    const proposal = await prisma.proposal.findFirst({
      where: { id, tenantId: req.tenantId },
      include: { client: true },
    });

    if (!proposal) {
      throw new ApiError('NOT_FOUND', 'Proposal not found', 404);
    }

    if (proposal.status !== 'SENT' && proposal.status !== 'VIEWED') {
      throw new ApiError('INVALID_STATUS', 'Only sent or viewed proposals can be withdrawn', 400);
    }

    if (proposal.shareToken || proposal.publicAccessEnabled) {
      await revokeShareableLink(id);
    }

    const updatedProposal = await prisma.proposal.update({
      where: { id },
      data: { status: 'WITHDRAWN' },
    });

    await prisma.activityLog.create({
      data: {
        tenantId: req.tenantId,
        userId: req.user!.id,
        action: 'PROPOSAL_WITHDRAWN',
        entityType: 'PROPOSAL',
        entityId: proposal.id,
        description: `Withdrew proposal "${proposal.title}" sent to ${proposal.client.name}`,
        ipAddress: req.ip,
        userAgent: req.headers['user-agent'],
      },
    });

    res.json({
      success: true,
      data: { ...updatedProposal, ...proposalMoneyForApi(updatedProposal) },
      message: 'Proposal withdrawn successfully',
    });
  })
);

/**
 * POST /api/proposals/:id/revert-to-draft
 * Return a sent or viewed proposal to draft and revoke the client link
 * in the same transaction. Refuses a signature, acceptance, or payment.
 */
router.post(
  '/:id/revert-to-draft',
  authenticate,
  authorize('ADMIN', 'PARTNER', 'MD', 'MANAGER', 'SENIOR'),
  requireActiveSubscription,
  asyncHandler(async (req, res) => {
    const { id } = req.params;
    const proposal = await prisma.proposal.findFirst({
      where: { id, tenantId: req.tenantId },
      include: { client: true },
    });
    if (!proposal) {
      throw new ApiError('NOT_FOUND', 'Proposal not found', 404);
    }

    const updated = await prisma.$transaction(async (tx) => {
      await revertProposalToDraft(tx as never, { proposalId: id, tenantId: req.tenantId! });
      await tx.activityLog.create({
        data: {
          tenantId: req.tenantId!,
          userId: req.user!.id,
          action: 'PROPOSAL_REVERTED_TO_DRAFT',
          entityType: 'PROPOSAL',
          entityId: proposal.id,
          description: `Returned proposal "${proposal.title}" to draft and stopped the client link`,
          ipAddress: req.ip,
          userAgent: req.headers['user-agent'],
        },
      });
      return tx.proposal.findFirst({ where: { id } });
    });

    res.json({
      success: true,
      data: updated,
      message: 'Proposal returned to draft. The client link has stopped.',
    });
  })
);

/**
 * POST /api/proposals/:id/archive
 * Archive a proposal (test/superseded records). The sanctioned alternative to
 * deletion when signatures exist: signature rows are preserved, the record
 * leaves active pipelines, any live share link is revoked.
 */
router.post(
  '/:id/archive',
  authenticate,
  authorize('ADMIN', 'PARTNER', 'MD', 'MANAGER'),
  requireActiveSubscription,
  asyncHandler(async (req, res) => {
    const { id } = req.params;

    const proposal = await prisma.proposal.findFirst({
      where: { id, tenantId: req.tenantId },
      include: { client: true },
    });

    if (!proposal) {
      throw new ApiError('NOT_FOUND', 'Proposal not found', 404);
    }

    if (proposal.status === 'ARCHIVED') {
      throw new ApiError('INVALID_STATUS', 'Proposal is already archived', 400);
    }

    if (proposal.shareToken || proposal.publicAccessEnabled) {
      await revokeShareableLink(id);
    }

    const updatedProposal = await prisma.proposal.update({
      where: { id },
      data: { status: 'ARCHIVED', archivedAt: new Date() },
    });

    await prisma.activityLog.create({
      data: {
        tenantId: req.tenantId,
        userId: req.user!.id,
        action: 'PROPOSAL_ARCHIVED',
        entityType: 'PROPOSAL',
        entityId: proposal.id,
        description: `Archived proposal "${proposal.title}" for ${proposal.client.name}`,
        ipAddress: req.ip,
        userAgent: req.headers['user-agent'],
      },
    });

    res.json({
      success: true,
      data: { ...updatedProposal, ...proposalMoneyForApi(updatedProposal) },
      message: 'Proposal archived successfully',
    });
  })
);

/**
 * Money a practice collected outside Engage.
 *
 * Most practices do not opt into Stripe Connect, so nothing would otherwise
 * ever move an accepted proposal off "unpaid": paymentStatus is written only
 * by the Stripe webhook paths. Provenance is recorded as paymentProvider
 * 'manual' so a hand-entered record stays distinguishable from a real Stripe
 * settlement forever, and so only manual records can be reversed.
 */
const MANUAL_PAYMENT_METHODS = [
  'BANK_TRANSFER',
  'DIRECT_DEBIT',
  'CARD',
  'CASH',
  'CHEQUE',
  'OTHER',
] as const;

const SETTLED_PAYMENT_STATUSES = ['PAID', 'COMPLETED', 'ACTIVE'];

const markPaidSchema = z.object({
  method: z.enum(MANUAL_PAYMENT_METHODS),
  reference: z.string().trim().max(120).optional(),
  note: z.string().trim().max(500).optional(),
  paidAt: z.string().datetime().optional(),
});

/**
 * POST /api/proposals/:id/mark-paid
 * Record a payment collected outside Engage (bank transfer, cash, and so on).
 */
router.post(
  '/:id/mark-paid',
  authenticate,
  authorize('ADMIN', 'PARTNER', 'MD', 'MANAGER'),
  requireActiveSubscription,
  asyncHandler(async (req, res) => {
    const { id } = req.params;
    const body = markPaidSchema.parse(req.body ?? {});

    const proposal = await prisma.proposal.findFirst({
      where: { id, tenantId: req.tenantId },
      include: { client: true },
    });

    if (!proposal) {
      throw new ApiError('NOT_FOUND', 'Proposal not found', 404);
    }

    if (proposal.status !== 'ACCEPTED') {
      throw new ApiError(
        'INVALID_STATUS',
        'Only an accepted proposal can be recorded as paid',
        400
      );
    }

    // Never let a hand-entered record contradict Stripe.
    if (proposal.stripeSubscriptionId) {
      throw new ApiError(
        'STRIPE_MANAGED',
        'This proposal is billed by Stripe. Its payment status is maintained automatically.',
        400
      );
    }

    if (SETTLED_PAYMENT_STATUSES.includes(proposal.paymentStatus ?? '')) {
      throw new ApiError('ALREADY_PAID', 'This proposal is already recorded as paid', 400);
    }

    const paidAt = body.paidAt ? new Date(body.paidAt) : new Date();

    const updatedProposal = await prisma.proposal.update({
      where: { id },
      data: {
        paymentStatus: 'PAID',
        paymentProvider: 'manual',
        paymentMethod: body.method,
        paymentId: body.reference ?? null,
        paidAt,
      },
    });

    await prisma.activityLog.create({
      data: {
        tenantId: req.tenantId,
        userId: req.user!.id,
        action: 'PROPOSAL_PAYMENT_RECORDED',
        entityType: 'PROPOSAL',
        entityId: proposal.id,
        description: `Recorded payment for "${proposal.title}" (${proposal.client.name}) via ${body.method}${
          body.reference ? ` ref ${body.reference}` : ''
        }`,
        metadata: JSON.stringify({
          method: body.method,
          reference: body.reference ?? null,
          note: body.note ?? null,
          paidAt: paidAt.toISOString(),
          source: 'manual',
        }),
        ipAddress: req.ip,
        userAgent: req.headers['user-agent'],
      },
    });

    res.json({
      success: true,
      data: { ...updatedProposal, ...proposalMoneyForApi(updatedProposal) },
      message: 'Payment recorded',
    });
  })
);

/**
 * POST /api/proposals/:id/mark-unpaid
 * Reverse a manually recorded payment. Stripe-settled proposals are never
 * reversible here — their status is owned by the webhook.
 */
router.post(
  '/:id/mark-unpaid',
  authenticate,
  authorize('ADMIN', 'PARTNER', 'MD', 'MANAGER'),
  requireActiveSubscription,
  asyncHandler(async (req, res) => {
    const { id } = req.params;

    const proposal = await prisma.proposal.findFirst({
      where: { id, tenantId: req.tenantId },
      include: { client: true },
    });

    if (!proposal) {
      throw new ApiError('NOT_FOUND', 'Proposal not found', 404);
    }

    if (proposal.paymentProvider !== 'manual') {
      throw new ApiError('NOT_MANUAL', 'Only a manually recorded payment can be reversed', 400);
    }

    const updatedProposal = await prisma.proposal.update({
      where: { id },
      data: {
        paymentStatus: null,
        paymentProvider: null,
        paymentMethod: null,
        paymentId: null,
        paidAt: null,
      },
    });

    await prisma.activityLog.create({
      data: {
        tenantId: req.tenantId,
        userId: req.user!.id,
        action: 'PROPOSAL_PAYMENT_RECORD_REVERSED',
        entityType: 'PROPOSAL',
        entityId: proposal.id,
        description: `Reversed the recorded payment for "${proposal.title}" (${proposal.client.name})`,
        ipAddress: req.ip,
        userAgent: req.headers['user-agent'],
      },
    });

    res.json({
      success: true,
      data: { ...updatedProposal, ...proposalMoneyForApi(updatedProposal) },
      message: 'Payment record reversed',
    });
  })
);

/**
 * POST /api/proposals/:id/mark-lost
 * Practice marks an open quotation as lost (feeds win/loss stats)
 */
router.post(
  '/:id/mark-lost',
  authenticate,
  authorize('ADMIN', 'PARTNER', 'MD', 'MANAGER', 'SENIOR'),
  requireActiveSubscription,
  asyncHandler(async (req, res) => {
    const { id } = req.params;
    const body = z
      .object({
        declineReason: z.enum(DECLINE_REASONS),
        reason: z.string().max(500).optional(),
      })
      .parse(req.body);

    const proposal = await prisma.proposal.findFirst({
      where: { id, tenantId: req.tenantId },
      include: { client: true },
    });

    if (!proposal) {
      throw new ApiError('NOT_FOUND', 'Proposal not found', 404);
    }

    const markable: ProposalStatus[] = ['DRAFT', 'SENT', 'VIEWED', 'EXPIRED', 'WITHDRAWN'];
    if (!markable.includes(proposal.status)) {
      throw new ApiError(
        'INVALID_STATUS',
        'Only open quotations (draft, sent, viewed, expired, or rescinded) can be marked as lost',
        400
      );
    }

    if (proposal.shareToken || proposal.publicAccessEnabled) {
      await revokeShareableLink(id);
    }

    const reasonText = body.reason?.trim() || null;

    const updatedProposal = await prisma.proposal.update({
      where: { id },
      data: {
        status: 'LOST',
        declinedAt: new Date(),
        declineReason: body.declineReason,
        declineReasonText: reasonText,
        declinedBy: req.user!.email || `${req.user!.firstName} ${req.user!.lastName}`.trim(),
      },
    });

    await prisma.activityLog.create({
      data: {
        tenantId: req.tenantId,
        userId: req.user!.id,
        action: 'PROPOSAL_MARKED_LOST',
        entityType: 'PROPOSAL',
        entityId: proposal.id,
        description: `Marked proposal "${proposal.title}" as lost (${body.declineReason})`,
        metadata: JSON.stringify({
          declineReason: body.declineReason,
          reason: reasonText,
          clientName: proposal.client.name,
        }),
        ipAddress: req.ip,
        userAgent: req.headers['user-agent'],
      },
    });

    res.json({
      success: true,
      data: { ...updatedProposal, ...proposalMoneyForApi(updatedProposal) },
      message: 'Proposal marked as lost',
    });
  })
);

/**
 * GET /api/proposals/:id/pdf
 * Generate proposal PDF
 */
router.get(
  '/:id/pdf',
  authenticate,
  asyncHandler(async (req, res) => {
    const { id } = req.params;

    const proposal = await prisma.proposal.findFirst({
      where: {
        id,
        tenantId: req.tenantId,
      },
    });

    if (!proposal) {
      throw new ApiError('NOT_FOUND', 'Proposal not found', 404);
    }

    // Generate PDF
    const pdfBuffer = await PDFGenerator.generateProposal(id);

    // Set headers
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="proposal-${proposal.reference}.pdf"`
    );
    res.send(pdfBuffer);
  })
);

/**
 * POST /api/proposals/:id/view
 * Record proposal view and update status to VIEWED
 */
router.post(
  '/:id/view',
  authenticate,
  asyncHandler(async (req, res) => {
    const { id } = req.params;

    const proposal = await prisma.proposal.findFirst({
      where: {
        id,
        tenantId: req.tenantId,
      },
    });

    if (!proposal) {
      throw new ApiError('NOT_FOUND', 'Proposal not found', 404);
    }

    // Client opens are tracked via GET /api/proposals/view/:token (ProposalView rows).
    // Staff opening this page must not change SENT → VIEWED or inflate client metrics.
    res.json({
      success: true,
      data: {
        message: 'OK',
        status: proposal.status,
      },
    });
  })
);

/**
 * GET /api/proposals/:id/activity
 * Get proposal activity log
 */
router.get(
  '/:id/activity',
  authenticate,
  asyncHandler(async (req, res) => {
    const { id } = req.params;

    const proposal = await prisma.proposal.findFirst({
      where: {
        id,
        tenantId: req.tenantId,
      },
    });

    if (!proposal) {
      throw new ApiError('NOT_FOUND', 'Proposal not found', 404);
    }

    const activities = await prisma.activityLog.findMany({
      where: {
        entityType: 'PROPOSAL',
        entityId: id,
        tenantId: req.tenantId,
      },
      include: {
        user: {
          select: {
            firstName: true,
            lastName: true,
            email: true,
          },
        },
      },
      orderBy: { createdAt: 'desc' },
    });

    res.json({
      success: true,
      data: activities,
    });
  })
);

export default router;
