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
});
