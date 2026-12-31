import crypto from 'crypto';
import { prisma } from '../../config/database.js';
import { ApiError } from '../../middleware/errorHandler.js';
import { writePracticeAudit } from '../practiceAudit.js';

export const DRAFT_NOT_CONFIRMED =
  'This draft has not been confirmed by the practice. Confirm it in Engage, then send it on its own. Sending cannot run in the same step as creating or editing.';

export const DRAFT_CONFIRMATION_STALE =
  'This draft changed after the practice confirmed it. Confirm the current draft in Engage before it can be sent.';

type HashLine = {
  id: string;
  serviceTemplateId: string | null;
  name: string;
  description: string | null;
  billingFrequency: string;
  quantity: number;
  discountPercent: number;
  vatRate: number;
  displayPricePence: number;
  unitPricePence: number;
  lineTotalPence: number;
  vatAmountPence: number;
  grossTotalPence: number;
  hourlyBillingMode: string | null;
  sortOrder: number;
};

export type ConfirmableDraft = {
  id: string;
  tenantId: string;
  clientId: string;
  title: string;
  notes: string | null;
  coverLetter: string | null;
  proposalSummary: string | null;
  terms: string | null;
  paymentTerms: string;
  paymentFrequency: string;
  validUntil: Date | string;
  subtotalPence: number;
  vatAmountPence: number;
  totalPence: number;
  services: HashLine[];
};

function iso(value: Date | string): string {
  const date = value instanceof Date ? value : new Date(value);
  return date.toISOString();
}

/** Fingerprint of the commercial draft. An edit changes the hash, so an old confirmation no longer matches. */
export function draftContentHash(proposal: ConfirmableDraft): string {
  const lines = [...proposal.services]
    .map((line) => ({
      id: line.id,
      service_id: line.serviceTemplateId,
      name: line.name,
      description: line.description ?? '',
      billing_frequency: line.billingFrequency,
      quantity: line.quantity,
      discount_percent: line.discountPercent,
      vat_rate: line.vatRate,
      display_price_pence: line.displayPricePence,
      unit_price_pence: line.unitPricePence,
      line_net_pence: line.lineTotalPence,
      vat_pence: line.vatAmountPence,
      gross_pence: line.grossTotalPence,
      hourly_billing_mode: line.hourlyBillingMode,
      sort_order: line.sortOrder,
    }))
    .sort((a, b) => a.sort_order - b.sort_order || a.id.localeCompare(b.id));

  const payload = {
    client_id: proposal.clientId,
    title: proposal.title,
    notes: proposal.notes ?? '',
    cover_letter: proposal.coverLetter ?? '',
    summary: proposal.proposalSummary ?? '',
    terms: proposal.terms ?? '',
    payment_terms: proposal.paymentTerms,
    payment_frequency: proposal.paymentFrequency,
    valid_until: iso(proposal.validUntil),
    subtotal_pence: proposal.subtotalPence,
    vat_pence: proposal.vatAmountPence,
    total_pence: proposal.totalPence,
    lines,
  };
  return crypto.createHash('sha256').update(JSON.stringify(payload)).digest('hex');
}

const PROPOSAL_HASH_INCLUDE = {
  services: true,
} as const;

export async function assertCurrentDraftConfirmed(proposal: ConfirmableDraft): Promise<void> {
  const hash = draftContentHash(proposal);
  const latest = await prisma.grokDraftConfirmation.findFirst({
    where: { proposalId: proposal.id, tenantId: proposal.tenantId },
    orderBy: { createdAt: 'desc' },
    select: { contentHash: true },
  });
  if (!latest) throw new Error(DRAFT_NOT_CONFIRMED);
  if (latest.contentHash !== hash) throw new Error(DRAFT_CONFIRMATION_STALE);
}

export async function confirmDraftForAssistant(input: {
  tenantId: string;
  userId: string;
  proposalId: string;
}) {
  const proposal = await prisma.proposal.findFirst({
    where: { id: input.proposalId, tenantId: input.tenantId },
    include: PROPOSAL_HASH_INCLUDE,
  });
  if (!proposal) throw new ApiError('NOT_FOUND', 'Proposal not found', 404);
  if (proposal.status !== 'DRAFT') {
    throw new ApiError(
      'INVALID_STATUS',
      'Only a draft can be confirmed for the assistant to send.',
      400
    );
  }
  if (proposal.services.length === 0) {
    throw new ApiError('DRAFT_EMPTY', 'Add at least one line before confirming this draft.', 400);
  }

  const contentHash = draftContentHash(proposal);
  const existing = await prisma.grokDraftConfirmation.findFirst({
    where: { proposalId: proposal.id, tenantId: input.tenantId, contentHash },
    orderBy: { createdAt: 'desc' },
  });
  if (existing) {
    return {
      proposal_id: proposal.id,
      reference: proposal.reference,
      confirmed: true,
      confirmed_at: existing.createdAt,
      already_confirmed: true,
    };
  }

  const row = await prisma.grokDraftConfirmation.create({
    data: {
      tenantId: input.tenantId,
      proposalId: proposal.id,
      userId: input.userId,
      contentHash,
    },
  });
  await prisma.activityLog.create({
    data: {
      tenantId: input.tenantId,
      userId: input.userId,
      proposalId: proposal.id,
      action: 'GROK_DRAFT_CONFIRMED',
      entityType: 'PROPOSAL',
      entityId: proposal.id,
      description: `Confirmed draft "${proposal.title}" (${proposal.reference}) for the assistant to send`,
    },
  });
  await writePracticeAudit({
    tenantId: input.tenantId,
    userId: input.userId,
    action: 'APPROVAL',
    tool: 'grok_draft_confirm',
    recordIds: [proposal.id],
  });
  return {
    proposal_id: proposal.id,
    reference: proposal.reference,
    confirmed: true,
    confirmed_at: row.createdAt,
    already_confirmed: false,
  };
}

export async function assistantConfirmationStatus(input: { tenantId: string; proposalId: string }) {
  const proposal = await prisma.proposal.findFirst({
    where: { id: input.proposalId, tenantId: input.tenantId },
    include: PROPOSAL_HASH_INCLUDE,
  });
  if (!proposal) throw new ApiError('NOT_FOUND', 'Proposal not found', 404);
  if (proposal.status !== 'DRAFT' || proposal.services.length === 0) {
    return { confirmed: false, confirmed_at: null, confirmed_by: null };
  }
  const contentHash = draftContentHash(proposal);
  const match = await prisma.grokDraftConfirmation.findFirst({
    where: { proposalId: proposal.id, tenantId: input.tenantId, contentHash },
    orderBy: { createdAt: 'desc' },
    include: { user: { select: { firstName: true, lastName: true } } },
  });
  if (!match) return { confirmed: false, confirmed_at: null, confirmed_by: null };
  return {
    confirmed: true,
    confirmed_at: match.createdAt,
    confirmed_by: `${match.user.firstName} ${match.user.lastName}`.trim(),
  };
}
