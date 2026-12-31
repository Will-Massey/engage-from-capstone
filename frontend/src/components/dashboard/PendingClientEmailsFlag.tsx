import { Link } from 'react-router-dom';
import type { EmailApprovalSummary } from '../../utils/emailApprovals';

export default function PendingClientEmailsFlag({
  summary,
}: {
  summary: EmailApprovalSummary | null;
}) {
  if (!summary || summary.pendingCount < 1) return null;

  const noun = summary.pendingCount === 1 ? 'email' : 'emails';
  const waited = summary.oldestWaitLabel || 'a short time';

  return (
    <Link
      to="/email-approvals"
      className="block rounded-2xl border border-amber-300 bg-amber-50 px-4 py-3 dark:border-amber-700 dark:bg-amber-950/40"
      data-testid="pending-client-emails-flag"
    >
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-sm font-semibold text-amber-900 dark:text-amber-100">
            {summary.pendingCount} client {noun} waiting for approval
          </p>
          <p className="mt-1 text-sm text-amber-800 dark:text-amber-200">
            The oldest has waited {waited}. Open the queue to approve, edit or reject each one.
          </p>
        </div>
        <span
          className="inline-flex min-w-[1.75rem] items-center justify-center rounded-full bg-amber-600 px-2 py-0.5 text-xs font-bold text-white"
          aria-label={`${summary.pendingCount} pending`}
        >
          {summary.pendingCount > 99 ? '99+' : summary.pendingCount}
        </span>
      </div>
    </Link>
  );
}
