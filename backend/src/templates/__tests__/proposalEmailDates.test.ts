import { generateProposalEmailTemplate } from '../proposalEmail';

describe('proposal email dates', () => {
  it('shows the stored quote date and valid until date', () => {
    const { html, text } = generateProposalEmailTemplate({
      clientName: 'Acme Ltd',
      proposalTitle: 'December quote',
      proposalReference: 'PROP-1',
      viewLink: 'https://example.test/proposals/view/tok',
      senderName: 'Caroline Marks',
      senderEmail: 'caroline@example.test',
      quoteDate: '1 December 2026',
      validUntil: '14 December 2026',
      tenantName: 'Marks and Co',
    });
    expect(html).toContain('Date:');
    expect(html).toContain('1 December 2026');
    expect(html).toContain('14 December 2026');
    expect(text).toContain('Date: 1 December 2026');
    expect(text).toContain('Valid Until: 14 December 2026');
    expect(html).not.toContain('createdAt');
  });
});
