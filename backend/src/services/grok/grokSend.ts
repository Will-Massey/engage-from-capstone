import { prisma } from '../../config/database.js';
import { assertTenantCanSendProposals } from '../subscriptionService.js';
import { sendDraftProposal } from '../proposals/sendDraftProposal.js';
import { writeGrokAudit, type GrokActor } from './grokAudit.js';
import { assertCurrentDraftConfirmed } from './grokConfirm.js';

const ALLOWED = ['proposal_id'];

/**
 * Send one confirmed draft. This does not create or edit the proposal.
 * The practice confirms the current draft in Engage first. A later edit
 * changes the confirmation hash, so send refuses until they confirm again.
 */
export async function sendConfirmedProposal(
  ctx: GrokActor,
  args: Record<string, unknown>
): Promise<unknown> {
  for (const key of Object.keys(args)) {
    if (!ALLOWED.includes(key)) {
      throw new Error(
        `Unexpected field "${key}". Sending does not create or edit a draft. Confirm the draft in Engage, then send it on its own.`
      );
    }
  }
  const proposalId = typeof args.proposal_id === 'string' ? args.proposal_id.trim() : '';
  if (!proposalId) throw new Error('proposal_id is required.');

  await assertTenantCanSendProposals(ctx.tenantId);

  const proposal = await prisma.proposal.findFirst({
    where: { id: proposalId, tenantId: ctx.tenantId },
    include: {
      services: true,
      client: { select: { id: true, name: true, contactEmail: true } },
    },
  });
  if (!proposal) throw new Error('Proposal not found in this practice.');
  if (proposal.status !== 'DRAFT') {
    throw new Error(`This proposal is ${proposal.status}. Only a confirmed draft can be sent.`);
  }
  if (proposal.services.length === 0) {
    throw new Error(
      'This draft has no lines. Add a service, then ask the practice to confirm it, before it can be sent.'
    );
  }

  await assertCurrentDraftConfirmed(proposal);

  const user = await prisma.user.findFirst({
    where: { id: ctx.userId, tenantId: ctx.tenantId, isActive: true, deletedAt: null },
    select: { id: true, email: true, firstName: true, lastName: true, role: true },
  });
  if (!user) throw new Error('The Engage user for this token is not active.');

  const sent = await sendDraftProposal({
    proposalId: proposal.id,
    tenantId: ctx.tenantId,
    user,
    body: {},
  });

  const summary = `Sent confirmed draft "${proposal.title}" (${proposal.reference}) to ${proposal.client.name}.`;
  await writeGrokAudit(prisma, {
    ctx,
    proposalId: proposal.id,
    tool: 'engage_send_proposal',
    summary,
    changes: { confirmed_draft: true, status: 'SENT' },
  });

  const sentStatus = sent.data && typeof sent.data.status === 'string' ? sent.data.status : 'SENT';
  return {
    id: proposal.id,
    reference: proposal.reference,
    title: proposal.title,
    status: sentStatus,
    client: { id: proposal.client.id, name: proposal.client.name },
    sent: true,
  };
}
