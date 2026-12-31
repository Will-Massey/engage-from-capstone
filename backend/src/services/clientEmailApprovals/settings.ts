/**
 * Per-firm client email sending mode.
 * Missing or unknown values mean fully automated, matching existing firms.
 */

export const DEFAULT_CLIENT_EMAIL_MODE = 'fully_automated' as const;

export type ClientEmailMode = 'fully_automated' | 'approve_before_sending';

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

/** Europe/London calendar day, used to cap staff notice emails at one per firm per day. */
export function londonNoticeDay(now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/London',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}
