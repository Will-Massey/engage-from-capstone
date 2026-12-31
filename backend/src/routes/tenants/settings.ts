import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../config/database.js';
import { asyncHandler, ApiError } from '../../middleware/errorHandler.js';
import { authenticate, authorize } from '../../middleware/auth.js';
import { validateTenantLogoForStorage } from '../../utils/tenantLogoConstraints.js';
import {
  getEngageDefaultTermsTemplate,
  previewEngageDefaultTermsForTenant,
} from '../../services/proposalTermsService.js';
import { sendTestIntegrationWebhook } from '../../services/integrationEvents.js';
import { canDecideClientEmails } from '../../constants/roles.js';
import { parseClientEmailMode } from '../../services/clientEmailApprovals/settings.js';

const WEBHOOK_FORMAT_ENUM = z.enum(['default', 'hubspot', 'zapier', 'senta', 'karbon']);

const router = Router();

/**
 * GET /api/tenants/settings
 * Get tenant settings (authenticated)
 */
router.get(
  '/settings',
  authenticate,
  asyncHandler(async (req, res) => {
    const tenantId = req.tenantId!;

    const tenant = await prisma.tenant.findUnique({
      where: { id: tenantId },
      select: {
        id: true,
        name: true,
        logo: true,
        primaryColor: true,
        secondaryColor: true,
        vatRegistered: true,
        vatNumber: true,
        defaultVatRate: true,
        autoApplyVat: true,
        settings: true,
      },
    });

    if (!tenant) {
      throw new ApiError('TENANT_NOT_FOUND', 'Tenant not found', 404);
    }

    const settings = JSON.parse(tenant.settings || '{}');
    if (!settings.clientEmailMode) {
      settings.clientEmailMode = parseClientEmailMode(tenant.settings);
    }

    res.json({
      success: true,
      data: {
        ...settings,
        vat: {
          vatRegistered: tenant.vatRegistered,
          vatNumber: tenant.vatNumber,
          defaultVatRate: tenant.defaultVatRate,
          autoApplyVat: tenant.autoApplyVat,
        },
        branding: {
          name: tenant.name,
          logo: tenant.logo,
          primaryColor: tenant.primaryColor,
          secondaryColor: tenant.secondaryColor,
        },
      },
    });
  })
);

/**
 * PUT /api/tenants/settings
 * Update tenant settings (authenticated)
 */
router.put(
  '/settings',
  authenticate,
  authorize('ADMIN', 'PARTNER', 'MANAGER'),
  asyncHandler(async (req, res) => {
    const tenantId = req.tenantId!;

    const schema = z.object({
      vat: z
        .object({
          vatRegistered: z.boolean().optional(),
          vatNumber: z.string().optional(),
          defaultVatRate: z.enum(['ZERO', 'REDUCED_5', 'STANDARD_20', 'EXEMPT']).optional(),
          autoApplyVat: z.boolean().optional(),
        })
        .optional(),
      branding: z
        .object({
          name: z.string().optional(),
          logo: z.string().optional(),
          primaryColor: z
            .string()
            .regex(/^#[0-9A-Fa-f]{6}$/)
            .optional(),
          secondaryColor: z
            .string()
            .regex(/^#[0-9A-Fa-f]{6}$/)
            .optional(),
        })
        .optional(),
      email: z
        .object({
          provider: z.enum(['smtp', 'gmail', 'outlook', 'microsoft365']).optional(),
          fromName: z.string().optional(),
          fromEmail: z.string().email().optional(),
          smtp: z
            .object({
              host: z.string(),
              port: z.number(),
              secure: z.boolean(),
              user: z.string(),
              pass: z.string(),
            })
            .optional(),
          gmail: z
            .object({
              clientId: z.string(),
              clientSecret: z.string(),
              refreshToken: z.string(),
              user: z.string().email(),
            })
            .optional(),
          outlook: z
            .object({
              clientId: z.string(),
              clientSecret: z.string(),
              refreshToken: z.string(),
              user: z.string().email(),
            })
            .optional(),
        })
        .optional(),
      proposals: z
        .object({
          defaultExpiryDays: z.number().int().min(1).max(365).optional(),
          chaseSequenceDays: z.array(z.number().int().min(1).max(90)).max(10).optional(),
          chaseSequenceEnabled: z.boolean().optional(),
          renewalReminderDays: z.number().int().min(1).max(90).optional(),
          defaultPaymentTermsDays: z.number().int().min(1).max(90).optional(),
          cancellationNoticeDays: z.number().int().min(1).max(365).optional(),
          termsSource: z.enum(['engage_default', 'custom']).optional(),
          customTerms: z.string().max(50000).nullable().optional(),
          benchmarksOptIn: z.boolean().optional(),
          blockSendUntilAmlCleared: z.boolean().optional(),
        })
        .optional(),
      payments: z
        .object({
          collectPaymentAtSign: z.boolean().optional(),
          allowDirectDebit: z.boolean().optional(),
          allowCard: z.boolean().optional(),
        })
        .optional(),
      clara: z
        .object({
          agenticDraftingEnabled: z.boolean().optional(),
          draftRegulatoryFamilies: z
            .array(z.enum(['vat', 'mtd_itsa', 'filing_deadlines', 'payroll']))
            .max(4)
            .optional(),
          draftRenewals: z.boolean().optional(),
          renewalUpliftPercent: z.number().min(-50).max(100).optional(),
          useAiCoverLetter: z.boolean().optional(),
          draftOwnerUserId: z.string().uuid().nullable().optional(),
          maxDraftsPerRun: z.number().int().min(1).max(50).optional(),
        })
        .optional(),
      professionalBody: z
        .enum(['ACCA', 'ICAEW', 'ICAS', 'CIMA', 'AAT', 'ATT', 'CIOT', 'CPAA', 'OTHER'])
        .optional(),
      companyRegistration: z.string().optional(),
      phone: z.string().optional(),
      website: z.string().optional(),
      address: z
        .object({
          line1: z.string(),
          line2: z.string().optional(),
          city: z.string(),
          postcode: z.string(),
          country: z.string(),
        })
        .optional(),
      insurerName: z.string().optional(),
      governingLaw: z.enum(['England and Wales', 'Scotland', 'Northern Ireland']).optional(),
      fcaAuthorised: z.boolean().optional(),
      privacyPolicyUrl: z.string().optional(),
      termsVersion: z.string().optional(),
      yearsExperience: z.number().int().min(0).max(200).optional(),
      sectorOrRegion: z.string().max(200).optional(),
      webhookUrl: z.string().max(2000).optional(),
      integrations: z
        .object({
          webhookUrl: z.string().max(2000).optional(),
          webhookFormat: WEBHOOK_FORMAT_ENUM.optional(),
        })
        .optional(),
      whiteLabel: z
        .object({
          customDomain: z.string().max(255).optional(),
          hideCapstoneBranding: z.boolean().optional(),
          portalTitle: z.string().max(120).optional(),
        })
        .optional(),
      mailAutoReply: z
        .object({
          enabled: z.boolean(),
          mode: z.enum(['draft', 'auto']),
          businessHoursOnly: z.boolean().optional(),
        })
        .optional(),
      clientEmailMode: z.enum(['fully_automated', 'approve_before_sending']).optional(),
    });

    const data = schema.parse(req.body);

    // Collecting at signing needs somewhere for the money to land. The settings
    // form already refuses the combination, but this route did not, so an ops
    // script could leave a tenant advertising collection with no connected
    // account — Engage then silently collects nothing and every accepted
    // proposal reads unpaid (Fortis, 2026-08-12).
    if (data.payments?.collectPaymentAtSign === true) {
      const payout = await prisma.tenantPayoutSettings.findUnique({
        where: { tenantId: req.tenantId! },
        select: { enabled: true },
      });
      if (!payout?.enabled) {
        throw new ApiError(
          'PAYOUT_NOT_ENABLED',
          'Payment collection at signing needs a connected Stripe account. Enable Receive Payments Through Engage first, or record payments manually.',
          400
        );
      }
    }

    // AI autoreply can auto-send email to clients once enabled in 'auto' mode,
    // so — like the automationSchedule opt-in — only senior roles may change it,
    // tighter than this route's general ADMIN/PARTNER/MANAGER gate.
    if (data.mailAutoReply !== undefined) {
      const role = req.user?.role;
      if (!role || !['ADMIN', 'PARTNER', 'MD'].includes(role)) {
        throw new ApiError(
          'FORBIDDEN',
          'Only ADMIN, PARTNER or MD can change AI mailbox autoreply settings',
          403
        );
      }
    }

    if (data.clientEmailMode !== undefined) {
      const role = req.user?.role;
      if (!role || !canDecideClientEmails(role)) {
        throw new ApiError(
          'FORBIDDEN',
          'Only a firm owner or admin can change how client emails are sent',
          403
        );
      }
    }

    if (data.branding?.logo !== undefined) {
      const logoCheck = validateTenantLogoForStorage(data.branding.logo);
      if (logoCheck.ok === false) {
        throw new ApiError('VALIDATION_ERROR', logoCheck.message, 400);
      }
      data.branding.logo = logoCheck.logo;
    }

    // Get current settings
    const tenant = await prisma.tenant.findUnique({
      where: { id: tenantId },
      select: { settings: true },
    });

    const currentSettings = JSON.parse(tenant?.settings || '{}');

    // Merge new settings
    const updatedSettings = {
      ...currentSettings,
      vat: data.vat || currentSettings.vat,
      branding: data.branding || currentSettings.branding,
      email: data.email || currentSettings.email,
      proposals: data.proposals
        ? { ...(currentSettings.proposals || {}), ...data.proposals }
        : currentSettings.proposals,
      payments: data.payments
        ? { ...(currentSettings.payments || {}), ...data.payments }
        : currentSettings.payments,
      clara: data.clara
        ? { ...(currentSettings.clara || {}), ...data.clara }
        : currentSettings.clara,
      mailAutoReply: data.mailAutoReply
        ? { ...(currentSettings.mailAutoReply || {}), ...data.mailAutoReply }
        : currentSettings.mailAutoReply,
      clientEmailMode:
        data.clientEmailMode !== undefined
          ? data.clientEmailMode
          : currentSettings.clientEmailMode,
      professionalBody: data.professionalBody || currentSettings.professionalBody,
      companyRegistration: data.companyRegistration || currentSettings.companyRegistration,
      phone: data.phone || currentSettings.phone,
      website: data.website || currentSettings.website,
      address: data.address || currentSettings.address,
      insurerName: data.insurerName || currentSettings.insurerName,
      governingLaw: data.governingLaw || currentSettings.governingLaw,
      fcaAuthorised: data.fcaAuthorised || currentSettings.fcaAuthorised,
      privacyPolicyUrl: data.privacyPolicyUrl || currentSettings.privacyPolicyUrl,
      termsVersion: data.termsVersion || currentSettings.termsVersion,
      yearsExperience:
        data.yearsExperience !== undefined ? data.yearsExperience : currentSettings.yearsExperience,
      sectorOrRegion:
        data.sectorOrRegion !== undefined ? data.sectorOrRegion : currentSettings.sectorOrRegion,
      webhookUrl: data.webhookUrl !== undefined ? data.webhookUrl : currentSettings.webhookUrl,
      integrations: data.integrations
        ? { ...(currentSettings.integrations || {}), ...data.integrations }
        : currentSettings.integrations,
      whiteLabel: data.whiteLabel
        ? { ...(currentSettings.whiteLabel || {}), ...data.whiteLabel }
        : currentSettings.whiteLabel,
    };

    // Update tenant
    const updateData: any = {
      settings: JSON.stringify(updatedSettings),
    };

    // Update VAT fields if provided
    if (data.vat) {
      if (data.vat.vatRegistered !== undefined) updateData.vatRegistered = data.vat.vatRegistered;
      if (data.vat.vatNumber !== undefined) updateData.vatNumber = data.vat.vatNumber;
      if (data.vat.defaultVatRate !== undefined)
        updateData.defaultVatRate = data.vat.defaultVatRate;
      if (data.vat.autoApplyVat !== undefined) updateData.autoApplyVat = data.vat.autoApplyVat;
    }

    // Update branding fields if provided
    if (data.branding) {
      if (data.branding.name !== undefined) updateData.name = data.branding.name;
      if (data.branding.logo !== undefined) updateData.logo = data.branding.logo;
      if (data.branding.primaryColor !== undefined)
        updateData.primaryColor = data.branding.primaryColor;
      if (data.branding.secondaryColor !== undefined)
        updateData.secondaryColor = data.branding.secondaryColor;
    }

    const updatedTenant = await prisma.tenant.update({
      where: { id: tenantId },
      data: updateData,
    });

    if (data.clientEmailMode !== undefined) {
      const before = parseClientEmailMode(tenant?.settings);
      if (before !== data.clientEmailMode) {
        await prisma.activityLog.create({
          data: {
            action: 'CLIENT_EMAIL_MODE_CHANGED',
            entityType: 'Tenant',
            entityId: tenantId,
            description:
              data.clientEmailMode === 'approve_before_sending'
                ? 'Client emails set to approve before sending'
                : 'Client emails set to fully automated',
            metadata: JSON.stringify({
              before,
              after: data.clientEmailMode,
              changedAt: new Date().toISOString(),
            }),
            tenantId,
            userId: req.user?.id,
          },
        });
      }
    }

    if (data.mailAutoReply !== undefined) {
      const before = currentSettings.mailAutoReply?.enabled === true;
      await prisma.activityLog.create({
        data: {
          action: 'MAIL_AUTOREPLY_SETTINGS_CHANGED',
          entityType: 'Tenant',
          entityId: tenantId,
          description: `AI mailbox autoreply ${data.mailAutoReply.enabled ? `ENABLED (${data.mailAutoReply.mode})` : 'disabled'} (was ${before ? 'on' : 'off'})`,
          metadata: JSON.stringify({
            before: currentSettings.mailAutoReply || null,
            after: data.mailAutoReply,
          }),
          tenantId,
          userId: req.user?.id,
        },
      });
    }

    res.json({
      success: true,
      data: {
        vat: {
          vatRegistered: updatedTenant.vatRegistered,
          vatNumber: updatedTenant.vatNumber,
          defaultVatRate: updatedTenant.defaultVatRate,
          autoApplyVat: updatedTenant.autoApplyVat,
        },
        branding: {
          name: updatedTenant.name,
          logo: updatedTenant.logo,
          primaryColor: updatedTenant.primaryColor,
          secondaryColor: updatedTenant.secondaryColor,
        },
      },
      message: 'Settings saved successfully',
    });
  })
);

/**
 * GET /api/tenants/settings/proposal-terms-default
 * Engage default proposal terms — `template` keeps placeholders for editing,
 * `preview` is rendered for the caller's tenant. Single source of truth is
 * proposalTermsService (also used by the proposal builder terms-preview).
 */
router.get(
  '/settings/proposal-terms-default',
  authenticate,
  asyncHandler(async (req, res) => {
    const preview = await previewEngageDefaultTermsForTenant(req.tenantId!);
    const template = getEngageDefaultTermsTemplate();
    res.json({ success: true, data: { preview, template } });
  })
);

/**
 * POST /api/tenants/settings/test-webhook
 * Dispatch a sample proposal event to the tenant's configured webhook URL.
 */
router.post(
  '/settings/test-webhook',
  authenticate,
  authorize('ADMIN', 'PARTNER', 'MANAGER'),
  asyncHandler(async (req, res) => {
    const { format } = z.object({ format: WEBHOOK_FORMAT_ENUM.optional() }).parse(req.body);

    const result = await sendTestIntegrationWebhook(req.tenantId!, format);

    if (!result.delivered) {
      throw new ApiError(
        'NO_WEBHOOK_URL',
        'Save an HTTPS webhook URL before sending a test event',
        400
      );
    }

    res.json({ success: true, data: result });
  })
);

export default router;
