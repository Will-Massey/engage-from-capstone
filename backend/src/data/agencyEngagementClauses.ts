/**
 * Draft agency engagement clauses for owner approval.
 * Kept separate from the accountancy clause library.
 */
import type { EngagementClause } from './engagementClauseLibrary.js';

export const AGENCY_ENGAGEMENT_CLAUSES: EngagementClause[] = [
  {
    id: 'agency-deliverables',
    title: 'Deliverables, approvals and revisions',
    tags: ['_always', 'agency'],
    body: 'We will provide the deliverables described in the proposal. You will review drafts promptly and give written approval or comments. The agreed revision rounds are included. Extra rounds, or changes after approval, may be charged as extra work.',
  },
  {
    id: 'agency-scope-changes',
    title: 'Scope changes',
    tags: ['_always', 'agency'],
    body: 'Work outside the agreed scope needs written agreement before it starts. We will confirm any change to fees or timing before carrying out that extra work.',
  },
  {
    id: 'agency-deposits-retainers',
    title: 'Deposits, retainers and hourly work',
    tags: ['_always', 'agency'],
    body: 'Where a deposit is stated, work starts after it is received. A retainer covers the services and allowance described for each billing period. Hourly work is charged at the rate in the proposal, either as a quoted block or as monthly actual hours.',
  },
  {
    id: 'agency-ad-spend',
    title: 'Advertising spend and third-party costs',
    tags: ['_always', 'agency', 'paid-media'],
    body: 'Advertising spend and other third-party costs are not included in our fees unless the proposal says so. You pay those costs directly, or reimburse us if we pay them with your prior agreement.',
  },
  {
    id: 'agency-access',
    title: 'Access to client accounts and materials',
    tags: ['_always', 'agency'],
    body: 'You will provide brand assets, content and access to website, advertising and analytics accounts that we reasonably need, and you confirm that you have the right to grant that access.',
  },
  {
    id: 'agency-ip',
    title: 'Intellectual property',
    tags: ['_always', 'agency'],
    body: 'You keep ownership of materials you supply. After full payment for the relevant work, you receive the rights needed to use the final deliverables for the purpose described in the proposal.',
  },
  {
    id: 'agency-data',
    title: 'Data processing and confidentiality',
    tags: ['_always', 'agency'],
    body: 'Each party will keep confidential information confidential, except where disclosure is required by law. Where we process personal data on your behalf, we will do so on your documented instructions and in line with UK GDPR.',
  },
  {
    id: 'agency-cancellation',
    title: 'Cancellation',
    tags: ['_always', 'agency'],
    body: 'Either party may end the engagement by giving the written notice stated in the proposal. Fees remain payable for work done up to the end date, including committed third-party costs.',
  },
];

export function selectAgencyClausesForServices(
  services: Array<{ name: string; tags?: string }>
): EngagementClause[] {
  const haystack = services
    .flatMap((s) => [s.name, s.tags || ''])
    .join(' ')
    .toLowerCase();
  return AGENCY_ENGAGEMENT_CLAUSES.filter((clause) => {
    if (clause.tags.includes('_always')) return true;
    return clause.tags.some((tag) => tag !== 'agency' && haystack.includes(tag));
  });
}
