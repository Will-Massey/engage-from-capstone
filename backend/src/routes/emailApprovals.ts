import { Router } from 'express';
import { z } from 'zod';
import { authenticate } from '../middleware/auth.js';
import { validateTenantMembership } from '../middleware/tenant.js';
import { asyncHandler } from '../middleware/errorHandler.js';
import {
  approveAndSendApproval,
  getApprovalForTenant,
  getApprovalSummary,
  listPendingApprovals,
  rejectApproval,
} from '../services/clientEmailApprovals/queue.js';

const router = Router();

router.use(authenticate);
router.use(validateTenantMembership);

router.get(
  '/summary',
  asyncHandler(async (req, res) => {
    const summary = await getApprovalSummary(req.tenantId!);
    res.json({
      success: true,
      data: {
        pendingCount: summary.pendingCount,
        oldestCreatedAt: summary.oldestCreatedAt?.toISOString() || null,
        oldestWaitMs: summary.oldestWaitMs,
        oldestWaitLabel: summary.oldestWaitLabel,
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
        createdAt: item.createdAt.toISOString(),
        expiresAt: item.expiresAt.toISOString(),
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

const approveSchema = z.object({
  subject: z.string().min(1).max(500).optional(),
  bodyText: z.string().min(1).max(50000).optional(),
});

router.post(
  '/:id/approve',
  asyncHandler(async (req, res) => {
    const body = approveSchema.parse(req.body || {});
    await approveAndSendApproval({
      tenantId: req.tenantId!,
      id: req.params.id,
      userId: req.user!.id,
      subject: body.subject,
      bodyText: body.bodyText,
    });
    res.json({ success: true });
  })
);

const rejectSchema = z.object({
  reason: z.string().max(500).optional(),
});

router.post(
  '/:id/reject',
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
