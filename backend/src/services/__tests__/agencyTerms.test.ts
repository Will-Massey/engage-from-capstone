import { describe, expect, it } from '@jest/globals';
import { generateProposalTerms } from '../../templates/ukEngagementLetter.js';
import {
  AGENCY_TERMS_DRAFT_NOTICE,
  generateAgencyProposalTerms,
} from '../../templates/agencyProposalTerms.js';
import {
  assembleEngagementLetterFromClauses,
  selectClausesForServices,
} from '../../data/engagementClauseLibrary.js';
import { buildProposalTermsText } from '../proposalTermsService.js';
import { DEFAULT_PROPOSAL_SETTINGS } from '../../utils/tenantProposalSettings.js';

describe('agency draft terms', () => {
  it('keeps the accountancy proposal terms unchanged', () => {
    const terms = generateProposalTerms();
    expect(terms).toContain('rules of our regulatory body');
    expect(terms).toContain('anti-money laundering regulations');
    expect(terms).not.toContain(AGENCY_TERMS_DRAFT_NOTICE);
  });

  it('marks agency terms as a draft and covers the agency topics', () => {
    const terms = generateAgencyProposalTerms();
    expect(terms.startsWith(AGENCY_TERMS_DRAFT_NOTICE)).toBe(true);
    for (const topic of [
      'Deliverables, approvals and revisions',
      'Scope changes',
      'deposits',
      'Retainers',
      'Hourly work',
      'Advertising spend',
      'third-party costs',
      'Intellectual property',
      'access to website',
      'Data processing',
      'Cancellation',
    ]) {
      expect(terms.toLowerCase()).toContain(topic.toLowerCase());
    }
    expect(terms).not.toMatch(/anti-money laundering/i);
    expect(terms).not.toMatch(/accountants/i);
    expect(terms).not.toContain('—');
  });

  it('uses agency draft terms when sector is agency and accountancy terms otherwise', () => {
    const accountancy = buildProposalTermsText(
      'Fortis Example Practice',
      DEFAULT_PROPOSAL_SETTINGS,
      'England and Wales',
      [],
      { includeServiceAppendix: false }
    );
    const agency = buildProposalTermsText(
      'Northshore Studio',
      DEFAULT_PROPOSAL_SETTINGS,
      'England and Wales',
      [],
      { includeServiceAppendix: false, sector: 'agency' }
    );
    expect(accountancy).toContain('regulatory body');
    expect(accountancy).not.toContain(AGENCY_TERMS_DRAFT_NOTICE);
    expect(agency).toContain(AGENCY_TERMS_DRAFT_NOTICE);
    expect(agency).not.toContain('regulatory body');
  });

  it('builds an agency engagement letter without accountancy appointment wording', () => {
    const clauses = selectClausesForServices([{ name: 'Monthly marketing retainer' }], {
      sector: 'agency',
    });
    const letter = assembleEngagementLetterFromClauses(
      'Northshore Studio',
      'Example Client Ltd',
      clauses,
      'Monthly retainer: £1,500.00',
      'On acceptance to 12 months',
      { sector: 'agency' }
    );
    expect(letter).toContain(AGENCY_TERMS_DRAFT_NOTICE);
    expect(letter).not.toContain('professional accountancy services');
    expect(letter).toContain('Advertising spend and third-party costs');
  });

  it('keeps the accountancy engagement letter heading for existing firms', () => {
    const clauses = selectClausesForServices([{ name: 'Statutory Annual Accounts' }]);
    const letter = assembleEngagementLetterFromClauses(
      'Fortis Example Practice',
      'Example Client Ltd',
      clauses,
      'Accounts fee',
      'On acceptance'
    );
    expect(letter).toContain('professional accountancy services');
    expect(letter).not.toContain(AGENCY_TERMS_DRAFT_NOTICE);
  });
});
