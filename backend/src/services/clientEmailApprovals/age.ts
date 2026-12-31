/** Oldest-wait helpers for the approvals queue badge, dashboard flag and staff notices. */

export function oldestCreatedAt(dates: Array<Date | string | null | undefined>): Date | null {
  let oldest: Date | null = null;
  for (const value of dates) {
    if (!value) continue;
    const date = value instanceof Date ? value : new Date(value);
    if (Number.isNaN(date.getTime())) continue;
    if (!oldest || date.getTime() < oldest.getTime()) oldest = date;
  }
  return oldest;
}

export function waitMs(from: Date, now = new Date()): number {
  return Math.max(0, now.getTime() - from.getTime());
}

/** Plain UK English age, for staff notices and the dashboard flag. */
export function formatWaitAge(ms: number): string {
  const minutes = Math.floor(ms / 60000);
  if (minutes < 1) return 'less than a minute';
  if (minutes < 60) return minutes === 1 ? '1 minute' : `${minutes} minutes`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return hours === 1 ? '1 hour' : `${hours} hours`;
  const days = Math.floor(hours / 24);
  return days === 1 ? '1 day' : `${days} days`;
}

export function summarisePendingQueue(
  items: Array<{ createdAt: Date | string }>,
  now = new Date()
): {
  pendingCount: number;
  oldestCreatedAt: Date | null;
  oldestWaitMs: number;
  oldestWaitLabel: string | null;
} {
  const pendingCount = items.length;
  const oldest = oldestCreatedAt(items.map((item) => item.createdAt));
  if (!oldest) {
    return { pendingCount, oldestCreatedAt: null, oldestWaitMs: 0, oldestWaitLabel: null };
  }
  const oldestWaitMs = waitMs(oldest, now);
  return {
    pendingCount,
    oldestCreatedAt: oldest,
    oldestWaitMs,
    oldestWaitLabel: formatWaitAge(oldestWaitMs),
  };
}
