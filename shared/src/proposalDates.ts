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

export const IMPOSSIBLE_QUOTE_DATE = 'That quote date is not a real calendar date.';
export const IMPOSSIBLE_VALID_UNTIL_DATE = 'That valid until date is not a real calendar date.';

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
  if (!isRealCalendarDate(isoDate)) {
    throw new Error(IMPOSSIBLE_QUOTE_DATE);
  }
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

/** True when YYYY-MM-DD is a real calendar day, including leap days. 30 February is not. */
export function isRealCalendarDate(isoDate: string): boolean {
  const match = ISO_DATE.exec(isoDate);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1) return false;
  const utc = new Date(Date.UTC(year, month - 1, day));
  return (
    utc.getUTCFullYear() === year && utc.getUTCMonth() === month - 1 && utc.getUTCDate() === day
  );
}

/** Whole days from one calendar date to another. */
export function calendarDayGap(fromIso: string, toIso: string): number {
  if (!isRealCalendarDate(fromIso) || !isRealCalendarDate(toIso)) return Number.NaN;
  const [y1, m1, d1] = fromIso.split('-').map(Number);
  const [y2, m2, d2] = toIso.split('-').map(Number);
  const from = Date.UTC(y1, m1 - 1, d1);
  const to = Date.UTC(y2, m2 - 1, d2);
  return Math.round((to - from) / 86400000);
}

export type ParsedProposalDate =
  | { ok: true; iso: string }
  | { ok: false; reason: 'invalid' | 'impossible' };

/**
 * Read a quote or valid-until value.
 * A real YYYY-MM-DD stays that day. A timestamp uses the Europe/London calendar day.
 * 30 February and month 13 are impossible, not rolled into the next month.
 */
export function parseProposalCalendarDate(raw: unknown): ParsedProposalDate {
  if (raw instanceof Date) {
    if (Number.isNaN(raw.getTime())) return { ok: false, reason: 'invalid' };
    return { ok: true, iso: londonTodayIso(raw) };
  }
  if (raw == null) return { ok: false, reason: 'invalid' };
  const text = String(raw).trim();
  if (!text) return { ok: false, reason: 'invalid' };
  const datePart = text.slice(0, 10);
  const looksDated = ISO_DATE.test(datePart) && (text.length === 10 || text[10] === 'T');
  if (looksDated) {
    if (!isRealCalendarDate(datePart)) return { ok: false, reason: 'impossible' };
    if (text.length === 10) return { ok: true, iso: datePart };
    const date = new Date(text);
    if (Number.isNaN(date.getTime())) return { ok: false, reason: 'invalid' };
    return { ok: true, iso: londonTodayIso(date) };
  }
  return { ok: false, reason: 'invalid' };
}

/** Calendar day in Europe/London. A stored noon-UTC date stays on the day that was entered. */
export function dateInputValue(value: string | Date | null | undefined): string {
  if (value == null || value === '') return '';
  const parsed = parseProposalCalendarDate(value);
  return parsed.ok ? parsed.iso : '';
}

export function normaliseProposalDate(raw: unknown): string | null {
  if (raw == null || raw === '') return null;
  const parsed = parseProposalCalendarDate(raw);
  return parsed.ok ? parsed.iso : null;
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
    timeZone: 'Europe/London',
  });
}

/** Label for a stored quote or valid-until value, using the London calendar day. */
export function formatStoredProposalDate(value: string | Date | null | undefined): string {
  const iso = dateInputValue(value);
  return iso ? formatIsoDateLong(iso) : '';
}

/** Staff list style, still the London calendar day: "10 Dec 2026". */
export function formatProposalDateShort(value: string | Date | null | undefined): string {
  const iso = dateInputValue(value);
  if (!iso) return '';
  const [year, month, day] = iso.split('-').map(Number);
  return new Intl.DateTimeFormat('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    timeZone: 'Europe/London',
  }).format(new Date(Date.UTC(year, month - 1, day, 12)));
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

  const readDate = (
    raw: unknown,
    impossibleMessage: string,
    invalidMessage: string
  ): { ok: true; iso: string } | { ok: false; message: string } => {
    const parsed = parseProposalCalendarDate(raw);
    if (parsed.ok === false) {
      return {
        ok: false,
        message: parsed.reason === 'impossible' ? impossibleMessage : invalidMessage,
      };
    }
    return { ok: true, iso: parsed.iso };
  };

  let quoteDate: string;
  if (quoteProvided) {
    const parsed = readDate(
      input.quoteDate,
      IMPOSSIBLE_QUOTE_DATE,
      'Enter the quote date as YYYY-MM-DD.'
    );
    if (parsed.ok === false) return parsed;
    quoteDate = parsed.iso;
  } else if (input.existingQuoteDate != null && input.existingQuoteDate !== '') {
    const parsed = readDate(
      input.existingQuoteDate,
      IMPOSSIBLE_QUOTE_DATE,
      'Enter the quote date as YYYY-MM-DD.'
    );
    if (parsed.ok === false) return parsed;
    quoteDate = parsed.iso;
  } else {
    quoteDate = londonTodayIso(input.now ?? new Date());
  }

  let validUntil: string;
  if (validProvided) {
    const parsed = readDate(
      input.validUntil,
      IMPOSSIBLE_VALID_UNTIL_DATE,
      'Enter the valid until date as YYYY-MM-DD.'
    );
    if (parsed.ok === false) return parsed;
    validUntil = parsed.iso;
  } else if (input.existingValidUntil != null && input.existingValidUntil !== '') {
    const parsed = readDate(
      input.existingValidUntil,
      IMPOSSIBLE_VALID_UNTIL_DATE,
      'Enter the valid until date as YYYY-MM-DD.'
    );
    if (parsed.ok === false) return parsed;
    validUntil = parsed.iso;
  } else {
    validUntil = addCalendarDays(quoteDate, expiryDays);
  }

  if (validUntil < quoteDate) {
    return { ok: false, message: VALID_UNTIL_BEFORE_QUOTE_DATE };
  }

  return { ok: true, quoteDate, validUntil };
}
