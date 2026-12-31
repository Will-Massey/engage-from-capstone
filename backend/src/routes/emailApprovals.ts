import { Router } from 'express';
import { z } from 'zod';
import { authenticate, authorize } from '../middleware/auth.js';
import { validateTenantMembership } from '../middleware/tenant.js';
import { asyncHandler } from '../middleware/errorHandler.js';
import {
  approveAndSendApproval,
  getApprovalForTenant,
  getApprovalSummary,
  listPendingApprovals,
  rejectApproval,
} from '../services/clientEmailApprovals/queue.js';
import { prisma } from '../config/database.js';
import { parseClientEmailMode } from '../services/clientEmailApprovals/settings.js';

const router = Router();

router.use(authenticate);
router.use(validateTenantMembership);

router.get(
  '/summary',
  asyncHandler(async (req, res) => {
    const tenant = await prisma.tenant.findUnique({
      where: { id: req.tenantId! },
      select: { settings: true },
    });
    const summary = await getApprovalSummary(req.tenantId!);
    res.json({
      success: true,
      data: {
        pendingCount: summary.pendingCount,
        clientEmailMode: parseClientEmailMode(tenant?.settings),
      },
    });
  })
);

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const items = await listPendingApprovals(req.tenantId!);
    res.json({
      success: true,
      data: items.map((item) => ({
        id: item.id,
        source: item.source,
        sourceJob: item.sourceJob,
        recipientEmail: item.recipientEmail,
        recipientName: item.recipientName,
        subject: item.subject,
        bodyText: item.bodyText,
        status: item.status,
        createdAt: item.createdAt.toISOString(),
      })),
      meta: { total: items.length },
    });
  })
);

router.get(
  '/:id',
  asyncHandler(async (req, res) => {
    const item = await getApprovalForTenant(req.tenantId!, req.params.id);
    res.json({ success: true, data: item });
  })
);

router.post(
  '/:id/approve',
  authorize('PARTNER'),
  asyncHandler(async (req, res) => {
    await approveAndSendApproval({
      tenantId: req.tenantId!,
      id: req.params.id,
      userId: req.user!.id,
    });
    res.json({ success: true });
  })
);

const rejectSchema = z.object({
  reason: z.string().max(500).optional(),
});

router.post(
  '/:id/reject',
  authorize('PARTNER'),
  asyncHandler(async (req, res) => {
    const body = rejectSchema.parse(req.body || {});
    await rejectApproval({
      tenantId: req.tenantId!,
      id: req.params.id,
      userId: req.user!.id,
      reason: body.reason,
    });
    res.json({ success: true });
  })
);

export default router;
