import PDFGenerator from '../pdfGenerator';
import { formatProposalDateLabel } from '@shared/proposalDates';

describe('proposal PDF dates', () => {
  const createdAt = new Date('2026-12-10T09:00:00.000Z');
  const quoteDate = new Date('2026-12-01T12:00:00.000Z');
  const validUntil = new Date('2026-12-14T12:00:00.000Z');

  it('prints the stored quote date rather than the moment the quote was created', () => {
    const dates = PDFGenerator.documentDates({ quoteDate, createdAt, validUntil });
    expect(dates.issued).toBe(quoteDate);
    expect(dates.validUntil).toBe(validUntil);
    expect(formatProposalDateLabel(dates.issued)).toBe('1 December 2026');
    expect(formatProposalDateLabel(dates.validUntil)).toBe('14 December 2026');
    expect(formatProposalDateLabel(dates.issued)).not.toBe(formatProposalDateLabel(createdAt));
  });

  it('keeps the created timestamp when no quote date is stored', () => {
    const dates = PDFGenerator.documentDates({ quoteDate: null, createdAt, validUntil });
    expect(dates.issued).toEqual(createdAt);
  });
});
