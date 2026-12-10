/**
 * Quote date and valid-until dates for proposals.
 *
 * The usual validity period is the practice setting defaultExpiryDays
 * (backend/src/utils/tenantProposalSettings.ts). When a practice has not
 * set one, that setting is 30 days. USUAL_PROPOSAL_EXPIRY_DAYS is that
 * same number, for callers that do not have the practice settings to hand.
 */

export const USUAL_PROPOSAL_EXPIRY_DAYS = 30;

export const VALID_UNTIL_BEFORE_QUOTE_DATE =
  'The valid until date must be on or after the quote date.';

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
] as const;

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

export function londonTodayIso(now: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/London',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const day = parts.find((p) => p.type === 'day')?.value;
  const month = parts.find((p) => p.type === 'month')?.value;
  const year = parts.find((p) => p.type === 'year')?.value;
  if (!day || !month || !year) {
    throw new Error('Could not read the UK date.');
  }
  return `${year}-${month}-${day}`;
}

export function addCalendarDays(isoDate: string, days: number): string {
  const match = ISO_DATE.exec(isoDate);
  if (!match) {
    throw new Error('Enter the quote date as YYYY-MM-DD.');
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const utc = new Date(Date.UTC(year, month - 1, day));
  utc.setUTCDate(utc.getUTCDate() + days);
  const yyyy = utc.getUTCFullYear();
  const mm = String(utc.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(utc.getUTCDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

/** Calendar day for a stored timestamp. Noon UTC dates keep the day that was entered. */
export function dateInputValue(value: string | Date | null | undefined): string {
  if (value == null || value === '') return '';
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (ISO_DATE.test(trimmed)) return trimmed;
  }
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toISOString().slice(0, 10);
}

export function normaliseProposalDate(raw: unknown): string | null {
  if (raw == null) return null;
  if (raw instanceof Date) {
    if (Number.isNaN(raw.getTime())) return null;
    return raw.toISOString().slice(0, 10);
  }
  const text = String(raw).trim();
  if (!text) return null;
  if (ISO_DATE.test(text)) return text;
  if (/^\d{4}-\d{2}-\d{2}T/.test(text)) {
    const date = new Date(text);
    if (Number.isNaN(date.getTime())) return null;
    return date.toISOString().slice(0, 10);
  }
  return null;
}

export function proposalDateToDate(isoDate: string): Date {
  return new Date(`${isoDate}T12:00:00.000Z`);
}

/** "1 December 2026". Matches the PDF and email long date style. */
export function formatIsoDateLong(isoDate: string): string {
  const match = ISO_DATE.exec(isoDate);
  if (!match) return isoDate;
  const day = Number(match[3]);
  const month = MONTHS[Number(match[2]) - 1];
  if (!month) return isoDate;
  return `${day} ${month} ${match[1]}`;
}

export function formatProposalDateLabel(date: Date): string {
  return new Date(date).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
}

export type ResolvedProposalDates =
  | { ok: true; quoteDate: string; validUntil: string }
  | { ok: false; message: string };

export function resolveProposalDates(input: {
  quoteDate?: unknown;
  validUntil?: unknown;
  /** Stored quote date, used when quoteDate is omitted on an update. */
  existingQuoteDate?: unknown;
  /** Stored valid-until date, used when validUntil is omitted on an update. */
  existingValidUntil?: unknown;
  defaultExpiryDays: number;
  now?: Date;
}): ResolvedProposalDates {
  const expiryDays =
    Number.isFinite(input.defaultExpiryDays) && input.defaultExpiryDays > 0
      ? Math.floor(input.defaultExpiryDays)
      : USUAL_PROPOSAL_EXPIRY_DAYS;

  const quoteProvided =
    input.quoteDate !== undefined && input.quoteDate !== null && input.quoteDate !== '';
  const validProvided =
    input.validUntil !== undefined && input.validUntil !== null && input.validUntil !== '';

  let quoteDate: string;
  if (quoteProvided) {
    const parsed = normaliseProposalDate(input.quoteDate);
    if (!parsed) {
      return { ok: false, message: 'Enter the quote date as YYYY-MM-DD.' };
    }
    quoteDate = parsed;
  } else if (input.existingQuoteDate != null && input.existingQuoteDate !== '') {
    const parsed = normaliseProposalDate(input.existingQuoteDate);
    if (!parsed) {
      return { ok: false, message: 'Enter the quote date as YYYY-MM-DD.' };
    }
    quoteDate = parsed;
  } else {
    quoteDate = londonTodayIso(input.now ?? new Date());
  }

  let validUntil: string;
  if (validProvided) {
    const parsed = normaliseProposalDate(input.validUntil);
    if (!parsed) {
      return { ok: false, message: 'Enter the valid until date as YYYY-MM-DD.' };
    }
    validUntil = parsed;
  } else if (input.existingValidUntil != null && input.existingValidUntil !== '') {
    const parsed = normaliseProposalDate(input.existingValidUntil);
    if (!parsed) {
      return { ok: false, message: 'Enter the valid until date as YYYY-MM-DD.' };
    }
    validUntil = parsed;
  } else {
    validUntil = addCalendarDays(quoteDate, expiryDays);
  }

  if (validUntil < quoteDate) {
    return { ok: false, message: VALID_UNTIL_BEFORE_QUOTE_DATE };
  }

  return { ok: true, quoteDate, validUntil };
}
