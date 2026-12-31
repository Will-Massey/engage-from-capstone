import logger from '../utils/logger.js';
import { captureException } from '../config/sentry.js';
import { withJobLock, JOB_LOCKS } from '../utils/jobLock.js';
import { trackJobRun } from './jobHealth.js';

// Schedule renewal reminder job (daily at 9 AM)
import { runRenewalReminders } from '../jobs/renewalReminders.js';
import { runProposalChaseJob } from '../jobs/proposalChaseJob.js';

// Client touchpoint / lifecycle automation engine
import { runTouchpointEngine } from '../jobs/touchpointEngine.js';
import { runEmailAutomation } from '../jobs/emailAutomation.js';
import { reconcileDisputes } from '../services/stripeDisputeService.js';
import { runRegulatoryScan } from '../jobs/regulatoryScan.js';
import { runClaraAgenticDrafting } from '../jobs/claraAgenticDrafting.js';
import { runScheduledAutomations } from '../jobs/automationRunJob.js';
import { runMailboxSyncJob } from '../jobs/mailboxSyncJob.js';
import { runClientEmailApprovalMaintenance } from '../jobs/clientEmailApprovalMaintenance.js';

// Run immediately on startup in production, or every 24 hours
const RENEWAL_CHECK_INTERVAL = 24 * 60 * 60 * 1000; // 24 hours

export function scheduleRenewalReminders() {
  logger.info('📅 Scheduling renewal reminder job...');

  const tick = () =>
    trackJobRun('renewalReminders', () =>
      withJobLock(JOB_LOCKS.renewalReminders, 'renewal reminders', runRenewalReminders)
    ).catch((err) => {
      logger.error('Renewal reminder check failed:', err);
      captureException(err, { job: 'renewalReminders' });
    });

  // Run once at startup (with delay to let server fully start), then every 24h
  setTimeout(tick, 60000);
  setInterval(tick, RENEWAL_CHECK_INTERVAL);

  logger.info('✅ Renewal reminder job scheduled (every 24 hours)');
}

export function scheduleProposalChaseJob() {
  logger.info('📅 Scheduling proposal chase job...');

  const tick = () =>
    trackJobRun('proposalChase', () =>
      withJobLock(JOB_LOCKS.proposalChase, 'proposal chase', runProposalChaseJob)
    ).catch((err) => {
      logger.error('Proposal chase check failed:', err);
      captureException(err, { job: 'proposalChase' });
    });

  setTimeout(tick, 120_000);
  setInterval(tick, RENEWAL_CHECK_INTERVAL);

  logger.info('✅ Proposal chase job scheduled (every 24 hours)');
}

export function scheduleTouchpointEngine() {
  logger.info('📅 Scheduling client touchpoint engine...');

  const INTERVAL = 15 * 60 * 1000; // every 15 minutes

  const tick = () =>
    trackJobRun('touchpointEngine', () =>
      withJobLock(JOB_LOCKS.touchpointEngine, 'touchpoint engine', runTouchpointEngine)
    ).catch((err) => {
      logger.error('Touchpoint engine run failed:', err);
      captureException(err, { job: 'touchpointEngine' });
    });

  setTimeout(tick, 90_000);
  setInterval(tick, INTERVAL);

  logger.info('✅ Touchpoint engine scheduled (every 15 minutes)');
}

export function scheduleEmailAutomation() {
  logger.info(
    '📅 Scheduling proposal email automation (unopened 3d, unsigned 7d, expiring 30d)...'
  );

  const INTERVAL = 24 * 60 * 60 * 1000; // daily

  const tick = () =>
    trackJobRun('emailAutomation', () =>
      withJobLock(JOB_LOCKS.emailAutomation, 'email automation', runEmailAutomation)
    ).catch((err) => {
      logger.error('Email automation run failed:', err);
      captureException(err, { job: 'emailAutomation' });
    });

  setTimeout(tick, 120_000);
  setInterval(tick, INTERVAL);

  logger.info('✅ Email automation scheduled (every 24 hours)');
}

export function scheduleDisputeReconciliation() {
  logger.info('📅 Scheduling Stripe dispute reconciliation...');

  const INTERVAL = 24 * 60 * 60 * 1000; // daily — webhooks are the primary path

  const tick = () =>
    trackJobRun('disputeReconciliation', () =>
      withJobLock(JOB_LOCKS.disputeReconciliation, 'dispute reconciliation', () =>
        reconcileDisputes()
      )
    ).catch((err) => {
      logger.error('Dispute reconciliation failed:', err);
      captureException(err, { job: 'disputeReconciliation' });
    });

  setTimeout(tick, 180_000);
  setInterval(tick, INTERVAL);

  logger.info('✅ Dispute reconciliation scheduled (every 24 hours)');
}

export function scheduleRegulatoryScan() {
  logger.info('📅 Scheduling regulatory signal scan...');

  const INTERVAL = 24 * 60 * 60 * 1000; // nightly — deterministic rules, no AI

  const tick = () =>
    trackJobRun('regulatoryScan', () =>
      withJobLock(JOB_LOCKS.regulatoryScan, 'regulatory scan', () => runRegulatoryScan())
    ).catch((err) => {
      logger.error('Regulatory scan failed:', err);
      captureException(err, { job: 'regulatoryScan' });
    });

  setTimeout(tick, 240_000);
  setInterval(tick, INTERVAL);

  logger.info('✅ Regulatory scan scheduled (every 24 hours)');
}

export function scheduleClaraAgenticDrafting() {
  logger.info('📅 Scheduling Clara agentic drafting...');

  const INTERVAL = 24 * 60 * 60 * 1000; // nightly — opt-in tenants only, drafts never send

  const tick = () =>
    trackJobRun('claraAgenticDrafting', () =>
      withJobLock(JOB_LOCKS.claraAgenticDrafting, 'clara agentic drafting', () =>
        runClaraAgenticDrafting()
      )
    ).catch((err) => {
      logger.error('Clara agentic drafting failed:', err);
      captureException(err, { job: 'claraAgenticDrafting' });
    });

  setTimeout(tick, 300_000);
  setInterval(tick, INTERVAL);

  logger.info('✅ Clara agentic drafting scheduled (every 24 hours)');
}

export function scheduleAutomationRules() {
  logger.info('📅 Scheduling tenant automation rules (opt-in, daily)...');

  const INTERVAL = 24 * 60 * 60 * 1000; // daily — opt-in tenants only, 3d cooldown per (rule, entity)

  const tick = () =>
    trackJobRun('automationRules', () =>
      withJobLock(JOB_LOCKS.automationRules, 'automation rules', () => runScheduledAutomations())
    ).catch((err) => {
      logger.error('Scheduled automation run failed:', err);
      captureException(err, { job: 'automationRules' });
    });

  setTimeout(tick, 360_000);
  setInterval(tick, INTERVAL);

  logger.info('✅ Automation rules scheduled (every 24 hours, opt-in tenants)');
}

export function scheduleMailboxSync() {
  logger.info('📅 Scheduling two-way mailbox delta sync...');

  const INTERVAL = Number(process.env.MAILBOX_SYNC_INTERVAL_MS) || 600_000; // 10 minutes

  const tick = () =>
    trackJobRun('mailboxSync', () =>
      withJobLock(JOB_LOCKS.mailboxSync, 'mailbox sync', runMailboxSyncJob)
    ).catch((err) => {
      logger.error('Mailbox sync run failed:', err);
      captureException(err, { job: 'mailboxSync' });
    });

  setTimeout(tick, 420_000);
  setInterval(tick, INTERVAL);

  logger.info(`✅ Mailbox sync scheduled (every ${Math.round(INTERVAL / 60000)} min)`);
}

export function scheduleClientEmailApprovalMaintenance() {
  logger.info('Scheduling client email approval expiry and staff reminders...');

  const INTERVAL = 60 * 60 * 1000; // hourly: expire overdue items and send due reminders

  const tick = () =>
    trackJobRun('clientEmailApprovals', () =>
      withJobLock(
        JOB_LOCKS.clientEmailApprovals,
        'client email approvals',
        runClientEmailApprovalMaintenance
      )
    ).catch((err) => {
      logger.error('Client email approval maintenance did not complete:', err);
      captureException(err, { job: 'clientEmailApprovals' });
    });

  setTimeout(tick, 150_000);
  setInterval(tick, INTERVAL);

  logger.info('Client email approval maintenance scheduled (every hour)');
}
