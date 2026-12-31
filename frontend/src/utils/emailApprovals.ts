/** Helpers for the client email approvals queue badge and dashboard flag. */

export type EmailApprovalSummary = {
  pendingCount: number;
  oldestCreatedAt: string | null;
  oldestWaitMs: number;
  oldestWaitLabel: string | null;
};

export function formatWaitAge(ms: number): string {
  const minutes = Math.floor(Math.max(0, ms) / 60000);
  if (minutes < 1) return 'less than a minute';
  if (minutes < 60) return minutes === 1 ? '1 minute' : `${minutes} minutes`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return hours === 1 ? '1 hour' : `${hours} hours`;
  const days = Math.floor(hours / 24);
  return days === 1 ? '1 day' : `${days} days`;
}

export function oldestWaitFromCreatedAt(
  createdAt: Array<string | null | undefined>,
  now = Date.now()
): { oldestWaitMs: number; oldestWaitLabel: string | null } {
  let oldest: number | null = null;
  for (const value of createdAt) {
    if (!value) continue;
    const time = new Date(value).getTime();
    if (Number.isNaN(time)) continue;
    if (oldest === null || time < oldest) oldest = time;
  }
  if (oldest === null) return { oldestWaitMs: 0, oldestWaitLabel: null };
  const oldestWaitMs = Math.max(0, now - oldest);
  return { oldestWaitMs, oldestWaitLabel: formatWaitAge(oldestWaitMs) };
}

export function pendingBadgeCount(
  summary: Pick<EmailApprovalSummary, 'pendingCount'> | null
): number {
  const n = summary?.pendingCount ?? 0;
  return n > 0 ? n : 0;
}
