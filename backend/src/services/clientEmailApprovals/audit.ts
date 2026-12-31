import { prisma } from '../../config/database.js';
import logger from '../../config/logger.js';

export type ClientEmailAuditAction =
  | 'CLIENT_EMAIL_QUEUED'
  | 'CLIENT_EMAIL_APPROVED'
  | 'CLIENT_EMAIL_SENT'
  | 'CLIENT_EMAIL_REJECTED'
  | 'CLIENT_EMAIL_EXPIRED'
  | 'CLIENT_EMAIL_STAFF_SUMMARY'
  | 'CLIENT_EMAIL_STAFF_REMINDER';

/** Audit without body text, subject text, or recipient addresses. */
export async function auditClientEmailEvent(opts: {
  tenantId: string;
  userId?: string | null;
  action: ClientEmailAuditAction;
  itemId?: string | null;
  extra?: Record<string, unknown>;
}): Promise<void> {
  const metadata = {
    itemId: opts.itemId || null,
    tenantId: opts.tenantId,
    userId: opts.userId || null,
    at: new Date().toISOString(),
    ...(opts.extra || {}),
  };
  try {
    await prisma.activityLog.create({
      data: {
        tenantId: opts.tenantId,
        userId: opts.userId || undefined,
        action: opts.action,
        entityType: 'CLIENT_EMAIL_APPROVAL',
        entityId: opts.itemId || opts.tenantId,
        description: `${opts.action} for practice ${opts.tenantId}`,
        metadata: JSON.stringify(metadata),
      },
    });
  } catch (err) {
    logger.warn('client email approval audit write did not complete', {
      tenantId: opts.tenantId,
      action: opts.action,
      itemId: opts.itemId || null,
    });
  }
  logger.info('client email approval event', {
    action: opts.action,
    tenantId: opts.tenantId,
    userId: opts.userId || null,
    itemId: opts.itemId || null,
  });
}
