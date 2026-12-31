import { Router } from 'express';
import { authenticate, authorize } from '../middleware/auth.js';
import { asyncHandler } from '../middleware/errorHandler.js';
import { listPracticeAudit } from '../services/practiceAudit.js';

const router = Router();

router.get(
  '/',
  authenticate,
  authorize('ADMIN', 'PARTNER', 'MD', 'MANAGER'),
  asyncHandler(async (req, res) => {
    const action = typeof req.query.action === 'string' ? req.query.action : undefined;
    const limit = parseInt(String(req.query.limit || '50'), 10);
    const offset = parseInt(String(req.query.offset || '0'), 10);
    const data = await listPracticeAudit({
      tenantId: req.tenantId!,
      action,
      limit: Number.isFinite(limit) ? limit : 50,
      offset: Number.isFinite(offset) ? offset : 0,
    });
    res.json({ success: true, data });
  })
);

export default router;
