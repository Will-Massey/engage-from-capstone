import { describe, expect, it } from 'vitest';
import { generateTermsAndConditions } from '../defaultTerms';
import { AGENCY_TERMS_DRAFT_NOTICE, generateAgencyTermsAndConditions } from '../agencyDefaultTerms';

describe('agency default terms', () => {
  it('keeps accountancy terms appending Ltd and professional body wording', () => {
    const terms = generateTermsAndConditions({
      name: 'Fortis Example Practice',
      professionalBody: 'ACCA',
    });
    expect(terms).toContain('Fortis Example Practice Ltd');
    expect(terms).toContain('ACCA');
    expect(terms).not.toContain(AGENCY_TERMS_DRAFT_NOTICE);
  });

  it('uses the firm name as stored and marks agency terms as a draft', () => {
    const terms = generateAgencyTermsAndConditions({
      name: 'Northshore Studio',
      governingLaw: 'England and Wales',
    });
    expect(terms).toContain(AGENCY_TERMS_DRAFT_NOTICE);
    expect(terms).toContain('Northshore Studio');
    expect(terms).not.toContain('Northshore Studio Ltd');
    expect(terms).toContain('Hourly work');
    expect(terms).not.toContain('—');
  });
});
