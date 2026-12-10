import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../config/database.js';
import { authenticate, authorize } from '../../middleware/auth.js';
import { asyncHandler, ApiError } from '../../middleware/errorHandler.js';
import { enforceTierLimit } from '../../middleware/tierLimits.js';
import logger from '../../config/logger.js';
import { getProposalViewStats } from '../../services/proposalSharingService.js';
import {
  buildProposalServiceRecord,
  calculateHeaderTotals,
  penceToPounds,
} from '../../utils/proposalPricing.js';
import {
  serializeProposalServicesForApi,
  proposalMoneyForApi,
} from '../../utils/proposalServiceSnapshot.js';
import {
  mergeProposalCustomFields,
  parseProposalCustomFields,
  serializeProposalCustomFields,
} from '../../utils/proposalCustomFields.js';
import {
  formatPaymentTerms,
  getProposalSettings,
  parseProposalDateInput,
} from '../../utils/tenantProposalSettings.js';
import {
  dateInputValue,
  formatIsoDateLong,
  proposalDateToDate,
  resolveProposalDates,
  USUAL_PROPOSAL_EXPIRY_DAYS,
} from '@uk-proposal-platform/shared';
import { getProposalRegulatoryFit } from '../../services/regulatoryFitService.js';
import { resolveProposalTerms } from '../../services/proposalTermsService.js';
import { createLoeOnlyProposal } from '../../services/loeOnlyProposalService.js';
import {
  createProposalSchema,
  generateReference,
  parseOneOffDueDate,
  proposalApprovalInclude,
  updateProposalSchema,
} from './shared.js';
import { buildValidityRevivePatch } from '../../lib/proposals/reviveOnValidity.js';
import { assertStaffContentUpdate } from '../../services/proposals/staffProposalUpdate.js';

const router = Router();

/**
 * GET /api/proposals/:id
 * Get single proposal
 */
router.get(
  '/:id',
  authenticate,
  asyncHandler(async (req, res) => {
    const { id } = req.params;

    const proposal = await prisma.proposal.findFirst({
      where: {
        id,
        tenantId: req.tenantId,
      },
      include: {
        client: true,
        services: {
          include: {
            serviceTemplate: { select: { id: true, category: true } },
          },
        },
        createdBy: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            email: true,
          },
        },
        ...proposalApprovalInclude,
        documents: true,
        signatures: {
          orderBy: { signedAt: 'desc' },
          take: 5,
        },
        activityLogs: {
          include: {
            user: {
              select: {
                firstName: true,
                lastName: true,
              },
            },
          },
          orderBy: { createdAt: 'desc' },
          take: 20,
        },
      },
    });

    if (!proposal) {
      throw new ApiError('NOT_FOUND', 'Proposal not found', 404);
    }

    const viewStats = await getProposalViewStats(id);

    res.json({
      success: true,
      data: {
        ...proposal,
        ...proposalMoneyForApi(proposal),
        services: serializeProposalServicesForApi(proposal.services as any),
        viewCount: viewStats?.totalViews ?? 0,
        lastViewedAt: viewStats?.lastViewedAt ?? null,
      },
    });
  })
);

/**
 * GET /api/proposals/:id/regulatory-fit
 * Rule-based MTD / AML regulatory fit for a proposal
 */
router.get(
  '/:id/regulatory-fit',
  authenticate,
  authorize('PARTNER', 'MANAGER', 'SENIOR', 'ADMIN'),
  asyncHandler(async (req, res) => {
    const data = await getProposalRegulatoryFit(req.tenantId!, req.params.id);
    if (!data) {
      throw new ApiError('NOT_FOUND', 'Proposal not found', 404);
    }
    res.json({ success: true, data });
  })
);

/**
 * POST /api/proposals
 * Create new proposal
 */
router.post(
  '/',
  authenticate,
  authorize('PARTNER', 'MANAGER', 'SENIOR', 'ADMIN'),
  enforceTierLimit('proposals'),
  asyncHandler(async (req, res) => {
    const data = createProposalSchema.parse(req.body);

    // Get client
    const client = await prisma.client.findFirst({
      where: {
        id: data.clientId,
        tenantId: req.tenantId,
      },
    });

    if (!client) {
      throw new ApiError('CLIENT_NOT_FOUND', 'Client not found', 404);
    }

    // Fetch service templates for frequency and name info (tenant-scoped).
    // Compare unique ids — a proposal may carry two lines from one catalogue
    // service (e.g. a recurring line plus its one-off catch-up fee).
    const requestedIds = [...new Set<string>(data.services.map((s: any) => s.serviceId))];
    const serviceTemplates = await prisma.serviceTemplate.findMany({
      where: {
        id: { in: requestedIds },
        tenantId: req.tenantId,
      },
    });

    if (serviceTemplates.length !== requestedIds.length) {
      throw new ApiError(
        'INVALID_SERVICES',
        'One or more services are invalid or belong to another practice',
        400
      );
    }

    const servicesWithClearPricing = data.services.map((svc: any) => {
      const template = serviceTemplates.find((t) => t.id === svc.serviceId);
      return buildProposalServiceRecord(svc, template, parseOneOffDueDate);
    });

    const tenantRecord = await prisma.tenant.findUnique({
      where: { id: req.tenantId },
      select: { settings: true },
    });
    const proposalSettings = getProposalSettings(tenantRecord?.settings);

    const { subtotalPence, vatAmountPence, totalPence } =
      calculateHeaderTotals(servicesWithClearPricing);

    // Generate reference
    const reference = generateReference('PROP');

    const resolvedDates = resolveProposalDates({
      quoteDate: data.quoteDate,
      validUntil: data.validUntil,
      defaultExpiryDays: proposalSettings.defaultExpiryDays,
    });
    if (!resolvedDates.ok) {
      throw new ApiError('INVALID_DATES', resolvedDates.message, 400);
    }
    const quoteDate = proposalDateToDate(resolvedDates.quoteDate);
    const validUntil = proposalDateToDate(resolvedDates.validUntil);

    const contractStartDate =
      data.contractStartDate !== undefined ? parseProposalDateInput(data.contractStartDate) : null;

    logger.info(
      `Creating proposal for tenant: ${req.tenantId}, user: ${req.user!.id}, client: ${data.clientId}`
    );

    const proposal = await prisma.proposal.create({
      data: {
        reference,
        title: data.title,
        tenantId: req.tenantId,
        clientId: data.clientId,
        createdById: req.user!.id,
        status: 'DRAFT',
        quoteDate,
        validUntil,
        contractStartDate,
        discountType: data.discountType,
        discountValue: data.discountValue,
        vatRate: 20, // Default VAT rate
        subtotalPence,
        discountAmountPence: 0, // Line-level discounts are already applied
        vatAmountPence,
        totalPence,
        paymentTerms:
          data.paymentTerms || formatPaymentTerms(proposalSettings.defaultPaymentTermsDays),
        paymentFrequency: data.paymentFrequency || 'MONTHLY',
        coverLetter: data.coverLetter,
        proposalSummary: data.proposalSummary,
        engagementLetter: data.engagementLetter,
        terms:
          data.terms?.trim() ||
          (await resolveProposalTerms(
            req.tenantId!,
            serviceTemplates.map((t) => ({ name: t.name, tags: t.tags }))
          )),
        notes: data.notes,
        customFields: data.customFields
          ? serializeProposalCustomFields(
              data.customFields as import('../../utils/proposalCustomFields.js').ProposalCustomFields
            )
          : '{}',
        services: {
          create: servicesWithClearPricing as any,
        },
      },
      include: {
        client: true,
        services: true,
        createdBy: {
          select: {
            firstName: true,
            lastName: true,
          },
        },
      },
    });

    // Log activity
    await prisma.activityLog.create({
      data: {
        tenantId: req.tenantId,
        userId: req.user!.id,
        action: 'PROPOSAL_CREATED',
        entityType: 'PROPOSAL',
        entityId: proposal.id,
        description: `Created proposal "${proposal.title}". Quote date ${formatIsoDateLong(resolvedDates.quoteDate)}, valid until ${formatIsoDateLong(resolvedDates.validUntil)}.`,
        metadata: JSON.stringify({
          quoteDate: resolvedDates.quoteDate,
          validUntil: resolvedDates.validUntil,
        }),
      },
    });

    res.status(201).json({
      success: true,
      data: {
        ...proposal,
        ...proposalMoneyForApi(proposal),
        services: serializeProposalServicesForApi(proposal.services as any),
      },
    });
  })
);

/**
 * POST /api/proposals/loe-only
 * Create an engagement-letter-only proposal (scope + terms, no fee schedule).
 */
const loeOnlySchema = z.object({
  clientId: z.string().min(1),
  serviceIds: z.array(z.string().min(1)).min(1, 'Select at least one service'),
  title: z.string().max(200).optional(),
  quoteDate: z.string().optional(),
  validUntil: z.string().optional(),
  contractStartDate: z.string().nullable().optional(),
  notes: z.string().max(5000).optional(),
});

router.post(
  '/loe-only',
  authenticate,
  authorize('PARTNER', 'MANAGER', 'SENIOR', 'ADMIN'),
  enforceTierLimit('proposals'),
  asyncHandler(async (req, res) => {
    const data = loeOnlySchema.parse(req.body);

    const result = await createLoeOnlyProposal({
      tenantId: req.tenantId!,
      userId: req.user!.id,
      clientId: data.clientId,
      serviceIds: data.serviceIds,
      title: data.title,
      quoteDate: data.quoteDate,
      validUntil: data.validUntil,
      contractStartDate: data.contractStartDate,
      notes: data.notes,
    });

    res.status(201).json({
      success: true,
      data: { ...result.proposal, clauseIds: result.clauseIds },
    });
  })
);

/**
 * PUT /api/proposals/:id
 * Update proposal
 */
router.put(
  '/:id',
  authenticate,
  authorize('ADMIN', 'PARTNER', 'MANAGER', 'SENIOR'),
  asyncHandler(async (req, res) => {
    const { id } = req.params;
    const data = updateProposalSchema.parse(req.body);

    // Check proposal exists and belongs to tenant
    const existingProposal = await prisma.proposal.findFirst({
      where: {
        id,
        tenantId: req.tenantId,
      },
      include: {
        client: true,
        services: true,
      },
    });

    if (!existingProposal) {
      throw new ApiError('NOT_FOUND', 'Proposal not found', 404);
    }

    if (existingProposal.status === 'ACCEPTED') {
      throw new ApiError('INVALID_STATUS', 'Cannot modify an accepted proposal', 400);
    }

    const signatureCount = await prisma.proposalSignature.count({
      where: { proposalId: id },
    });
    const contentKeys = [
      'title',
      'services',
      'quoteDate',
      'validUntil',
      'contractStartDate',
      'paymentTerms',
      'coverLetter',
      'proposalSummary',
      'engagementLetter',
      'terms',
      'notes',
      'discountType',
      'discountValue',
      'customFields',
    ] as const;
    assertStaffContentUpdate({
      currentStatus: existingProposal.status,
      requestedStatus: data.status,
      signatureCount,
      legacySignature: existingProposal.signature,
      changesContent: contentKeys.some((key) => data[key] !== undefined),
    });

    // Status is not applied here. Lifecycle routes own status changes.
    const updateData: any = {
      title: data.title,
      paymentTerms: data.paymentTerms,
      coverLetter: data.coverLetter,
      proposalSummary: data.proposalSummary,
      engagementLetter: data.engagementLetter,
      terms: data.terms,
      notes: data.notes,
      discountType: data.discountType,
      discountValue: data.discountValue,
    };

    const datesTouched = data.quoteDate !== undefined || data.validUntil !== undefined;
    let dateAudit = '';
    if (datesTouched) {
      const resolvedDates = resolveProposalDates({
        quoteDate: data.quoteDate,
        validUntil: data.validUntil,
        existingQuoteDate: existingProposal.quoteDate,
        existingValidUntil: existingProposal.validUntil,
        defaultExpiryDays: USUAL_PROPOSAL_EXPIRY_DAYS,
      });
      if (!resolvedDates.ok) {
        throw new ApiError('INVALID_DATES', resolvedDates.message, 400);
      }
      const previousQuote = dateInputValue(existingProposal.quoteDate);
      const previousValid = dateInputValue(existingProposal.validUntil);
      const notes: string[] = [];
      if (resolvedDates.quoteDate !== previousQuote) {
        updateData.quoteDate = proposalDateToDate(resolvedDates.quoteDate);
        notes.push(
          `Quote date ${formatIsoDateLong(resolvedDates.quoteDate)} (was ${formatIsoDateLong(previousQuote)})`
        );
      }
      if (resolvedDates.validUntil !== previousValid) {
        const parsed = proposalDateToDate(resolvedDates.validUntil);
        updateData.validUntil = parsed;
        notes.push(
          `Valid until ${formatIsoDateLong(resolvedDates.validUntil)} (was ${formatIsoDateLong(previousValid)})`
        );
        const revive = buildValidityRevivePatch({
          currentStatus: existingProposal.status,
          viewedAt: existingProposal.viewedAt,
          nextValidUntil: parsed,
          shareToken: existingProposal.shareToken,
          shareTokenExpiry: existingProposal.shareTokenExpiry,
          publicAccessEnabled: existingProposal.publicAccessEnabled,
        });
        if (revive) {
          if (revive.status) updateData.status = revive.status;
          updateData.expiredAt = revive.expiredAt;
          if (revive.shareTokenExpiry) updateData.shareTokenExpiry = revive.shareTokenExpiry;
        }
      }
      if (notes.length) dateAudit = ` ${notes.join('. ')}.`;
    }

    if (data.contractStartDate !== undefined) {
      updateData.contractStartDate = parseProposalDateInput(data.contractStartDate);
    }

    if (data.customFields !== undefined) {
      const existingFields = parseProposalCustomFields(existingProposal.customFields);
      const incoming =
        data.customFields as import('../../utils/proposalCustomFields.js').ProposalCustomFields;
      const {
        selectedTierId: _st,
        selectedTierLabel: _stl,
        signaturesReceived: _sr,
        ...builderFields
      } = incoming;
      const merged = mergeProposalCustomFields(existingFields, builderFields);
      updateData.customFields = serializeProposalCustomFields(merged);
    }

    // Remove undefined values
    Object.keys(updateData).forEach((key) => {
      if (updateData[key] === undefined) {
        delete updateData[key];
      }
    });

    const proposal = await prisma.proposal.update({
      where: { id },
      data: updateData,
      include: {
        client: true,
        services: true,
        createdBy: {
          select: {
            firstName: true,
            lastName: true,
          },
        },
      },
    });

    // Staff-side transition to ACCEPTED via status update (the route rejects
    // already-accepted proposals above) — accounting sync is fire-and-forget
    // (gated on tenant connection + auto-push setting).
    if (proposal.status === 'ACCEPTED') {
      try {
        const { triggerXeroPushOnAcceptance } = await import('../../services/xeroProposalPush.js');
        void triggerXeroPushOnAcceptance(req.tenantId!, proposal.id);
      } catch (e) {
        logger.warn('Failed to trigger Xero push on proposal acceptance', e);
      }
    }

    // Update services if provided
    if (data.services) {
      // Unique ids — duplicate lines from one catalogue service are legal
      // (recurring line + its catch-up fee).
      const serviceTemplateIds = [...new Set(data.services.map((s) => s.serviceId))];
      const serviceTemplates = await prisma.serviceTemplate.findMany({
        where: {
          id: { in: serviceTemplateIds },
          tenantId: req.tenantId,
        },
      });

      if (serviceTemplates.length !== serviceTemplateIds.length) {
        throw new ApiError(
          'INVALID_SERVICES',
          'One or more services are invalid or belong to another practice',
          400
        );
      }

      const existingByTemplateId = new Map(
        existingProposal.services
          .filter((s) => s.serviceTemplateId)
          .map((s) => [s.serviceTemplateId!, s])
      );

      const built = data.services.map((svc) => {
        const template = serviceTemplates.find((t) => t.id === svc.serviceId);
        const prior = existingByTemplateId.get(svc.serviceId);
        return buildProposalServiceRecord(
          {
            ...svc,
            serviceId: svc.serviceId,
            name: svc.name ?? prior?.name,
            description: svc.description !== undefined ? svc.description : prior?.description,
            displayPrice:
              svc.displayPrice !== undefined
                ? svc.displayPrice
                : prior
                  ? penceToPounds(prior.displayPricePence ?? prior.unitPricePence)
                  : undefined,
            billingFrequency: svc.billingFrequency ?? prior?.billingFrequency ?? prior?.frequency,
            vatRate: svc.vatRate ?? prior?.vatRate,
          },
          template,
          parseOneOffDueDate
        );
      });

      const servicesToCreate = built.map((line) => ({
        proposalId: id,
        ...line,
      }));

      const totals = calculateHeaderTotals(built);

      // Atomic line-item swap: delete the old lines, recreate the snapshots, and
      // rewrite the header totals in one transaction so a mid-way failure can
      // never leave the proposal with missing lines or totals out of sync.
      await prisma.$transaction([
        prisma.proposalService.deleteMany({ where: { proposalId: id } }),
        prisma.proposalService.createMany({ data: servicesToCreate as any }),
        prisma.proposal.update({
          where: { id },
          data: {
            subtotalPence: totals.subtotalPence,
            vatAmountPence: totals.vatAmountPence,
            totalPence: totals.totalPence,
          },
        }),
      ]);
    }

    // Log activity
    await prisma.activityLog.create({
      data: {
        tenantId: req.tenantId,
        userId: req.user!.id,
        action: 'PROPOSAL_UPDATED',
        entityType: 'PROPOSAL',
        entityId: proposal.id,
        description: dateAudit
          ? `Updated proposal "${proposal.title}".${dateAudit}`
          : `Updated proposal "${proposal.title}"`,
        metadata: dateAudit
          ? JSON.stringify({
              quoteDate: dateInputValue(updateData.quoteDate ?? existingProposal.quoteDate),
              validUntil: dateInputValue(updateData.validUntil ?? existingProposal.validUntil),
              previousQuoteDate: dateInputValue(existingProposal.quoteDate),
              previousValidUntil: dateInputValue(existingProposal.validUntil),
            })
          : '{}',
      },
    });

    const refreshed = await prisma.proposal.findFirst({
      where: { id, tenantId: req.tenantId },
      include: {
        client: true,
        services: {
          include: {
            serviceTemplate: { select: { id: true, category: true } },
          },
        },
        createdBy: {
          select: {
            firstName: true,
            lastName: true,
          },
        },
      },
    });

    res.json({
      success: true,
      data: refreshed
        ? {
            ...refreshed,
            ...proposalMoneyForApi(refreshed),
            services: serializeProposalServicesForApi(refreshed.services as any),
          }
        : proposal,
    });
  })
);

/**
 * DELETE /api/proposals/:id
 * Delete proposal
 */
router.delete(
  '/:id',
  authenticate,
  authorize('ADMIN', 'PARTNER', 'MD', 'MANAGER'),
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

    if (proposal.status === 'ACCEPTED') {
      throw new ApiError('INVALID_STATUS', 'Cannot delete an accepted proposal', 400);
    }

    // The e-sign audit trail is immutable: a proposal that has any recorded
    // signature (e.g. SENT and partially/fully signed) cannot be hard-deleted,
    // which would otherwise destroy legally-retained signature records.
    const signatureCount = await prisma.proposalSignature.count({
      where: { proposalId: id },
    });

    if (signatureCount > 0) {
      throw new ApiError(
        'SIGNATURES_EXIST',
        'Proposals with recorded signatures cannot be deleted',
        409
      );
    }

    await prisma.proposal.delete({
      where: { id },
    });

    // Log activity
    await prisma.activityLog.create({
      data: {
        tenantId: req.tenantId,
        userId: req.user!.id,
        action: 'PROPOSAL_DELETED',
        entityType: 'PROPOSAL',
        entityId: proposal.id,
        description: `Deleted proposal "${proposal.title}"`,
      },
    });

    res.json({
      success: true,
      data: { message: 'Proposal deleted successfully' },
    });
  })
);

export default router;
