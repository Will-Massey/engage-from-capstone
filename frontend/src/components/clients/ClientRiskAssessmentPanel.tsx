import { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { apiClient } from '../../utils/api';

const RATINGS = [
  { value: 'NOT_ASSESSED', label: 'Not assessed' },
  { value: 'LOW', label: 'Low' },
  { value: 'MEDIUM', label: 'Medium' },
  { value: 'HIGH', label: 'High' },
] as const;

type Rating = (typeof RATINGS)[number]['value'];

interface ClientRiskAssessmentPanelProps {
  clientId: string;
  clientName: string;
  riskRating?: string | null;
  riskAssessmentNotes?: string | null;
  riskAssessedAt?: string | null;
  riskReviewDueAt?: string | null;
  canEdit?: boolean;
  onUpdated?: () => void;
}

function toDateInput(value?: string | null): string {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toISOString().slice(0, 10);
}

function ratingLabel(value?: string | null): string {
  return RATINGS.find((item) => item.value === value)?.label || 'Not assessed';
}

export default function ClientRiskAssessmentPanel({
  clientId,
  clientName,
  riskRating,
  riskAssessmentNotes,
  riskAssessedAt,
  riskReviewDueAt,
  canEdit = true,
  onUpdated,
}: ClientRiskAssessmentPanelProps) {
  const [rating, setRating] = useState<Rating>(
    RATINGS.some((item) => item.value === riskRating) ? (riskRating as Rating) : 'NOT_ASSESSED'
  );
  const [notes, setNotes] = useState(riskAssessmentNotes || '');
  const [reviewDue, setReviewDue] = useState(toDateInput(riskReviewDueAt));
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setRating(
      RATINGS.some((item) => item.value === riskRating) ? (riskRating as Rating) : 'NOT_ASSESSED'
    );
    setNotes(riskAssessmentNotes || '');
    setReviewDue(toDateInput(riskReviewDueAt));
  }, [riskRating, riskAssessmentNotes, riskReviewDueAt]);

  const save = async () => {
    setSaving(true);
    try {
      await apiClient.updateClientRiskAssessment(clientId, {
        rating,
        notes: notes.trim() || null,
        reviewDueAt: reviewDue ? new Date(`${reviewDue}T00:00:00.000Z`).toISOString() : null,
      });
      toast.success('Risk assessment saved');
      onUpdated?.();
    } catch (error: unknown) {
      const message =
        error && typeof error === 'object' && 'message' in error
          ? String((error as { message?: string }).message)
          : 'Could not save the risk assessment';
      toast.error(message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="card p-5" data-testid="client-risk-assessment">
      <h3 className="text-base font-semibold text-slate-900 dark:text-slate-50">
        Client risk assessment
      </h3>
      <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
        Record the practice assessment for {clientName}. This is a staff record only. It does not
        run an identity check.
      </p>

      {canEdit ? (
        <>
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <label className="block text-sm font-medium text-slate-800 dark:text-slate-200">
              Risk rating
              <select
                className="input-field mt-1"
                value={rating}
                onChange={(event) => setRating(event.target.value as Rating)}
              >
                {RATINGS.map((item) => (
                  <option key={item.value} value={item.value}>
                    {item.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="block text-sm font-medium text-slate-800 dark:text-slate-200">
              Review due
              <input
                type="date"
                className="input-field mt-1"
                value={reviewDue}
                onChange={(event) => setReviewDue(event.target.value)}
              />
            </label>
          </div>

          <label className="mt-4 block text-sm font-medium text-slate-800 dark:text-slate-200">
            Assessment notes
            <textarea
              className="input-field mt-1 min-h-24"
              value={notes}
              onChange={(event) => setNotes(event.target.value)}
              maxLength={4000}
              placeholder="Why this rating was chosen, and any follow-up the practice needs."
            />
          </label>
        </>
      ) : (
        <div className="mt-4 space-y-2 text-sm text-slate-700 dark:text-slate-200">
          <p>
            <span className="font-medium">Risk rating:</span> {ratingLabel(riskRating)}
          </p>
          <p>
            <span className="font-medium">Review due:</span>{' '}
            {riskReviewDueAt ? new Date(riskReviewDueAt).toLocaleDateString('en-GB') : 'Not set'}
          </p>
          <p>
            <span className="font-medium">Assessment notes:</span>{' '}
            {riskAssessmentNotes?.trim() || 'None recorded'}
          </p>
          <p className="text-slate-500 dark:text-slate-400">
            Junior staff can view this record. A senior colleague records any change.
          </p>
        </div>
      )}

      {riskAssessedAt && (
        <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
          Last recorded {new Date(riskAssessedAt).toLocaleDateString('en-GB')}
        </p>
      )}

      {canEdit && (
        <button
          type="button"
          className="btn-primary mt-4 text-sm"
          disabled={saving}
          onClick={() => void save()}
        >
          {saving ? 'Saving…' : 'Save risk assessment'}
        </button>
      )}
    </section>
  );
}
