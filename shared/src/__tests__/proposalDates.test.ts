import { readFileSync } from 'fs';
import path from 'path';
import { DEFAULT_PROPOSAL_SETTINGS } from '../../../backend/src/utils/tenantProposalSettings';
import {
  IMPOSSIBLE_QUOTE_DATE,
  IMPOSSIBLE_VALID_UNTIL_DATE,
  USUAL_PROPOSAL_EXPIRY_DAYS,
  VALID_UNTIL_BEFORE_QUOTE_DATE,
  addCalendarDays,
  calendarDayGap,
  dateInputValue,
  formatIsoDateLong,
  formatProposalDateLabel,
  formatProposalDateShort,
  londonTodayIso,
  resolveProposalDates,
} from '../proposalDates';

describe('proposal dates', () => {
  const now = new Date('2026-12-10T09:30:00.000Z');

  it('uses the practice default expiry of 30 days', () => {
    expect(USUAL_PROPOSAL_EXPIRY_DAYS).toBe(30);
    expect(DEFAULT_PROPOSAL_SETTINGS.defaultExpiryDays).toBe(USUAL_PROPOSAL_EXPIRY_DAYS);
  });

  it('defaults the quote date to today in London and valid until to that date plus the usual period', () => {
    expect(londonTodayIso(now)).toBe('2026-12-10');
    const resolved = resolveProposalDates({
      defaultExpiryDays: DEFAULT_PROPOSAL_SETTINGS.defaultExpiryDays,
      now,
    });
    expect(resolved).toEqual({
      ok: true,
      quoteDate: '2026-12-10',
      validUntil: '2027-01-09',
    });
    expect(addCalendarDays('2026-12-10', 30)).toBe('2027-01-09');
  });

  it('uses the London calendar day when UTC is still the previous evening in summer', () => {
    const summerEvening = new Date('2026-07-10T23:30:00.000Z');
    expect(londonTodayIso(summerEvening)).toBe('2026-07-11');
    const resolved = resolveProposalDates({
      defaultExpiryDays: 45,
      now: summerEvening,
    });
    expect(resolved).toEqual({
      ok: true,
      quoteDate: '2026-07-11',
      validUntil: addCalendarDays('2026-07-11', 45),
    });
  });

  it('accepts explicit ISO dates, including a backdated quote', () => {
    const resolved = resolveProposalDates({
      quoteDate: '2026-12-01',
      validUntil: '2026-12-14',
      defaultExpiryDays: 30,
      now,
    });
    expect(resolved).toEqual({ ok: true, quoteDate: '2026-12-01', validUntil: '2026-12-14' });
  });

  it('accepts the same calendar day for both dates', () => {
    const resolved = resolveProposalDates({
      quoteDate: '2026-12-01T12:00:00.000Z',
      validUntil: '2026-12-01',
      defaultExpiryDays: 30,
    });
    expect(resolved.ok).toBe(true);
  });

  it('rejects a valid until date before the quote date', () => {
    const resolved = resolveProposalDates({
      quoteDate: '2026-12-14',
      validUntil: '2026-12-01',
      defaultExpiryDays: 30,
    });
    expect(resolved).toEqual({ ok: false, message: VALID_UNTIL_BEFORE_QUOTE_DATE });
  });

  it('rejects 30 February instead of rolling it into March', () => {
    expect(resolveProposalDates({ quoteDate: '2026-02-30', defaultExpiryDays: 30 })).toEqual({
      ok: false,
      message: IMPOSSIBLE_QUOTE_DATE,
    });
    expect(
      resolveProposalDates({
        quoteDate: '2026-02-28',
        validUntil: '2026-02-30',
        defaultExpiryDays: 30,
      })
    ).toEqual({ ok: false, message: IMPOSSIBLE_VALID_UNTIL_DATE });
  });

  it('rejects month 13 instead of throwing', () => {
    expect(resolveProposalDates({ quoteDate: '2026-13-01', defaultExpiryDays: 30 })).toEqual({
      ok: false,
      message: IMPOSSIBLE_QUOTE_DATE,
    });
    expect(
      resolveProposalDates({
        quoteDate: '2026-12-01',
        validUntil: '2026-13-01T12:00:00.000Z',
        defaultExpiryDays: 30,
      })
    ).toEqual({ ok: false, message: IMPOSSIBLE_VALID_UNTIL_DATE });
  });

  it('accepts 29 February in a leap year and rejects it otherwise', () => {
    expect(
      resolveProposalDates({
        quoteDate: '2024-02-29',
        validUntil: '2024-03-01',
        defaultExpiryDays: 30,
      }).ok
    ).toBe(true);
    expect(resolveProposalDates({ quoteDate: '2026-02-29', defaultExpiryDays: 30 }).ok).toBe(false);
  });

  it('labels a late summer evening as the London day, not the UTC day', () => {
    const summerEvening = new Date('2026-07-10T23:30:00.000Z');
    expect(dateInputValue(summerEvening)).toBe('2026-07-11');
    expect(formatProposalDateLabel(summerEvening)).toBe('11 July 2026');
    expect(formatProposalDateShort(summerEvening)).toBe('11 Jul 2026');
    expect(calendarDayGap('2026-12-01', '2026-12-14')).toBe(13);
  });

  it('rejects a date that is not YYYY-MM-DD', () => {
    expect(resolveProposalDates({ quoteDate: '1 Dec 2026', defaultExpiryDays: 30 }).ok).toBe(false);
    expect(
      resolveProposalDates({
        quoteDate: '2026-12-01',
        validUntil: '14/12/2026',
        defaultExpiryDays: 30,
      })
    ).toEqual({ ok: false, message: 'Enter the valid until date as YYYY-MM-DD.' });
  });

  it('keeps a stored valid until date when only the quote date is replaced', () => {
    const resolved = resolveProposalDates({
      quoteDate: '2026-12-01',
      existingValidUntil: '2026-12-20T12:00:00.000Z',
      defaultExpiryDays: 30,
    });
    expect(resolved).toEqual({ ok: true, quoteDate: '2026-12-01', validUntil: '2026-12-20' });
  });

  it('formats dates as d Month yyyy', () => {
    expect(formatIsoDateLong('2026-12-01')).toBe('1 December 2026');
    expect(formatIsoDateLong('2026-12-14')).toBe('14 December 2026');
  });
});

describe('quote date migration', () => {
  const sql = readFileSync(
    path.join(
      __dirname,
      '../../../backend/prisma/migrations/20261210120000_add_proposal_quote_date/migration.sql'
    ),
    'utf8'
  );

  it('backfills quoteDate as the London calendar day of createdAt at 12:00 and does not rewrite validUntil', () => {
    expect(sql).toMatch(/ADD COLUMN IF NOT EXISTS "quoteDate"/);
    expect(sql).toMatch(/timezone\('Europe\/London', "createdAt" AT TIME ZONE 'UTC'\)/);
    expect(sql).toMatch(/interval '12 hours'/);
    expect(sql).not.toMatch(/SET "quoteDate" = "createdAt"/);
    expect(sql).toMatch(/ALTER COLUMN "quoteDate" SET NOT NULL/);
    expect(sql.toLowerCase()).not.toMatch(/update[\s\S]*"validuntil"/);
    expect(sql).not.toMatch(/SET "validUntil"/);
  });
});
