jest.mock('../../../config/database.js', () => {
  const prisma = {
    proposal: { findFirst: jest.fn() },
    user: { findFirst: jest.fn() },
    grokDraftConfirmation: { findFirst: jest.fn() },
    grokConnectorAudit: { create: jest.fn() },
    activityLog: { create: jest.fn() },
  };
  return { prisma };
});

const sendDraftProposal = jest.fn();
jest.mock('../../proposals/sendDraftProposal.js', () => ({
  sendDraftProposal: (...args: unknown[]) => sendDraftProposal(...args),
}));

const assertTenantCanSendProposals = jest.fn(async () => undefined);
jest.mock('../../subscriptionService.js', () => ({
  assertTenantCanSendProposals: (...args: unknown[]) =>
    (assertTenantCanSendProposals as (...inner: unknown[]) => Promise<void>)(...args),
}));

import { prisma as prismaModule } from '../../../config/database.js';
import { callGrokTool, type GrokToolContext } from '../grokTools';
import { draftContentHash } from '../grokConfirm';

const prisma = prismaModule as any;

const ctx: GrokToolContext = {
  tenantId: 't1',
  tenantName: 'Marks and Co',
  userId: 'u1',
  userName: 'Caroline Marks',
  tokenId: 'tok1',
  scopes: new Set(['read', 'draft_proposals', 'send_proposals']),
};

function proposal(price = 10000) {
  return {
    id: 'p1',
    tenantId: 't1',
    clientId: 'c1',
    title: 'Accounts',
    reference: 'PROP-1',
    status: 'DRAFT',
    notes: '',
    coverLetter: null,
    proposalSummary: null,
    terms: 'Terms',
    paymentTerms: '7 days',
    paymentFrequency: 'MONTHLY',
    validUntil: new Date('2026-12-31T00:00:00.000Z'),
    subtotalPence: price,
    vatAmountPence: 2000,
    totalPence: price + 2000,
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
        displayPricePence: price,
        unitPricePence: price,
        lineTotalPence: price,
        vatAmountPence: 2000,
        grossTotalPence: price + 2000,
        hourlyBillingMode: null,
        sortOrder: 0,
      },
    ],
    client: { id: 'c1', name: 'Acme Ltd', contactEmail: 'ada@acme.test' },
  };
}

describe('engage_send_proposal', () => {
  beforeEach(() => {
    sendDraftProposal.mockReset().mockResolvedValue({
      success: true,
      data: { status: 'SENT' },
      message: 'Proposal sent successfully',
    });
    assertTenantCanSendProposals.mockClear();
    prisma.proposal.findFirst.mockReset();
    prisma.user.findFirst.mockReset().mockResolvedValue({
      id: 'u1',
      email: 'caroline@example.test',
      firstName: 'Caroline',
      lastName: 'Marks',
      role: 'PARTNER',
    });
    prisma.grokDraftConfirmation.findFirst.mockReset();
    prisma.grokConnectorAudit.create.mockReset().mockResolvedValue({});
    prisma.activityLog.create.mockReset().mockResolvedValue({});
  });

  it('does not send a draft that has not been confirmed', async () => {
    prisma.proposal.findFirst.mockResolvedValue(proposal());
    prisma.grokDraftConfirmation.findFirst.mockResolvedValue(null);
    const result = await callGrokTool('engage_send_proposal', { proposal_id: 'p1' }, ctx);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(/not been confirmed/);
    expect(sendDraftProposal).not.toHaveBeenCalled();
  });

  it('does not send in the same step as an edit: a changed draft needs a new confirmation', async () => {
    const current = proposal(15000);
    prisma.proposal.findFirst.mockResolvedValue(current);
    prisma.grokDraftConfirmation.findFirst.mockResolvedValue({
      contentHash: draftContentHash(proposal(10000)),
    });
    const result = await callGrokTool('engage_send_proposal', { proposal_id: 'p1' }, ctx);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(/changed after/);
    expect(sendDraftProposal).not.toHaveBeenCalled();
  });

  it('sends through the app send path only after the current draft is confirmed', async () => {
    const current = proposal();
    prisma.proposal.findFirst.mockResolvedValue(current);
    prisma.grokDraftConfirmation.findFirst.mockResolvedValue({
      contentHash: draftContentHash(current),
    });
    const result = await callGrokTool('engage_send_proposal', { proposal_id: 'p1' }, ctx);
    expect(result.ok).toBe(true);
    expect(sendDraftProposal).toHaveBeenCalledTimes(1);
    expect(sendDraftProposal).toHaveBeenCalledWith({
      proposalId: 'p1',
      tenantId: 't1',
      user: expect.objectContaining({ id: 'u1', role: 'PARTNER' }),
      body: {},
    });
    if (result.ok) {
      const data = result.data as { sent: boolean; status: string; reference: string };
      expect(data.sent).toBe(true);
      expect(data.status).toBe('SENT');
      expect(data.reference).toBe('PROP-1');
      expect(JSON.stringify(data)).not.toMatch(/shareToken|signature/);
    }
    expect(prisma.grokConnectorAudit.create).toHaveBeenCalled();
  });

  it('refuses extra fields that would create or edit while sending', async () => {
    prisma.proposal.findFirst.mockResolvedValue(proposal());
    const result = await callGrokTool(
      'engage_send_proposal',
      { proposal_id: 'p1', notes: 'changed', status: 'SENT' },
      ctx
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(/Unexpected field/);
    expect(sendDraftProposal).not.toHaveBeenCalled();
    expect(prisma.proposal.findFirst).not.toHaveBeenCalled();
  });

  it('does not send when the token can draft but cannot send', async () => {
    const reader = { ...ctx, scopes: new Set(['read', 'draft_proposals']) };
    const result = await callGrokTool('engage_send_proposal', { proposal_id: 'p1' }, reader);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(/cannot send/);
    expect(sendDraftProposal).not.toHaveBeenCalled();
  });

  it('does not send from a draft edit tool', async () => {
    prisma.proposal.findFirst.mockResolvedValue({ ...proposal(), status: 'SENT' });
    const result = await callGrokTool(
      'engage_update_draft_notes',
      { proposal_id: 'p1', notes: 'Hello' },
      ctx
    );
    expect(result.ok).toBe(false);
    expect(sendDraftProposal).not.toHaveBeenCalled();
  });
});
