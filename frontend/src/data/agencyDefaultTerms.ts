/**
 * Draft agency terms for owner approval.
 * Accountancy defaults stay in defaultTerms.ts.
 */

export const AGENCY_TERMS_DRAFT_NOTICE =
  'DRAFT FOR OWNER APPROVAL. This agency wording is not final and must be approved before client use.';

export const generateAgencyTermsAndConditions = (companyDetails: {
  name?: string;
  companyNumber?: string;
  address?: string;
  governingLaw?: string;
}) => {
  const {
    name = '',
    companyNumber = '',
    address = '',
    governingLaw = 'England and Wales',
  } = companyDetails;

  const isSet = (v: unknown): v is string =>
    typeof v === 'string' && v.trim() !== '' && !v.trim().startsWith('[');

  const firmLabel = isSet(name) ? name.trim() : 'The Firm';
  const registrationParts: string[] = [];
  if (isSet(companyNumber)) registrationParts.push(`Company Number ${companyNumber}`);
  if (isSet(address)) registrationParts.push(`Registered Office ${address}`);
  const firmHeader = registrationParts.length
    ? `${firmLabel} (${registrationParts.join(', ')})`
    : firmLabel;

  return `${AGENCY_TERMS_DRAFT_NOTICE}

STANDARD TERMS AND CONDITIONS OF BUSINESS

${firmHeader}
("We", "Us", "Our", "the Firm")

These draft terms apply to the services we provide and form part of our contract with you together with the proposal. They are governed by the law of ${governingLaw}.

1. DELIVERABLES, APPROVALS AND REVISIONS

1.1 We will provide the deliverables described in the proposal with reasonable skill and care.
1.2 You will review drafts promptly and give written approval or comments.
1.3 The agreed revision rounds are included. Extra rounds, or changes after approval, may be charged as extra work.

2. SCOPE CHANGES

Work outside the agreed scope needs written agreement before it starts. We will confirm any change to fees or timing first.

3. FEES, DEPOSITS, RETAINERS AND HOURLY WORK

3.1 Fees are as stated in the proposal. VAT is added where applicable.
3.2 Where a deposit is stated, work starts after the deposit is received.
3.3 A retainer covers the services and allowance described for each billing period.
3.4 Hourly work is charged at the rate in the proposal, either as a quoted block or as monthly actual hours.

4. ADVERTISING SPEND AND THIRD-PARTY COSTS

Advertising spend and other third-party costs are not included unless the proposal says so. You pay those costs directly, or reimburse us if we pay them with your prior agreement.

5. CLIENT MATERIALS AND ACCESS

You will provide brand assets, content and access to website, advertising and analytics accounts that we reasonably need, and you confirm that you have the right to grant that access.

6. INTELLECTUAL PROPERTY

You keep ownership of materials you supply. After full payment for the relevant work, you receive the rights needed to use the final deliverables for the purpose described in the proposal.

7. DATA PROCESSING AND CONFIDENTIALITY

Each party will keep confidential information confidential, except where disclosure is required by law. Where we process personal data on your behalf, we will do so on your documented instructions and in line with UK GDPR and the Data Protection Act 2018.

8. CANCELLATION

Either party may end the engagement by giving the written notice stated in the proposal. Fees remain payable for work done up to the end date, including committed third-party costs.

9. GOVERNING LAW

These terms are governed by the law of ${governingLaw}.
`;
};

export default generateAgencyTermsAndConditions;
