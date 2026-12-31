/**
 * Draft agency proposal terms for owner approval.
 * Not final legal wording. Accountancy defaults stay in ukEngagementLetter.ts.
 */

export const AGENCY_TERMS_DRAFT_NOTICE =
  'DRAFT FOR OWNER APPROVAL. This agency wording is not final and must be approved before client use.';

export function generateAgencyProposalTerms(): string {
  return `${AGENCY_TERMS_DRAFT_NOTICE}

TERMS AND CONDITIONS OF SERVICE

1. Acceptance of Proposal

By accepting this proposal, you agree to engage {{PRACTICE_NAME}} to provide the services described in this proposal, subject to these terms and any engagement letter issued for the work.

2. Deliverables, approvals and revisions

2.1 We will provide the deliverables described in this proposal with reasonable skill and care.
2.2 You will review drafts promptly and give clear written approval or comments.
2.3 The proposal includes the number of revision rounds stated in the scope. Extra rounds, or changes after approval, may be charged as extra work.

3. Scope changes

Work outside the agreed scope needs written agreement before it starts. We will confirm any change to fees or timing before carrying out that extra work.

4. Fees, deposits and payment

4.1 Fees are as stated in this proposal. VAT is added where applicable.
4.2 Where a deposit is stated, work starts after the deposit is received.
4.3 Invoices are payable within {{PAYMENT_TERMS}}.
4.4 For recurring retainers, fees may be reviewed with reasonable notice.

5. Retainers

A retainer covers the services and allowance described in the proposal for each billing period. Unused allowance does not roll forward unless we agree otherwise in writing. Work beyond the allowance is charged at the rates stated in the proposal or as agreed.

6. Hourly work

Where a service is charged by the hour, the proposal states the hourly rate and whether the hours are a quoted block or an estimate of actual hours. Monthly actual hours are invoiced for time worked.

7. Advertising spend and third-party costs

Advertising spend, media costs, stock, fonts, software subscriptions and other third-party costs are not included in our fees unless the proposal says so. You pay those costs directly, or reimburse us if we pay them on your behalf with your prior agreement.

8. Client materials and access to accounts

You will provide brand assets, content, logins and access to website, advertising and analytics accounts that we reasonably need. You confirm that you have the right to supply those materials and to grant that access.

9. Intellectual property

9.1 You keep ownership of materials you supply.
9.2 After full payment of the fees for the relevant work, you receive the rights needed to use the final deliverables for the purpose described in the proposal.
9.3 We may show the work in our portfolio unless you ask us in writing not to.

10. Data processing and confidentiality

10.1 Each party will keep the other's confidential information confidential, except where disclosure is required by law.
10.2 Where we process personal data on your behalf, we will do so only on your documented instructions and in line with UK GDPR and the Data Protection Act 2018. A separate data processing agreement can be put in place where needed.

11. Limitation of liability

Our liability is limited to the fees paid for the specific service, except that nothing in these terms limits liability for fraud, death or personal injury caused by negligence.

12. Cancellation

Either party may end the engagement by giving {{CANCELLATION_NOTICE}} written notice. Fees remain payable for work done up to the end date. For a project, cancellation charges may include work already completed and committed third-party costs.

13. Governing law

These terms are governed by the laws of {{GOVERNING_LAW}}.

14. Acceptance

Your electronic or physical signature on this proposal constitutes acceptance of these terms.

Version: AGENCY-DRAFT-2026-001
`;
}
