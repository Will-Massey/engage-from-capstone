export const HMRC_64_8_STAGES = [
  'PACK_DRAFT',
  'SENT_TO_CLIENT',
  'CLIENT_AUTHORISED',
  'SUBMITTED_HMRC',
  'LIVE',
] as const;

export type Hmrc648Stage = (typeof HMRC_64_8_STAGES)[number];

export const HMRC_64_8_STAGE_LABELS: Record<Hmrc648Stage, string> = {
  PACK_DRAFT: 'Pack drafted',
  SENT_TO_CLIENT: 'Sent to client',
  CLIENT_AUTHORISED: 'Client authorised',
  SUBMITTED_HMRC: 'Submitted to HMRC',
  LIVE: 'Live in Agent Services',
};

export type LetterSignState = {
  tokenHash?: string;
  createdAt?: string;
  signedAt?: string;
  signedBy?: string;
  signerEmail?: string;
};

export type Hmrc648HistoryItem = {
  stage: Hmrc648Stage;
  at: string;
  note?: string;
};

export type Hmrc648Track = {
  stage: Hmrc648Stage;
  updatedAt: string;
  notes?: string;
  history: Hmrc648HistoryItem[];
};

export function parseLetterMeta(metaJson?: string | null): Record<string, unknown> {
  try {
    const parsed = JSON.parse(metaJson || '{}');
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

export function readLetterSign(metaJson?: string | null): LetterSignState | null {
  const sign = parseLetterMeta(metaJson).sign;
  if (!sign || typeof sign !== 'object' || Array.isArray(sign)) return null;
  return sign as LetterSignState;
}

export function readHmrc648Track(metaJson?: string | null): Hmrc648Track | null {
  const track = parseLetterMeta(metaJson).hmrc64_8;
  if (!track || typeof track !== 'object' || Array.isArray(track)) return null;
  const rec = track as Partial<Hmrc648Track>;
  if (!rec.stage || !(HMRC_64_8_STAGES as readonly string[]).includes(rec.stage)) return null;
  const history = Array.isArray((rec as { history?: unknown }).history)
    ? ((rec as { history: unknown[] }).history
        .map((item): Hmrc648HistoryItem | null => {
          if (!item || typeof item !== 'object' || Array.isArray(item)) return null;
          const row = item as Partial<Hmrc648HistoryItem>;
          if (!row.stage || !(HMRC_64_8_STAGES as readonly string[]).includes(row.stage)) {
            return null;
          }
          return {
            stage: row.stage as Hmrc648Stage,
            at: typeof row.at === 'string' ? row.at : '',
            ...(typeof row.note === 'string' ? { note: row.note } : {}),
          };
        })
        .filter((item): item is Hmrc648HistoryItem => item !== null))
    : [];
  return {
    stage: rec.stage,
    updatedAt: typeof rec.updatedAt === 'string' ? rec.updatedAt : '',
    notes: typeof rec.notes === 'string' ? rec.notes : undefined,
    history,
  };
}

export function letterSignConsentText(clientName: string): string {
  const subject = clientName.trim() || 'the client';
  return `I have read this letter and I am authorised to sign on behalf of ${subject}.`;
}
