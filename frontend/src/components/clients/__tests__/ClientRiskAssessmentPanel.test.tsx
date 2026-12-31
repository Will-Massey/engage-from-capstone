import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';

vi.mock('../../../utils/api', () => ({
  apiClient: { updateClientRiskAssessment: vi.fn() },
}));

vi.mock('react-hot-toast', () => ({
  default: { success: vi.fn(), error: vi.fn() },
}));

import ClientRiskAssessmentPanel from '../ClientRiskAssessmentPanel';

describe('ClientRiskAssessmentPanel', () => {
  it('explains that the record is not an identity check', () => {
    const markup = renderToStaticMarkup(
      <ClientRiskAssessmentPanel clientId="c1" clientName="Example Ltd" riskRating="LOW" />
    );
    expect(markup).toContain('Client risk assessment');
    expect(markup).toContain('does not run an identity check');
    expect(markup).toContain('Example Ltd');
    expect(markup).not.toMatch(/fail/i);
    expect(markup).toContain('Save risk assessment');
  });

  it('hides edit controls when the viewer cannot change the record', () => {
    const markup = renderToStaticMarkup(
      <ClientRiskAssessmentPanel
        clientId="c1"
        clientName="Example Ltd"
        riskRating="MEDIUM"
        riskAssessmentNotes="Review source of funds"
        riskReviewDueAt="2027-06-29T00:00:00.000Z"
        canEdit={false}
      />
    );
    expect(markup).toContain('Medium');
    expect(markup).toContain('Review source of funds');
    expect(markup).toContain('Junior staff can view this record');
    expect(markup).not.toContain('Save risk assessment');
    expect(markup).not.toContain('<select');
    expect(markup).not.toContain('<textarea');
    expect(markup).not.toMatch(/fail/i);
  });
});
