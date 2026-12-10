/**
 * A list duplicate is a new proposal. Dates are left unset so the API
 * uses today in the UK and today plus the practice validity period.
 */
export function buildDuplicateProposalPayload(proposal: {
  clientId: string;
  title: string;
  coverLetter?: string | null;
  terms?: string | null;
  services?: Array<{
    serviceTemplateId?: string;
    quantity?: number;
    displayPrice?: number;
    unitPrice?: number;
    billingFrequency?: string;
    frequency?: string;
    discountPercent?: number;
    vatRate?: number;
    oneOffDueDate?: string | Date | null;
  }>;
}) {
  return {
    clientId: proposal.clientId,
    title: `${proposal.title} (Copy)`,
    coverLetter: proposal.coverLetter,
    terms: proposal.terms,
    services: (proposal.services || []).map((s) => ({
      serviceId: s.serviceTemplateId,
      quantity: s.quantity,
      displayPrice: s.displayPrice ?? s.unitPrice,
      billingFrequency: s.billingFrequency || s.frequency,
      discountPercent: s.discountPercent,
      vatRate: s.vatRate,
      ...(s.oneOffDueDate
        ? {
            oneOffDueDate:
              typeof s.oneOffDueDate === 'string'
                ? s.oneOffDueDate.slice(0, 10)
                : new Date(s.oneOffDueDate).toISOString().slice(0, 10),
          }
        : {}),
    })),
  };
}
