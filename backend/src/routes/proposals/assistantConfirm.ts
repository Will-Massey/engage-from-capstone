import { Router } from 'express';
import { authenticate, authorize } from '../../middleware/auth.js';
import { asyncHandler } from '../../middleware/errorHandler.js';
import { GROK_STAFF_ROLES } from '../../services/grok/grokKeys.js';
import {
  assistantConfirmationStatus,
  confirmDraftForAssistant,
} from '../../services/grok/grokConfirm.js';

const router = Router();

/**
 * Staff session only. A Grok bearer token is not a session JWT, so it cannot
 * confirm a draft and then send it in the same step.
 */
router.get(
  '/:id/assistant-confirmation',
  authenticate,
  authorize(...GROK_STAFF_ROLES),
  asyncHandler(async (req, res) => {
    const data = await assistantConfirmationStatus({
      tenantId: req.tenantId!,
      proposalId: req.params.id,
    });
    res.json({ success: true, data });
  })
);

router.post(
  '/:id/confirm-for-assistant',
  authenticate,
  authorize(...GROK_STAFF_ROLES),
  asyncHandler(async (req, res) => {
    const data = await confirmDraftForAssistant({
      tenantId: req.tenantId!,
      userId: req.user!.id,
      proposalId: req.params.id,
    });
    res.json({ success: true, data });
  })
);

export default router;
