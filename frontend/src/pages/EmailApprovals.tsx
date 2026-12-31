import { useEffect, useState } from 'react';
import { apiClient } from '../utils/api';
import { useAuthStore } from '../stores/authStore';
import { canDecideClientEmails } from '../constants/roles';
import toast from 'react-hot-toast';


interface ApprovalItem {
  id: string;
  sourceJob: string;
  recipientEmail: string;
  recipientName: string | null;
  subject: string;
  bodyText: string;
  status: string;
  createdAt: string;
}

export default function EmailApprovals() {
  const role = useAuthStore((s) => s.user?.role);
  const canDecide = canDecideClientEmails(role);
  const [items, setItems] = useState<ApprovalItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    setLoadError(false);
    try {
      const res = (await apiClient.listEmailApprovals()) as {
        success?: boolean;
        data?: ApprovalItem[];
      };
      if (res?.success && Array.isArray(res.data)) {
        setItems(res.data);
      } else {
        setLoadError(true);
      }
    } catch {
      setLoadError(true);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const decide = async (id: string, action: 'approve' | 'reject') => {
    setBusyId(id);
    try {
      const res =
        action === 'approve'
          ? ((await apiClient.approveEmailApproval(id)) as { success?: boolean })
          : ((await apiClient.rejectEmailApproval(id)) as { success?: boolean });
      if (res?.success) {
        toast.success(action === 'approve' ? 'Email approved and sent' : 'Email rejected');
        await load();
      }
    } catch {
      toast.error(
        action === 'approve' ? 'Could not approve that email' : 'Could not reject that email'
      );
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900 dark:text-white">Email approvals</h1>
        <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
          Automatic client emails wait here until a firm owner or admin approves or rejects each
          one. Switching back to fully automated leaves these emails in the queue.
        </p>
      </div>

      {loading ? (
        <p className="text-sm text-slate-500">Loading the queue…</p>
      ) : loadError ? (
        <div className="card p-6 text-sm text-slate-600 dark:text-slate-300">
          <p>The approvals queue could not be loaded.</p>
          <button type="button" className="btn-secondary mt-3 text-sm" onClick={() => void load()}>
            Try again
          </button>
        </div>
      ) : items.length === 0 ? (
        <div className="card p-6 text-sm text-slate-600 dark:text-slate-300">
          No client emails are waiting for approval.
        </div>
      ) : (
        <ul className="space-y-4">
          {items.map((item) => (
            <li key={item.id} className="card p-5 space-y-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <p className="font-semibold text-slate-900 dark:text-white">{item.subject}</p>
                  <p className="text-xs text-slate-500">
                    {item.sourceJob} · {item.recipientName || item.recipientEmail} ·{' '}
                    {new Date(item.createdAt).toLocaleString('en-GB')}
                  </p>
                </div>
                {item.status === 'SENDING' && (
                  <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700">
                    Sending
                  </span>
                )}
              </div>
              <p className="whitespace-pre-wrap text-sm text-slate-700 dark:text-slate-200">
                {item.bodyText}
              </p>
              {canDecide && item.status === 'PENDING' ? (
                <div className="flex gap-2">
                  <button
                    type="button"
                    className="btn-primary text-sm"
                    disabled={busyId === item.id}
                    onClick={() => void decide(item.id, 'approve')}
                  >
                    Approve and send
                  </button>
                  <button
                    type="button"
                    className="btn-secondary text-sm"
                    disabled={busyId === item.id}
                    onClick={() => void decide(item.id, 'reject')}
                  >
                    Reject
                  </button>
                </div>
              ) : (
                <p className="text-xs text-slate-500">
                  Only a firm owner or admin can approve or reject this email.
                </p>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
