import { buildDuplicateProposalPayload } from '../duplicateProposalPayload';

describe('buildDuplicateProposalPayload', () => {
  it('does not copy the quote date or valid until date', () => {
    const payload = buildDuplicateProposalPayload({
      clientId: 'c1',
      title: 'Old quote',
      coverLetter: 'Hello',
      terms: 'Terms',
      services: [
        {
          serviceTemplateId: 's1',
          quantity: 1,
          displayPrice: 100,
          billingFrequency: 'MONTHLY',
        },
      ],
    });
    expect(payload.title).toBe('Old quote (Copy)');
    expect(payload).not.toHaveProperty('quoteDate');
    expect(payload).not.toHaveProperty('validUntil');
    expect(payload.services[0].serviceId).toBe('s1');
  });
});
