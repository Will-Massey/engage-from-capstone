import { useEffect, useState } from 'react';
import { apiClient } from '../../utils/api';
import { useAuthStore } from '../../stores/authStore';

const ADMIN_ROLES = new Set(['ADMIN', 'PARTNER', 'MD']);

type Provider = 'xai' | 'openai';

type SavedKey = {
  provider: Provider;
  lastFour: string;
  createdAt: string;
  updatedAt: string;
};

type Status = {
  keys: SavedKey[];
  usePlatformKey: boolean;
  can_manage: boolean;
};

const PROVIDER_LABEL: Record<Provider, string> = {
  xai: 'xAI',
  openai: 'OpenAI',
};

export default function AiProviderKeys() {
  const role = useAuthStore((s) => s.user?.role) || '';
  const canManageLocally = ADMIN_ROLES.has(role);
  const [status, setStatus] = useState<Status | null>(null);
  const [provider, setProvider] = useState<Provider>('xai');
  const [apiKey, setApiKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = async () => {
    try {
      const res = await apiClient.get<Status>('/integrations/ai-keys');
      setStatus(res?.data ?? null);
      setError(null);
    } catch (e: unknown) {
      setError(messageOf(e, 'Could not load the practice AI keys'));
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const canManage = status ? status.can_manage : canManageLocally;
  const saved = status?.keys.find((row) => row.provider === provider) || null;

  async function save() {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await apiClient.put('/integrations/ai-keys', { provider, apiKey: apiKey.trim() });
      setApiKey('');
      setNotice('Key saved. Only the last four characters are shown.');
      await load();
    } catch (e: unknown) {
      setError(messageOf(e, 'Could not save the provider key'));
    } finally {
      setBusy(false);
    }
  }

  async function revoke() {
    if (!window.confirm(`Remove the ${PROVIDER_LABEL[provider]} key for this practice?`)) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await apiClient.delete(`/integrations/ai-keys/${provider}`);
      setNotice('Key removed.');
      await load();
    } catch (e: unknown) {
      setError(messageOf(e, 'Could not remove the provider key'));
    } finally {
      setBusy(false);
    }
  }

  async function setFallback(usePlatformKey: boolean) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await apiClient.put('/integrations/ai-keys/fallback', { usePlatformKey });
      setNotice(
        usePlatformKey
          ? 'This practice will use the Capstone platform key when no practice key is saved.'
          : 'This practice will use only its own provider key.'
      );
      await load();
    } catch (e: unknown) {
      setError(messageOf(e, 'Could not update the platform key setting'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4" data-testid="ai-provider-keys">
      <div>
        <h2 className="text-lg font-semibold text-slate-900 dark:text-white">Practice AI keys</h2>
        <p className="mt-1 text-sm text-slate-500">
          Save this practice&apos;s own xAI or OpenAI key. Engage stores it encrypted and later
          shows only the last four characters. Clara uses the practice key when one is saved. If
          none is saved, the Capstone platform key stays in use unless you switch that fallback off.
        </p>
      </div>

      {status?.keys.length ? (
        <ul className="space-y-1 text-sm text-slate-600 dark:text-slate-300">
          {status.keys.map((row) => (
            <li key={row.provider}>
              {PROVIDER_LABEL[row.provider]} key ending {row.lastFour}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-slate-500">No practice provider key is saved.</p>
      )}

      {error && <p className="text-sm text-red-700">{error}</p>}
      {notice && <p className="text-sm text-slate-600 dark:text-slate-300">{notice}</p>}

      {canManage ? (
        <div className="space-y-3">
          <label className="block text-sm">
            <span className="text-slate-600 dark:text-slate-300">Provider</span>
            <select
              className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 dark:border-slate-700 dark:bg-slate-900"
              value={provider}
              onChange={(e) => setProvider(e.target.value as Provider)}
            >
              <option value="xai">xAI</option>
              <option value="openai">OpenAI</option>
            </select>
          </label>
          <label className="block text-sm">
            <span className="text-slate-600 dark:text-slate-300">
              {saved ? 'Replace key' : 'Provider key'}
            </span>
            <input
              type="password"
              autoComplete="off"
              className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 dark:border-slate-700 dark:bg-slate-900"
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
              placeholder={saved ? `Currently ending ${saved.lastFour}` : 'Paste the provider key'}
            />
          </label>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className="btn-accent text-sm"
              disabled={busy || apiKey.trim().length < 16}
              onClick={() => void save()}
            >
              {saved ? 'Rotate key' : 'Save key'}
            </button>
            {saved && (
              <button
                type="button"
                className="btn-secondary text-sm"
                disabled={busy}
                onClick={() => void revoke()}
              >
                Revoke key
              </button>
            )}
          </div>
          <label className="flex items-start gap-2 text-sm text-slate-600 dark:text-slate-300">
            <input
              type="checkbox"
              className="mt-1"
              checked={status?.usePlatformKey !== false}
              disabled={busy}
              onChange={(e) => void setFallback(e.target.checked)}
            />
            <span>
              Use the Capstone platform key when this practice has no key of its own. This is on by
              default.
            </span>
          </label>
        </div>
      ) : (
        <p className="text-sm text-slate-500">
          Ask a practice admin to add or rotate a provider key.
        </p>
      )}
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
