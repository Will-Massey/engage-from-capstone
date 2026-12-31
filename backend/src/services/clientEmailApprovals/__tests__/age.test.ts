import { formatWaitAge, oldestCreatedAt, summarisePendingQueue, waitMs } from '../age.js';

describe('oldest wait calculation', () => {
  it('picks the earliest createdAt', () => {
    const oldest = oldestCreatedAt([
      '2026-12-31T10:00:00.000Z',
      '2026-12-30T08:00:00.000Z',
      '2026-12-31T11:00:00.000Z',
    ]);
    expect(oldest?.toISOString()).toBe('2026-12-30T08:00:00.000Z');
  });

  it('summarises pending count and oldest age', () => {
    const now = new Date('2026-12-31T12:00:00.000Z');
    const summary = summarisePendingQueue(
      [
        { createdAt: new Date('2026-12-31T09:00:00.000Z') },
        { createdAt: new Date('2026-12-30T12:00:00.000Z') },
      ],
      now
    );
    expect(summary.pendingCount).toBe(2);
    expect(summary.oldestWaitMs).toBe(24 * 60 * 60 * 1000);
    expect(summary.oldestWaitLabel).toBe('24 hours');
  });

  it('returns a zero count for an empty queue', () => {
    expect(summarisePendingQueue([])).toEqual({
      pendingCount: 0,
      oldestCreatedAt: null,
      oldestWaitMs: 0,
      oldestWaitLabel: null,
    });
  });

  it('formats wait age in plain UK English', () => {
    expect(
      formatWaitAge(
        waitMs(new Date('2026-12-31T11:00:00.000Z'), new Date('2026-12-31T12:00:00.000Z'))
      )
    ).toBe('1 hour');
  });
});
