import { riskAssessmentUpdate } from '../clientRiskAssessment.js';

describe('riskAssessmentUpdate', () => {
  const now = new Date('2026-12-29T12:00:00.000Z');

  it('records who assessed the client and when', () => {
    const data = riskAssessmentUpdate({
      rating: 'MEDIUM',
      notes: '  Cash-intensive trade  ',
      reviewDueAt: new Date('2027-06-29T00:00:00.000Z'),
      userId: 'user-1',
      now,
    });

    expect(data).toEqual({
      riskRating: 'MEDIUM',
      riskAssessmentNotes: 'Cash-intensive trade',
      riskAssessedAt: now,
      riskAssessedByUserId: 'user-1',
      riskReviewDueAt: new Date('2027-06-29T00:00:00.000Z'),
    });
  });

  it('clears the assessor when the rating is reset', () => {
    const data = riskAssessmentUpdate({
      rating: 'NOT_ASSESSED',
      notes: '',
      userId: 'user-1',
      now,
    });

    expect(data.riskAssessedAt).toBeNull();
    expect(data.riskAssessedByUserId).toBeNull();
    expect(data.riskAssessmentNotes).toBeNull();
  });

  it('keeps omitted notes and review date from the stored record', () => {
    const reviewDueAt = new Date('2027-06-29T00:00:00.000Z');
    const data = riskAssessmentUpdate({
      rating: 'HIGH',
      userId: 'user-2',
      now,
      existing: {
        riskAssessmentNotes: 'Cash-intensive trade',
        riskReviewDueAt: reviewDueAt,
      },
    });

    expect(data.riskAssessmentNotes).toBe('Cash-intensive trade');
    expect(data.riskReviewDueAt).toEqual(reviewDueAt);
  });

  it('clears notes when an empty value is sent', () => {
    const data = riskAssessmentUpdate({
      rating: 'LOW',
      notes: '   ',
      reviewDueAt: null,
      userId: 'user-2',
      now,
      existing: {
        riskAssessmentNotes: 'Cash-intensive trade',
        riskReviewDueAt: new Date('2027-06-29T00:00:00.000Z'),
      },
    });

    expect(data.riskAssessmentNotes).toBeNull();
    expect(data.riskReviewDueAt).toBeNull();
  });
});
