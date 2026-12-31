import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import toast from 'react-hot-toast';
import { apiClient } from '../utils/api';
import { formatWaitAge } from '../utils/emailApprovals';

type QueueItem = {
  id: string;
  sourceJob: string;
  recipientEmail: string;
  recipientName: string | null;
  subject: string;
  bodyText: string;
  createdAt: string;
  expiresAt: string;
};

const EmailApprovals = () => {
  const [items, setItems] = useState<QueueItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [subject, setSubject] = useState('');
  const [bodyText, setBodyText] = useState('');
  const [saving, setSaving] = useState(false);

  const selected = items.find((item) => item.id === selectedId) || null;

  const load = async () => {
    setLoading(true);
    try {
      const res = (await apiClient.getEmailApprovals()) as { data?: QueueItem[] };
      const next = res.data || [];
      setItems(next);
      if (next.length && !next.some((item) => item.id === selectedId)) {
        setSelectedId(next[0].id);
        setSubject(next[0].subject);
        setBodyText(next[0].bodyText);
      }
      if (!next.length) {
        setSelectedId(null);
        setSubject('');
        setBodyText('');
      }
    } catch {
      toast.error('Could not load the approvals queue');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
    // Load once on mount. Later refreshes happen after a decision.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const choose = (item: QueueItem) => {
    setSelectedId(item.id);
    setSubject(item.subject);
    setBodyText(item.bodyText);
  };

  const decide = async (action: 'approve' | 'reject') => {
    if (!selected) return;
    setSaving(true);
    try {
      if (action === 'approve') {
        await apiClient.approveEmailApproval(selected.id, { subject, bodyText });
        toast.success('Email approved and sent');
      } else {
        await apiClient.rejectEmailApproval(selected.id);
        toast.success('Email rejected and not sent');
      }
      await load();
    } catch {
      toast.error('Could not update that email. Please try again.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-emerald-700/80 dark:text-emerald-400/90">
          Client communications
        </p>
        <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-50 tracking-tight">
          Email approvals
        </h1>
        <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
          Automatic emails to clients wait here until someone at the practice approves them. Nothing
          is sent without that approval.
        </p>
      </div>

      {loading ? (
        <div className="skeleton h-48 w-full" aria-busy="true" aria-label="Loading approvals" />
      ) : items.length === 0 ? (
        <div className="card p-6">
          <p className="text-sm text-slate-600 dark:text-slate-300">
            No client emails are waiting for approval.
          </p>
          <Link to="/" className="mt-3 inline-block text-sm text-primary-700 dark:text-primary-300">
            Back to the dashboard
          </Link>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <div className="card p-3 space-y-2 lg:col-span-1">
            {items.map((item) => {
              const waited = formatWaitAge(Date.now() - new Date(item.createdAt).getTime());
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => choose(item)}
                  className={`w-full text-left rounded-xl px-3 py-3 border ${
                    item.id === selectedId
                      ? 'border-primary-400 bg-primary-50 dark:bg-slate-800'
                      : 'border-slate-200 dark:border-slate-700'
                  }`}
                >
                  <p className="text-sm font-semibold text-slate-900 dark:text-slate-50 truncate">
                    {item.subject}
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                    {item.recipientName || item.recipientEmail}
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {item.sourceJob} · waiting {waited}
                  </p>
                </button>
              );
            })}
          </div>

          {selected && (
            <div className="card p-5 space-y-4 lg:col-span-2">
              <div>
                <p className="text-xs uppercase tracking-wide text-slate-500">Recipient</p>
                <p className="text-sm text-slate-900 dark:text-slate-50">
                  {selected.recipientName ? `${selected.recipientName} · ` : ''}
                  {selected.recipientEmail}
                </p>
              </div>
              <div>
                <p className="text-xs uppercase tracking-wide text-slate-500">Source job</p>
                <p className="text-sm text-slate-900 dark:text-slate-50">{selected.sourceJob}</p>
              </div>
              <label className="block">
                <span className="text-xs uppercase tracking-wide text-slate-500">Subject</span>
                <input
                  className="input-field mt-1 w-full"
                  value={subject}
                  onChange={(e) => setSubject(e.target.value)}
                />
              </label>
              <label className="block">
                <span className="text-xs uppercase tracking-wide text-slate-500">Body</span>
                <textarea
                  className="input-field mt-1 w-full min-h-[220px]"
                  value={bodyText}
                  onChange={(e) => setBodyText(e.target.value)}
                />
              </label>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  className="btn-primary"
                  disabled={saving}
                  onClick={() => void decide('approve')}
                >
                  {subject !== selected.subject || bodyText !== selected.bodyText
                    ? 'Edit and send'
                    : 'Approve and send'}
                </button>
                <button
                  type="button"
                  className="btn-secondary"
                  disabled={saving}
                  onClick={() => void decide('reject')}
                >
                  Reject
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};

export default EmailApprovals;
