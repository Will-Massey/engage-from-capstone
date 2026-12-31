import { Router } from 'express';
import { authenticate, authorize } from '../middleware/auth.js';
import { asyncHandler } from '../middleware/errorHandler.js';
import logger from '../config/logger.js';
import {
  GROK_STAFF_ROLES,
  activeGrokTokenSummary,
  canManageGrokConnector,
  grokTokenExpiryReminder,
  mintGrokToken,
  publicGrokMcpUrl,
  revokeGrokTokens,
} from '../services/grok/grokKeys.js';

const router = Router();

router.use(authenticate);

/** Prefix and times for the signed-in user. Never the secret. */
router.get(
  '/',
  asyncHandler(async (req, res) => {
    const active = await activeGrokTokenSummary(req.user!.id);
    res.json({
      success: true,
      data: {
        endpoint: publicGrokMcpUrl(),
        configured: Boolean(active),
        can_manage: canManageGrokConnector(req.user!.role),
        active: active
          ? {
              prefix: active.prefix,
              scopes: active.scopes,
              created_at: active.createdAt,
              last_used_at: active.lastUsedAt,
              expires_at: active.expiresAt,
              expiry_reminder: grokTokenExpiryReminder(active.expiresAt),
            }
          : null,
      },
    });
  })
);

/**
 * Mint a token for the signed-in user only. The plaintext is in this response
 * once. The body cannot choose another user.
 */
router.post(
  '/token',
  authorize(...GROK_STAFF_ROLES),
  asyncHandler(async (req, res) => {
    const minted = await mintGrokToken({ userId: req.user!.id, name: 'Grok Bot' });
    logger.info('Staff minted a grok connector token', {
      userId: req.user!.id,
      prefix: minted.prefix,
      previousRevoked: minted.previousRevoked,
    });
    res.status(201).json({
      success: true,
      data: {
        token: minted.token,
        prefix: minted.prefix,
        shown_once: true,
        endpoint: publicGrokMcpUrl(),
        previous_tokens_revoked: minted.previousRevoked,
        expires_at: minted.expiresAt,
        header: 'Authorization: Bearer <token>',
      },
    });
  })
);

router.post(
  '/token/rotate',
  authorize(...GROK_STAFF_ROLES),
  asyncHandler(async (req, res) => {
    const minted = await mintGrokToken({ userId: req.user!.id, name: 'Grok Bot', rotate: true });
    logger.info('Staff rotated a grok connector token', {
      userId: req.user!.id,
      prefix: minted.prefix,
      previousRevoked: minted.previousRevoked,
    });
    res.status(201).json({
      success: true,
      data: {
        token: minted.token,
        prefix: minted.prefix,
        shown_once: true,
        endpoint: publicGrokMcpUrl(),
        previous_tokens_revoked: minted.previousRevoked,
        expires_at: minted.expiresAt,
        header: 'Authorization: Bearer <token>',
      },
    });
  })
);

router.delete(
  '/token',
  authorize(...GROK_STAFF_ROLES),
  asyncHandler(async (req, res) => {
    const revoked = await revokeGrokTokens({ userId: req.user!.id });
    logger.info('Staff revoked grok connector tokens', { userId: req.user!.id, revoked });
    res.json({ success: true, data: { revoked } });
  })
);

export default router;
