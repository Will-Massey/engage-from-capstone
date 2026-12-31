import { Router } from 'express';
import { z } from 'zod';
import { authenticate, authorize } from '../middleware/auth.js';
import { asyncHandler } from '../middleware/errorHandler.js';
import {
  AI_KEY_ADMIN_ROLES,
  getTenantAiKeyStatus,
  revokeTenantAiProviderKey,
  saveTenantAiProviderKey,
  setTenantPlatformKeyFallback,
} from '../services/tenantAiKeys.js';

const router = Router();

router.use(authenticate);

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const canManage = AI_KEY_ADMIN_ROLES.includes(
      req.user!.role as (typeof AI_KEY_ADMIN_ROLES)[number]
    );
    const status = await getTenantAiKeyStatus(req.user!.tenantId);
    res.json({
      success: true,
      data: {
        keys: canManage ? status.keys : [],
        usePlatformKey: status.usePlatformKey,
        platformFallbackDefault: status.platformFallbackDefault,
        can_manage: canManage,
      },
    });
  })
);

const saveSchema = z.object({
  provider: z.enum(['xai', 'openai']),
  apiKey: z.string().min(16).max(512),
});

router.put(
  '/',
  authorize(...AI_KEY_ADMIN_ROLES),
  asyncHandler(async (req, res) => {
    const body = saveSchema.parse(req.body);
    const saved = await saveTenantAiProviderKey({
      tenantId: req.user!.tenantId,
      userId: req.user!.id,
      provider: body.provider,
      apiKey: body.apiKey,
    });
    res.json({
      success: true,
      data: {
        provider: saved.provider,
        lastFour: saved.lastFour,
        createdAt: saved.createdAt,
        updatedAt: saved.updatedAt,
      },
    });
  })
);

router.delete(
  '/:provider',
  authorize(...AI_KEY_ADMIN_ROLES),
  asyncHandler(async (req, res) => {
    const result = await revokeTenantAiProviderKey({
      tenantId: req.user!.tenantId,
      userId: req.user!.id,
      provider: req.params.provider,
    });
    res.json({ success: true, data: result });
  })
);

const fallbackSchema = z.object({
  usePlatformKey: z.boolean(),
});

router.put(
  '/fallback',
  authorize(...AI_KEY_ADMIN_ROLES),
  asyncHandler(async (req, res) => {
    const body = fallbackSchema.parse(req.body);
    const result = await setTenantPlatformKeyFallback({
      tenantId: req.user!.tenantId,
      userId: req.user!.id,
      usePlatformKey: body.usePlatformKey,
    });
    res.json({ success: true, data: result });
  })
);

export default router;
