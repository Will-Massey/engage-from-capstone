import {
  GROK_TOKEN_REMINDER_DAYS,
  GROK_TOKEN_TTL_DAYS,
  grokTokenExpiryFrom,
  grokTokenExpiryReminder,
} from '../grokKeys';

describe('grok connector token expiry', () => {
  it('gives new tokens a 90 day lifetime', () => {
    const now = new Date('2026-12-31T10:00:00.000Z');
    const expires = grokTokenExpiryFrom(now);
    expect(GROK_TOKEN_TTL_DAYS).toBe(90);
    expect(expires.toISOString()).toBe('2027-03-31T10:00:00.000Z');
  });

  it('does not remind for tokens with no expiry, including existing tokens', () => {
    expect(grokTokenExpiryReminder(null)).toBe(false);
    expect(grokTokenExpiryReminder(undefined)).toBe(false);
  });

  it('reminds inside the last 14 days and stays quiet earlier', () => {
    const now = new Date('2026-12-31T10:00:00.000Z');
    const soon = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);
    const later = new Date(now.getTime() + (GROK_TOKEN_REMINDER_DAYS + 2) * 24 * 60 * 60 * 1000);
    expect(grokTokenExpiryReminder(soon, now)).toBe(true);
    expect(grokTokenExpiryReminder(later, now)).toBe(false);
  });
});
