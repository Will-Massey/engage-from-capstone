import { useEffect, useState } from 'react';
import { apiClient } from '../../utils/api';
import { useAuthStore } from '../../stores/authStore';

const STAFF_ROLES = new Set(['ADMIN', 'PARTNER', 'MD', 'MANAGER', 'SENIOR']);

type ActiveToken = {
  prefix: string;
  scopes: string;
  created_at: string;
  last_used_at: string | null;
  expires_at: string | null;
  expiry_reminder: boolean;
};

type Status = {
  endpoint: string;
  configured: boolean;
  can_manage: boolean;
  active: ActiveToken | null;
};

/**
 * Per-user Engage connector token. The secret is shown once, in this panel.
 */
export default function GrokConnect() {
  const role = useAuthStore((s) => s.user?.role) || '';
  const canManageLocally = STAFF_ROLES.has(role);
  const [status, setStatus] = useState<Status | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const load = async () => {
    try {
      const res = await apiClient.get<Status>('/integrations/grok');
      setStatus(res?.data ?? null);
      setError(null);
    } catch (e: unknown) {
      setError(messageOf(e, 'Could not load the assistant connection'));
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const canManage = status ? status.can_manage : canManageLocally;

  async function mint(rotate = false) {
    setBusy(true);
    setError(null);
    try {
      const path = rotate ? '/integrations/grok/token/rotate' : '/integrations/grok/token';
      const res = await apiClient.post<{ token: string }>(path, {});
      setToken(res?.data?.token ?? null);
      await load();
    } catch (e: unknown) {
      setError(messageOf(e, rotate ? 'Could not rotate the token' : 'Could not create a token'));
    } finally {
      setBusy(false);
    }
  }

  async function revoke() {
    if (
      !window.confirm(
        'Revoke your assistant token? The connected bot will stop until you create a new one.'
      )
    ) {
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await apiClient.delete('/integrations/grok/token');
      setToken(null);
      await load();
    } catch (e: unknown) {
      setError(messageOf(e, 'Could not revoke the token'));
    } finally {
      setBusy(false);
    }
  }

  async function copyToken() {
    if (!token) return;
    try {
      await navigator.clipboard.writeText(token);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setError('Could not copy. Select the token instead.');
    }
  }

  return (
    <div className="space-y-4" data-testid="grok-connector">
      <div>
        <h2 className="text-lg font-semibold text-slate-900 dark:text-white">
          Assistant quote connector
        </h2>
        <p className="mt-1 text-sm text-slate-500">
          A token for your own Engage user. The assistant can list clients and services, draft a
          quote, and email it after you confirm that draft on the proposal. It cannot sign or
          accept. The token is shown once.
        </p>
      </div>

      {status?.configured && status.active && (
        <div className="space-y-2">
          <p className="text-sm text-slate-600 dark:text-slate-300">
            Active token {status.active.prefix}
            {status.active.last_used_at
              ? ` · last used ${new Date(status.active.last_used_at).toLocaleString()}`
              : ' · not used yet'}
            {status.active.expires_at
              ? ` · expires ${new Date(status.active.expires_at).toLocaleString()}`
              : ' · no expiry until you rotate it'}
          </p>
          {status.active.expiry_reminder && status.active.expires_at && (
            <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200">
              This token expires on {new Date(status.active.expires_at).toLocaleString()}. Rotate it
              before then so the connected assistant keeps working.
            </p>
          )}
        </div>
      )}

      {error && <p className="text-sm text-red-700">{error}</p>}

      {canManage ? (
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className="btn-accent text-sm"
            disabled={busy}
            data-testid="grok-connector-mint"
            onClick={() => void mint()}
          >
            {busy ? 'Working…' : status?.configured ? 'Create a new token' : 'Create token'}
          </button>
          {status?.configured && (
            <button
              type="button"
              className="btn-secondary text-sm"
              disabled={busy}
              data-testid="grok-connector-rotate"
              onClick={() => void mint(true)}
            >
              Rotate
            </button>
          )}
          {status?.configured && (
            <button
              type="button"
              className="btn-secondary text-sm"
              disabled={busy}
              onClick={() => void revoke()}
            >
              Revoke
            </button>
          )}
        </div>
      ) : (
        <p className="text-sm text-slate-500">
          Ask a partner or manager to create a token. It belongs to their Engage user.
        </p>
      )}

      {token && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm dark:border-amber-900/60 dark:bg-amber-950/40">
          <p className="font-semibold text-amber-900 dark:text-amber-200">
            Copy this token now. Engage will not show it again.
          </p>
          <code
            className="mt-2 block break-all text-xs text-slate-800 dark:text-slate-100"
            data-testid="grok-connector-token"
          >
            {token}
          </code>
          <button
            type="button"
            className="btn-secondary mt-2 text-xs"
            onClick={() => void copyToken()}
          >
            {copied ? 'Copied' : 'Copy token'}
          </button>
        </div>
      )}

      <div>
        <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">Endpoint</p>
        <code className="mt-1 block break-all text-xs text-slate-700 dark:text-slate-200">
          {status?.endpoint || 'https://capstonesoftware.co.uk/engage/api/grok/mcp'}
        </code>
      </div>
    </div>
  );
}

function messageOf(error: unknown, fallback: string): string {
  if (error && typeof error === 'object' && 'message' in error) {
    const message = (error as { message?: unknown }).message;
    if (typeof message === 'string' && message.trim()) return message;
  }
  return fallback;
}
