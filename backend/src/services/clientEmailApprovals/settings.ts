/**
 * Per-practice settings for the client email approvals queue.
 * Defaults: items expire after 14 days; staff reminders every 24 hours.
 */

export const DEFAULT_APPROVAL_EXPIRY_DAYS = 14;
export const DEFAULT_APPROVAL_REMINDER_HOURS = 24;
export const DEFAULT_CLIENT_EMAIL_MODE = 'fully_automated' as const;

export type ClientEmailMode = 'fully_automated' | 'approve_before_sending';

export type ClientEmailApprovalSettings = {
  expiryDays: number;
  reminderHours: number;
  lastStaffNoticeAt: string | null;
};

/** Missing or unknown values mean fully automated, matching existing firms. */
export function parseClientEmailMode(settingsJson?: string | null): ClientEmailMode {
  try {
    const mode = JSON.parse(settingsJson || '{}')?.clientEmailMode;
    return mode === 'approve_before_sending' ? 'approve_before_sending' : 'fully_automated';
  } catch {
    return DEFAULT_CLIENT_EMAIL_MODE;
  }
}

export function requiresClientEmailApproval(settingsJson?: string | null): boolean {
  return parseClientEmailMode(settingsJson) === 'approve_before_sending';
}

function clampInt(value: unknown, fallback: number, min: number, max: number): number {
  const n = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : NaN;
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
}

export function parseClientEmailApprovalSettings(
  settingsJson?: string | null
): ClientEmailApprovalSettings {
  try {
    const raw = JSON.parse(settingsJson || '{}')?.clientEmailApprovals;
    if (!raw || typeof raw !== 'object') {
      return {
        expiryDays: DEFAULT_APPROVAL_EXPIRY_DAYS,
        reminderHours: DEFAULT_APPROVAL_REMINDER_HOURS,
        lastStaffNoticeAt: null,
      };
    }
    return {
      expiryDays: clampInt(raw.expiryDays, DEFAULT_APPROVAL_EXPIRY_DAYS, 1, 90),
      reminderHours: clampInt(raw.reminderHours, DEFAULT_APPROVAL_REMINDER_HOURS, 1, 168),
      lastStaffNoticeAt: typeof raw.lastStaffNoticeAt === 'string' ? raw.lastStaffNoticeAt : null,
    };
  } catch {
    return {
      expiryDays: DEFAULT_APPROVAL_EXPIRY_DAYS,
      reminderHours: DEFAULT_APPROVAL_REMINDER_HOURS,
      lastStaffNoticeAt: null,
    };
  }
}

export function expiryDateFromNow(expiryDays: number, now = new Date()): Date {
  return new Date(now.getTime() + expiryDays * 24 * 60 * 60 * 1000);
}
