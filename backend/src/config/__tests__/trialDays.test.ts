import { TRIAL_DAYS, trialEndsAtFromNow } from '../trial.js';
import { TRIAL_DAYS as SHARED_TRIAL_DAYS } from '@shared/constants';

describe('trial length', () => {
  it('enforces a 7-day trial in backend and shared constants', () => {
    expect(TRIAL_DAYS).toBe(7);
    expect(SHARED_TRIAL_DAYS).toBe(7);
  });

  it('sets the trial end seven days after the start', () => {
    const start = new Date('2026-12-29T12:00:00.000Z');
    const ends = trialEndsAtFromNow(start);
    expect(ends.toISOString().slice(0, 10)).toBe('2027-01-05');
  });
});
