import { describe, expect, it } from 'vitest';
import {
  formatWaitAge,
  oldestWaitFromCreatedAt,
  pendingBadgeCount,
} from '../emailApprovals';

describe('pendingBadgeCount', () => {
  it('returns the pending count for the navigation badge', () => {
    expect(pendingBadgeCount({ pendingCount: 4 })).toBe(4);
  });

  it('returns zero when nothing is waiting', () => {
    expect(pendingBadgeCount({ pendingCount: 0 })).toBe(0);
    expect(pendingBadgeCount(null)).toBe(0);
  });
});

describe('oldestWaitFromCreatedAt', () => {
  it('uses the oldest waiting item', () => {
    const now = Date.parse('2026-12-31T12:00:00.000Z');
    const result = oldestWaitFromCreatedAt(
      ['2026-12-31T10:00:00.000Z', '2026-12-30T12:00:00.000Z', '2026-12-31T11:30:00.000Z'],
      now
    );
    expect(result.oldestWaitMs).toBe(24 * 60 * 60 * 1000);
    expect(result.oldestWaitLabel).toBe('24 hours');
  });

  it('returns no age when the queue is empty', () => {
    expect(oldestWaitFromCreatedAt([])).toEqual({ oldestWaitMs: 0, oldestWaitLabel: null });
  });
});

describe('formatWaitAge', () => {
  it('uses plain UK English', () => {
    expect(formatWaitAge(30_000)).toBe('less than a minute');
    expect(formatWaitAge(60_000)).toBe('1 minute');
    expect(formatWaitAge(3 * 60 * 60 * 1000)).toBe('3 hours');
    expect(formatWaitAge(3 * 24 * 60 * 60 * 1000)).toBe('3 days');
  });
});
