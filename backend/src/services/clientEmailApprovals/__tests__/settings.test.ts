import {
  DEFAULT_APPROVAL_EXPIRY_DAYS,
  DEFAULT_APPROVAL_REMINDER_HOURS,
  parseClientEmailApprovalSettings,
} from '../settings.js';

describe('client email approval settings', () => {
  it('defaults to 14 day expiry and 24 hour reminders', () => {
    expect(parseClientEmailApprovalSettings('{}')).toEqual({
      expiryDays: DEFAULT_APPROVAL_EXPIRY_DAYS,
      reminderHours: DEFAULT_APPROVAL_REMINDER_HOURS,
      lastStaffNoticeAt: null,
    });
    expect(DEFAULT_APPROVAL_EXPIRY_DAYS).toBe(14);
    expect(DEFAULT_APPROVAL_REMINDER_HOURS).toBe(24);
  });

  it('reads a per-firm reminder override', () => {
    const parsed = parseClientEmailApprovalSettings(
      JSON.stringify({ clientEmailApprovals: { reminderHours: 6, expiryDays: 7 } })
    );
    expect(parsed.reminderHours).toBe(6);
    expect(parsed.expiryDays).toBe(7);
  });
});
