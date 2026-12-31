import { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import ComingSoonCallout from '../../components/ui/ComingSoonCallout';
import { apiClient } from '../../utils/api';
import {
  HMRC_64_8_STAGE_LABELS,
  HMRC_64_8_STAGES,
  readHmrc648Track,
  type Hmrc648Stage,
} from './letterTrack';

type Props = {
  letterId: string;
  metaJson?: string | null;
  onUpdated: (letter: { metaJson?: string | null }) => void;
};

function formatTrackDate(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

export default function Hmrc648Track({ letterId, metaJson, onUpdated }: Props) {
  const track = readHmrc648Track(metaJson);
  const current = track?.stage || 'PACK_DRAFT';
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState(track?.notes || '');

  useEffect(() => {
    setNote(readHmrc648Track(metaJson)?.notes || '');
  }, [letterId, metaJson]);

  async function saveTrack(stage: Hmrc648Stage, nextNote?: string) {
    setBusy(true);
    try {
      const res = await apiClient.patch(`/practice-letters/${letterId}/track`, {
        stage,
        note: nextNote?.trim() || '',
      });
      const letter = res.data?.data ?? res.data;
      onUpdated(letter);
      setNote(readHmrc648Track(letter?.metaJson)?.notes || '');
      toast.success(`64-8 marked ${HMRC_64_8_STAGE_LABELS[stage]}`);
    } catch (e: unknown) {
      const err = e as { response?: { data?: { error?: { message?: string } } } };
      toast.error(err.response?.data?.error?.message || 'Could not update the 64-8 track');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-3" data-testid="hmrc-64-8-track">
      <div>
        <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
          64-8 status track
        </p>
        <ol className="mt-2 grid gap-1 sm:grid-cols-5">
          {HMRC_64_8_STAGES.map((stage) => {
            const active = stage === current;
            const reached = HMRC_64_8_STAGES.indexOf(stage) <= HMRC_64_8_STAGES.indexOf(current);
            return (
              <li key={stage}>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void saveTrack(stage, note)}
                  className={`w-full rounded-lg border px-2 py-2 text-left text-2xs font-medium ${
                    active
                      ? 'border-emerald-400 bg-emerald-50 text-emerald-900 dark:border-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-200'
                      : reached
                        ? 'border-slate-200 bg-white text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300'
                        : 'border-dashed border-slate-200 text-slate-400 dark:border-slate-700'
                  }`}
                >
                  {HMRC_64_8_STAGE_LABELS[stage]}
                </button>
              </li>
            );
          })}
        </ol>
      </div>

      <label className="block text-sm font-medium text-slate-800 dark:text-slate-200">
        Tracking note
        <textarea
          className="input-field mt-1 min-h-20"
          value={note}
          maxLength={500}
          onChange={(event) => setNote(event.target.value)}
          placeholder="What happened, who you chased, or the HMRC reference if you have one."
        />
      </label>
      <button
        type="button"
        className="btn-secondary text-sm"
        disabled={busy}
        onClick={() => void saveTrack(current, note)}
      >
        Save tracking note
      </button>

      {track?.history?.length ? (
        <ol className="space-y-2" data-testid="hmrc-64-8-history">
          {track.history
            .slice()
            .reverse()
            .map((item, index) => (
              <li
                key={`${item.stage}-${item.at}-${index}`}
                className="rounded-lg border border-slate-200 px-3 py-2 text-sm dark:border-slate-700"
              >
                <p className="font-medium text-slate-800 dark:text-slate-100">
                  {HMRC_64_8_STAGE_LABELS[item.stage]}
                  {item.at ? ` · ${formatTrackDate(item.at)}` : ''}
                </p>
                {item.note ? (
                  <p className="mt-0.5 text-slate-600 dark:text-slate-300">{item.note}</p>
                ) : null}
              </li>
            ))}
        </ol>
      ) : null}

      <ComingSoonCallout title="Live HMRC agent authorisation" testId="hmrc-64-8-api-soon">
        HMRC does not offer a public 64-8 or Agent Services API we can call. Track the pack here
        until a partner gateway exists - do not pretend a submission went through.
      </ComingSoonCallout>
    </div>
  );
}
