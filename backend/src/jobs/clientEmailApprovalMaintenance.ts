import { expireOverdueApprovals } from '../services/clientEmailApprovals/queue.js';
import { runApprovalReminderSweep } from '../services/clientEmailApprovals/notify.js';
import logger from '../config/logger.js';

/** Expire stale queue items without sending, then remind staff about anything still waiting. */
export async function runClientEmailApprovalMaintenance(): Promise<{
  expired: number;
  remindersSent: number;
}> {
  const expired = await expireOverdueApprovals();
  const sweep = await runApprovalReminderSweep();
  logger.info('client email approval maintenance complete', {
    expired,
    remindersSent: sweep.remindersSent,
    tenantsChecked: sweep.tenantsChecked,
  });
  return { expired, remindersSent: sweep.remindersSent };
}
