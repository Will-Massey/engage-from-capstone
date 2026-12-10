jest.mock('../../../config/database.js', () => {
  const prisma = {
    proposal: { findFirst: jest.fn() },
    grokDraftConfirmation: { findFirst: jest.fn(), create: jest.fn() },
    activityLog: { create: jest.fn() },
  };
  return { prisma };
});

import { prisma as prismaModule } from '../../../config/database.js';
import {
  DRAFT_CONFIRMATION_STALE,
  DRAFT_NOT_CONFIRMED,
  assertCurrentDraftConfirmed,
  confirmDraftForAssistant,
  draftContentHash,
  type ConfirmableDraft,
} from '../grokConfirm';

const prisma = prismaModule as any;

function draft(overrides: Partial<ConfirmableDraft> = {}): ConfirmableDraft {
  return {
    id: 'p1',
    tenantId: 't1',
    clientId: 'c1',
    title: 'Accounts',
    notes: 'Keep',
    coverLetter: null,
    proposalSummary: null,
    terms: 'Terms',
    paymentTerms: '7 days',
    paymentFrequency: 'MONTHLY',
    validUntil: new Date('2026-12-31T00:00:00.000Z'),
    subtotalPence: 10000,
    vatAmountPence: 2000,
    totalPence: 12000,
    services: [
      {
        id: 'l1',
        serviceTemplateId: 's1',
        name: 'Books',
        description: null,
        billingFrequency: 'MONTHLY',
        quantity: 1,
        discountPercent: 0,
        vatRate: 20,
        displayPricePence: 10000,
        unitPricePence: 10000,
        lineTotalPence: 10000,
        vatAmountPence: 2000,
        grossTotalPence: 12000,
        hourlyBillingMode: null,
        sortOrder: 0,
      },
    ],
    ...overrides,
  };
}

describe('draft confirmation hash', () => {
  it('stays the same for the same draft and changes when a fee changes', () => {
    const original = draft();
    expect(draftContentHash(original)).toBe(draftContentHash(draft()));
    const edited = draft();
    edited.services[0].displayPricePence = 15000;
    expect(draftContentHash(edited)).not.toBe(draftContentHash(original));
  });

  it('changes when notes change', () => {
    expect(draftContentHash(draft({ notes: 'After' }))).not.toBe(draftContentHash(draft()));
  });
});

describe('confirm then send gate', () => {
  beforeEach(() => {
    prisma.proposal.findFirst.mockReset();
    prisma.grokDraftConfirmation.findFirst.mockReset();
    prisma.grokDraftConfirmation.create.mockReset();
    prisma.activityLog.create.mockReset();
  });

  it('refuses send when nobody has confirmed the draft', async () => {
    prisma.grokDraftConfirmation.findFirst.mockResolvedValue(null);
    await expect(assertCurrentDraftConfirmed(draft())).rejects.toThrow(DRAFT_NOT_CONFIRMED);
  });

  it('refuses send when the draft changed after confirmation', async () => {
    prisma.grokDraftConfirmation.findFirst.mockResolvedValue({ contentHash: 'stale' });
    await expect(assertCurrentDraftConfirmed(draft())).rejects.toThrow(DRAFT_CONFIRMATION_STALE);
  });

  it('allows send when the stored hash matches the current draft', async () => {
    const current = draft();
    prisma.grokDraftConfirmation.findFirst.mockResolvedValue({
      contentHash: draftContentHash(current),
    });
    await expect(assertCurrentDraftConfirmed(current)).resolves.toBeUndefined();
  });

  it('records a confirmation for a draft and does not record a second one for the same content', async () => {
    const current = {
      ...draft(),
      status: 'DRAFT',
      reference: 'PROP-1',
    };
    prisma.proposal.findFirst.mockResolvedValue(current);
    prisma.grokDraftConfirmation.findFirst.mockResolvedValueOnce(null);
    prisma.grokDraftConfirmation.create.mockResolvedValue({
      createdAt: new Date('2026-12-10T09:00:00.000Z'),
    });

    const first = await confirmDraftForAssistant({
      tenantId: 't1',
      userId: 'u1',
      proposalId: 'p1',
    });
    expect(first.confirmed).toBe(true);
    expect(first.already_confirmed).toBe(false);
    expect(prisma.grokDraftConfirmation.create).toHaveBeenCalledTimes(1);
    expect(prisma.activityLog.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ action: 'GROK_DRAFT_CONFIRMED', userId: 'u1' }),
      })
    );

    prisma.grokDraftConfirmation.findFirst.mockResolvedValueOnce({
      createdAt: new Date('2026-12-10T09:00:00.000Z'),
      contentHash: draftContentHash(current),
    });
    const second = await confirmDraftForAssistant({
      tenantId: 't1',
      userId: 'u1',
      proposalId: 'p1',
    });
    expect(second.already_confirmed).toBe(true);
    expect(prisma.grokDraftConfirmation.create).toHaveBeenCalledTimes(1);
  });

  it('refuses to confirm a proposal that is not a draft', async () => {
    prisma.proposal.findFirst.mockResolvedValue({
      ...draft(),
      status: 'SENT',
      services: draft().services,
    });
    await expect(
      confirmDraftForAssistant({ tenantId: 't1', userId: 'u1', proposalId: 'p1' })
    ).rejects.toMatchObject({ code: 'INVALID_STATUS' });
    expect(prisma.grokDraftConfirmation.create).not.toHaveBeenCalled();
  });
});
