import {
  londonNoticeDay,
  parseClientEmailMode,
  requiresClientEmailApproval,
} from '../settings.js';

describe('client email mode defaults', () => {
  it('treats a missing mode as fully automated, including existing firms such as Fortis', () => {
    expect(parseClientEmailMode('{}')).toBe('fully_automated');
    expect(parseClientEmailMode(null)).toBe('fully_automated');
    expect(parseClientEmailMode(JSON.stringify({ mailAutoReply: { enabled: true, mode: 'auto' } }))).toBe(
      'fully_automated'
    );
    expect(requiresClientEmailApproval('{}')).toBe(false);
  });

  it('reads approve before sending when a firm has chosen it', () => {
    expect(
      parseClientEmailMode(JSON.stringify({ clientEmailMode: 'approve_before_sending' }))
    ).toBe('approve_before_sending');
    expect(
      requiresClientEmailApproval(JSON.stringify({ clientEmailMode: 'approve_before_sending' }))
    ).toBe(true);
  });

  it('uses the Europe/London calendar day for the daily notice cap', () => {
    expect(londonNoticeDay(new Date('2026-12-31T23:30:00.000Z'))).toBe('2026-12-31');
    expect(londonNoticeDay(new Date('2026-06-30T23:30:00.000Z'))).toBe('2026-07-01');
  });
});
