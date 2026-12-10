import { useEffect, useState } from 'react';
import { apiClient } from '../../../utils/api';
import { useAuthStore } from '../../../stores/authStore';

const STAFF_ROLES = new Set(['ADMIN', 'PARTNER', 'MD', 'MANAGER', 'SENIOR']);

type Confirmation = {
  confirmed: boolean;
  confirmed_at: string | null;
  confirmed_by: string | null;
};

/**
 * Practice confirmation of the current draft. The assistant can send only
 * after this, and an edit of the draft clears it.
 */
export default function AssistantDraftConfirm({
  proposalId,
  updatedAt,
}: {
  proposalId: string;
  updatedAt?: string | null;
}) {
  const role = useAuthStore((s) => s.user?.role) || '';
  const canConfirm = STAFF_ROLES.has(role);
  const [state, setState] = useState<Confirmation | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!canConfirm) return;
    let cancelled = false;
    void apiClient
      .get<Confirmation>(`/proposals/${proposalId}/assistant-confirmation`)
      .then((res) => {
        if (!cancelled) setState(res?.data ?? null);
      })
      .catch((e: unknown) => {
        if (!cancelled) setError(messageOf(e, 'Could not check confirmation'));
      });
    return () => {
      cancelled = true;
    };
  }, [proposalId, updatedAt, canConfirm]);

  if (!canConfirm) return null;

  async function confirm() {
    setBusy(true);
    setError(null);
    try {
      await apiClient.post(`/proposals/${proposalId}/confirm-for-assistant`, {});
      const res = await apiClient.get<Confirmation>(
        `/proposals/${proposalId}/assistant-confirmation`
      );
      setState(res?.data ?? { confirmed: true, confirmed_at: null, confirmed_by: null });
    } catch (e: unknown) {
      setError(messageOf(e, 'Could not confirm this draft'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-2" data-testid="assistant-draft-confirm">
      {state?.confirmed ? (
        <p className="text-sm text-emerald-800 dark:text-emerald-200">
          Confirmed for the assistant to send
          {state.confirmed_by ? ` by ${state.confirmed_by}` : ''}.
        </p>
      ) : (
        <button
          type="button"
          className="btn-secondary"
          disabled={busy}
          data-testid="confirm-draft-for-assistant"
          onClick={() => void confirm()}
        >
          {busy ? 'Confirming…' : 'Confirm draft for assistant'}
        </button>
      )}
      {error && <p className="text-sm text-red-700">{error}</p>}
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
