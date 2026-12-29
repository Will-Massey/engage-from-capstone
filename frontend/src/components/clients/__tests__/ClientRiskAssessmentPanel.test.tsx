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
  });
});
