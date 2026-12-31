import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { EnvelopeIcon } from '@heroicons/react/24/outline';
import { apiClient } from '../../utils/api';

export default function PendingClientEmailsFlag() {
  const [pendingCount, setPendingCount] = useState(0);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = (await apiClient.getEmailApprovalSummary()) as {
          success?: boolean;
          data?: { pendingCount?: number };
        };
        if (!cancelled && res?.success) {
          setPendingCount(res.data?.pendingCount || 0);
        }
      } catch {
        // The dashboard stays usable if the queue summary cannot be loaded.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  if (pendingCount <= 0) return null;

  const noun = pendingCount === 1 ? 'email' : 'emails';

  return (
    <div
      data-testid="pending-client-emails-flag"
      className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 dark:border-amber-700 dark:bg-amber-950/40"
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-3">
          <EnvelopeIcon className="mt-0.5 h-5 w-5 text-amber-700 dark:text-amber-300" />
          <div>
            <p className="text-sm font-semibold text-amber-950 dark:text-amber-100">
              {pendingCount} client {noun} waiting for approval
            </p>
            <p className="text-xs text-amber-800 dark:text-amber-200">
              Automatic client emails are held until a firm owner or admin approves or rejects each
              one.
            </p>
          </div>
        </div>
        <Link to="/email-approvals" className="btn-primary text-sm shrink-0">
          Review queue
        </Link>
      </div>
    </div>
  );
}
